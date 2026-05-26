#!/usr/bin/env node

/**
 * index.js — CLI entry point for Zoom AI Services hands-on
 *
 * Subcommands:
 *   Scribe (transcription)
 *     scribe-fast      — Synchronous, URL-mode transcription
 *     scribe-batch     — Asynchronous, S3-based transcription
 *     scribe-status    — Inspect a Scribe batch job
 *
 *   Translator
 *     translate-fast   — Synchronous translation (inline text / local file)
 *     translate-batch  — Asynchronous, S3-based translation (.txt only)
 *     translate-status — Inspect a Translator batch job
 *
 *   Summarizer
 *     summarize-fast   — Synchronous summarization (inline text / local file)
 *     summarize-batch  — Asynchronous, S3-based summarization (.vtt/.srt/.txt)
 *     summarize-status — Inspect a Summarizer batch job
 */

import "dotenv/config";
import { readFile } from "node:fs/promises";
import { Command } from "commander";

import { scribeFast } from "./scribe-fast.js";
import {
  submitScribeJob,
  checkScribeStatus,
  listScribeFiles,
  pollScribeUntilComplete,
} from "./scribe-batch.js";

import { translateFast } from "./translator-fast.js";
import {
  submitTranslatorJob,
  checkTranslatorStatus,
  listTranslatorFiles,
  pollTranslatorUntilComplete,
} from "./translator-batch.js";

import { summarizeFast } from "./summarizer-fast.js";
import {
  submitSummarizerJob,
  checkSummarizerStatus,
  listSummarizerFiles,
  pollSummarizerUntilComplete,
} from "./summarizer-batch.js";

const program = new Command();
program
  .name("ai-services-handson")
  .description("Zoom AI Services hands-on CLI: Scribe / Translator / Summarizer")
  .version("1.0.0");

const SUMMARY_TASKS = ["full_summary", "recap", "summary", "action_items"];

function requireBucket(opts) {
  const bucket = process.env.S3_BUCKET_NAME;
  if (!bucket && !opts.input) {
    console.error("Error: S3_BUCKET_NAME must be set in .env (or pass --input)");
    process.exit(1);
  }
  return bucket;
}

function printFileResult(f, { withDuration = false } = {}) {
  const icon = f.state === "FILE_SUCCEEDED" ? "✅" : "❌";
  const name = f.input_uri.split("/").pop();
  const out = f.output_uri ?? "N/A";
  const dur = withDuration && f.duration_sec != null
    ? ` (${f.duration_sec.toFixed(1)}s)`
    : "";
  console.log(`  ${icon} ${name}${dur} → ${out}`);
  if (f.error) console.log(`     ↳ ${f.error.code}: ${f.error.message}`);
}

// ════════════════════════════════════════════════════════════
// Scribe
// ════════════════════════════════════════════════════════════

program
  .command("scribe-fast")
  .description("Transcribe a single audio/video URL (Scribe Fast)")
  .requiredOption("--url <url>", "HTTPS URL of the audio/video file")
  .option("--lang <code>", "Language code", "ja-JP")
  .option("--format <fmt>", "Output format (json|vtt)", "vtt")
  .option("--no-diarization", "Disable speaker diarization")
  .action(async (opts) => {
    console.log("=== Scribe Fast API (URL mode) ===");
    console.log(`  URL:    ${opts.url}`);
    console.log(`  Lang:   ${opts.lang}`);
    console.log(`  Format: ${opts.format}\n`);

    try {
      const { status, elapsedMs, data } = await scribeFast({
        url: opts.url,
        language: opts.lang,
        diarization: opts.diarization,
        outputFormat: opts.format,
      });

      console.log(`Status:  ${status}`);
      console.log(`Elapsed: ${(elapsedMs / 1000).toFixed(2)}s\n`);
      console.log("--- Response ---");
      console.log(typeof data === "string" ? data : JSON.stringify(data, null, 2));
    } catch (err) {
      console.error("Error:", err.message);
      process.exit(1);
    }
  });

program
  .command("scribe-batch")
  .description("Submit a Scribe batch job and poll until complete")
  .option("--ref <id>", "Reference ID")
  .option("--lang <code>", "Language code", "ja-JP")
  .option("--input <uri>", "Override input S3 URI (default: s3://$S3_BUCKET_NAME/input/)")
  .option("--output <uri>", "Override output S3 URI (default: s3://$S3_BUCKET_NAME/output/)")
  .option("--format <fmt>", "Output format (json|vtt)", "vtt")
  .option("--webhook <url>", "Webhook URL for job notifications")
  .option("--webhook-secret <secret>", "Webhook HMAC secret")
  .option("--no-poll", "Submit only")
  .action(async (opts) => {
    const bucket = requireBucket(opts);
    const inputUri = opts.input ?? `s3://${bucket}/input/`;
    const outputUri = opts.output ?? `s3://${bucket}/output/`;

    console.log("=== Scribe Batch API ===");
    console.log(`  Input:  ${inputUri}`);
    console.log(`  Output: ${outputUri}`);
    console.log(`  Lang:   ${opts.lang}`);
    console.log(`  Format: ${opts.format}\n`);

    try {
      const job = await submitScribeJob({
        inputUri,
        outputUri,
        config: { language: opts.lang, outputFormat: opts.format },
        referenceId: opts.ref,
        webhookUrl: opts.webhook,
        webhookSecret: opts.webhookSecret,
      });

      console.log(`  Job ID: ${job.job_id}`);
      console.log(`  State:  ${job.state}\n`);

      if (!opts.poll) {
        console.log(`Submitted (--no-poll). Inspect with:`);
        console.log(`  node index.js scribe-status ${job.job_id} --files`);
        return;
      }

      console.log("Polling for completion...");
      await pollScribeUntilComplete(job.job_id);
      console.log();

      console.log("=== Results ===");
      const files = await listScribeFiles(job.job_id);
      for (const f of files) printFileResult(f, { withDuration: true });

      const succeeded = files.filter((f) => f.state === "FILE_SUCCEEDED").length;
      const failed = files.length - succeeded;
      console.log(`\n  Total: ${files.length} files, ${succeeded} succeeded, ${failed} failed`);
    } catch (err) {
      console.error("Error:", err.message);
      process.exit(1);
    }
  });

program
  .command("scribe-status <jobId>")
  .description("Check Scribe batch job status")
  .option("--files", "List per-file results")
  .action(async (jobId, opts) => {
    try {
      const status = await checkScribeStatus(jobId);
      console.log(JSON.stringify(status, null, 2));

      if (opts.files) {
        console.log("\n=== Files ===");
        const files = await listScribeFiles(jobId);
        for (const f of files) printFileResult(f, { withDuration: true });
      }
    } catch (err) {
      console.error("Error:", err.message);
      process.exit(1);
    }
  });

// ════════════════════════════════════════════════════════════
// Translator
// ════════════════════════════════════════════════════════════

program
  .command("translate-fast [file]")
  .description("Translate inline text or a local file (Translator Fast)")
  .option("--text <text>", "Inline text to translate")
  .requiredOption("--source <code>", "Source language (ISO locale)")
  .option("--target <code>", "Target language", "ja-JP")
  .option("--preview <n>", "Show first N chars of input", "200")
  .action(async (file, opts) => {
    let text = opts.text;
    if (!text && file) text = await readFile(file, "utf-8");
    if (!text) {
      console.error("Error: provide either a file path or --text <text>");
      process.exit(1);
    }

    const previewLen = Number(opts.preview);
    console.log("=== Translator Fast API ===");
    console.log(`  Source: ${opts.source}`);
    console.log(`  Target: ${opts.target}`);
    console.log(`  Length: ${text.length} chars`);
    console.log(
      `  Input preview: ${text.slice(0, previewLen).replace(/\s+/g, " ")}${
        text.length > previewLen ? "…" : ""
      }\n`
    );

    try {
      const { status, elapsedMs, data } = await translateFast({
        text,
        sourceLanguage: opts.source,
        targetLanguage: opts.target,
      });

      console.log(`Status:  ${status}`);
      console.log(`Elapsed: ${(elapsedMs / 1000).toFixed(2)}s\n`);

      if (typeof data === "object" && data?.result?.translations) {
        for (const [lang, t] of Object.entries(data.result.translations)) {
          console.log(`--- ${lang} ---`);
          console.log(t);
          console.log();
        }
        if (data.usage) {
          const u = data.usage;
          console.log(`Usage: input=${u.input_units} output=${u.output_units} (${u.unit_type})`);
        }
      } else {
        console.log("--- Response ---");
        console.log(typeof data === "string" ? data : JSON.stringify(data, null, 2));
      }
    } catch (err) {
      console.error("Error:", err.message);
      process.exit(1);
    }
  });

program
  .command("translate-batch")
  .description("Submit a Translator batch job and poll until complete")
  .option("--ref <id>", "Reference ID")
  .requiredOption("--source <code>", "Source language (ISO locale)")
  .option("--target <code>", "Target language", "ja-JP")
  .option("--input <uri>", "Override input S3 URI (default: s3://$S3_BUCKET_NAME/translate_input/)")
  .option("--output <uri>", "Override output S3 URI (default: s3://$S3_BUCKET_NAME/translate_output/)")
  .option("--webhook <url>", "Webhook URL for job notifications")
  .option("--webhook-secret <secret>", "Webhook HMAC secret")
  .option("--no-poll", "Submit only")
  .action(async (opts) => {
    const bucket = requireBucket(opts);
    const inputUri = opts.input ?? `s3://${bucket}/translate_input/`;
    const outputUri = opts.output ?? `s3://${bucket}/translate_output/`;

    console.log("=== Translator Batch API ===");
    console.log(`  Input:  ${inputUri}`);
    console.log(`  Output: ${outputUri}`);
    console.log(`  Source: ${opts.source}`);
    console.log(`  Target: ${opts.target}\n`);

    try {
      const job = await submitTranslatorJob({
        inputUri,
        outputUri,
        sourceLanguage: opts.source,
        targetLanguage: opts.target,
        referenceId: opts.ref,
        webhookUrl: opts.webhook,
        webhookSecret: opts.webhookSecret,
      });

      console.log(`  Job ID: ${job.job_id}`);
      console.log(`  State:  ${job.state}\n`);

      if (!opts.poll) {
        console.log(`Submitted (--no-poll). Inspect with:`);
        console.log(`  node index.js translate-status ${job.job_id} --files`);
        return;
      }

      console.log("Polling for completion...");
      await pollTranslatorUntilComplete(job.job_id);
      console.log();

      console.log("=== Results ===");
      const files = await listTranslatorFiles(job.job_id);
      for (const f of files) printFileResult(f);

      const succeeded = files.filter((f) => f.state === "FILE_SUCCEEDED").length;
      const failed = files.length - succeeded;
      console.log(`\n  Total: ${files.length} files, ${succeeded} succeeded, ${failed} failed`);
    } catch (err) {
      console.error("Error:", err.message);
      process.exit(1);
    }
  });

program
  .command("translate-status <jobId>")
  .description("Check Translator batch job status")
  .option("--files", "List per-file results")
  .action(async (jobId, opts) => {
    try {
      const status = await checkTranslatorStatus(jobId);
      console.log(JSON.stringify(status, null, 2));

      if (opts.files) {
        console.log("\n=== Files ===");
        const files = await listTranslatorFiles(jobId);
        for (const f of files) printFileResult(f);
      }
    } catch (err) {
      console.error("Error:", err.message);
      process.exit(1);
    }
  });

// ════════════════════════════════════════════════════════════
// Summarizer
// ════════════════════════════════════════════════════════════

program
  .command("summarize-fast [file]")
  .description("Summarize inline text or a local file (Summarizer Fast)")
  .option("--text <text>", "Inline text to summarize")
  .option("--lang <code>", "Output language", "en-US")
  .option("--task <task>", `Task: ${SUMMARY_TASKS.join("|")}`, "full_summary")
  .option("--preview <n>", "Show first N chars of input", "200")
  .action(async (file, opts) => {
    if (!SUMMARY_TASKS.includes(opts.task)) {
      console.error(`Error: --task must be one of: ${SUMMARY_TASKS.join(", ")}`);
      process.exit(1);
    }

    let text = opts.text;
    if (!text && file) text = await readFile(file, "utf-8");
    if (!text) {
      console.error("Error: provide either a file path or --text <text>");
      process.exit(1);
    }

    const previewLen = Number(opts.preview);
    console.log("=== Summarizer Fast API ===");
    console.log(`  Lang:   ${opts.lang}`);
    console.log(`  Task:   ${opts.task}`);
    console.log(`  Length: ${text.length} chars`);
    console.log(
      `  Input preview: ${text.slice(0, previewLen).replace(/\s+/g, " ")}${
        text.length > previewLen ? "…" : ""
      }\n`
    );

    try {
      const { status, elapsedMs, data } = await summarizeFast({
        text,
        language: opts.lang,
        task: opts.task,
      });

      console.log(`Status:  ${status}`);
      console.log(`Elapsed: ${(elapsedMs / 1000).toFixed(2)}s\n`);

      if (typeof data === "object" && data?.result) {
        const r = data.result;
        if (r.full_summary) {
          console.log("--- full_summary ---");
          console.log(r.full_summary);
          console.log();
        }
        if (r.recap && opts.task !== "full_summary") {
          console.log("--- recap ---");
          console.log(r.recap);
          console.log();
        }
        if (r.summary_text && opts.task !== "full_summary") {
          console.log("--- summary ---");
          console.log(r.summary_text);
          console.log();
        }
        if (r.action_items && opts.task !== "full_summary") {
          console.log("--- action_items ---");
          console.log(r.action_items);
          console.log();
        }
        if (data.usage) {
          const u = data.usage;
          console.log(`Usage: input=${u.input_units} output=${u.output_units} (${u.unit_type})`);
        }
      } else {
        console.log("--- Response ---");
        console.log(typeof data === "string" ? data : JSON.stringify(data, null, 2));
      }
    } catch (err) {
      console.error("Error:", err.message);
      process.exit(1);
    }
  });

program
  .command("summarize-batch")
  .description("Submit a Summarizer batch job and poll until complete")
  .option("--ref <id>", "Reference ID")
  .option("--lang <code>", "Output language", "en-US")
  .option("--task <task>", `Task: ${SUMMARY_TASKS.join("|")}`, "full_summary")
  .option("--input <uri>", "Override input S3 URI (default: s3://$S3_BUCKET_NAME/summarize_input/)")
  .option("--output <uri>", "Override output S3 URI (default: s3://$S3_BUCKET_NAME/summarize_output/)")
  .option("--webhook <url>", "Webhook URL for job notifications")
  .option("--webhook-secret <secret>", "Webhook HMAC secret")
  .option("--no-poll", "Submit only")
  .action(async (opts) => {
    if (!SUMMARY_TASKS.includes(opts.task)) {
      console.error(`Error: --task must be one of: ${SUMMARY_TASKS.join(", ")}`);
      process.exit(1);
    }

    const bucket = requireBucket(opts);
    const inputUri = opts.input ?? `s3://${bucket}/summarize_input/`;
    const outputUri = opts.output ?? `s3://${bucket}/summarize_output/`;

    console.log("=== Summarizer Batch API ===");
    console.log(`  Input:  ${inputUri}`);
    console.log(`  Output: ${outputUri}`);
    console.log(`  Lang:   ${opts.lang}`);
    console.log(`  Task:   ${opts.task}\n`);

    try {
      const job = await submitSummarizerJob({
        inputUri,
        outputUri,
        language: opts.lang,
        task: opts.task,
        referenceId: opts.ref,
        webhookUrl: opts.webhook,
        webhookSecret: opts.webhookSecret,
      });

      console.log(`  Job ID: ${job.job_id}`);
      console.log(`  State:  ${job.state}\n`);

      if (!opts.poll) {
        console.log(`Submitted (--no-poll). Inspect with:`);
        console.log(`  node index.js summarize-status ${job.job_id} --files`);
        return;
      }

      console.log("Polling for completion...");
      await pollSummarizerUntilComplete(job.job_id);
      console.log();

      console.log("=== Results ===");
      const files = await listSummarizerFiles(job.job_id);
      for (const f of files) printFileResult(f);

      const succeeded = files.filter((f) => f.state === "FILE_SUCCEEDED").length;
      const failed = files.length - succeeded;
      console.log(`\n  Total: ${files.length} files, ${succeeded} succeeded, ${failed} failed`);
    } catch (err) {
      console.error("Error:", err.message);
      process.exit(1);
    }
  });

program
  .command("summarize-status <jobId>")
  .description("Check Summarizer batch job status")
  .option("--files", "List per-file results")
  .action(async (jobId, opts) => {
    try {
      const status = await checkSummarizerStatus(jobId);
      console.log(JSON.stringify(status, null, 2));

      if (opts.files) {
        console.log("\n=== Files ===");
        const files = await listSummarizerFiles(jobId);
        for (const f of files) printFileResult(f);
      }
    } catch (err) {
      console.error("Error:", err.message);
      process.exit(1);
    }
  });

program.parse();

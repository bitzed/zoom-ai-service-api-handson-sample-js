/**
 * scribe-batch.js — Scribe Batch API (asynchronous transcription)
 *
 * Submits batch transcription jobs that read from / write to AWS S3.
 * Supports three input modes: SINGLE, PREFIX, and MANIFEST.
 *
 * Exports:
 *   submitScribeJob()         - Submit a new batch job
 *   checkScribeStatus()       - Get job-level summary
 *   listScribeFiles()         - Get per-file processing status
 *   pollScribeUntilComplete() - Poll until terminal state
 */

import { generateJwt } from "./auth.js";

const BASE_URL = "https://api.zoom.us/v2/aiservices/scribe";

/**
 * Submit a Scribe batch transcription job.
 *
 * @param {object} params
 * @param {string} params.inputUri
 * @param {string} params.outputUri
 * @param {object} [params.config]
 * @param {string[]} [params.includeGlobs=["**\/*.mp3","**\/*.m4a","**\/*.wav","**\/*.mp4"]]
 * @param {string} [params.referenceId]
 * @param {string} [params.webhookUrl]
 * @param {string} [params.webhookSecret]
 */
export async function submitScribeJob({
  inputUri,
  outputUri,
  config = {},
  includeGlobs = ["**/*.mp3", "**/*.m4a", "**/*.wav", "**/*.mp4"],
  referenceId,
  webhookUrl,
  webhookSecret,
}) {
  const token = generateJwt();

  const awsAuth = {
    access_key_id: process.env.AWS_ACCESS_KEY_ID,
    secret_access_key: process.env.AWS_SECRET_ACCESS_KEY,
    session_token: process.env.AWS_SESSION_TOKEN,
  };

  const body = {
    input: {
      source: "S3",
      mode: "PREFIX",
      uri: inputUri,
      filters: { include_globs: includeGlobs },
      auth: { aws: awsAuth },
    },
    output: {
      destination: "S3",
      uri: outputUri,
      layout: "PREFIX",
      auth: { aws: awsAuth },
    },
    config: {
      language: config.language ?? "ja-JP",
      word_time_offsets: config.wordTimeOffsets ?? false,
      channel_separation: config.channelSeparation ?? false,
      diarization: config.diarization ?? true,
      profanity_filter: config.profanityFilter ?? false,
      output_format: config.outputFormat ?? "json",
    },
  };

  if (referenceId) body.reference_id = referenceId;

  if (webhookUrl) {
    body.notifications = {
      webhook_url: webhookUrl,
      security_type: "WEBHOOK_SECURITY_HMAC",
    };
    if (webhookSecret) body.notifications.secret = webhookSecret;
  }

  const response = await fetch(`${BASE_URL}/jobs`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Scribe Batch submit error ${response.status}: ${errorBody}`);
  }

  return response.json();
}

export async function checkScribeStatus(jobId) {
  const token = generateJwt();

  const response = await fetch(`${BASE_URL}/jobs/${jobId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Scribe status error ${response.status}: ${errorBody}`);
  }

  return response.json();
}

export async function listScribeFiles(jobId, pageSize = 200) {
  const token = generateJwt();
  const allFiles = [];
  let nextPageToken = null;

  do {
    const url = new URL(`${BASE_URL}/jobs/${jobId}/files`);
    url.searchParams.set("page_size", String(pageSize));
    if (nextPageToken) url.searchParams.set("next_page_token", nextPageToken);

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(`Scribe list files error ${response.status}: ${errorBody}`);
    }

    const data = await response.json();
    allFiles.push(...(data.files ?? []));
    nextPageToken = data.next_page_token || null;
  } while (nextPageToken);

  return allFiles;
}

export async function pollScribeUntilComplete(jobId, options = {}) {
  const { intervalMs = 10_000, timeoutMs = 600_000, onProgress } = options;
  const terminalStates = new Set(["SUCCEEDED", "PARTIAL", "FAILED", "CANCELED"]);
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const status = await checkScribeStatus(jobId);
    const { state, summary = {} } = status;

    if (onProgress) {
      onProgress(status);
    } else {
      console.log(
        `  [${state}]` +
          ` total=${summary.total_files ?? "?"}` +
          ` succeeded=${summary.succeeded ?? 0}` +
          ` processing=${summary.processing ?? 0}` +
          ` failed=${summary.failed ?? 0}` +
          ` skipped=${summary.skipped ?? 0}`
      );
    }

    if (terminalStates.has(state)) return status;

    await new Promise((r) => setTimeout(r, intervalMs));
  }

  throw new Error(`Scribe job ${jobId} did not complete within ${timeoutMs}ms`);
}

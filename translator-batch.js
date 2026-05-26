/**
 * translator-batch.js — Translator Batch API (asynchronous translation)
 *
 * Submits batch translation jobs that read from / write to AWS S3.
 * Mirrors the Scribe Batch API shape (input/output/auth/config).
 *
 * Exports:
 *   submitTranslatorJob()
 *   checkTranslatorStatus()
 *   listTranslatorFiles()
 *   pollTranslatorUntilComplete()
 */

import { generateJwt } from "./auth.js";

const BASE_URL = "https://api.zoom.us/v2/aiservices/translator";

// ────────────────────────────────────────────────────────────
// Submit
// ────────────────────────────────────────────────────────────

/**
 * Submit a Translator batch job.
 *
 * @param {object} params
 * @param {string} params.inputUri
 * @param {string} params.outputUri
 * @param {string} params.sourceLanguage     - ISO locale (e.g., "ja-JP")
 * @param {string} params.targetLanguage     - ISO locale (e.g., "en-US")
 * @param {string[]} [params.includeGlobs=["**\/*.txt"]]
 * @param {string} [params.referenceId]
 * @param {string} [params.webhookUrl]
 * @param {string} [params.webhookSecret]
 */
export async function submitTranslatorJob({
  inputUri,
  outputUri,
  sourceLanguage,
  targetLanguage,
  includeGlobs = ["**/*.txt"],
  referenceId,
  webhookUrl,
  webhookSecret,
} = {}) {
  if (!sourceLanguage) {
    throw new Error("submitTranslatorJob requires { sourceLanguage }");
  }
  if (!targetLanguage) {
    throw new Error("submitTranslatorJob requires { targetLanguage }");
  }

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
      source_language: sourceLanguage,
      target_languages: [targetLanguage],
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
    throw new Error(
      `Translator Batch submit error ${response.status}: ${errorBody}`
    );
  }

  return response.json();
}

// ────────────────────────────────────────────────────────────
// Status
// ────────────────────────────────────────────────────────────

export async function checkTranslatorStatus(jobId) {
  const token = generateJwt();

  const response = await fetch(`${BASE_URL}/jobs/${jobId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `Translator status error ${response.status}: ${errorBody}`
    );
  }

  return response.json();
}

// ────────────────────────────────────────────────────────────
// File listing
// ────────────────────────────────────────────────────────────

export async function listTranslatorFiles(jobId, pageSize = 200) {
  const token = generateJwt();
  const allFiles = [];
  let nextPageToken = null;

  do {
    const url = new URL(`${BASE_URL}/jobs/${jobId}/files`);
    url.searchParams.set("page_size", String(pageSize));
    if (nextPageToken) {
      url.searchParams.set("next_page_token", nextPageToken);
    }

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(
        `Translator list files error ${response.status}: ${errorBody}`
      );
    }

    const data = await response.json();
    allFiles.push(...(data.files ?? []));
    nextPageToken = data.next_page_token || null;
  } while (nextPageToken);

  return allFiles;
}

// ────────────────────────────────────────────────────────────
// Polling helper
// ────────────────────────────────────────────────────────────

export async function pollTranslatorUntilComplete(jobId, options = {}) {
  const {
    intervalMs = 10_000,
    timeoutMs = 600_000,
    onProgress,
  } = options;

  const terminalStates = new Set([
    "SUCCEEDED",
    "PARTIAL",
    "FAILED",
    "CANCELED",
  ]);

  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const status = await checkTranslatorStatus(jobId);
    const { state, summary = {} } = status;

    if (onProgress) {
      onProgress(status);
    } else {
      console.log(
        `  [${state}]` +
          ` total=${summary.total_files ?? "?"}` +
          ` succeeded=${summary.succeeded ?? 0}` +
          ` processing=${summary.processing ?? 0}` +
          ` failed=${summary.failed ?? 0}`
      );
    }

    if (terminalStates.has(state)) {
      return status;
    }

    await sleep(intervalMs);
  }

  throw new Error(
    `Translator job ${jobId} did not complete within ${timeoutMs}ms`
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

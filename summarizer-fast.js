/**
 * summarizer-fast.js — Summarizer Fast API (synchronous summarization)
 *
 * Sends inline text in a JSON body and returns a generated summary.
 * Supports four task modes:
 *   - "full_summary": recap + summary + action items (default)
 *   - "recap":        high-level recap only
 *   - "summary":      section-by-section summary only
 *   - "action_items": extracted action items only
 */

import { generateJwt } from "./auth.js";

const SUMMARIZER_FAST_URL =
  "https://api.zoom.us/v2/aiservices/summarizer/summarize";

/**
 * Summarize a single text payload via the Fast Summarizer API.
 *
 * @param {object} params
 * @param {string} params.text                     - Transcript / dialogue text
 * @param {string} [params.language="en-US"]       - Output language ISO locale
 * @param {string} [params.task="full_summary"]    - "full_summary" | "recap" | "summary" | "action_items"
 * @param {string} [params.summaryType="CONVERSATION"]
 * @param {string} [params.outputFormat="text"]
 * @returns {Promise<{
 *   status: number,
 *   contentType: string,
 *   elapsedMs: number,
 *   data: object | string
 * }>}
 */
export async function summarizeFast({
  text,
  language = "en-US",
  task = "full_summary",
  summaryType = "CONVERSATION",
  outputFormat = "text",
} = {}) {
  if (!text) {
    throw new Error("summarizeFast requires { text }");
  }

  const token = generateJwt();

  const body = {
    input: { text },
    config: {
      summary_type: summaryType,
      task,
      language,
      output_format: outputFormat,
    },
  };

  const start = Date.now();
  const response = await fetch(SUMMARIZER_FAST_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const elapsedMs = Date.now() - start;

  const contentType = response.headers.get("content-type") ?? "";
  const rawText = await response.text();

  if (!response.ok) {
    throw new Error(
      `Summarizer Fast API error ${response.status}: ${rawText.slice(0, 500)}`
    );
  }

  const data = contentType.includes("application/json")
    ? JSON.parse(rawText)
    : rawText;

  return { status: response.status, contentType, elapsedMs, data };
}

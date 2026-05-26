/**
 * scribe-fast.js — Scribe Fast API (URL-mode, synchronous)
 *
 * Sends a remote file URL in a JSON body. Multipart upload is also supported
 * by the API but this client uses URL mode for stability.
 * Returns parsed response data; the caller handles display.
 */

import { generateJwt } from "./auth.js";

const SCRIBE_FAST_URL = "https://api.zoom.us/v2/aiservices/scribe/transcribe";

/**
 * Transcribe a single audio/video file by URL.
 *
 * @param {object} params
 * @param {string} params.url                     - HTTPS URL of the audio/video file
 * @param {string} [params.language="ja-JP"]
 * @param {boolean} [params.timestamps=true]
 * @param {boolean} [params.wordTimeOffsets=false]
 * @param {boolean} [params.channelSeparation=false]
 * @param {boolean} [params.diarization=true]
 * @param {boolean} [params.profanityFilter=false]
 * @param {string}  [params.outputFormat="vtt"]  - "json" or "vtt"
 */
export async function scribeFast({
  url,
  language = "ja-JP",
  timestamps = true,
  wordTimeOffsets = false,
  channelSeparation = false,
  diarization = true,
  profanityFilter = false,
  outputFormat = "vtt",
} = {}) {
  if (!url) {
    throw new Error("scribeFast requires { url } in URL mode");
  }

  const token = generateJwt();

  const body = {
    config: {
      language,
      timestamps,
      word_time_offsets: wordTimeOffsets,
      channel_separation: channelSeparation,
      diarization,
      profanity_filter: profanityFilter,
      output_format: outputFormat,
    },
    file: url,
  };

  const start = Date.now();
  const response = await fetch(SCRIBE_FAST_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const elapsedMs = Date.now() - start;

  const contentType = response.headers.get("content-type") ?? "";
  const text = await response.text();

  if (!response.ok) {
    throw new Error(`Scribe Fast API error ${response.status}: ${text.slice(0, 500)}`);
  }

  const data = contentType.includes("application/json")
    ? JSON.parse(text)
    : text;

  return { status: response.status, contentType, elapsedMs, data };
}

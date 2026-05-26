/**
 * translator-fast.js — Translator Fast API (synchronous text translation)
 *
 * Sends inline text in a JSON body and returns translated text.
 * The reference lists plain text examples, but a JSON-stringified payload
 * (e.g., a Scribe transcript JSON) can also be sent in the `text` field.
 */

import { generateJwt } from "./auth.js";

const TRANSLATOR_FAST_URL =
  "https://api.zoom.us/v2/aiservices/translator/translate";

/**
 * Translate a single text payload via the Fast Translator API.
 *
 * @param {object} params
 * @param {string} params.text                       - Text to translate (UTF-8)
 * @param {string} params.sourceLanguage             - ISO locale (e.g., "ja-JP")
 * @param {string} params.targetLanguage             - ISO locale (e.g., "en-US")
 * @returns {Promise<{
 *   status: number,
 *   contentType: string,
 *   elapsedMs: number,
 *   data: object | string
 * }>}
 */
export async function translateFast({
  text,
  sourceLanguage,
  targetLanguage,
} = {}) {
  if (!text) {
    throw new Error("translateFast requires { text }");
  }
  if (!sourceLanguage) {
    throw new Error("translateFast requires { sourceLanguage }");
  }
  if (!targetLanguage) {
    throw new Error("translateFast requires { targetLanguage }");
  }

  const token = generateJwt();

  const body = {
    text,
    config: {
      source_language: sourceLanguage,
      target_languages: [targetLanguage],
    },
  };

  const start = Date.now();
  const response = await fetch(TRANSLATOR_FAST_URL, {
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
      `Translator Fast API error ${response.status}: ${rawText.slice(0, 500)}`
    );
  }

  const data = contentType.includes("application/json")
    ? JSON.parse(rawText)
    : rawText;

  return { status: response.status, contentType, elapsedMs, data };
}

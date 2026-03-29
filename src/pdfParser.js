'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// pdfParser — two-stage PDF screenplay parser.
//
// Stage 1 (extractTextFromPdf): pdf-parse pulls raw text from a PDF buffer.
//   Returns null when the PDF is likely scanned/image-only.
//
// Stage 2 (detectScenesWithClaude): Claude identifies scene headings and
//   action blocks from imperfect PDF text.
//
// parsePdf orchestrates both stages and maps results through createScene.
//
// No Electron deps. Portable to any Node.js environment.
// ─────────────────────────────────────────────────────────────────────────────

const { createScene } = require('./projectStore');

// ── Typed errors ──────────────────────────────────────────────────────────────

class ScannedPdfError extends Error {
  constructor() {
    super('PDF appears to be image-only (scanned). Text extraction returned insufficient text.');
    this.name = 'ScannedPdfError';
  }
}

class ClaudeParseError extends Error {
  constructor(rawResponse) {
    super('Claude response could not be parsed as JSON after retry.');
    this.name  = 'ClaudeParseError';
    this.rawResponse = rawResponse;
  }
}

// ── pdf-parse injection (test escape hatch) ───────────────────────────────────

let _pdfParseOverride = null;

/** Inject a mock in tests to avoid hitting the filesystem/native deps. */
function _setPdfParseForTest(mock) {
  _pdfParseOverride = mock;
}

function _getPdfParse() {
  // eslint-disable-next-line global-require
  return _pdfParseOverride || require('pdf-parse');
}

// ── Stage 1: PDF text extraction ──────────────────────────────────────────────

const SCANNED_CHARS_PER_PAGE = 100;

/**
 * Extracts text from a PDF buffer using pdf-parse.
 * Returns the raw text string, or null if the PDF is likely image-only
 * (heuristic: fewer than 100 characters of text per page on average).
 * @param {Buffer} pdfBuffer
 * @returns {Promise<string|null>}
 */
async function extractTextFromPdf(pdfBuffer) {
  const pdfParse = _getPdfParse();
  const result   = await pdfParse(pdfBuffer);

  const pageCount   = Math.max(1, result.numpages || 1);
  const charsPerPage = result.text.length / pageCount;

  if (charsPerPage < SCANNED_CHARS_PER_PAGE) return null;
  return result.text;
}

// ── Stage 2: Scene detection via Claude ───────────────────────────────────────

const CLAUDE_PROMPT_TEMPLATE =
`You are parsing a screenplay that was extracted from a PDF. The formatting may be imperfect.

Identify every scene in the text. For each scene return:
- heading: the full scene heading (e.g. "EXT. HARBOUR - DAWN")
- actionText: all action/description lines for that scene, joined as a single string

Return ONLY a valid JSON array. No preamble, no explanation, no markdown fences.
Example format: [{"heading":"EXT. HARBOUR - DAWN","actionText":"A container ship..."}]

SCREENPLAY TEXT:
{{TEXT}}`;

const RETRY_SUFFIX =
  '\nYour previous response was not valid JSON. Return ONLY the JSON array, nothing else.';

/** Strip markdown fences and attempt JSON.parse. Returns parsed value or null. */
function _tryParseJson(text) {
  const stripped = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();
  try {
    return JSON.parse(stripped);
  } catch (_) {
    return null;
  }
}

async function _callClaude(prompt, claudeApiKey) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type':      'application/json',
      'x-api-key':         claudeApiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model:      'claude-opus-4-5',
      max_tokens: 4000,
      messages:   [{ role: 'user', content: prompt }],
    }),
  });

  if (!res.ok) throw new Error(`Anthropic API error: ${res.status}`);
  const data = await res.json();
  return data.content[0].text;
}

/**
 * Calls the Claude API to identify scenes in extracted screenplay text.
 * Returns an array of { heading, actionText } objects.
 * Retries once on a JSON parse failure. Throws ClaudeParseError after that.
 * @param {string} rawText
 * @param {string} claudeApiKey
 * @returns {Promise<Array<{heading: string, actionText: string}>>}
 */
async function detectScenesWithClaude(rawText, claudeApiKey) {
  const basePrompt  = CLAUDE_PROMPT_TEMPLATE.replace('{{TEXT}}', rawText);

  const firstText   = await _callClaude(basePrompt, claudeApiKey);
  const firstParsed = _tryParseJson(firstText);
  if (firstParsed !== null) return firstParsed;

  const retryText   = await _callClaude(basePrompt + RETRY_SUFFIX, claudeApiKey);
  const retryParsed = _tryParseJson(retryText);
  if (retryParsed !== null) return retryParsed;

  throw new ClaudeParseError(retryText);
}

// ── Orchestrator ──────────────────────────────────────────────────────────────

/**
 * Full pipeline: extract text from PDF → detect scenes via Claude → scene array.
 *
 * Throws ScannedPdfError  when the PDF appears to be image-only.
 * Throws ClaudeParseError when Claude's response can't be parsed after retry.
 *
 * @param {Buffer} pdfBuffer
 * @param {string} claudeApiKey
 * @returns {Promise<object[]>} scene objects shaped by projectStore.createScene
 */
async function parsePdf(pdfBuffer, claudeApiKey) {
  const rawText = await extractTextFromPdf(pdfBuffer);
  if (rawText === null) throw new ScannedPdfError();

  const sceneData = await detectScenesWithClaude(rawText, claudeApiKey);

  const scenes = sceneData.map((item, index) => {
    const scene      = createScene(String(item.heading || ''), index);
    scene.actionText = String(item.actionText || '');
    scene.characters = [];
    return scene;
  });

  return {
    scenes,
    warnings: ['Scenes detected via AI — review headings before confirming'],
  };
}

// ─────────────────────────────────────────────────────────────────────────────

module.exports = {
  extractTextFromPdf,
  detectScenesWithClaude,
  parsePdf,
  ScannedPdfError,
  ClaudeParseError,
  // Test escape hatch — do not use in production code
  _setPdfParseForTest,
};

// Tests for src/pdfParser.js
// Run with: node --test test/pdfParser.test.js

'use strict';

const test   = require('node:test');
const assert = require('node:assert/strict');

const {
  extractTextFromPdf,
  detectScenesWithClaude,
  parsePdf,
  ScannedPdfError,
  ClaudeParseError,
  _setPdfParseForTest,
} = require('../src/pdfParser');

// ── Helpers ───────────────────────────────────────────────────────────────────

const FAKE_KEY = 'sk-test-key';

/** Returns a mock pdf-parse function that resolves with the given values. */
function makePdfParse({ text, numpages }) {
  return async (_buf) => ({ text, numpages });
}

/** Wraps a plain text response in the Anthropic messages API response shape. */
function makeClaudeResponse(text) {
  return {
    ok:   true,
    json: async () => ({ content: [{ type: 'text', text }] }),
  };
}

/** Sets globalThis.fetch to a spy that returns responses in order. */
function mockFetch(...responses) {
  let callIndex = 0;
  const spy = async () => responses[Math.min(callIndex++, responses.length - 1)];
  const prev = globalThis.fetch;
  globalThis.fetch = spy;
  return () => { globalThis.fetch = prev; };
}

// ─────────────────────────────────────────────────────────────────────────────
// extractTextFromPdf
// ─────────────────────────────────────────────────────────────────────────────

test('extractTextFromPdf — returns text when chars/page >= 100', async () => {
  const text = 'A'.repeat(500);
  _setPdfParseForTest(makePdfParse({ text, numpages: 4 }));          // 125 chars/page

  const result = await extractTextFromPdf(Buffer.from('fake'));
  assert.equal(result, text);
});

test('extractTextFromPdf — returns null when chars/page < 100 (scanned heuristic)', async () => {
  // 3 pages, 150 chars total → 50 chars/page
  _setPdfParseForTest(makePdfParse({ text: 'A'.repeat(150), numpages: 3 }));

  const result = await extractTextFromPdf(Buffer.from('fake'));
  assert.equal(result, null);
});

test('extractTextFromPdf — treats numpages=0 as 1 page (no divide-by-zero)', async () => {
  // 50 chars, 0 pages → treated as 1 page → 50 chars/page → scanned
  _setPdfParseForTest(makePdfParse({ text: 'A'.repeat(50), numpages: 0 }));

  const result = await extractTextFromPdf(Buffer.from('fake'));
  assert.equal(result, null);
});

test('extractTextFromPdf — exactly 100 chars/page is not scanned', async () => {
  _setPdfParseForTest(makePdfParse({ text: 'A'.repeat(200), numpages: 2 }));

  const result = await extractTextFromPdf(Buffer.from('fake'));
  assert.ok(typeof result === 'string', 'should return the text string');
});

// ─────────────────────────────────────────────────────────────────────────────
// detectScenesWithClaude
// ─────────────────────────────────────────────────────────────────────────────

test('detectScenesWithClaude — valid JSON response returns parsed array', async () => {
  const scenes = [
    { heading: 'EXT. HARBOUR - DAWN', actionText: 'A container ship emerges from the fog.' },
    { heading: 'INT. CARGO HOLD - CONTINUOUS', actionText: 'Crates groan against the hull.' },
  ];

  const restore = mockFetch(makeClaudeResponse(JSON.stringify(scenes)));
  try {
    const result = await detectScenesWithClaude('some screenplay text', FAKE_KEY);
    assert.deepEqual(result, scenes);
  } finally {
    restore();
  }
});

test('detectScenesWithClaude — strips markdown fences from Claude response', async () => {
  const scenes  = [{ heading: 'INT. ROOM - NIGHT', actionText: 'Dark.' }];
  const fenced  = '```json\n' + JSON.stringify(scenes) + '\n```';

  const restore = mockFetch(makeClaudeResponse(fenced));
  try {
    const result = await detectScenesWithClaude('text', FAKE_KEY);
    assert.deepEqual(result, scenes);
  } finally {
    restore();
  }
});

test('detectScenesWithClaude — invalid JSON on first call → retries → success', async () => {
  const scenes       = [{ heading: 'EXT. STREET - DAY', actionText: 'Busy.' }];
  const badResponse  = makeClaudeResponse('not valid json at all');
  const goodResponse = makeClaudeResponse(JSON.stringify(scenes));

  const restore = mockFetch(badResponse, goodResponse);
  try {
    const result = await detectScenesWithClaude('text', FAKE_KEY);
    assert.deepEqual(result, scenes);
  } finally {
    restore();
  }
});

test('detectScenesWithClaude — invalid JSON on both calls → throws ClaudeParseError', async () => {
  const badResponse = makeClaudeResponse('still not json');

  const restore = mockFetch(badResponse, badResponse);
  try {
    await assert.rejects(
      () => detectScenesWithClaude('text', FAKE_KEY),
      (err) => {
        assert.ok(err instanceof ClaudeParseError, 'should be ClaudeParseError');
        assert.equal(err.name, 'ClaudeParseError');
        assert.ok(typeof err.rawResponse === 'string', 'should attach rawResponse');
        return true;
      },
    );
  } finally {
    restore();
  }
});

test('detectScenesWithClaude — retry prompt includes the correction suffix', async () => {
  const capturedBodies = [];
  const scenes         = [{ heading: 'EXT. PARK - DAY', actionText: 'Leaves fall.' }];

  const origFetch = globalThis.fetch;
  let callCount = 0;
  globalThis.fetch = async (_url, init) => {
    capturedBodies.push(JSON.parse(init.body));
    callCount++;
    if (callCount === 1) return makeClaudeResponse('not json');
    return makeClaudeResponse(JSON.stringify(scenes));
  };

  try {
    await detectScenesWithClaude('text', FAKE_KEY);
    const firstContent  = capturedBodies[0].messages[0].content;
    const retryContent  = capturedBodies[1].messages[0].content;
    assert.ok(!firstContent.includes('not valid JSON'), 'first call should not have retry suffix');
    assert.ok(retryContent.includes('not valid JSON'), 'retry call should include correction suffix');
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// parsePdf — full orchestration
// ─────────────────────────────────────────────────────────────────────────────

test('parsePdf — happy path returns shaped scene array', async () => {
  // Supply enough text to pass the scanned-PDF heuristic (≥100 chars/page).
  _setPdfParseForTest(makePdfParse({
    text:     'EXT. HARBOUR - DAWN\n\nA ship arrives.\n\n' + 'X'.repeat(200),
    numpages: 1,
  }));

  const claudeScenes = [
    { heading: 'EXT. HARBOUR - DAWN', actionText: 'A ship arrives.' },
  ];
  const restore = mockFetch(makeClaudeResponse(JSON.stringify(claudeScenes)));

  try {
    const { scenes, warnings } = await parsePdf(Buffer.from('fake'), FAKE_KEY);

    assert.equal(scenes.length, 1);

    const sc = scenes[0];
    assert.equal(sc.id,          'scene_001');
    assert.equal(sc.sceneNumber, '1');
    assert.equal(sc.heading,     'EXT. HARBOUR - DAWN');
    assert.equal(sc.intExt,      'EXT');
    assert.equal(sc.actionText,  'A ship arrives.');
    assert.deepEqual(sc.characters, []);
    assert.equal(sc.status,     'not_started');
    assert.ok('brief' in sc,    'brief field should exist');
    assert.ok(Array.isArray(warnings), 'warnings should be an array');
    assert.ok(warnings.length > 0,     'PDF parse should include AI review warning');
  } finally {
    restore();
  }
});

test('parsePdf — scanned PDF throws ScannedPdfError', async () => {
  _setPdfParseForTest(makePdfParse({ text: 'tiny', numpages: 2 })); // 2 chars/page

  await assert.rejects(
    () => parsePdf(Buffer.from('fake'), FAKE_KEY),
    (err) => {
      assert.ok(err instanceof ScannedPdfError);
      assert.equal(err.name, 'ScannedPdfError');
      return true;
    },
  );
});

test('parsePdf — multi-scene result has correct ids and actionText', async () => {
  _setPdfParseForTest(makePdfParse({
    text:     'A'.repeat(300),
    numpages: 1,
  }));

  const claudeScenes = [
    { heading: 'INT. CABIN - NIGHT',  actionText: 'Rain hammers the roof.' },
    { heading: 'EXT. FOREST - DAWN',  actionText: 'Mist hangs low.' },
  ];
  const restore = mockFetch(makeClaudeResponse(JSON.stringify(claudeScenes)));

  try {
    const { scenes } = await parsePdf(Buffer.from('fake'), FAKE_KEY);

    assert.equal(scenes.length, 2);
    assert.equal(scenes[0].id, 'scene_001');
    assert.equal(scenes[0].intExt, 'INT');
    assert.equal(scenes[0].actionText, 'Rain hammers the roof.');
    assert.deepEqual(scenes[0].characters, []);

    assert.equal(scenes[1].id, 'scene_002');
    assert.equal(scenes[1].intExt, 'EXT');
    assert.equal(scenes[1].actionText, 'Mist hangs low.');
    assert.deepEqual(scenes[1].characters, []);
  } finally {
    restore();
  }
});

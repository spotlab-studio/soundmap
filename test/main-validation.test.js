const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

function loadMainValidationApi() {
  const src = fs.readFileSync('src/main.js', 'utf8');
  const start = src.indexOf('const SESSION_ID_RE =');
  const end = src.indexOf('// ── Sessions directory');
  if (start === -1 || end === -1) throw new Error('Unable to locate validation helpers in main.js');
  return new Function(
    'Buffer',
    src.slice(start, end) + '\nreturn { normalizeSessionId, sanitizeFilename, clampNumber, normalizeExportAudioFiles };'
  )(Buffer);
}

test('normalizeSessionId only accepts safe ids', () => {
  const api = loadMainValidationApi();

  assert.equal(api.normalizeSessionId('session_123-abc'), 'session_123-abc');
  assert.equal(api.normalizeSessionId('../escape'), null);
  assert.equal(api.normalizeSessionId('bad/slash'), null);
});

test('sanitizeFilename removes unsafe filesystem characters', () => {
  const api = loadMainValidationApi();

  assert.equal(api.sanitizeFilename('Cue: 1/2*3?', 'fallback', '.pdf'), 'Cue_1_2_3.pdf');
  assert.equal(api.sanitizeFilename('', 'fallback', '.mp3'), 'fallback.mp3');
});

test('clampNumber enforces bounds and fallback', () => {
  const api = loadMainValidationApi();

  assert.equal(api.clampNumber('9', 0, 5, 1), 5);
  assert.equal(api.clampNumber('-2', 0, 5, 1), 0);
  assert.equal(api.clampNumber('nope', 0, 5, 1), 1);
});

test('normalizeExportAudioFiles filters invalid entries and sanitizes names', () => {
  const api = loadMainValidationApi();
  const validBuffer = Uint8Array.from([1, 2, 3]).buffer;

  const files = api.normalizeExportAudioFiles([
    { name: 'my:file?.mp3', buffer: validBuffer },
    { name: '', buffer: validBuffer },
    { name: 'missing-buffer.mp3' },
    null,
  ]);

  assert.equal(files.length, 2);
  assert.equal(files[0].name, 'my_file_.mp3');
  assert.equal(files[1].name, 'soundmap_audio');
  assert.ok(Buffer.isBuffer(files[0].buffer));
});

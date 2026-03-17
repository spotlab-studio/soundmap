const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

function loadTimecodeApi() {
  const src = fs.readFileSync('src/renderer.js', 'utf8');
  const start = src.indexOf('const FRAME_RATES =');
  const end = src.indexOf('// ─────────────────────────────────────────────────────────────────────────────\n// MULTI-SCENE');
  if (start === -1 || end === -1) throw new Error('Unable to locate timecode helpers in renderer.js');
  return new Function(
    src.slice(start, end) + '\nreturn { getFrameRate, parseFrameRange, framesToTimecode, timecodeToFrames };'
  )();
}

test('24fps range parses to exact one-second duration', () => {
  const api = loadTimecodeApi();
  const result = api.parseFrameRange('01:00:00:00-01:00:01:00', api.getFrameRate('24'));

  assert.equal(result.frames, 24);
  assert.equal(result.seconds, 1);
  assert.equal(result.durationTc, '00:00:01:00');
});

test('23.976 uses exact duration instead of rounded 24fps math', () => {
  const api = loadTimecodeApi();
  const result = api.parseFrameRange('01:00:00:00-01:00:01:00', api.getFrameRate('23.976'));

  assert.equal(result.frames, 24);
  assert.equal(result.durationTc, '00:00:01:00');
  assert.ok(Math.abs(result.seconds - (24 / (24000 / 1001))) < 1e-9);
});

test('29.97 drop-frame round-trips known valid labels', () => {
  const api = loadTimecodeApi();
  const rate = api.getFrameRate('29.97', true);

  assert.equal(api.framesToTimecode(17982, rate), '00:10:00;00');
  assert.equal(api.timecodeToFrames([1, 0, 0, 0], rate), 107892);
  assert.equal(api.framesToTimecode(107892, rate), '01:00:00;00');
});

test('29.97 drop-frame rejects invalid skipped labels', () => {
  const api = loadTimecodeApi();

  assert.equal(api.parseFrameRange('00:01:00;00-00:01:00;02', api.getFrameRate('29.97')), null);
  assert.equal(api.parseFrameRange('00:01:00;01-00:01:00;02', api.getFrameRate('29.97')), null);
});

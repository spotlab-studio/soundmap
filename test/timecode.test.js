const test   = require('node:test');
const assert = require('node:assert/strict');
const { framesToTimecode } = require('../src/timecode');

test('framesToTimecode — zero frames', () => {
  assert.equal(framesToTimecode(0, 24), '00:00:00:00');
});

test('framesToTimecode — exact whole seconds (24fps)', () => {
  // 24 frames * 60 seconds = 1 minute
  assert.equal(framesToTimecode(1440, 24), '00:01:00:00');
  // 24 * 3600 = 1 hour
  assert.equal(framesToTimecode(86400, 24), '01:00:00:00');
});

test('framesToTimecode — sub-second frame count', () => {
  // 12 frames at 24fps = 0.5s = 00:00:00:12
  assert.equal(framesToTimecode(12, 24), '00:00:00:12');
  // 1 frame at 25fps
  assert.equal(framesToTimecode(1, 25), '00:00:00:01');
});

test('framesToTimecode — hours rollover does not wrap', () => {
  // 100 hours at 24fps: 100 * 3600 * 24 = 8640000 frames
  assert.equal(framesToTimecode(8640000, 24), '100:00:00:00');
});

test('framesToTimecode — non-integer fps (23.976, rounded to 24 for frame math)', () => {
  // At 23.976fps, Math.round gives 24 — so 24 frames = one "second" in frame math
  assert.equal(framesToTimecode(24, 23.976), '00:00:01:00');
  assert.equal(framesToTimecode(0, 23.976), '00:00:00:00');
});

test('framesToTimecode — null frames returns placeholder', () => {
  assert.equal(framesToTimecode(null, 24), '--:--:--:--');
});

test('framesToTimecode — null fps returns placeholder', () => {
  assert.equal(framesToTimecode(100, null), '--:--:--:--');
});

test('framesToTimecode — empty string input returns placeholder', () => {
  assert.equal(framesToTimecode('', 24),  '--:--:--:--');
  assert.equal(framesToTimecode(100, ''), '--:--:--:--');
});

test('framesToTimecode — negative frames returns placeholder', () => {
  assert.equal(framesToTimecode(-1, 24), '--:--:--:--');
});

test('framesToTimecode — zero fps returns placeholder', () => {
  assert.equal(framesToTimecode(100, 0), '--:--:--:--');
});

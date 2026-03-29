// Tests for src/fountainParser.js
// Run with: node --test test/fountainParser.test.js

const test   = require('node:test');
const assert = require('node:assert/strict');

const { parseFountain } = require('../src/fountainParser');

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Convenience: parse and assert exactly N scenes returned. */
function parseN(text, n) {
  const { scenes } = parseFountain(text);
  assert.equal(scenes.length, n, `Expected ${n} scene(s), got ${scenes.length}`);
  return scenes;
}

// ─────────────────────────────────────────────────────────────────────────────
// Edge cases — empty / no headings
// ─────────────────────────────────────────────────────────────────────────────

test('empty string returns empty scenes array', () => {
  assert.deepEqual(parseFountain('').scenes, []);
});

test('null / undefined returns empty scenes array', () => {
  assert.deepEqual(parseFountain(null).scenes, []);
  assert.deepEqual(parseFountain(undefined).scenes, []);
});

test('input with no scene headings returns empty scenes array', () => {
  const text = `Some action text here.

More action text.

CUT TO:`;
  assert.deepEqual(parseFountain(text).scenes, []);
});

test('whitespace-only input returns empty scenes array', () => {
  assert.deepEqual(parseFountain('   \n\n  \n').scenes, []);
});

// ─────────────────────────────────────────────────────────────────────────────
// Single scene — heading only
// ─────────────────────────────────────────────────────────────────────────────

test('single scene heading only — correct shape', () => {
  const [sc] = parseN('EXT. HARBOUR - DAWN', 1);

  assert.equal(sc.heading,     'EXT. HARBOUR - DAWN');
  assert.equal(sc.intExt,      'EXT');
  assert.equal(sc.location,    'HARBOUR');
  assert.equal(sc.timeOfDay,   'DAWN');
  assert.equal(sc.sceneNumber, '1');
  assert.equal(sc.id,          'scene_001');
  assert.equal(sc.actionText,  '');
  assert.deepEqual(sc.characters, []);
  assert.equal(sc.status,      'not_started');
  assert.equal(sc.brief,       null);
  assert.equal(sc.completedAt, null);
});

test('INT heading sets intExt correctly', () => {
  const [sc] = parseN('INT. CABIN - NIGHT', 1);
  assert.equal(sc.intExt, 'INT');
  assert.equal(sc.location, 'CABIN');
  assert.equal(sc.timeOfDay, 'NIGHT');
});

test('EST heading maps intExt to EXT', () => {
  const [sc] = parseN('EST. CITY SKYLINE - DUSK', 1);
  assert.equal(sc.intExt, 'EXT');
  assert.equal(sc.location, 'CITY SKYLINE');
  assert.equal(sc.timeOfDay, 'DUSK');
});

test('forced heading (. prefix) has intExt null', () => {
  const [sc] = parseN('.SMASH CUT TO BLACK', 1);
  assert.equal(sc.intExt, null);
});

test('heading without time-of-day has empty timeOfDay', () => {
  const [sc] = parseN('INT. CABIN', 1);
  assert.equal(sc.location,  'CABIN');
  assert.equal(sc.timeOfDay, '');
});

// ─────────────────────────────────────────────────────────────────────────────
// Multiple scenes with action text
// ─────────────────────────────────────────────────────────────────────────────

test('multiple scenes — headings and action text', () => {
  const text = `EXT. HARBOUR - DAWN

Gulls wheel overhead. A trawler slips its moorings.

INT. CABIN - NIGHT

Flickering candlelight. Shadows shift on rough timber walls.`;

  const [s1, s2] = parseN(text, 2);

  assert.equal(s1.heading,  'EXT. HARBOUR - DAWN');
  assert.ok(s1.actionText.includes('Gulls wheel overhead'));

  assert.equal(s2.heading,  'INT. CABIN - NIGHT');
  assert.ok(s2.actionText.includes('Flickering candlelight'));
});

test('scenes are indexed correctly', () => {
  const text = `EXT. A - DAY

Action.

INT. B - NIGHT

Action.

EXT. C - DAWN

Action.`;

  const scenes = parseN(text, 3);
  assert.equal(scenes[0].id, 'scene_001');
  assert.equal(scenes[1].id, 'scene_002');
  assert.equal(scenes[2].id, 'scene_003');
  assert.equal(scenes[0].sceneNumber, '1');
  assert.equal(scenes[1].sceneNumber, '2');
  assert.equal(scenes[2].sceneNumber, '3');
});

test('action text from multiple blocks in one scene is joined', () => {
  const text = `INT. WAREHOUSE - NIGHT

Crates everywhere. Dust in the air.

A rat scurries across the floor.`;

  const [sc] = parseN(text, 1);
  assert.ok(sc.actionText.includes('Crates everywhere'));
  assert.ok(sc.actionText.includes('rat scurries'));
});

test('action text is trimmed', () => {
  const text = `INT. ROOM - DAY

Some action.`;
  const [sc] = parseN(text, 1);
  assert.equal(sc.actionText, sc.actionText.trim());
});

// ─────────────────────────────────────────────────────────────────────────────
// Explicit scene numbers (#N# syntax)
// ─────────────────────────────────────────────────────────────────────────────

test('explicit integer scene number is extracted', () => {
  const text = `EXT. HARBOUR - DAWN #1#

A ship arrives.`;
  const [sc] = parseN(text, 1);
  assert.equal(sc.sceneNumber, '1');
  assert.ok(!sc.heading.includes('#'), 'heading should not contain # markers');
});

test('explicit alphanumeric scene number (e.g. 3A)', () => {
  const text = `INT. CABIN - NIGHT #3A#

Someone waits.`;
  const [sc] = parseN(text, 1);
  assert.equal(sc.sceneNumber, '3A');
  assert.ok(!sc.heading.includes('#'));
});

test('explicit decimal scene number (e.g. 2.1)', () => {
  const text = `EXT. CLIFFS - DAY #2.1#

Waves crash.`;
  const [sc] = parseN(text, 1);
  assert.equal(sc.sceneNumber, '2.1');
});

test('without explicit number, sceneNumber is auto-incremented from index', () => {
  const text = `EXT. A - DAY

Action.

INT. B - NIGHT

Action.`;
  const [s1, s2] = parseN(text, 2);
  assert.equal(s1.sceneNumber, '1');
  assert.equal(s2.sceneNumber, '2');
});

test('mixed: explicit number on first scene, auto on second', () => {
  const text = `EXT. A - DAY #5#

Action.

INT. B - NIGHT

Action.`;
  const [s1, s2] = parseN(text, 2);
  assert.equal(s1.sceneNumber, '5');  // explicit
  assert.equal(s2.sceneNumber, '2');  // auto-incremented from index position
});

// ─────────────────────────────────────────────────────────────────────────────
// Character names
// ─────────────────────────────────────────────────────────────────────────────

test('character names in scene are collected', () => {
  const text = `INT. OFFICE - DAY

A tense meeting.

MAXWELL
I need those files.

SARAH
They're gone.`;

  const [sc] = parseN(text, 1);
  assert.ok(Array.isArray(sc.characters));
  assert.ok(sc.characters.includes('MAXWELL'));
  assert.ok(sc.characters.includes('SARAH'));
});

test('character names are deduplicated within a scene', () => {
  const text = `INT. OFFICE - DAY

MAXWELL
First line.

SARAH
Response.

MAXWELL
Second line.`;

  const [sc] = parseN(text, 1);
  const maxwellCount = sc.characters.filter(c => c === 'MAXWELL').length;
  assert.equal(maxwellCount, 1, 'MAXWELL should appear only once');
  assert.equal(sc.characters.length, 2);
});

test('characters do not leak between scenes', () => {
  const text = `INT. OFFICE - DAY

MAXWELL
Something.

EXT. STREET - DAY

SARAH
Something else.`;

  const [s1, s2] = parseN(text, 2);
  assert.ok(s1.characters.includes('MAXWELL'));
  assert.ok(!s1.characters.includes('SARAH'));
  assert.ok(s2.characters.includes('SARAH'));
  assert.ok(!s2.characters.includes('MAXWELL'));
});

test('scene with no dialogue has empty characters array', () => {
  const text = `EXT. BEACH - DAY

Waves crash. No one is here.`;
  const [sc] = parseN(text, 1);
  assert.deepEqual(sc.characters, []);
});

// ─────────────────────────────────────────────────────────────────────────────
// Page breaks → pageRange
// ─────────────────────────────────────────────────────────────────────────────

test('no page breaks — pageRange is empty string', () => {
  const text = `EXT. HARBOUR - DAWN

Action text.`;
  const [sc] = parseN(text, 1);
  assert.equal(sc.pageRange, '');
});

test('page break within script — pageRange is set', () => {
  const text = `EXT. HARBOUR - DAWN

Action on page 1.

===

INT. CABIN - NIGHT

Action on page 2.`;

  const [s1, s2] = parseN(text, 2);
  assert.equal(s1.pageRange, '1');
  assert.equal(s2.pageRange, '2');
});

test('scene spanning a page break gets range format "N-M"', () => {
  const text = `EXT. HARBOUR - DAWN

Action on page 1.

===

More action on page 2 but same scene.

INT. CABIN - NIGHT

Action on page 2.`;

  const [s1, s2] = parseN(text, 2);
  assert.equal(s1.pageRange, '1-2');
  assert.equal(s2.pageRange, '2');
});

// ─────────────────────────────────────────────────────────────────────────────
// Complete scene object shape
// ─────────────────────────────────────────────────────────────────────────────

test('scene object has all required projectStore fields plus characters', () => {
  const text = `EXT. BEACH - SUNSET

Waves crash.`;
  const [sc] = parseN(text, 1);

  // Fields from projectStore.createScene
  for (const field of [
    'id', 'sceneNumber', 'heading', 'intExt', 'location', 'timeOfDay',
    'actionText', 'pageRange', 'frameRange', 'status', 'soundscapeTags',
    'suggestedMood', 'dominantLayers', 'brief', 'notes', 'createdAt', 'completedAt',
  ]) {
    assert.ok(field in sc, `Missing field: ${field}`);
  }

  // fountainParser addition
  assert.ok('characters' in sc, 'Missing field: characters');
  assert.ok(Array.isArray(sc.characters));

  // frameRange shape
  assert.deepEqual(sc.frameRange, { start: null, end: null, fps: null });

  // Defaults
  assert.equal(sc.status,      'not_started');
  assert.equal(sc.brief,       null);
  assert.equal(sc.completedAt, null);
  assert.deepEqual(sc.soundscapeTags, []);
  assert.deepEqual(sc.dominantLayers, []);
});

// ─────────────────────────────────────────────────────────────────────────────
// Warnings
// ─────────────────────────────────────────────────────────────────────────────

test('return value has scenes and warnings properties', () => {
  const result = parseFountain('EXT. HARBOUR - DAWN\n\nAction.');
  assert.ok('scenes'   in result, 'Missing scenes property');
  assert.ok('warnings' in result, 'Missing warnings property');
  assert.ok(Array.isArray(result.scenes));
  assert.ok(Array.isArray(result.warnings));
});

test('no explicit scene numbers → warnings contains auto-numbered message', () => {
  const text = `EXT. HARBOUR - DAWN

A ship arrives.

INT. CABIN - NIGHT

Someone waits.`;
  const { scenes, warnings } = parseFountain(text);
  assert.equal(scenes.length, 2);
  assert.ok(
    warnings.some(w => w.includes('auto-numbered')),
    `Expected auto-numbered warning, got: ${JSON.stringify(warnings)}`
  );
});

test('explicit scene numbers → no auto-numbered warning', () => {
  const text = `EXT. HARBOUR - DAWN #1#

A ship arrives.

INT. CABIN - NIGHT #2#

Someone waits.`;
  const { scenes, warnings } = parseFountain(text);
  assert.equal(scenes.length, 2);
  assert.ok(
    !warnings.some(w => w.includes('auto-numbered')),
    'Should not warn about auto-numbering when numbers are explicit'
  );
});

test('empty script → no warnings', () => {
  const { warnings } = parseFountain('');
  assert.deepEqual(warnings, []);
});

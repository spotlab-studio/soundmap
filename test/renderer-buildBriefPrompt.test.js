const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');

function loadBuildBriefPrompt() {
  const src   = fs.readFileSync('src/renderer/analyze.js', 'utf8');
  const start = src.indexOf('// BEGIN_BUILD_BRIEF_PROMPT');
  const end   = src.indexOf('// END_BUILD_BRIEF_PROMPT');
  if (start === -1 || end === -1) throw new Error('Cannot locate buildBriefPrompt in src/renderer/analyze.js');
  const snippet = src.slice(start, end).replace(/\bexport\s+/g, '');
  return new Function(snippet + '\nreturn { buildBriefPrompt };')().buildBriefPrompt;
}

const buildBriefPrompt = loadBuildBriefPrompt();

// ── Fixtures ──────────────────────────────────────────────────────────────────

const FULL_SCENE = {
  heading:        'EXT. HARBOUR - DAWN',
  intExt:         'EXT',
  location:       'HARBOUR',
  timeOfDay:      'DAWN',
  actionText:     'Waves lap against the dock. A lone seagull cries.',
  soundscapeTags: ['waves', 'seagulls', 'wind'],
  suggestedMood:  'melancholic',
  dominantLayers: ['AMB', 'BG'],
  frameRange:     { start: 1000, end: 1480, fps: '24' },
  notes:          'Keep it sparse — director wants space',
  fps:            '24',
};

// ── Tests ─────────────────────────────────────────────────────────────────────

test('buildBriefPrompt — full scene includes all context sections', () => {
  const out = buildBriefPrompt(FULL_SCENE, 'user desc ignored when actionText present');

  assert.ok(out.includes('SCENE CONTEXT (from screenplay):'), 'missing header');
  assert.ok(out.includes('Heading: EXT. HARBOUR - DAWN'), 'missing heading');
  assert.ok(out.includes('Setting: EXT — HARBOUR'), 'missing setting');
  assert.ok(out.includes('Time of day: DAWN'), 'missing timeOfDay');
  assert.ok(out.includes('Script description:'), 'missing script description label');
  assert.ok(out.includes('Waves lap against the dock.'), 'missing actionText');
  assert.ok(out.includes('Suggested soundscape tags: waves, seagulls, wind'), 'missing soundscapeTags');
  assert.ok(out.includes('Suggested mood: melancholic'), 'missing suggestedMood');
  assert.ok(out.includes('Dominant layers: AMB, BG'), 'missing dominantLayers');
  assert.ok(out.includes('Frame range: 1000 — 1480 @ 24fps'), 'missing frameRange');
  assert.ok(out.includes('Editor notes: Keep it sparse'), 'missing notes');
});

test('buildBriefPrompt — null soundscapeTags omits enrichment section', () => {
  const sc  = { ...FULL_SCENE, soundscapeTags: null, suggestedMood: 'peaceful', dominantLayers: ['AMB'] };
  const out = buildBriefPrompt(sc, '');

  assert.ok(!out.includes('Suggested soundscape tags'), 'soundscapeTags should be absent');
  assert.ok(!out.includes('Suggested mood'),            'suggestedMood should be absent');
  assert.ok(!out.includes('Dominant layers'),           'dominantLayers should be absent');
});

test('buildBriefPrompt — empty soundscapeTags array omits enrichment section', () => {
  const sc  = { ...FULL_SCENE, soundscapeTags: [], suggestedMood: 'peaceful', dominantLayers: ['AMB'] };
  const out = buildBriefPrompt(sc, '');

  assert.ok(!out.includes('Suggested soundscape tags'), 'soundscapeTags should be absent');
  assert.ok(!out.includes('Suggested mood'),            'suggestedMood should be absent');
  assert.ok(!out.includes('Dominant layers'),           'dominantLayers should be absent');
});

test('buildBriefPrompt — null frameRange omits frame range line', () => {
  const sc  = { ...FULL_SCENE, frameRange: { start: null, end: null, fps: null } };
  const out = buildBriefPrompt(sc, '');

  assert.ok(!out.includes('Frame range:'), 'frameRange should be absent');
});

test('buildBriefPrompt — missing frameRange object omits frame range line', () => {
  const { frameRange: _, ...sc } = FULL_SCENE;
  const out = buildBriefPrompt(sc, '');

  assert.ok(!out.includes('Frame range:'), 'frameRange should be absent');
});

test('buildBriefPrompt — empty notes omits editor notes line', () => {
  const sc  = { ...FULL_SCENE, notes: '' };
  const out = buildBriefPrompt(sc, '');

  assert.ok(!out.includes('Editor notes:'), 'notes should be absent');
});

test('buildBriefPrompt — null notes omits editor notes line', () => {
  const sc  = { ...FULL_SCENE, notes: null };
  const out = buildBriefPrompt(sc, '');

  assert.ok(!out.includes('Editor notes:'), 'notes should be absent');
});

test('buildBriefPrompt — null scene returns userDesc unchanged (v0.2.0 fallback)', () => {
  const userDesc = 'A quiet street at night. Rain on cobblestones.';
  const out = buildBriefPrompt(null, userDesc);

  assert.equal(out, userDesc, 'freeform output must be exactly userDesc');
  assert.ok(!out.includes('SCENE CONTEXT'), 'no scene context header in freeform mode');
});

test('buildBriefPrompt — scene without heading returns userDesc unchanged (v0.2.0 fallback)', () => {
  const userDesc = 'Rain on cobblestones.';
  const out = buildBriefPrompt({ heading: '', actionText: 'something' }, userDesc);

  assert.equal(out, userDesc);
});

test('buildBriefPrompt — undefined scene returns empty string (v0.2.0 fallback)', () => {
  const out = buildBriefPrompt(undefined, '');
  assert.equal(out, '');
});

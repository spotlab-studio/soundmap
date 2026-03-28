// Project round-trip integration tests for the v0.3.0 .soundmap format.
// Tests run in Node without any Electron APIs. They exercise the data
// transformation logic (buildProjectPayload equivalent) directly and verify
// that JSON serialisation + deserialisation preserves every field.

const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const os     = require('node:os');
const path   = require('node:path');

// ── Helpers mirroring src/renderer.js logic ──────────────────────────────────

/**
 * Mirrors buildProjectPayload's per-scene transformation:
 * strips transient runtime fields (layerData, desc) before serialising.
 */
function serializeScene(sc) {
  const { layerData, desc, ...rest } = sc; // eslint-disable-line no-unused-vars
  return rest;
}

function buildProjectPayload(projectData, scenes) {
  return {
    ...projectData,
    version: '0.3.0',
    lastModified: new Date().toISOString(),
    scenes: scenes.map(serializeScene),
  };
}

/** Write a project to a temp file and read it back, exactly as main.js does. */
function saveAndReload(payload) {
  const tmpFile = path.join(os.tmpdir(), `sm-test-${Date.now()}.soundmap`);
  fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), 'utf8');
  try {
    return JSON.parse(fs.readFileSync(tmpFile, 'utf8'));
  } finally {
    try { fs.unlinkSync(tmpFile); } catch (_) {}
  }
}

/**
 * Mirrors the backward-compat read logic added to renderer.js:
 * loadScriptSceneIntoWorkspace uses actionText ?? desc for the textarea.
 */
function getSceneDescription(sc) {
  if (sc.actionText !== undefined) {
    return sc.actionText
      ? `${sc.heading}\n\n${sc.actionText}`
      : sc.heading || '';
  }
  return sc.desc || sc.heading || '';
}

// ── Sample data ───────────────────────────────────────────────────────────────

function makeScene(overrides = {}) {
  return {
    id:            'scene_001',
    sceneNumber:   '1',
    heading:       'EXT. HARBOUR - DAWN',
    intExt:        'EXT',
    location:      'HARBOUR',
    timeOfDay:     'DAWN',
    actionText:    'Gulls wheel overhead. A trawler slips its moorings.',
    pageRange:     '1-3',
    status:        'not_started',
    soundscapeTags: ['maritime', 'ambient', 'morning'],
    suggestedMood:  'peaceful',
    dominantLayers: ['BG', 'AMB'],
    brief:         null,
    notes:         'Focus on low-frequency harbour hum',
    createdAt:     null,
    completedAt:   null,
    frameRange:    { start: null, end: null, fps: 23.976 },
    range:         '001-100',
    fps:           '23.976',
    style:         '',
    layerData:     {},          // transient — should be stripped on save
    ...overrides,
  };
}

function makeProjectData() {
  return {
    projectName:  'Test Project',
    createdAt:    '2026-01-01T00:00:00.000Z',
    scriptSource: 'harbour.fountain',
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

test('full project round-trip: all canonical fields survive save/load', () => {
  const projectData = makeProjectData();
  const scene = makeScene({
    status:        'in_progress',
    range:         '100-200',
    fps:           '24',
    notes:         'Keep it minimal',
    soundscapeTags: ['harbour', 'seafog'],
    suggestedMood:  'melancholic',
  });

  const payload  = buildProjectPayload(projectData, [scene]);
  const reloaded = saveAndReload(payload);

  // Project metadata
  assert.equal(reloaded.version, '0.3.0');
  assert.equal(reloaded.projectName, 'Test Project');
  assert.ok(reloaded.lastModified, 'lastModified should be set');

  // Scene canonical fields
  const sc = reloaded.scenes[0];
  assert.equal(sc.heading,        'EXT. HARBOUR - DAWN');
  assert.equal(sc.actionText,     'Gulls wheel overhead. A trawler slips its moorings.');
  assert.equal(sc.status,         'in_progress');
  assert.equal(sc.range,          '100-200');
  assert.equal(sc.fps,            '24');
  assert.equal(sc.notes,          'Keep it minimal');
  assert.deepEqual(sc.soundscapeTags, ['harbour', 'seafog']);
  assert.equal(sc.suggestedMood,  'melancholic');
  assert.deepEqual(sc.dominantLayers, ['BG', 'AMB']);
});

test('layerData is stripped from saved project files', () => {
  const scene = makeScene({
    layerData: {
      0: { el: { status: 'ready', audioUrl: 'blob:fake', blob: {} } },
    },
  });

  const payload  = buildProjectPayload(makeProjectData(), [scene]);
  const reloaded = saveAndReload(payload);

  assert.equal(reloaded.scenes[0].layerData, undefined,
    'layerData should not be present in saved file');
});

test('desc is stripped from saved project files (no legacy field leakage)', () => {
  const scene = makeScene({ desc: 'EXT. HARBOUR - DAWN\n\nSome action text' });

  const payload  = buildProjectPayload(makeProjectData(), [scene]);
  const reloaded = saveAndReload(payload);

  assert.equal(reloaded.scenes[0].desc, undefined,
    'desc should not be present in newly saved file');
  assert.equal(reloaded.scenes[0].actionText,
    'Gulls wheel overhead. A trawler slips its moorings.',
    'actionText (canonical) should survive intact');
});

test('legacy file with desc-only loads correctly via backward-compat fallback', () => {
  // A .soundmap written before fix #1: has desc but no actionText field.
  const legacyScene = {
    id:          'scene_001',
    sceneNumber: '1',
    heading:     'INT. CABIN - NIGHT',
    intExt:      'INT',
    location:    'CABIN',
    timeOfDay:   'NIGHT',
    // No actionText field (legacy)
    desc:        'INT. CABIN - NIGHT\n\nFlickering candle. Shadows shift on rough timber walls.',
    status:      'not_started',
    range:       '',
    fps:         '24',
    notes:       '',
    soundscapeTags: [],
    suggestedMood:  '',
    dominantLayers: [],
    brief:       null,
  };

  // Simulate loading: the file is read as JSON, no transformation is applied
  const reloaded = JSON.parse(JSON.stringify(legacyScene));

  // getSceneDescription must fall back to desc when actionText is absent
  const display = getSceneDescription(reloaded);
  assert.equal(display,
    'INT. CABIN - NIGHT\n\nFlickering candle. Shadows shift on rough timber walls.',
    'legacy desc should be used verbatim when actionText is absent');

  // A new file (actionText present but empty) should show just the heading
  const emptyActionScene = { ...reloaded, actionText: '' };
  assert.equal(getSceneDescription(emptyActionScene), 'INT. CABIN - NIGHT');

  // A new file with actionText should construct heading + body
  const newScene = { ...reloaded, actionText: 'Candle flickers.' };
  assert.equal(getSceneDescription(newScene), 'INT. CABIN - NIGHT\n\nCandle flickers.');
});

test('enrichment state (soundscapeTags, status: complete) persists through round-trip', () => {
  const scene = makeScene({
    status:        'complete',
    completedAt:   '2026-03-01T12:00:00.000Z',
    soundscapeTags: ['maritime', 'industrial', 'foghorn'],
    suggestedMood:  'brooding',
    dominantLayers: ['BG', 'SFX'],
  });

  const payload  = buildProjectPayload(makeProjectData(), [scene]);
  const reloaded = saveAndReload(payload);
  const sc       = reloaded.scenes[0];

  assert.equal(sc.status,        'complete');
  assert.equal(sc.completedAt,   '2026-03-01T12:00:00.000Z');
  assert.deepEqual(sc.soundscapeTags, ['maritime', 'industrial', 'foghorn']);
  assert.equal(sc.suggestedMood, 'brooding');
  assert.deepEqual(sc.dominantLayers, ['BG', 'SFX']);
});

test('result (brief) field is present and correctly shaped after round-trip', () => {
  const brief = {
    scene_summary:  'A dawn harbour alive with natural texture.',
    emotional_tone: 'peaceful expectation',
    layers: [
      {
        category:          'AMB',
        label:             'Harbour ambience',
        description:       'Low-level estuary sound bed with distant seabird calls.',
        timing:            'throughout',
        elevenlabs_prompt: 'harbour dawn ambient seagulls water lapping 20 seconds gentle',
        sfxscout_query:    'harbour morning ambient',
        priority:          'essential',
      },
    ],
    editorial_notes: 'Fade in over black.',
  };

  const scene = makeScene({ brief, status: 'complete' });

  const payload  = buildProjectPayload(makeProjectData(), [scene]);
  const reloaded = saveAndReload(payload);
  const sc       = reloaded.scenes[0];

  assert.ok(sc.brief, 'brief should survive round-trip');
  assert.equal(sc.brief.scene_summary,  'A dawn harbour alive with natural texture.');
  assert.equal(sc.brief.emotional_tone, 'peaceful expectation');
  assert.equal(sc.brief.layers.length,  1);
  assert.equal(sc.brief.layers[0].category, 'AMB');
  assert.equal(sc.brief.layers[0].priority, 'essential');
  assert.equal(sc.brief.editorial_notes, 'Fade in over black.');
});

test('multiple scenes with mixed states all survive round-trip', () => {
  const scenes = [
    makeScene({ id: 'scene_001', sceneNumber: '1', status: 'complete', soundscapeTags: ['maritime'] }),
    makeScene({ id: 'scene_002', sceneNumber: '2', heading: 'INT. CABIN - NIGHT', status: 'in_progress' }),
    makeScene({ id: 'scene_003', sceneNumber: '3', heading: 'EXT. CLIFFS - DAY',  status: 'not_started' }),
  ];

  const payload  = buildProjectPayload(makeProjectData(), scenes);
  const reloaded = saveAndReload(payload);

  assert.equal(reloaded.scenes.length, 3);
  assert.equal(reloaded.scenes[0].status, 'complete');
  assert.deepEqual(reloaded.scenes[0].soundscapeTags, ['maritime']);
  assert.equal(reloaded.scenes[1].heading, 'INT. CABIN - NIGHT');
  assert.equal(reloaded.scenes[1].status, 'in_progress');
  assert.equal(reloaded.scenes[2].status, 'not_started');
});

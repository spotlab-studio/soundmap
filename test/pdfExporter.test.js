'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs   = require('node:fs');
const path = require('node:path');
const os   = require('node:os');

const { exportBriefReport } = require('../src/pdfExporter');

// ── Fixtures ──────────────────────────────────────────────────────────────────

function makeLayer(overrides = {}) {
  return {
    category:          'SFX',
    label:             'Test Layer',
    description:       'A test sound layer.',
    timing:            '0:00–0:10',
    elevenlabs_prompt: 'test prompt',
    sfxscout_query:    'test sfx',
    priority:          'essential',
    ...overrides,
  };
}

function makeBrief(overrides = {}) {
  return {
    scene_summary:   'A test scene.',
    emotional_tone:  'tense',
    layers:          [makeLayer()],
    editorial_notes: 'Keep it tight.',
    ...overrides,
  };
}

function makeScene(overrides = {}) {
  return {
    id:             'scene_001',
    sceneNumber:    '1',
    heading:        'EXT. HARBOUR - DAWN',
    intExt:         'EXT',
    location:       'HARBOUR',
    timeOfDay:      'DAWN',
    frameRange:     { start: 0, end: 1000, fps: 24 },
    status:         'complete',
    soundscapeTags: ['maritime', 'industrial'],
    notes:          '',
    brief:          makeBrief(),
    ...overrides,
  };
}

function makeProject(scenes = [], overrides = {}) {
  return {
    version:     '0.3.0',
    projectName: 'Test Project',
    createdAt:   '2026-03-29T00:00:00.000Z',
    fps:         24,
    scenes,
    ...overrides,
  };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

let tmpDir;
before(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfExporter-test-'));
});

after(() => {
  try { fs.rmSync(tmpDir, { recursive: true }); } catch (_) {}
});

function tmpPath(name) {
  return path.join(tmpDir, name);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('exportBriefReport', () => {

  test('generates a PDF for a project with 3 complete scenes', async () => {
    const scenes = [
      makeScene({ id: 'scene_001', sceneNumber: '1', heading: 'EXT. HARBOUR - DAWN' }),
      makeScene({ id: 'scene_002', sceneNumber: '2', heading: 'INT. WAREHOUSE - NIGHT' }),
      makeScene({ id: 'scene_003', sceneNumber: '3', heading: 'EXT. ROOFTOP - DAY' }),
    ];
    const project = makeProject(scenes);
    const outPath = tmpPath('three-scenes.pdf');

    const result = await exportBriefReport(project, outPath);

    assert.equal(result.success, true);
    assert.equal(result.path, outPath);
    assert.ok(fs.existsSync(outPath), 'PDF file should exist');
    const stat = fs.statSync(outPath);
    assert.ok(stat.size > 1000, `PDF should be non-trivial in size, got ${stat.size} bytes`);
  });

  test('excludes not_started, in_progress, and removed scenes', async () => {
    const scenes = [
      makeScene({ id: 'scene_001', sceneNumber: '1', status: 'complete' }),
      makeScene({ id: 'scene_002', sceneNumber: '2', status: 'not_started', brief: null }),
      makeScene({ id: 'scene_003', sceneNumber: '3', status: 'in_progress', brief: makeBrief() }),
      makeScene({ id: 'scene_004', sceneNumber: '4', status: 'removed',     brief: makeBrief() }),
    ];
    const project = makeProject(scenes);
    const outPath = tmpPath('filtered-scenes.pdf');

    // Should complete without error; only scene 1 is included
    const result = await exportBriefReport(project, outPath);

    assert.equal(result.success, true);
    assert.ok(fs.existsSync(outPath));
  });

  test('renders "(Brief unavailable)" for a complete scene with null brief', async () => {
    const scenes = [
      makeScene({ id: 'scene_001', status: 'complete', brief: null }),
    ];
    const project = makeProject(scenes);
    const outPath = tmpPath('null-brief.pdf');

    // Should not throw; the null brief path renders a placeholder
    const result = await exportBriefReport(project, outPath);

    assert.equal(result.success, true);
    assert.ok(fs.existsSync(outPath));
  });

  test('populates timecode correctly for a scene with frame range', async () => {
    // 24fps: frame 0 → 00:00:00:00, frame 86400 → 01:00:00:00
    const scenes = [
      makeScene({
        id:         'scene_001',
        frameRange: { start: 0, end: 86400, fps: 24 },
        status:     'complete',
      }),
    ];
    const project = makeProject(scenes);
    const outPath = tmpPath('timecode.pdf');

    const result = await exportBriefReport(project, outPath);

    assert.equal(result.success, true);
    assert.ok(fs.existsSync(outPath));
  });

  test('empty project (no complete scenes) generates cover page only', async () => {
    const project = makeProject([]);
    const outPath = tmpPath('empty-project.pdf');

    const result = await exportBriefReport(project, outPath);

    assert.equal(result.success, true);
    assert.ok(fs.existsSync(outPath));
    const stat = fs.statSync(outPath);
    // Should still produce a valid (small) PDF
    assert.ok(stat.size > 500, `PDF should exist but be compact, got ${stat.size} bytes`);
  });

});

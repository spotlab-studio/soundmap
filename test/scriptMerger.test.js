'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { mergeScenes, POSITION_FALLBACK_THRESHOLD, normalizeHeading, headingEditDistance, FUZZY_HEADING_THRESHOLD } = require('../src/scriptMerger');

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeScene(overrides) {
  return {
    id:             overrides.id          || `scene_${String(overrides.sceneNumber || '001').padStart(3, '0')}`,
    sceneNumber:    String(overrides.sceneNumber || '1'),
    heading:        overrides.heading     || 'INT. ROOM - DAY',
    intExt:         overrides.intExt      || 'INT',
    location:       overrides.location    || 'ROOM',
    timeOfDay:      overrides.timeOfDay   || 'DAY',
    actionText:     overrides.actionText  || '',
    pageRange:      overrides.pageRange   || '',
    frameRange:     overrides.frameRange  || { start: null, end: null, fps: null },
    status:         overrides.status      || 'not_started',
    soundscapeTags: overrides.soundscapeTags || [],
    suggestedMood:  overrides.suggestedMood  || '',
    dominantLayers: overrides.dominantLayers || [],
    brief:          overrides.brief       ?? null,
    notes:          overrides.notes       || '',
    createdAt:      overrides.createdAt   || new Date().toISOString(),
    completedAt:    overrides.completedAt ?? null,
    // Pass through any extra fields (e.g. removedAt) that aren't in the base shape.
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('mergeScenes — exact heading match', () => {
  test('preserves brief and status for matched scenes', () => {
    const existing = [
      makeScene({ id: 'sc_001', sceneNumber: '1', heading: 'EXT. HARBOUR - DAWN', brief: { layers: ['BG wind'] }, status: 'complete', completedAt: '2025-01-01T00:00:00.000Z', notes: 'check levels' }),
      makeScene({ id: 'sc_002', sceneNumber: '2', heading: 'INT. CABIN - NIGHT' }),
    ];
    const incoming = [
      makeScene({ id: 'new_001', sceneNumber: '1', heading: 'EXT. HARBOUR - DAWN', actionText: 'REVISED action' }),
      makeScene({ id: 'new_002', sceneNumber: '2', heading: 'INT. CABIN - NIGHT' }),
    ];

    const result = mergeScenes(existing, incoming);

    // IDs and editor work preserved
    assert.equal(result.scenes[0].id, 'sc_001');
    assert.deepEqual(result.scenes[0].brief, { layers: ['BG wind'] });
    assert.equal(result.scenes[0].status, 'complete');
    assert.equal(result.scenes[0].completedAt, '2025-01-01T00:00:00.000Z');
    assert.equal(result.scenes[0].notes, 'check levels');

    // Incoming content replaces existing content
    assert.equal(result.scenes[0].actionText, 'REVISED action');

    // Both scenes in preserved, none in updated, none in added, none in removed
    assert.ok(result.preserved.includes('sc_001'));
    assert.ok(result.preserved.includes('sc_002'));
    assert.equal(result.updated.length, 0);
    assert.equal(result.added.length, 0);
    assert.equal(result.removed.length, 0);
  });

  test('frameRange is preserved from existing', () => {
    const existing = [
      makeScene({ id: 'sc_001', heading: 'EXT. PARK - DAY', frameRange: { start: 100, end: 500, fps: 23.976 } }),
    ];
    const incoming = [
      makeScene({ id: 'new_001', heading: 'EXT. PARK - DAY', frameRange: { start: null, end: null, fps: null } }),
    ];

    const result = mergeScenes(existing, incoming);
    assert.deepEqual(result.scenes[0].frameRange, { start: 100, end: 500, fps: 23.976 });
  });
});

describe('mergeScenes — scene number match with heading change', () => {
  test('populates updated list and carries over brief', () => {
    const existing = [
      makeScene({ id: 'sc_001', sceneNumber: '4', heading: 'INT. OLD OFFICE - DAY', brief: { layers: ['AMB'] }, status: 'in_progress' }),
    ];
    const incoming = [
      makeScene({ id: 'new_001', sceneNumber: '4', heading: 'INT. NEW OFFICE - DAY', actionText: 'New script content' }),
    ];

    const result = mergeScenes(existing, incoming);

    // Matched by scene number — heading is updated
    assert.equal(result.scenes[0].id, 'sc_001');
    assert.equal(result.scenes[0].heading, 'INT. NEW OFFICE - DAY');  // from incoming
    assert.deepEqual(result.scenes[0].brief, { layers: ['AMB'] });    // from existing
    assert.equal(result.scenes[0].status, 'in_progress');             // from existing

    assert.ok(result.updated.includes('sc_001'));
    assert.equal(result.preserved.length, 0);
    assert.equal(result.added.length, 0);
    assert.equal(result.removed.length, 0);
  });
});

describe('mergeScenes — new scene insertion', () => {
  test('new scene gets natural position in merged array and is in added', () => {
    const existing = [
      makeScene({ id: 'sc_001', sceneNumber: '1', heading: 'INT. KITCHEN - DAY' }),
      makeScene({ id: 'sc_002', sceneNumber: '2', heading: 'EXT. GARDEN - DAY' }),
    ];
    const incoming = [
      makeScene({ id: 'new_001', sceneNumber: '1', heading: 'INT. KITCHEN - DAY' }),
      makeScene({ id: 'new_003', sceneNumber: '1B', heading: 'INT. HALLWAY - DAY' }),   // new
      makeScene({ id: 'new_002', sceneNumber: '2', heading: 'EXT. GARDEN - DAY' }),
    ];

    const result = mergeScenes(existing, incoming);

    // Natural ordering from incoming is preserved
    assert.equal(result.scenes.length, 3);
    assert.equal(result.scenes[0].id, 'sc_001');
    assert.equal(result.scenes[1].id, 'new_003');  // new scene at its position
    assert.equal(result.scenes[2].id, 'sc_002');

    assert.ok(result.added.includes('new_003'));
    assert.equal(result.added.length, 1);
  });
});

describe('mergeScenes — removed scene handling', () => {
  test('unmatched existing scene gets status removed and is appended at end', () => {
    const existing = [
      makeScene({ id: 'sc_001', sceneNumber: '1', heading: 'INT. LIVING ROOM - DAY', brief: { layers: [] }, status: 'complete' }),
      makeScene({ id: 'sc_002', sceneNumber: '2', heading: 'EXT. STREET - NIGHT' }),  // cut from new script
    ];
    const incoming = [
      makeScene({ id: 'new_001', sceneNumber: '1', heading: 'INT. LIVING ROOM - DAY' }),
    ];

    const result = mergeScenes(existing, incoming);

    // Active scene at index 0, removed scene appended at end
    assert.equal(result.scenes.length, 2);
    assert.equal(result.scenes[0].id, 'sc_001');
    assert.equal(result.scenes[1].id, 'sc_002');
    assert.equal(result.scenes[1].status, 'removed');
    assert.ok(result.scenes[1].removedAt);

    assert.ok(result.removed.includes('sc_002'));
    assert.equal(result.removed.length, 1);
  });

  test('previously removed scene stays removed at end', () => {
    const existing = [
      makeScene({ id: 'sc_001', heading: 'INT. ROOM - DAY' }),
      makeScene({ id: 'sc_002', heading: 'EXT. YARD - NIGHT', status: 'removed', removedAt: '2025-01-01T00:00:00.000Z' }),
    ];
    const incoming = [
      makeScene({ id: 'new_001', heading: 'INT. ROOM - DAY' }),
    ];

    const result = mergeScenes(existing, incoming);

    // sc_002 was already removed — carried forward unchanged
    const removedScene = result.scenes.find(s => s.id === 'sc_002');
    assert.ok(removedScene);
    assert.equal(removedScene.status, 'removed');
    assert.equal(removedScene.removedAt, '2025-01-01T00:00:00.000Z'); // timestamp unchanged
    assert.ok(result.removed.includes('sc_002'));
  });
});

describe('mergeScenes — position fallback', () => {
  test('fires when unmatched fraction is below threshold', () => {
    // 10 incoming scenes, only 1 heading mismatch → 1/10 = 10% < 30%
    const headings = Array.from({ length: 10 }, (_, i) => `INT. ROOM ${i + 1} - DAY`);

    const existing = headings.map((h, i) =>
      makeScene({ id: `sc_${i + 1}`, sceneNumber: String(i + 1), heading: h, notes: `note ${i + 1}` })
    );

    // Incoming: scene 5 has a different heading and no matching scene number alias
    const incoming = headings.map((h, i) => {
      const heading = i === 4 ? 'INT. COMPLETELY DIFFERENT - DAY' : h;
      return makeScene({ id: `new_${i + 1}`, sceneNumber: String(i + 1), heading });
    });

    const result = mergeScenes(existing, incoming);

    // Scene at index 4 should be matched by position (since < 30% unmatched)
    const scene5 = result.scenes[4];
    assert.equal(scene5.id, 'sc_5');             // id from existing
    assert.equal(scene5.notes, 'note 5');        // notes from existing
    assert.ok(result.updated.includes('sc_5'));  // heading changed → updated

    // No scenes should be removed (all matched)
    assert.equal(result.removed.length, 0);
  });

  test('does NOT fire when unmatched fraction is at or above threshold', () => {
    // 10 incoming scenes, 5 completely new headings → 5/10 = 50% ≥ 30%
    // Position fallback should NOT apply — unmatched incoming become new, unmatched existing become removed.
    //
    // IMPORTANT: brand-new incoming scenes use scene numbers 101-105 so they
    // cannot be matched against existing scene numbers 6-10 via rule #2.
    const existingHeadings = Array.from({ length: 10 }, (_, i) => `INT. EXISTING ${i + 1} - DAY`);
    const existing = existingHeadings.map((h, i) =>
      makeScene({ id: `sc_${i + 1}`, sceneNumber: String(i + 1), heading: h })
    );

    const incoming10 = [
      // First 5: exact heading match → matched by heading
      ...Array.from({ length: 5 }, (_, i) =>
        makeScene({ id: `new_${i + 1}`, sceneNumber: String(i + 1), heading: `INT. EXISTING ${i + 1} - DAY` })
      ),
      // Last 5: brand-new headings + scene numbers that don't exist in existing (101-105)
      ...Array.from({ length: 5 }, (_, i) =>
        makeScene({ id: `new_${i + 101}`, sceneNumber: String(i + 101), heading: `INT. BRAND NEW ${i + 1} - DAY` })
      ),
    ];

    const result = mergeScenes(existing, incoming10);

    // First 5 matched by heading → preserved
    assert.equal(result.preserved.length, 5);
    // Last 5 incoming have no match → added
    assert.equal(result.added.length, 5);
    // Last 5 existing have no match → removed
    assert.equal(result.removed.length, 5);
    // No position-based updates
    assert.equal(result.updated.length, 0);
  });
});

describe('mergeScenes — brief never overwritten', () => {
  test('existing brief is always preserved over null incoming brief', () => {
    const existingBrief = { scene_summary: 'Quiet harbour', layers: [{ category: 'BG', label: 'sea' }] };
    const existing = [
      makeScene({ id: 'sc_001', heading: 'EXT. HARBOUR - DAWN', brief: existingBrief }),
    ];
    const incoming = [
      makeScene({ id: 'new_001', heading: 'EXT. HARBOUR - DAWN', brief: null }),
    ];

    const result = mergeScenes(existing, incoming);
    assert.deepEqual(result.scenes[0].brief, existingBrief);
  });

  test('existing brief is kept even when incoming has a different brief', () => {
    const existingBrief = { scene_summary: 'Original', layers: [] };
    const incomingBrief = { scene_summary: 'Replacement', layers: [] };
    const existing = [
      makeScene({ id: 'sc_001', heading: 'INT. OFFICE - DAY', brief: existingBrief }),
    ];
    const incoming = [
      makeScene({ id: 'new_001', heading: 'INT. OFFICE - DAY', brief: incomingBrief }),
    ];

    const result = mergeScenes(existing, incoming);
    // Existing brief wins — incoming brief is ignored
    assert.deepEqual(result.scenes[0].brief, existingBrief);
  });
});

describe('mergeScenes — actionText updated from incoming', () => {
  test('actionText comes from incoming even when heading matches', () => {
    const existing = [
      makeScene({ id: 'sc_001', heading: 'EXT. CLIFF - DUSK', actionText: 'Old action description.' }),
    ];
    const incoming = [
      makeScene({ id: 'new_001', heading: 'EXT. CLIFF - DUSK', actionText: 'Revised action — longer and more detailed.' }),
    ];

    const result = mergeScenes(existing, incoming);
    assert.equal(result.scenes[0].actionText, 'Revised action — longer and more detailed.');
  });

  test('soundscapeTags, suggestedMood, dominantLayers updated from incoming', () => {
    const existing = [
      makeScene({ id: 'sc_001', heading: 'INT. KITCHEN - NIGHT', soundscapeTags: ['old-tag'], suggestedMood: 'old mood', dominantLayers: ['OLD'] }),
    ];
    const incoming = [
      makeScene({ id: 'new_001', heading: 'INT. KITCHEN - NIGHT', soundscapeTags: ['new-tag', 'fresh'], suggestedMood: 'tense', dominantLayers: ['SFX', 'BG'] }),
    ];

    const result = mergeScenes(existing, incoming);
    assert.deepEqual(result.scenes[0].soundscapeTags, ['new-tag', 'fresh']);
    assert.equal(result.scenes[0].suggestedMood, 'tense');
    assert.deepEqual(result.scenes[0].dominantLayers, ['SFX', 'BG']);
  });
});

describe('mergeScenes — POSITION_FALLBACK_THRESHOLD constant', () => {
  test('is exported and equals 0.3', () => {
    assert.equal(POSITION_FALLBACK_THRESHOLD, 0.3);
  });
});

describe('mergeScenes — empty inputs', () => {
  test('empty existing + empty incoming returns empty result', () => {
    const result = mergeScenes([], []);
    assert.equal(result.scenes.length, 0);
    assert.equal(result.added.length, 0);
    assert.equal(result.removed.length, 0);
    assert.equal(result.updated.length, 0);
    assert.equal(result.preserved.length, 0);
  });

  test('empty existing + non-empty incoming — all scenes are added', () => {
    const incoming = [
      makeScene({ id: 'new_001', heading: 'EXT. BEACH - DAY' }),
      makeScene({ id: 'new_002', heading: 'INT. CABIN - NIGHT' }),
    ];
    const result = mergeScenes([], incoming);
    assert.equal(result.scenes.length, 2);
    assert.deepEqual(result.added, ['new_001', 'new_002']);
    assert.equal(result.removed.length, 0);
  });

  test('non-empty existing + empty incoming — all scenes are removed', () => {
    const existing = [
      makeScene({ id: 'sc_001', heading: 'EXT. BEACH - DAY' }),
      makeScene({ id: 'sc_002', heading: 'INT. CABIN - NIGHT' }),
    ];
    const result = mergeScenes(existing, []);
    assert.equal(result.scenes.length, 2);
    assert.equal(result.added.length, 0);
    assert.deepEqual(result.removed, ['sc_001', 'sc_002']);
    result.scenes.forEach(sc => assert.equal(sc.status, 'removed'));
  });
});

describe('normalizeHeading', () => {
  test('strips periods and collapses surrounding spaces', () => {
    assert.equal(normalizeHeading('INT. ROOM - DAY'), 'INT ROOM DAY');
  });
  test('normalises em-dash and collapses surrounding spaces', () => {
    assert.equal(normalizeHeading('EXT. HARBOUR — DAWN'), 'EXT HARBOUR DAWN');
  });
  test('collapses multiple whitespace runs', () => {
    assert.equal(normalizeHeading('INT.  OFFICE  -  DAY'), 'INT OFFICE DAY');
  });
  test('uppercases input', () => {
    assert.equal(normalizeHeading('int. office - day'), 'INT OFFICE DAY');
  });
  test('null / undefined returns empty string', () => {
    assert.equal(normalizeHeading(null), '');
    assert.equal(normalizeHeading(undefined), '');
  });
});

describe('headingEditDistance', () => {
  test('identical strings = 0', () => {
    assert.equal(headingEditDistance('HARBOUR', 'HARBOUR'), 0);
  });
  test('HARBOUR → HARBOR = edit distance 1 (delete U)', () => {
    assert.equal(headingEditDistance('HARBOUR', 'HARBOR'), 1);
  });
  test('empty string vs non-empty = length of non-empty', () => {
    assert.equal(headingEditDistance('', 'ABC'), 3);
    assert.equal(headingEditDistance('ABC', ''), 3);
  });
});

describe('mergeScenes — fuzzy heading match', () => {
  test('British/American spelling variant is matched and brief preserved', () => {
    const brief = { scene_summary: 'Dawn at the harbour' };
    // Use distinct scene numbers so the scene-number pass does not fire before fuzzy
    const existing = [
      makeScene({ id: 'sc_001', sceneNumber: '1', heading: 'EXT. HARBOUR - DAWN', brief, status: 'complete' }),
    ];
    const incoming = [
      makeScene({ id: 'sc_new', sceneNumber: '99', heading: 'EXT. HARBOR - DAWN' }),
    ];
    const result = mergeScenes(existing, incoming);
    assert.equal(result.scenes.length, 1);
    assert.equal(result.scenes[0].id, 'sc_001', 'existing id preserved');
    assert.deepEqual(result.scenes[0].brief, brief, 'brief preserved');
    assert.equal(result.scenes[0].status, 'complete', 'status preserved');
    assert.deepEqual(result.preserved, ['sc_001']);
    assert.equal(result.added.length, 0);
  });

  test('normalised-exact match (punctuation/spacing differences only) preserves brief', () => {
    const brief = { scene_summary: 'Inside the police station' };
    // Distinct scene numbers so only fuzzy matching can connect them
    const existing = [
      makeScene({ id: 'sc_002', sceneNumber: '5', heading: 'INT. POLICE STATION - DAY', brief }),
    ];
    const incoming = [
      makeScene({ id: 'sc_new2', sceneNumber: '50', heading: 'INT POLICE STATION DAY' }),
    ];
    const result = mergeScenes(existing, incoming);
    assert.equal(result.scenes[0].id, 'sc_002');
    assert.deepEqual(result.scenes[0].brief, brief);
    assert.deepEqual(result.preserved, ['sc_002']);
  });

  test('heading differing only in time-of-day is NOT fuzzy-matched', () => {
    // "EXT. CITY STREET - DAY" vs "EXT. CITY STREET - NIGHT" — similarity ~0.76, below threshold
    // Distinct scene numbers + fractionUnmatched = 1.0 ≥ POSITION_FALLBACK_THRESHOLD,
    // so neither scene-number match nor position fallback fires either.
    const existing = [
      makeScene({ id: 'sc_003', sceneNumber: '7', heading: 'EXT. CITY STREET - DAY', brief: { scene_summary: 'day' } }),
    ];
    const incoming = [makeScene({ id: 'sc_new3', sceneNumber: '70', heading: 'EXT. CITY STREET - NIGHT' })];
    const result = mergeScenes(existing, incoming);
    assert.equal(result.added.length, 1, 'incoming treated as new scene');
    assert.equal(result.removed.length, 1, 'existing treated as removed');
  });

  test('FUZZY_HEADING_THRESHOLD is a number between 0 and 1', () => {
    assert.ok(typeof FUZZY_HEADING_THRESHOLD === 'number');
    assert.ok(FUZZY_HEADING_THRESHOLD > 0 && FUZZY_HEADING_THRESHOLD < 1);
  });
});

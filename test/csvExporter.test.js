'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { exportSpottingLog } = require('../src/csvExporter');

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeScene(overrides = {}) {
  return {
    sceneNumber:    '1',
    heading:        'EXT. HARBOUR - DAWN',
    intExt:         'EXT',
    location:       'HARBOUR',
    timeOfDay:      'DAWN',
    status:         'not_started',
    soundscapeTags: [],
    frameRange:     { start: null, end: null, fps: null },
    notes:          '',
    ...overrides,
  };
}

function makeProject(scenes = []) {
  return { projectName: 'Test', scenes };
}

/** Parse a CSV string into an array of row-arrays (handles quoted fields). */
function parseCsv(csv) {
  return csv.split(/\r\n|\n/).filter(Boolean).map(line => {
    const fields = [];
    let cur = '', inQuote = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuote && line[i + 1] === '"') { cur += '"'; i++; }
        else { inQuote = !inQuote; }
      } else if (ch === ',' && !inQuote) {
        fields.push(cur); cur = '';
      } else {
        cur += ch;
      }
    }
    fields.push(cur);
    return fields;
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('exportSpottingLog', () => {

  test('returns a string', () => {
    const csv = exportSpottingLog(makeProject());
    assert.equal(typeof csv, 'string');
  });

  test('first row is the header with 14 columns', () => {
    const rows = parseCsv(exportSpottingLog(makeProject([makeScene()])));
    const header = rows[0];
    assert.equal(header.length, 14, `Expected 14 columns, got ${header.length}: ${header}`);
    assert.equal(header[0],  'Scene #');
    assert.equal(header[1],  'Heading');
    assert.equal(header[2],  'INT/EXT');
    assert.equal(header[3],  'Location');
    assert.equal(header[4],  'Time of Day');
    assert.equal(header[5],  'Status');
    assert.equal(header[6],  'Tags');
    assert.equal(header[7],  'Frame In');
    assert.equal(header[8],  'Frame Out');
    assert.equal(header[9],  'FPS');
    assert.equal(header[10], 'Timecode In');
    assert.equal(header[11], 'Timecode Out');
    assert.equal(header[12], 'Duration');
    assert.equal(header[13], 'Notes');
  });

  test('full project with 3 scenes → 4 rows (header + 3)', () => {
    const scenes = [
      makeScene({ sceneNumber: '1' }),
      makeScene({ sceneNumber: '2', heading: 'INT. CABIN - NIGHT' }),
      makeScene({ sceneNumber: '3', heading: 'EXT. ROOFTOP - DAY', status: 'complete' }),
    ];
    const rows = parseCsv(exportSpottingLog(makeProject(scenes)));
    assert.equal(rows.length, 4); // 1 header + 3 scenes
  });

  test('scene data maps to correct columns', () => {
    const scene = makeScene({
      sceneNumber: '7',
      heading:     'INT. WAREHOUSE - NIGHT',
      intExt:      'INT',
      location:    'WAREHOUSE',
      timeOfDay:   'NIGHT',
      status:      'complete',
      notes:       'Dark and moody',
    });
    const rows  = parseCsv(exportSpottingLog(makeProject([scene])));
    const data  = rows[1];
    assert.equal(data[0], '7');
    assert.equal(data[1], 'INT. WAREHOUSE - NIGHT');
    assert.equal(data[2], 'INT');
    assert.equal(data[3], 'WAREHOUSE');
    assert.equal(data[4], 'NIGHT');
    assert.equal(data[5], 'complete');
    assert.equal(data[13], 'Dark and moody');
  });

  test('removed scenes are excluded', () => {
    const scenes = [
      makeScene({ sceneNumber: '1', status: 'complete' }),
      makeScene({ sceneNumber: '2', status: 'removed' }),
      makeScene({ sceneNumber: '3', status: 'not_started' }),
    ];
    const rows = parseCsv(exportSpottingLog(makeProject(scenes)));
    // header + 2 (scene 1 and 3; scene 2 is removed)
    assert.equal(rows.length, 3);
    const sceneNums = rows.slice(1).map(r => r[0]);
    assert.ok(!sceneNums.includes('2'), 'Removed scene should be excluded');
  });

  test('RFC 4180 — field with comma is quoted', () => {
    const scene = makeScene({ heading: 'EXT. FIELD, BARN - DAY' });
    const csv   = exportSpottingLog(makeProject([scene]));
    assert.ok(csv.includes('"EXT. FIELD, BARN - DAY"'), 'Comma-containing field should be quoted');
  });

  test('RFC 4180 — field with double-quote has quotes doubled', () => {
    const scene = makeScene({ notes: 'Check "the" timing' });
    const csv   = exportSpottingLog(makeProject([scene]));
    assert.ok(csv.includes('"Check ""the"" timing"'), 'Internal quotes should be doubled');
    const rows = parseCsv(csv);
    assert.equal(rows[1][13], 'Check "the" timing'); // round-trips cleanly
  });

  test('empty frame range → empty timecode and FPS columns', () => {
    const scene = makeScene({ frameRange: { start: null, end: null, fps: null } });
    const rows  = parseCsv(exportSpottingLog(makeProject([scene])));
    const data  = rows[1];
    assert.equal(data[7],  '',  'Frame In should be empty');
    assert.equal(data[8],  '',  'Frame Out should be empty');
    assert.equal(data[9],  '',  'FPS should be empty');
    assert.equal(data[10], '',  'Timecode In should be empty');
    assert.equal(data[11], '',  'Timecode Out should be empty');
    assert.equal(data[12], '',  'Duration should be empty');
  });

  test('populated frame range → correct timecodes and duration', () => {
    // 24fps: 0 frames = 00:00:00:00, 48 frames = 00:00:02:00
    const scene = makeScene({
      frameRange: { start: 0, end: 48, fps: 24 },
    });
    const rows = parseCsv(exportSpottingLog(makeProject([scene])));
    const data = rows[1];
    assert.equal(data[7],  '0',            'Frame In');
    assert.equal(data[8],  '48',           'Frame Out');
    assert.equal(data[9],  '24',           'FPS');
    assert.equal(data[10], '00:00:00:00',  'Timecode In');
    assert.equal(data[11], '00:00:02:00',  'Timecode Out');
    assert.equal(data[12], '00:00:02:00',  'Duration');
  });

  test('tags are joined with |', () => {
    const scene = makeScene({ soundscapeTags: ['maritime', 'industrial', 'dawn'] });
    const rows  = parseCsv(exportSpottingLog(makeProject([scene])));
    assert.equal(rows[1][6], 'maritime|industrial|dawn');
  });

  test('empty tags array → empty tags column', () => {
    const scene = makeScene({ soundscapeTags: [] });
    const rows  = parseCsv(exportSpottingLog(makeProject([scene])));
    assert.equal(rows[1][6], '');
  });

  test('empty project → header row only', () => {
    const rows = parseCsv(exportSpottingLog(makeProject([])));
    assert.equal(rows.length, 1);
  });

  test('uses CRLF line endings (RFC 4180)', () => {
    const csv = exportSpottingLog(makeProject([makeScene()]));
    assert.ok(csv.includes('\r\n'), 'CSV should use CRLF line endings');
  });

});

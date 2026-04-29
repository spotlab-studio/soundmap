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
    brief:          null,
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

  test('first row is the header with 13 columns in spec order', () => {
    const rows = parseCsv(exportSpottingLog(makeProject([makeScene()])));
    const header = rows[0];
    assert.equal(header.length, 13, `Expected 13 columns, got ${header.length}: ${header}`);
    assert.equal(header[0],  'Scene Number');
    assert.equal(header[1],  'Heading');
    assert.equal(header[2],  'INT/EXT');
    assert.equal(header[3],  'Location');
    assert.equal(header[4],  'Time of Day');
    assert.equal(header[5],  'Start Frame');
    assert.equal(header[6],  'End Frame');
    assert.equal(header[7],  'FPS');
    assert.equal(header[8],  'Duration (seconds)');
    assert.equal(header[9],  'Status');
    assert.equal(header[10], 'Soundscape Tags');
    assert.equal(header[11], 'Notes');
    assert.equal(header[12], 'Brief Summary');
  });

  test('full project with 3 scenes → 4 rows (header + 3)', () => {
    const scenes = [
      makeScene({ sceneNumber: '1' }),
      makeScene({ sceneNumber: '2', heading: 'INT. CABIN - NIGHT' }),
      makeScene({ sceneNumber: '3', heading: 'EXT. ROOFTOP - DAY', status: 'complete' }),
    ];
    const rows = parseCsv(exportSpottingLog(makeProject(scenes)));
    assert.equal(rows.length, 4);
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
    const rows = parseCsv(exportSpottingLog(makeProject([scene])));
    const data = rows[1];
    assert.equal(data[0],  '7');
    assert.equal(data[1],  'INT. WAREHOUSE - NIGHT');
    assert.equal(data[2],  'INT');
    assert.equal(data[3],  'WAREHOUSE');
    assert.equal(data[4],  'NIGHT');
    assert.equal(data[9],  'complete');
    assert.equal(data[11], 'Dark and moody');
  });

  test('removed scenes are included (export all regardless of status)', () => {
    const scenes = [
      makeScene({ sceneNumber: '1', status: 'complete' }),
      makeScene({ sceneNumber: '2', status: 'removed' }),
      makeScene({ sceneNumber: '3', status: 'not_started' }),
    ];
    const rows = parseCsv(exportSpottingLog(makeProject(scenes)));
    assert.equal(rows.length, 4); // header + all 3 scenes
    const sceneNums = rows.slice(1).map(r => r[0]);
    assert.deepEqual(sceneNums, ['1', '2', '3']);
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
    assert.equal(rows[1][11], 'Check "the" timing'); // round-trips cleanly
  });

  test('empty frame range → empty frame and duration columns', () => {
    const scene = makeScene({ frameRange: { start: null, end: null, fps: null } });
    const rows  = parseCsv(exportSpottingLog(makeProject([scene])));
    const data  = rows[1];
    assert.equal(data[5], '', 'Start Frame should be empty');
    assert.equal(data[6], '', 'End Frame should be empty');
    assert.equal(data[7], '', 'FPS should be empty');
    assert.equal(data[8], '', 'Duration should be empty');
  });

  test('populated frame range → correct frame values and duration in seconds', () => {
    const scene = makeScene({ frameRange: { start: 0, end: 48, fps: 24 } });
    const rows  = parseCsv(exportSpottingLog(makeProject([scene])));
    const data  = rows[1];
    assert.equal(data[5], '0',    'Start Frame');
    assert.equal(data[6], '48',   'End Frame');
    assert.equal(data[7], '24',   'FPS');
    assert.equal(data[8], '2.00', 'Duration (seconds): 48 frames / 24 fps = 2.00s');
  });

  test('duration rounds to 2 decimal places', () => {
    // 25 frames at 24fps = 1.041666... seconds → 1.04
    const scene = makeScene({ frameRange: { start: 0, end: 25, fps: 24 } });
    const rows  = parseCsv(exportSpottingLog(makeProject([scene])));
    assert.equal(rows[1][8], '1.04');
  });

  test('tags are joined with | (pipe-separated)', () => {
    const scene = makeScene({ soundscapeTags: ['maritime', 'industrial', 'dawn'] });
    const rows  = parseCsv(exportSpottingLog(makeProject([scene])));
    assert.equal(rows[1][10], 'maritime|industrial|dawn');
  });

  test('empty tags array → empty soundscape tags column', () => {
    const scene = makeScene({ soundscapeTags: [] });
    const rows  = parseCsv(exportSpottingLog(makeProject([scene])));
    assert.equal(rows[1][10], '');
  });

  test('brief summary is first SFX layer label', () => {
    const scene = makeScene({
      brief: {
        layers: [
          { category: 'BG',    label: 'Room Tone' },
          { category: 'AMB',   label: 'Wind' },
          { category: 'SFX',   label: 'Door Slam' },
          { category: 'FOLEY', label: 'Footsteps' },
        ],
      },
    });
    const rows = parseCsv(exportSpottingLog(makeProject([scene])));
    assert.equal(rows[1][12], 'Door Slam');
  });

  test('brief summary is blank when no SFX layer exists', () => {
    const scene = makeScene({
      brief: { layers: [{ category: 'BG', label: 'Room Tone' }] },
    });
    const rows = parseCsv(exportSpottingLog(makeProject([scene])));
    assert.equal(rows[1][12], '');
  });

  test('brief summary is blank when brief is null', () => {
    const scene = makeScene({ brief: null });
    const rows  = parseCsv(exportSpottingLog(makeProject([scene])));
    assert.equal(rows[1][12], '');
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

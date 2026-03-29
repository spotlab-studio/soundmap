'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// csvExporter — pure function that converts a SoundMap project into a CSV
// spotting-log string. No I/O, no Electron deps. Caller handles writing.
// ─────────────────────────────────────────────────────────────────────────────

const { framesToTimecode } = require('./timecode');

const HEADERS = [
  'Scene #', 'Heading', 'INT/EXT', 'Location', 'Time of Day',
  'Status', 'Tags', 'Frame In', 'Frame Out', 'FPS',
  'Timecode In', 'Timecode Out', 'Duration', 'Notes',
];

/** RFC 4180 — wrap in double-quotes and escape internal quotes by doubling. */
function escapeField(v) {
  const s = String(v == null ? '' : v);
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Converts a SoundMap project object to a CSV spotting-log string.
 * Excludes scenes with status 'removed'.
 * @param {object} project  Full project object with scenes[].
 * @returns {string}  UTF-8 CSV string (CRLF line endings, RFC 4180).
 */
function exportSpottingLog(project) {
  const scenes = (project.scenes || []).filter(sc => sc.status !== 'removed');

  const rows = scenes.map(sc => {
    const fr  = sc.frameRange || {};
    const fps = fr.fps != null ? Number(fr.fps) : null;
    const frameIn  = fr.start != null ? fr.start : '';
    const frameOut = fr.end   != null ? fr.end   : '';

    const hasRange = fr.start != null && fr.end != null && fps;
    const tcIn     = hasRange ? framesToTimecode(fr.start, fps) : '';
    const tcOut    = hasRange ? framesToTimecode(fr.end,   fps) : '';
    const duration = hasRange ? framesToTimecode(fr.end - fr.start, fps) : '';

    const tags = Array.isArray(sc.soundscapeTags) ? sc.soundscapeTags.join('|') : '';

    return [
      sc.sceneNumber  || '',
      sc.heading      || '',
      sc.intExt       || '',
      sc.location     || '',
      sc.timeOfDay    || '',
      sc.status       || '',
      tags,
      frameIn,
      frameOut,
      fps != null ? fps : '',
      tcIn,
      tcOut,
      duration,
      sc.notes        || '',
    ];
  });

  const lines = [
    HEADERS.map(escapeField).join(','),
    ...rows.map(row => row.map(escapeField).join(',')),
  ];

  return lines.join('\r\n');
}

module.exports = { exportSpottingLog };

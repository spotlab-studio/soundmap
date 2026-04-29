'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// csvExporter — pure function that converts a SoundMap project into a CSV
// spotting-log string. No I/O, no Electron deps. Caller handles writing.
// ─────────────────────────────────────────────────────────────────────────────

const HEADERS = [
  'Scene Number', 'Heading', 'INT/EXT', 'Location', 'Time of Day',
  'Start Frame', 'End Frame', 'FPS', 'Duration (seconds)',
  'Status', 'Soundscape Tags', 'Notes', 'Brief Summary',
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
 * Exports all scenes regardless of status (RFC 4180, CRLF line endings).
 * @param {object} project  Full project object with scenes[].
 * @returns {string}  UTF-8 CSV string.
 */
function exportSpottingLog(project) {
  const scenes = project.scenes || [];

  const rows = scenes.map(sc => {
    const fr  = sc.frameRange || {};
    const fps = fr.fps != null ? Number(fr.fps) : null;
    const frameIn  = fr.start != null ? fr.start : '';
    const frameOut = fr.end   != null ? fr.end   : '';

    let duration = '';
    if (fr.start != null && fr.end != null && fps) {
      duration = ((fr.end - fr.start) / fps).toFixed(2);
    }

    const tags = Array.isArray(sc.soundscapeTags) ? sc.soundscapeTags.join('|') : '';

    const sfxLayer = sc.brief?.layers?.find(l => l.category === 'SFX');
    const briefSummary = sfxLayer?.label || '';

    return [
      sc.sceneNumber  || '',
      sc.heading      || '',
      sc.intExt       || '',
      sc.location     || '',
      sc.timeOfDay    || '',
      frameIn,
      frameOut,
      fps != null ? fps : '',
      duration,
      sc.status       || '',
      tags,
      sc.notes        || '',
      briefSummary,
    ];
  });

  const lines = [
    HEADERS.map(escapeField).join(','),
    ...rows.map(row => row.map(escapeField).join(',')),
  ];

  return lines.join('\r\n');
}

module.exports = { exportSpottingLog };

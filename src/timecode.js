'use strict';

/**
 * Converts an absolute frame number to a SMPTE-style HH:MM:SS:FF string.
 * Uses simple integer arithmetic — not drop-frame aware.
 *
 * @param {number|null} frames  Non-negative integer frame count.
 * @param {number|null} fps     Positive frames-per-second value.
 * @returns {string}  "HH:MM:SS:FF", or "--:--:--:--" on invalid input.
 */
function framesToTimecode(frames, fps) {
  const f   = Number(frames);
  const fpn = Number(fps);
  if (frames == null || fps == null || frames === '' || fps === '' || !isFinite(f) || !isFinite(fpn) || fpn <= 0 || f < 0) {
    return '--:--:--:--';
  }
  const fpsInt    = Math.round(fpn);
  const totalSecs = Math.floor(f / fpsInt);
  const ff = Math.floor(f) % fpsInt;
  const ss = totalSecs % 60;
  const mm = Math.floor(totalSecs / 60) % 60;
  const hh = Math.floor(totalSecs / 3600);
  const pad = n => String(n).padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

module.exports = { framesToTimecode };

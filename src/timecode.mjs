// ESM version for renderer.js — logic mirrors src/timecode.js framesToTimecode.
export function frameToTC(frame, fps) {
  const f   = Number(frame);
  const fpn = Number(fps);
  if (frame == null || fps == null || frame === '' || fps === '' || !isFinite(f) || !isFinite(fpn) || fpn <= 0 || f < 0) {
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

import { S, state, scene } from './state.js';

let cb = {};
export function registerCallbacks(callbacks) { cb = callbacks; }

export const CLAUDE_SYSTEM = `You are a professional sound designer and supervising sound editor with 20+ years of film and TV experience.

When given a scene description, frame range, FPS, duration, and optional style constraints, produce a structured layered sound design brief. Think like you're briefing a sound team on a Netflix production.

Respond ONLY with a JSON object in this exact structure — no preamble, no markdown:
{
  "scene_summary": "one sentence summary of the scene's sonic character",
  "emotional_tone": "the emotional/psychological texture to aim for",
  "layers": [
    {
      "category": "BG or AMB or SFX or FOLEY or MX",
      "label": "short name",
      "description": "detailed sound description for this element",
      "timing": "when in the scene this hits",
      "elevenlabs_prompt": "rich specific ElevenLabs sound generation prompt 15-25 words",
      "sfxscout_query": "2-4 keyword search for local SFX library",
      "priority": "essential or important or nice-to-have"
    }
  ],
  "editorial_notes": "how sound should support the edit rhythmically or emotionally"
}

Categories: BG=background/room tone, AMB=ambience/environment, SFX=hard effects, FOLEY=foley, MX=music/score
Aim for 6-10 layers. Be specific, cinematic, production-practical.`;

export const CLAUDE_SYSTEM_SCRIPT = CLAUDE_SYSTEM + `

You are working from a screenplay scene. The scene heading, action text, location, time of day, and pre-analyzed soundscape tags are provided. Use all of this context to produce a richer, more specific brief than you would from a bare description.`;

// ── buildBriefPrompt ──────────────────────────────────────────────────────────
// Pure function: scene object + user description → prompt string for payload.scene.
// When sceneObj.heading is absent (freeform/ad-hoc mode) returns userDesc unchanged
// so the Claude call is identical to v0.2.0.
// BEGIN_BUILD_BRIEF_PROMPT
export function buildBriefPrompt(sceneObj, userDesc) {
  if (!sceneObj?.heading) return userDesc || '';

  const lines = [
    'SCENE CONTEXT (from screenplay):',
    `Heading: ${sceneObj.heading}`,
  ];

  const setting = [sceneObj.intExt, sceneObj.location].filter(Boolean).join(' — ');
  if (setting) lines.push(`Setting: ${setting}`);

  if (sceneObj.timeOfDay) lines.push(`Time of day: ${sceneObj.timeOfDay}`);

  const actionText = sceneObj.actionText ?? userDesc ?? '';
  if (actionText) {
    lines.push('', 'Script description:');
    lines.push(actionText);
  }

  if (sceneObj.soundscapeTags?.length) {
    lines.push(`Suggested soundscape tags: ${sceneObj.soundscapeTags.join(', ')}`);
    if (sceneObj.suggestedMood) lines.push(`Suggested mood: ${sceneObj.suggestedMood}`);
    if (sceneObj.dominantLayers?.length) lines.push(`Dominant layers: ${sceneObj.dominantLayers.join(', ')}`);
  }

  if (sceneObj.frameRange?.start != null && sceneObj.frameRange?.end != null) {
    const fps = sceneObj.frameRange.fps ?? sceneObj.fps ?? '24';
    lines.push(`Frame range: ${sceneObj.frameRange.start} — ${sceneObj.frameRange.end} @ ${fps}fps`);
  }

  if (sceneObj.notes) lines.push(`Editor notes: ${sceneObj.notes}`);

  return lines.join('\n');
}
// END_BUILD_BRIEF_PROMPT

export async function _analyzeScene() {
  cb.saveCurrentFormToScene();
  const sc = scene();
  if (!sc.desc.trim()) return;
  if (!S.keyStatus.claude) { cb.openSettings(); return; }

  sc.result    = null;
  sc.layerData = {};
  cb.setMode('analyzing');

  const fpsKey  = sc.fps || '23.976';
  const rate    = cb.getFrameRate(fpsKey);
  const fr      = sc.frameRange;
  const hasRange = fr?.start != null && fr?.end != null && fr?.fps;
  const frames  = hasRange ? fr.end - fr.start : null;
  const seconds = hasRange ? frames / fr.fps : null;
  const rateLabel = rate.dropFrame ? `${rate.label} DF` : rate.label;
  const durNote = hasRange ? `Duration: ${seconds.toFixed(2)}s (${frames} frames @ ${rateLabel} fps).` : '';
  const rangeStr = hasRange ? `${fr.start}–${fr.end}` : 'full scene';

  const btn = document.getElementById('generate-btn');
  if (btn) btn.disabled = true;

  state.activeAnalyzeRequestId = 'an_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  state.activeAnalyzeText = '';

  try {
    const scenePrompt = sc.notes?.trim()
      ? `${sc.desc}\n\nEditor notes: ${sc.notes.trim()}`
      : sc.desc;
    const res = await window.soundmap.analyzeScene({
      requestId: state.activeAnalyzeRequestId,
      scene: buildBriefPrompt(null, scenePrompt),
      range: rangeStr,
      fps: fpsKey,
      durationNote: durNote,
      style: sc.style,
      systemPrompt: CLAUDE_SYSTEM,
    });
    if (!res.ok) { cb.showErr(cb.friendlyError(res.code || res.error || res.reason)); return; }

    sc.result = res.result;
    cb.renderResults(S.activeScene);
    cb.setMode('results');
  } catch(err) {
    cb.showErr(cb.friendlyError(err.message));
  } finally {
    state.activeAnalyzeRequestId = null;
    if (btn) btn.disabled = false;
  }
}

export async function generateAll() {
  const sc = scene();
  if (!sc.result || !S.keyStatus.el) return;
  for (let i = 0; i < sc.result.layers.length; i++) {
    const ld = sc.layerData[i] || {};
    if (!ld.el || ld.el.status === 'error') await cb.genEL(i);
  }
}

export async function analyzeScriptScene() {
  cb.saveWorkspaceToScene();
  const sc = S.scenes[S.activeScene];
  if (!S.keyStatus.claude) { cb.openSettings(); return; }

  if (sc.status === 'not_started') {
    sc.status = 'in_progress';
    sc.createdAt = new Date().toISOString();
    cb.setProjectDirty(true);
    cb.renderSceneList();
  }

  sc.result    = null;
  sc.layerData = {};
  cb.setMode('analyzing');

  const fpsKey   = sc.fps || '23.976';
  const rate     = cb.getFrameRate(fpsKey);
  const fr       = sc.frameRange;
  const hasRange = fr?.start != null && fr?.end != null && fr?.fps;
  const frames   = hasRange ? fr.end - fr.start : null;
  const seconds  = hasRange ? frames / fr.fps : null;
  const rateLabel = rate.dropFrame ? `${rate.label} DF` : rate.label;
  const durNote  = hasRange ? `Duration: ${seconds.toFixed(2)}s (${frames} frames @ ${rateLabel} fps).` : '';
  const rangeStr = hasRange ? `${fr.start}–${fr.end}` : 'full scene';

  const btn = document.getElementById('generate-btn');
  if (btn) btn.disabled = true;

  state.activeAnalyzeRequestId = 'an_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  state.activeAnalyzeText = '';

  try {
    const res = await window.soundmap.analyzeScene({
      requestId:    state.activeAnalyzeRequestId,
      scene:        buildBriefPrompt(sc, sc.desc),
      range:        rangeStr,
      fps:          fpsKey,
      durationNote: durNote,
      style:        '',
      systemPrompt: CLAUDE_SYSTEM_SCRIPT,
    });
    if (!res.ok) { cb.showErr(cb.friendlyError(res.code || res.error || res.reason)); return; }

    sc.result = res.result;
    sc.brief  = res.result;
    cb.setProjectDirty(true);
    cb.triggerAutoSave();
    cb.renderResults(S.activeScene);
    cb.setMode('results');
  } catch(err) {
    cb.showErr(cb.friendlyError(err.message));
  } finally {
    state.activeAnalyzeRequestId = null;
    if (btn) btn.disabled = false;
  }
}

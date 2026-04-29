// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTS
// ─────────────────────────────────────────────────────────────────────────────
const ELEVENLABS_DURATION_MIN_S    = 0.5;   // ElevenLabs API hard lower bound for duration
const ELEVENLABS_DURATION_MAX_S    = 22;    // ElevenLabs API hard upper bound for duration
const ELEVENLABS_DURATION_FALLBACK_S = 5;   // default duration when no frame range is available
const EL_INFLUENCE_DEFAULT         = 0.3;   // default prompt influence for ElevenLabs sound generation
const AUTOSAVE_DEBOUNCE_MS         = 2000;  // ms to wait after last edit before triggering auto-save to disk
const ZOOM_MIN                     = 0.7;   // minimum UI zoom factor (prevent content from becoming too small)
const ZOOM_MAX                     = 2.0;   // maximum UI zoom factor (prevent content from overflowing)

const CAT = {
  BG:    { bg:'#0f1f0f', border:'#1e3d1e', text:'#4dff4d', bgL:'#f0fff0', borderL:'#90d090', textL:'#228822' },
  AMB:   { bg:'#0f0f1f', border:'#1e1e3d', text:'#4d4dff', bgL:'#f0f0ff', borderL:'#9090e0', textL:'#2222cc' },
  SFX:   { bg:'#1f0f0f', border:'#3d1e1e', text:'#ff4d4d', bgL:'#fff0f0', borderL:'#e09090', textL:'#cc2222' },
  FOLEY: { bg:'#1f1f0f', border:'#3d3d1e', text:'#ffcc33', bgL:'#fffff0', borderL:'#d0d080', textL:'#888800' },
  MX:    { bg:'#0f1f1f', border:'#1e3d3d', text:'#33ccff', bgL:'#f0feff', borderL:'#80c0d0', textL:'#006688' },
};

const PRESETS = {
  horror:      'Create an unsettling, tense atmosphere. Prioritise low-frequency drones, distant disturbing ambiences, and sparse jarring SFX. Avoid musical warmth.',
  action:      'High energy, punchy design. Strong transient SFX, kinetic FOLEY, propulsive rhythmic elements. Clarity under chaos.',
  drama:       'Intimate, naturalistic. Minimal sweetening. Support performance, do not compete with it. Room tone is character.',
  documentary: 'Observational, transparent design. Clean ambiences, natural FOLEY, avoid stylised FX. Let reality speak.',
  comedy:      'Light touch. Crisp FOLEY, playful BG details, optionally witty SFX punctuation. Avoid heavy-handedness.',
  scifi:       'Synthetic textures, designed ambiences, technological FX. Bridge organic and processed. Otherworldly precision.',
  nature:      'Immersive environmental sound. Layered authentic ambiences, textural BG, minimal human presence unless diegetic.',
  sports:      'Energy and presence. Crowd ambience, physical impact FOLEY, real-space acoustics. Keep it grounded and live.',
};

const CLAUDE_SYSTEM = `You are a professional sound designer and supervising sound editor with 20+ years of film and TV experience.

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

// ─────────────────────────────────────────────────────────────────────────────
// STATE
// ─────────────────────────────────────────────────────────────────────────────
const S = {
  keyStatus:    { claude: false, el: false },
  sessionId:    null,
  sfxAvailable: false,
  scenes:       [newScene()],
  activeScene:  0,

  // v0.3.0 Project state
  projectMode:       false,   // true when a script/project is loaded
  projectFilePath:   null,    // path to .soundmap file (null = unsaved)
  projectData:       null,    // project metadata object
  projectDirty:      false,   // unsaved changes
  sceneFilter:       '',      // text search
  sceneStatusFilter: '',      // '' | 'not_started' | 'in_progress' | 'complete'
  pendingImport:     null,    // scenes array waiting for confirmation
  pendingReimport:   null,    // merge result waiting for re-import confirmation
};

let activeAnalyzeRequestId = null;
let activeAnalyzeText = '';
let exportCancelled = false;

Object.defineProperty(window, '_projectDirty', { get: () => S.projectDirty });
window._triggerAutoSave = triggerAutoSave;

function newScene(name) {
  return {
    id:         'sc_' + Date.now() + '_' + Math.random().toString(36).slice(2,6),
    name:       name || 'Scene 1',
    desc:       '',
    fps:        '23.976',
    style:      '',
    result:     null,
    layerData:  {},
    frameRange: { start: null, end: null, fps: null },
  };
}

function scene() { return S.scenes[S.activeScene]; }

// ─────────────────────────────────────────────────────────────────────────────
// INIT
// ─────────────────────────────────────────────────────────────────────────────
async function init() {
  setupEventHandlers();
  S.keyStatus = await window.soundmap.getKeyStatus();
  updateBadges();
  if (!S.keyStatus.claude) await openSettings();

  window.soundmap.onAnalyzeStream(({ requestId, text }) => {
    if (!requestId || requestId !== activeAnalyzeRequestId) return;
    activeAnalyzeText += text;
    document.getElementById('stream-preview').textContent = activeAnalyzeText.slice(-120);
  });

  window.soundmap.onEnrichProgress(handleEnrichProgress);

  window.soundmap.onExportPDFProgress(({ current, total, sceneName }) => {
    const detail = sceneName ? `Scene ${current}/${total} — ${sceneName}` : `${current} / ${total}`;
    updateExportProgress(current, total, detail);
  });
  window.soundmap.onExportAudioProgress(({ current, total, name }) => {
    updateExportProgress(current, total, `${current} / ${total}  —  ${name}`);
  });

  const sfxStatus = await window.soundmap.sfxAvailable();
  S.sfxAvailable  = sfxStatus.available;
  const sfxBadge  = document.getElementById('badge-sfx');
  sfxBadge.style.display = '';
  if (S.sfxAvailable) {
    sfxBadge.className   = 'badge active-sfx';
    sfxBadge.textContent = 'SFX ✓';
    sfxBadge.title       = 'SFXScout local library connected';
  } else {
    sfxBadge.className   = 'badge';
    sfxBadge.style.opacity = '0.4';
    sfxBadge.textContent = 'SFX ✗';
    sfxBadge.title = sfxStatus.reason === 'no_cli'    ? 'SFXScout CLI not found — build the sfxscout executable first' :
                     sfxStatus.reason === 'no_db'     ? 'SFXScout library not found — open SFXScout first' :
                                                             'SFXScout unavailable';
  }

  renderSceneTabs();
  loadSceneIntoForm(0);
  renderRecentProjectsInHome();
}
init();

function setupEventHandlers() {
  document.addEventListener('click', handleActionClick);
  document.addEventListener('dblclick', handleActionDoubleClick);
  document.getElementById('frame-start').addEventListener('input', onFrameInputChange);
  document.getElementById('frame-end').addEventListener('input', onFrameInputChange);
  document.getElementById('fps').addEventListener('change', onFrameInputChange);
  document.getElementById('genre-preset').addEventListener('change', applyPreset);
  document.getElementById('el-influence').addEventListener('input', updateInfluenceLabel);
  document.getElementById('nm-input').addEventListener('keydown', handleNameInputKeydown);
  document.getElementById('rename-input').addEventListener('keydown', handleRenameInputKeydown);
  document.getElementById('layers').addEventListener('input', handleLayerInput);
  updateInfluenceLabel();

  // Debounced auto-save on frame range or notes change
  ['frame-start', 'frame-end'].forEach(id => {
    document.getElementById(id).addEventListener('input', debounce(() => {
      saveWorkspaceToScene();
      triggerAutoSave();
    }, 1000));
  });
  document.getElementById('style-constraints').addEventListener('input', debounce(() => {
    saveWorkspaceToScene();
    triggerAutoSave();
  }, 1000));
  document.getElementById('scene-notes').addEventListener('input', debounce(() => {
    saveWorkspaceToScene();
    triggerAutoSave();
  }, 1000));

  // Track editing state per-scene to prevent enrichment overwriting active edits
  ['scene-desc', 'frame-start', 'frame-end', 'style-constraints', 'scene-notes'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('focus', () => { const sc = scene(); if (sc) sc.isEditing = true; });
    el.addEventListener('blur',  () => { const sc = scene(); if (sc) sc.isEditing = false; });
  });

  // Tag field — editing tags should block enrichment from overwriting them
  const tagsInput = document.getElementById('scene-tags-input');
  if (tagsInput) {
    tagsInput.addEventListener('focus', () => {
      const sc = S.scenes[S.activeScene];
      if (sc) sc.isEditing = true;
    });
    tagsInput.addEventListener('blur', () => {
      const sc = S.scenes[S.activeScene];
      if (!sc) return;
      sc.isEditing = false;
      const tags = tagsInput.value.split(',').map(t => t.trim()).filter(Boolean);
      sc.soundscapeTags = tags;
      const headTags = document.getElementById('scene-heading-tags');
      if (headTags) {
        headTags.replaceChildren();
        tags.forEach(t => {
          const span = document.createElement('span');
          span.className = 'sc-tag';
          span.textContent = t;
          headTags.appendChild(span);
        });
      }
      renderSceneList();
      setProjectDirty(true);
      triggerAutoSave();
    });
  }
}

function handleActionClick(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;

  const { action } = target.dataset;
  switch (action) {
    case 'save-session': saveSession(); break;
    case 'open-sessions': openSessions(); break;
    case 'export': doExport(); break;
    case 'toggle-theme': toggleTheme(); break;
    case 'open-settings': openSettings(); break;
    case 'close-settings': closeSettings(); break;
    case 'zoom-out': adjustZoom(-0.1); break;
    case 'zoom-in': adjustZoom(+0.1); break;
    case 'add-scene': addScene(); break;
    case 'analyze': analyze(); break;
    case 'generate-all': generateAll(); break;
    case 'add-layer': addLayer(); break;
    case 'open-url': openUrl(target.dataset.url); break;
    case 'save-key':  saveKey(target.dataset.keyType); break;
    case 'clear-key': clearKey(target.dataset.keyType); break;
    case 'toggle-key-vis': {
      const inp = document.getElementById(target.dataset.target);
      if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
      break;
    }
    case 'retry-enrich-scene': {
      event.stopPropagation();
      retryEnrichScene(target.dataset.sceneId);
      break;
    }
    case 'rename-scene': {
      event.stopPropagation();
      renameScene(Number(target.dataset.sceneIndex));
      break;
    }
    case 'close-sessions': closeSessions(); break;
    case 'close-name-modal': closeNameModal(); break;
    case 'do-save-session': doSaveSession(); break;
    case 'close-rename-modal': closeRenameModal(); break;
    case 'do-rename-scene': doRenameScene(); break;
    case 'switch-scene': switchScene(Number(target.dataset.sceneIndex)); break;
    case 'remove-scene':
      event.stopPropagation();
      removeScene(event, Number(target.dataset.sceneIndex));
      break;
    case 'load-session': loadSessionById(target.dataset.sessionId); break;
    case 'delete-session':
      event.stopPropagation();
      delSession(event, target.dataset.sessionId);
      break;
    case 'toggle-layer': toggleLayer(Number(target.dataset.layerIndex)); break;
    case 'move-layer':
      event.stopPropagation();
      moveLayer(event, Number(target.dataset.layerIndex), Number(target.dataset.direction));
      break;
    case 'delete-layer':
      event.stopPropagation();
      deleteLayer(event, Number(target.dataset.layerIndex));
      break;
    case 'generate-el': genEL(Number(target.dataset.layerIndex)); break;
    case 'download-el': dlAudio(Number(target.dataset.layerIndex)); break;
    case 'search-sfx': searchSFX(Number(target.dataset.layerIndex)); break;
    case 'open-in-sfxscout': openInSFXScout(Number(target.dataset.layerIndex)); break;
    case 'export-sfx-file': exportSfxFile(target.dataset.filePath); break;
    case 'play-audio': playAudio(target.dataset.url, target.dataset.playId); break;
    default: break;
  }
}

function handleActionDoubleClick(event) {
  const target = event.target.closest('[data-action="switch-scene"]');
  if (!target) return;
  renameScene(Number(target.dataset.sceneIndex));
}

function handleNameInputKeydown(event) {
  if (event.key === 'Enter') doSaveSession();
  if (event.key === 'Escape') closeNameModal();
}

function handleRenameInputKeydown(event) {
  if (event.key === 'Enter') doRenameScene();
  if (event.key === 'Escape') closeRenameModal();
}

function handleLayerInput(event) {
  const target = event.target.closest('[data-layer-field]');
  if (!target) return;
  updateLayerField(Number(target.dataset.layerIndex), target.dataset.layerField, target.value);
}

function updateInfluenceLabel() {
  const slider = document.getElementById('el-influence');
  document.getElementById('el-influence-val').textContent = parseFloat(slider.value).toFixed(2);
}

// ─────────────────────────────────────────────────────────────────────────────
// ZOOM
// ─────────────────────────────────────────────────────────────────────────────
let currentZoom = 1.0;
function adjustZoom(delta) {
  currentZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, currentZoom + delta));
  document.documentElement.style.setProperty('--zoom', currentZoom.toFixed(2));
}

// ─────────────────────────────────────────────────────────────────────────────
// THEME  (#15)
// ─────────────────────────────────────────────────────────────────────────────
function toggleTheme() {
  const h    = document.documentElement;
  const next = h.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  h.setAttribute('data-theme', next);
  // Re-render layers so cat colours update
  const sc = scene();
  if (sc.result) renderResults(S.activeScene);
}

function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }

// ─────────────────────────────────────────────────────────────────────────────
// SETTINGS
// ─────────────────────────────────────────────────────────────────────────────
// Per-key UI state. validity: null = untested, 'valid', 'invalid', 'cannot_validate'.
// Not persisted — reset on each app launch.
const settingsState = {
  anthropic:  { set: false, validating: false, validity: null },
  elevenlabs: { set: false, validating: false, validity: null },
};

async function openSettings() {
  const [aStatus, eStatus] = await Promise.all([
    window.soundmap.settingsGetKeyStatus('anthropic'),
    window.soundmap.settingsGetKeyStatus('elevenlabs'),
  ]);
  settingsState.anthropic.set  = aStatus.set;
  settingsState.elevenlabs.set = eStatus.set;

  const claudeEl = document.getElementById('k-claude');
  const elEl     = document.getElementById('k-el');
  claudeEl.value = '';
  elEl.value     = '';
  claudeEl.type  = 'password';
  elEl.type      = 'password';
  claudeEl.placeholder = settingsState.anthropic.set  ? 'saved key (enter new to replace)' : 'sk-ant-...';
  elEl.placeholder     = settingsState.elevenlabs.set ? 'saved key (enter new to replace)' : 'sk_...';

  updateSettingsBadge('anthropic');
  updateSettingsBadge('elevenlabs');
  document.getElementById('settings-modal').classList.add('open');
}

function closeSettings() {
  document.getElementById('settings-modal').classList.remove('open');
}

async function saveKey(keyType) {
  const inputId = keyType === 'anthropic' ? 'k-claude' : 'k-el';
  const value   = document.getElementById(inputId).value.trim();
  if (!value) return;

  const res = await window.soundmap.settingsSaveKey(keyType, value);
  if (!res.ok) return;

  // Wipe the input — key must not linger in renderer memory after this point
  document.getElementById(inputId).value = '';
  document.getElementById(inputId).placeholder = 'saved key (enter new to replace)';

  settingsState[keyType].set       = true;
  settingsState[keyType].validity  = null;
  settingsState[keyType].validating = true;
  updateSettingsBadge(keyType);

  // Refresh toolbar badges
  S.keyStatus = await window.soundmap.getKeyStatus();
  updateBadges();

  // Validate via main process — key never re-crosses to renderer
  try {
    const v = await window.soundmap.settingsValidateKey(keyType);
    settingsState[keyType].validating = false;
    settingsState[keyType].validity   = v.ok ? (v.valid ? 'valid' : 'invalid') : 'cannot_validate';
  } catch (_) {
    settingsState[keyType].validating = false;
    settingsState[keyType].validity   = 'cannot_validate';
  }
  updateSettingsBadge(keyType);
}

async function clearKey(keyType) {
  await window.soundmap.settingsClearKey(keyType);
  settingsState[keyType].set       = false;
  settingsState[keyType].validity  = null;
  settingsState[keyType].validating = false;

  const inputId = keyType === 'anthropic' ? 'k-claude' : 'k-el';
  document.getElementById(inputId).value = '';
  document.getElementById(inputId).placeholder = keyType === 'anthropic' ? 'sk-ant-...' : 'sk_...';
  updateSettingsBadge(keyType);

  S.keyStatus = await window.soundmap.getKeyStatus();
  updateBadges();
}

function updateSettingsBadge(keyType) {
  const badgeId = keyType === 'anthropic' ? 'k-claude-status' : 'k-el-status';
  const badge   = document.getElementById(badgeId);
  if (!badge) return;
  const st = settingsState[keyType];
  if (st.validating) {
    badge.className   = 'key-status-badge status-validating';
    badge.textContent = 'VALIDATING...';
  } else if (!st.set) {
    badge.className   = 'key-status-badge status-unset';
    badge.textContent = 'NOT SET';
  } else if (st.validity === 'valid') {
    badge.className   = 'key-status-badge status-valid';
    badge.textContent = 'VALID';
  } else if (st.validity === 'invalid') {
    badge.className   = 'key-status-badge status-invalid';
    badge.textContent = 'INVALID';
  } else if (st.validity === 'cannot_validate') {
    badge.className   = 'key-status-badge status-cannot-validate';
    badge.textContent = 'COULD NOT VALIDATE';
  } else {
    badge.className   = 'key-status-badge status-saved';
    badge.textContent = 'SAVED';
  }
}
function updateBadges() {
  const set = (id, cls, label) => {
    const el = document.getElementById(id);
    el.className = 'badge' + (cls ? ' ' + cls : '');
    el.textContent = label;
  };
  set('badge-claude', S.keyStatus.claude ? 'active-claude' : '', 'CLAUDE ' + (S.keyStatus.claude ? '✓' : '—'));
  set('badge-el',     S.keyStatus.el     ? 'active-el'     : '', 'EL '     + (S.keyStatus.el     ? '✓' : '—'));
  const needsKeys = !S.keyStatus.claude;
  document.getElementById('settings-btn').className = 'tb-btn' + (needsKeys ? ' needs-keys' : '');
  document.getElementById('banner').style.display   = needsKeys ? 'block' : 'none';
}
function openUrl(url) { window.soundmap.openExternal(url); }

// ─────────────────────────────────────────────────────────────────────────────
// GENRE PRESETS  (#12)
// ─────────────────────────────────────────────────────────────────────────────
function applyPreset() {
  const val = document.getElementById('genre-preset').value;
  if (!val) return;
  const cur = document.getElementById('style-constraints').value.trim();
  const add = PRESETS[val];
  document.getElementById('style-constraints').value = cur ? cur + ' ' + add : add;
  scene().style = document.getElementById('style-constraints').value;
}

// ─────────────────────────────────────────────────────────────────────────────
// FRAME RANGE / TIMECODE  (#3 #8)
// ─────────────────────────────────────────────────────────────────────────────
const FRAME_RATES = {
  '23.976': { label: '23.976', exact: 24000 / 1001, nominal: 24, dropFrame: false, supportsDropFrame: false },
  '24':     { label: '24',     exact: 24,          nominal: 24, dropFrame: false, supportsDropFrame: false },
  '25':     { label: '25',     exact: 25,          nominal: 25, dropFrame: false, supportsDropFrame: false },
  '29.97':  { label: '29.97',  exact: 30000 / 1001, nominal: 30, dropFrame: false, supportsDropFrame: true },
  '30':     { label: '30',     exact: 30,          nominal: 30, dropFrame: false, supportsDropFrame: false },
};

function getFrameRate(value, forceDropFrame = false) {
  const base = FRAME_RATES[String(value)] || FRAME_RATES['24'];
  return { ...base, dropFrame: Boolean(forceDropFrame && base.supportsDropFrame) };
}

function splitRange(rangeStr) {
  const match = String(rangeStr || '').match(/^(.*?)\s*[-–—]\s*(.*?)$/);
  return match ? [match[1], match[2]] : null;
}

/**
 * Parses a frame range string into structured frame/timecode data.
 *
 * Accepts either bare frame numbers ("1001–2000") or SMPTE timecode strings
 * ("01:00:00:00–01:00:30:00"). When a timecode string is present, the
 * drop-frame flag is inferred from the separator character (';' = drop-frame)
 * and overrides the hint in rateOrValue. Invalid timecode field values
 * (minutes > 59, seconds > 59, frame count ≥ nominal FPS, or a drop-frame
 * code at a non-skip boundary) return null. If either side uses drop-frame
 * timecode, the resolved rate for the returned object is also drop-frame.
 *
 * @param {string}        rangeStr    - Range string separated by any dash variant
 *                                      (-, –, —). Absent or empty → null.
 * @param {string|Object} rateOrValue - Frame rate hint: a label string ("24", "29.97")
 *                                      or a rate object from getFrameRate(). Used as
 *                                      the default when the range contains bare frame
 *                                      numbers; ignored when timecode strings supply
 *                                      their own drop-frame flag.
 * @returns {{ start: number, end: number, frames: number, seconds: number,
 *             rate: Object, durationTc: string } | null}
 *   Null if rangeStr is absent, either side is unparseable, or end ≤ start.
 */
function parseFrameRange(rangeStr, rateOrValue) {
  if (!rangeStr) return null;
  const parts = splitRange(rangeStr);
  if (!parts) return null;
  const hintedRate = typeof rateOrValue === 'string' ? getFrameRate(rateOrValue) : rateOrValue;

  function parseFrame(s) {
    s = s.trim();
    const tc = s.match(/^(\d{1,2}):(\d{2}):(\d{2})[:;](\d{2})$/);
    if (tc) {
      const sep = tc[0].includes(';') ? ';' : ':';
      const rate = getFrameRate(hintedRate.label, sep === ';');
      const frames = timecodeToFrames(tc.slice(1).map(Number), rate);
      return frames === null ? null : { frames, rate };
    }
    const n = parseInt(s, 10);
    return isNaN(n) ? null : { frames: n, rate: hintedRate };
  }

  const start = parseFrame(parts[0]);
  const end   = parseFrame(parts[parts.length - 1]);
  if (!start || !end) return null;
  const rate = end.rate.dropFrame || start.rate.dropFrame ? getFrameRate(hintedRate.label, true) : hintedRate;
  if (start.frames === null || end.frames === null || end.frames <= start.frames) return null;
  const frames  = end.frames - start.frames;
  const seconds = frames / rate.exact;
  return {
    start: start.frames,
    end: end.frames,
    frames,
    seconds,
    rate,
    durationTc: framesToTimecode(frames, rate),
  };
}

function timecodeToFrames([h, m, s, f], rate) {
  if ([h, m, s, f].some(n => !Number.isInteger(n) || n < 0)) return null;
  if (m > 59 || s > 59 || f >= rate.nominal) return null;

  if (!rate.dropFrame) {
    return ((h * 3600 + m * 60 + s) * rate.nominal) + f;
  }

  const dropFrames = 2;
  if (s === 0 && (m % 10) !== 0 && f < dropFrames) return null;
  const totalMinutes = h * 60 + m;
  return ((h * 3600 + m * 60 + s) * rate.nominal + f) - dropFrames * (totalMinutes - Math.floor(totalMinutes / 10));
}

/**
 * Converts a frame count to a SMPTE timecode string.
 *
 * Non-drop-frame rates produce "HH:MM:SS:FF"; 29.97 drop-frame produces
 * "HH:MM:SS;FF" (semicolon before the frame field). The drop-frame correction
 * uses constants hardcoded for 29.97 DF — passing any other rate with
 * `dropFrame: true` will yield incorrect output.
 *
 * @param {number} frames - Total frame count. Floored to an integer internally.
 * @param {Object} rate   - Rate object from getFrameRate(), with `nominal`
 *                          (integer frames per second) and `dropFrame` (boolean).
 * @returns {string} Timecode string ("HH:MM:SS:FF" / "HH:MM:SS;FF"),
 *   or '' if frames is not a finite number or is negative.
 */
function framesToTimecode(frames, rate) {
  if (!Number.isFinite(frames) || frames < 0) return '';

  if (!rate.dropFrame) {
    const nominalFrames = Math.floor(frames);
    const h = Math.floor(nominalFrames / (rate.nominal * 3600));
    const m = Math.floor(nominalFrames / (rate.nominal * 60)) % 60;
    const s = Math.floor(nominalFrames / rate.nominal) % 60;
    const f = nominalFrames % rate.nominal;
    return formatTimecodeParts(h, m, s, f, ':');
  }

  const dropFrames = 2;
  const framesPerHour = 107892;
  const framesPer24Hours = 2589408;
  const framesPer10Minutes = 17982;
  const framesPerMinute = 1798;

  let frameNumber = Math.floor(frames) % framesPer24Hours;
  const d = Math.floor(frameNumber / framesPer10Minutes);
  const m = frameNumber % framesPer10Minutes;
  const extraMinutes = m < dropFrames ? 0 : Math.floor((m - dropFrames) / framesPerMinute);
  const totalMinutes = d * 10 + extraMinutes;
  const nominalFrames = frameNumber + dropFrames * (totalMinutes - Math.floor(totalMinutes / 10));

  const h = Math.floor(nominalFrames / (rate.nominal * 3600));
  const min = Math.floor(nominalFrames / (rate.nominal * 60)) % 60;
  const s = Math.floor(nominalFrames / rate.nominal) % 60;
  const f = nominalFrames % rate.nominal;
  return formatTimecodeParts(h, min, s, f, ';');
}

function formatTimecodeParts(h, m, s, f, sep) {
  return [h, m, s].map(n => String(n).padStart(2, '0')).join(':') + sep + String(f).padStart(2, '0');
}

// BEGIN_FRAME_TO_TC
// Pure function: converts an absolute frame number to HH:MM:SS:FF.
// Same logic as src/timecode.js — inlined here since renderer.js cannot require().
function frameToTC(frame, fps) {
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
// END_FRAME_TO_TC

/**
 * Reads the #frame-start, #frame-end, and #fps DOM inputs and updates the
 * timecode display and the active scene's frameRange state.
 *
 * When both inputs parse as integers and end > start, writes
 * `{ start, end, fps: rate.exact }` to `scene().frameRange` and sets
 * #tc-display to "IN HH:MM:SS:FF  OUT HH:MM:SS:FF  DUR HH:MM:SS:FF  ·  Nf  ·  N.NNs".
 * When either input is empty, non-integer, or end ≤ start, clears #tc-display
 * and writes `{ start: null, end: null, fps: null }` to `scene().frameRange`.
 * Always writes the current fps key string to `scene().fps`.
 */
function onFrameInputChange() {
  const startVal = document.getElementById('frame-start').value;
  const endVal   = document.getElementById('frame-end').value;
  const fpsKey   = document.getElementById('fps').value;
  const disp     = document.getElementById('tc-display');
  const sc       = scene();
  const rate     = getFrameRate(fpsKey);
  const fpsNum   = rate.exact;

  const start = startVal !== '' ? parseInt(startVal, 10) : null;
  const end   = endVal   !== '' ? parseInt(endVal,   10) : null;
  const valid = start !== null && end !== null && !isNaN(start) && !isNaN(end) && end > start;

  if (valid) {
    const frames  = end - start;
    const seconds = frames / fpsNum;
    const durTc   = framesToTimecode(frames, rate);
    disp.textContent = `IN ${frameToTC(start, fpsNum)}  OUT ${frameToTC(end, fpsNum)}  DUR ${durTc}  ·  ${frames}f  ·  ${seconds.toFixed(2)}s`;
    if (sc) sc.frameRange = { start, end, fps: fpsNum };
  } else {
    disp.textContent = '';
    if (sc) sc.frameRange = { start: null, end: null, fps: null };
  }
  if (sc) sc.fps = fpsKey;
}

// ─────────────────────────────────────────────────────────────────────────────
// MULTI-SCENE  (#5)
// ─────────────────────────────────────────────────────────────────────────────
function renderSceneTabs() {
  const bar = document.getElementById('scene-tabs');
  bar.querySelectorAll('.scene-tab').forEach(t => t.remove());

  S.scenes.forEach((sc, i) => {
    const tab = document.createElement('button');
    tab.className = 'scene-tab' + (i === S.activeScene ? ' active' : '');
    tab.dataset.action = 'switch-scene';
    tab.dataset.sceneIndex = String(i);

    const name = document.createElement('span');
    name.className = 'tab-name';
    name.title = sc.name || '';
    name.textContent = sc.name || '';
    tab.appendChild(name);

    if (S.scenes.length > 1) {
      const close = document.createElement('span');
      close.className = 'tab-x';
      close.dataset.action = 'remove-scene';
      close.dataset.sceneIndex = String(i);
      close.textContent = '✕';
      tab.appendChild(close);
    }

    bar.insertBefore(tab, document.getElementById('add-scene-btn'));
  });
}

function switchScene(i) {
  saveCurrentFormToScene();
  S.activeScene = i;
  renderSceneTabs();
  loadSceneIntoForm(i);
}

function addScene() {
  saveCurrentFormToScene();
  S.scenes.push(newScene('Scene ' + (S.scenes.length + 1)));
  S.activeScene = S.scenes.length - 1;
  renderSceneTabs();
  loadSceneIntoForm(S.activeScene);
}

function removeScene(e, i) {
  e.stopPropagation();
  if (S.scenes.length === 1) return;
  const sc = S.scenes[i];
  if (sc.result !== null && !confirm('Remove this scene and its brief?')) return;
  S.scenes.splice(i, 1);
  if (S.activeScene >= S.scenes.length) S.activeScene = S.scenes.length - 1;
  renderSceneTabs();
  loadSceneIntoForm(S.activeScene);
}

let _renameSceneIndex = null;

function renameScene(i) {
  _renameSceneIndex = i;
  const sc  = S.scenes[i];
  const cur = S.projectMode ? (sc.heading || '') : (sc.name || '');
  const inp = document.getElementById('rename-input');
  inp.value       = cur;
  inp.placeholder = cur || 'Untitled';
  document.getElementById('rename-modal').classList.add('open');
  setTimeout(() => { inp.select(); inp.focus(); }, 50);
}

function closeRenameModal() {
  document.getElementById('rename-modal').classList.remove('open');
  _renameSceneIndex = null;
}

function doRenameScene() {
  const i   = _renameSceneIndex;
  const inp = document.getElementById('rename-input');
  const val = inp.value.trim() || inp.placeholder || 'Untitled';
  closeRenameModal();
  if (i === null || !S.scenes[i]) return;
  if (S.projectMode) {
    S.scenes[i].heading = val.toUpperCase();
    const headText = document.getElementById('scene-heading-text');
    if (headText && i === S.activeScene) headText.textContent = S.scenes[i].heading;
    renderSceneList();
    setProjectDirty(true);
    triggerAutoSave();
  } else {
    S.scenes[i].name = val;
    renderSceneTabs();
  }
}

function saveCurrentFormToScene() {
  const sc = scene();
  if (!sc) return;
  if (!S.projectMode) sc.desc = document.getElementById('scene-desc').value;
  sc.fps   = document.getElementById('fps').value;
  sc.style = document.getElementById('style-constraints').value;
  sc.notes = document.getElementById('scene-notes').value;
  _syncFrameRangeFromInputs(sc);
}

function _syncFrameRangeFromInputs(sc) {
  const startVal = document.getElementById('frame-start').value;
  const endVal   = document.getElementById('frame-end').value;
  const fpsKey   = document.getElementById('fps').value;
  const rate     = getFrameRate(fpsKey);
  const start    = startVal !== '' ? parseInt(startVal, 10) : null;
  const end      = endVal   !== '' ? parseInt(endVal,   10) : null;
  const valid    = start !== null && end !== null && !isNaN(start) && !isNaN(end) && end > start;
  sc.frameRange  = valid ? { start, end, fps: rate.exact } : { start: null, end: null, fps: null };
  sc.fps         = fpsKey;
}

function loadSceneIntoForm(i) {
  const sc = S.scenes[i];
  const fr = sc.frameRange || {};
  document.getElementById('scene-desc').value          = sc.desc  || '';
  document.getElementById('frame-start').value         = fr.start != null ? String(fr.start) : '';
  document.getElementById('frame-end').value           = fr.end   != null ? String(fr.end)   : '';
  document.getElementById('fps').value                 = sc.fps   || '23.976';
  document.getElementById('style-constraints').value   = sc.style || '';
  document.getElementById('scene-notes').value         = sc.notes || '';
  document.getElementById('genre-preset').value        = '';
  onFrameInputChange();
  if (sc.result) { renderResults(i); setMode('results'); }
  else setMode('empty');
}

// ─────────────────────────────────────────────────────────────────────────────
// SESSIONS  (#1)
// ─────────────────────────────────────────────────────────────────────────────
function saveSession() {
  saveCurrentFormToScene();
  const defaultName = S.scenes[0].name + (S.scenes.length > 1 ? ' +' + (S.scenes.length-1) : '');
  openNameModal(defaultName);
}

function openNameModal(defaultName) {
  const inp = document.getElementById('nm-input');
  inp.value = defaultName || '';
  inp.placeholder = defaultName || 'Untitled';
  document.getElementById('name-modal').classList.add('open');
  setTimeout(() => { inp.select(); inp.focus(); }, 50);
}

function closeNameModal() {
  document.getElementById('name-modal').classList.remove('open');
}

async function doSaveSession() {
  const inp  = document.getElementById('nm-input');
  const name = inp.value.trim() || inp.placeholder || 'Untitled';
  closeNameModal();
  const id = await window.soundmap.saveSession({ id: S.sessionId || null, name, scenes: S.scenes });
  S.sessionId = id;
  const btn  = document.getElementById('save-btn');
  const prev = btn.textContent;
  btn.textContent = '✓ SAVED';
  setTimeout(() => btn.textContent = prev, 1500);
}

async function openSessions() {
  const list = await window.soundmap.listSessions();
  const el   = document.getElementById('sessions-list');
  el.replaceChildren();
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'sp-empty';
    empty.textContent = 'NO SAVED SESSIONS';
    el.appendChild(empty);
  } else {
    list.forEach(s => {
      const d = document.createElement('div');
      d.className = 'session-item';
      d.dataset.action = 'load-session';
      d.dataset.sessionId = s.id;
      const dt = new Date(s.savedAt).toLocaleDateString('en-CA', { year:'numeric', month:'short', day:'numeric' });

      const name = document.createElement('div');
      name.className = 'si-name';
      name.textContent = s.name || 'Untitled';

      const meta = document.createElement('div');
      meta.className = 'si-meta';
      meta.textContent = `${s.sceneCount} scene${s.sceneCount!==1?'s':''} · ${dt}`;

      const del = document.createElement('button');
      del.className = 'si-del';
      del.dataset.action = 'delete-session';
      del.dataset.sessionId = s.id;
      del.textContent = '✕';

      d.append(name, meta, del);
      el.appendChild(d);
    });
  }
  document.getElementById('sessions-modal').classList.add('open');
}
function closeSessions() { document.getElementById('sessions-modal').classList.remove('open'); }

async function loadSessionById(id) {
  const data = await window.soundmap.loadSession(id);
  if (!data) return;
  S.scenes      = data.scenes || [newScene()];
  S.sessionId   = data.id;
  S.activeScene = 0;
  closeSessions();
  renderSceneTabs();
  loadSceneIntoForm(0);
}

async function delSession(e, id) {
  e.stopPropagation();
  await window.soundmap.deleteSession(id);
  openSessions();
}

// ─────────────────────────────────────────────────────────────────────────────
// EXPORT  (#2)
// ─────────────────────────────────────────────────────────────────────────────
async function doExport() {
  const sc = scene();
  if (!sc.result) {
    showToast('Nothing to export — run an analysis first.');
    return;
  }
  const pdfHtml   = buildBriefHTML(sc);
  const safeName  = toSafeStem(sc.name || 'soundmap_brief');
  const pdfResult = await window.soundmap.exportPDF({ html: pdfHtml, defaultName: safeName });
  if (!pdfResult?.ok) return;

  const audioFiles = [];
  Object.entries(sc.layerData).forEach(([i, ld]) => {
    if (ld.el?.status === 'ready' && ld.el.blob) {
      const label = toSafeStem(sc.result.layers[i]?.label || 'layer_' + i);
      audioFiles.push({ name: label + '.mp3', blob: ld.el.blob });
    }
  });
  if (!audioFiles.length) return;
  const files = await Promise.all(audioFiles.map(async f => ({
    name: f.name, buffer: await f.blob.arrayBuffer(),
  })));
  showExportProgress(`Exporting audio (${files.length} file${files.length !== 1 ? 's' : ''})`);
  const audioResult = await window.soundmap.exportAudio(files);
  hideExportProgress();
  if (!audioResult?.ok) return;
  if (audioResult.cancelled) {
    showToast(`Audio export stopped — ${audioResult.written} of ${files.length} files saved`);
  } else {
    showToast(`${audioResult.written} audio file${audioResult.written !== 1 ? 's' : ''} exported`, 6000, {
      label: 'REVEAL',
      onClick: () => window.soundmap.showInFolder(audioResult.dir),
    });
  }
}

/**
 * Builds a self-contained HTML document for a scene's sound design brief,
 * suitable for PDF export via Electron's webContents.printToPDF().
 *
 * Reads the current UI theme (dark/light) to match export colours to what the
 * user sees on screen. Does not read sc.layerData — audio state is not
 * included in the export.
 *
 * @param {Object}   sc              - Scene object.
 * @param {Object}   sc.result       - Parsed Claude response. Must contain `layers[]`,
 *                                     `scene_summary`, and `emotional_tone`.
 *                                     `editorial_notes` is optional; omitted if absent.
 * @param {Object[]} sc.result.layers - Each layer must have `category`, `label`,
 *                                     `description`, `timing`, and `priority`.
 *                                     Priority colours: essential → red, important → yellow,
 *                                     anything else → muted.
 * @param {string}   [sc.name]       - Scene name rendered in the document heading.
 * @returns {string} A complete `<!DOCTYPE html>` document as a string.
 */
function buildBriefHTML(sc) {
  const r  = sc.result;
  const dk = isDark();
  const bg = dk ? '#080808' : '#ffffff';
  const fg = dk ? '#c0c0c0' : '#1a1a1a';
  const dm = dk ? '#444'    : '#888';
  const bd = dk ? '#1a1a1a' : '#e0e0e0';

  const layersHTML = (r.layers || []).map(l => {
    const cat = CAT[l.category] || CAT.SFX;
    const tc  = dk ? cat.text : cat.textL;
    const bc  = dk ? cat.border : cat.borderL;
    const priColor = l.priority==='essential' ? '#ff4d4d' : l.priority==='important' ? '#ffcc33' : dm;
    return `<div style="margin-bottom:10px;padding:10px 12px;border:1px solid ${bd};border-left:3px solid ${priColor};border-radius:4px">
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px">
        <span style="font-size:8px;letter-spacing:2px;padding:2px 5px;border:1px solid ${bc};border-radius:2px;color:${tc}">${esc(l.category)}</span>
        <strong style="font-size:12px;color:${fg}">${esc(l.label)}</strong>
        <span style="font-size:8px;color:${dm};margin-left:auto">${esc(l.priority)}</span>
      </div>
      <p style="font-size:11px;color:${dm};line-height:1.6;margin-bottom:3px">${esc(l.description)}</p>
      <p style="font-size:9px;color:${dk?'#333':'#aaa'};font-style:italic">${esc(l.timing)}</p>
    </div>`;
  }).join('');

  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>
  body{background:${bg};color:${fg};font-family:'Courier New',monospace;padding:36px 48px;font-size:11px;line-height:1.6}
  h1{font-size:18px;letter-spacing:6px;margin-bottom:3px}
  h2{font-size:9px;letter-spacing:4px;color:${dm};margin-bottom:22px}
  .lbl{font-size:8px;letter-spacing:3px;color:${dm};margin-bottom:8px}
  .box{padding:11px 14px;border:1px solid ${bd};border-radius:4px;margin-bottom:18px}
  .ed{padding:11px 14px;border:1px solid ${bd};border-radius:4px;margin-top:10px;color:${dm};font-style:italic;font-size:11px}
</style></head><body>
<h1>SOUNDMAP</h1>
<h2>SOUND DESIGN BRIEF — ${esc(sc.name).toUpperCase()}</h2>
<div class="lbl">BRIEF</div>
<div class="box">
  <p style="font-size:13px;margin-bottom:4px">${esc(r.scene_summary||'')}</p>
  <p style="font-size:10px;color:${dm};font-style:italic">Tone: ${esc(r.emotional_tone||'')}</p>
</div>
<div class="lbl">LAYERS</div>
${layersHTML}
${r.editorial_notes ? `<div class="lbl" style="margin-top:14px">EDITORIAL NOTES</div><div class="ed">${esc(r.editorial_notes)}</div>` : ''}
</body></html>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// ANALYZE — streaming  (#11)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Triggers a streaming Claude analysis for the active freeform (non-project) scene.
 *
 * Guards: returns early if `scene().desc` is empty, or opens Settings if the
 * Claude key is absent. Clears `sc.result` and `sc.layerData` before the call.
 *
 * Sends `anthropic:analyze` via `window.soundmap.analyzeScene()` with the scene
 * description, optional frame range and fps, style constraints, editor notes,
 * and `CLAUDE_SYSTEM` as the system prompt. Stream deltas arrive over the
 * `anthropic:stream` IPC event, accumulate in the module-level `activeAnalyzeText`,
 * and are shown in #stream-preview (last 120 chars).
 *
 * On success, sets `sc.result` to the parsed Claude JSON object and switches
 * the UI to results mode. On failure, calls `showErr()` with a user-friendly
 * message. Never returns a value.
 */
async function _analyzeScene() {
  saveCurrentFormToScene();
  const sc = scene();
  if (!sc.desc.trim()) return;
  if (!S.keyStatus.claude) { openSettings(); return; }

  sc.result    = null;
  sc.layerData = {};
  setMode('analyzing');

  const fpsKey  = sc.fps || '23.976';
  const rate    = getFrameRate(fpsKey);
  const fr      = sc.frameRange;
  const hasRange = fr?.start != null && fr?.end != null && fr?.fps;
  const frames  = hasRange ? fr.end - fr.start : null;
  const seconds = hasRange ? frames / fr.fps : null;
  const rateLabel = rate.dropFrame ? `${rate.label} DF` : rate.label;
  const durNote = hasRange ? `Duration: ${seconds.toFixed(2)}s (${frames} frames @ ${rateLabel} fps).` : '';
  const rangeStr = hasRange ? `${fr.start}–${fr.end}` : 'full scene';

  const btn = document.getElementById('generate-btn');
  if (btn) btn.disabled = true;

  activeAnalyzeRequestId = 'an_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  activeAnalyzeText = '';

  try {
    const scenePrompt = sc.notes?.trim()
      ? `${sc.desc}\n\nEditor notes: ${sc.notes.trim()}`
      : sc.desc;
    const res = await window.soundmap.analyzeScene({
      requestId: activeAnalyzeRequestId,
      scene: buildBriefPrompt(null, scenePrompt),
      range: rangeStr,
      fps: fpsKey,
      durationNote: durNote,
      style: sc.style,
      systemPrompt: CLAUDE_SYSTEM,
    });
    if (!res.ok) { showErr(friendlyError(res.code || res.error || res.reason)); return; }

    sc.result = res.result;
    renderResults(S.activeScene);
    setMode('results');
  } catch(err) {
    showErr(friendlyError(err.message));
  } finally {
    activeAnalyzeRequestId = null;
    if (btn) btn.disabled = false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// GENERATE ALL  (#10)
// ─────────────────────────────────────────────────────────────────────────────
async function generateAll() {
  const sc = scene();
  if (!sc.result || !S.keyStatus.el) return;
  for (let i = 0; i < sc.result.layers.length; i++) {
    const ld = sc.layerData[i] || {};
    if (!ld.el || ld.el.status === 'error') await genEL(i);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// UI STATE MACHINE
// ─────────────────────────────────────────────────────────────────────────────
function setMode(mode) {
  const show = (id, v) => { const el = document.getElementById(id); if (el) el.style.display = v; };
  show('empty-state',     mode === 'empty'     ? 'flex' : 'none');
  show('analyzing-state', mode === 'analyzing' ? 'flex' : 'none');
  show('error-box',       'none');
  show('summary',         mode === 'results'   ? 'block': 'none');
  show('layers',          mode === 'results'   ? 'flex' : 'none');
  show('add-layer-row',   mode === 'results'   ? 'flex' : 'none');
  show('results-header',  mode === 'results'   ? 'flex' : 'none');
  show('export-btn',      mode === 'results'   ? ''     : 'none');
  show('gen-all-btn',     mode === 'results'   ? ''     : 'none');

  const btn = document.getElementById('generate-btn');
  btn.disabled    = mode === 'analyzing';
  btn.textContent = mode === 'analyzing' ? 'READING SCENE...' : 'GENERATE BRIEF';
  if (mode === 'analyzing') {
    document.getElementById('stream-preview').textContent = '';
  }
  if (mode === 'empty') updateEmptyState();
}

function showErr(msg) {
  const b = document.getElementById('error-box');
  b.textContent = msg; b.style.display = 'block';
  document.getElementById('analyzing-state').style.display = 'none';
  document.getElementById('empty-state').style.display     = 'none';
  document.getElementById('generate-btn').disabled    = false;
  document.getElementById('generate-btn').textContent = 'GENERATE BRIEF';
}

// ─────────────────────────────────────────────────────────────────────────────
// RENDER  (#6 #9 #14 #16)
// ─────────────────────────────────────────────────────────────────────────────
function renderResults(scIdx) {
  const sc = S.scenes[scIdx];
  const r  = sc.result;
  // Persist result as brief in project mode
  if (S.projectMode && r && !sc.brief) { sc.brief = r; }
  document.getElementById('s-text').textContent = r.scene_summary  || '';
  document.getElementById('s-tone').textContent = 'Tone: ' + (r.emotional_tone || '');
  const sceneLabel = S.projectMode ? (sc.heading || sc.name || '').toUpperCase() : (sc.name || '').toUpperCase();
  document.getElementById('rh-label-text').textContent = sceneLabel;

  const list = document.getElementById('layers');
  list.replaceChildren();
  (r.layers || []).forEach((layer, i) => buildLayerEl(layer, i, sc, list));

  const ed = document.getElementById('editorial');
  if (r.editorial_notes) {
    document.getElementById('e-text').textContent = r.editorial_notes;
    ed.style.display = 'block';
  } else { ed.style.display = 'none'; }
}

function buildLayerEl(layer, i, sc, container) {
  const dark = isDark();
  const cat  = CAT[layer.category] || CAT.SFX;
  const catBorder = dark ? cat.border : cat.borderL;
  const catText   = dark ? cat.text   : cat.textL;

  const div = createNode('div', { className: 'layer', id: `layer-${i}` });
  div.dataset.priority = layer.priority || 'nice-to-have';

  const header = createNode('div', { className: 'layer-hd' });
  header.dataset.action = 'toggle-layer';
  header.dataset.layerIndex = String(i);

  const badge = createNode('div', { className: 'cat-badge', text: layer.category || '' });
  badge.style.color = catText;
  badge.style.borderColor = catBorder;

  const name = createNode('div', { className: 'layer-name', text: layer.label || '' });
  const timing = createNode('div', { className: 'layer-timing', text: layer.timing || '' });
  const controls = createNode('div', { className: 'layer-controls' });
  controls.append(
    actionButton('button', 'lc-btn', 'move-layer', { layerIndex: i, direction: -1 }, '↑', { title: 'Move up' }),
    actionButton('button', 'lc-btn', 'move-layer', { layerIndex: i, direction: 1 }, '↓', { title: 'Move down' }),
    actionButton('button', 'lc-btn del', 'delete-layer', { layerIndex: i }, '✕', { title: 'Remove layer' }),
  );
  const chev = createNode('div', { className: 'chev', id: `chev-${i}`, text: '▼' });
  header.append(badge, name, timing, controls, chev);

  const body = createNode('div', { className: 'layer-bd', id: `bd-${i}` });
  body.style.borderColor = catBorder;

  const description = layerTextarea(i, 'description', 'l-edit', 'Layer description...', layer.description, 2);

  const meta = createNode('div', { className: 'l-meta' });
  meta.append(
    metaStat('TIMING', layer.timing || ''),
    metaStat('PRIORITY', layer.priority || ''),
  );

  body.append(
    description,
    meta,
    createProviderSection('ELEVENLABS GENERATE', layerTextarea(i, 'elevenlabs_prompt', 'l-edit prompt', 'ElevenLabs sound generation prompt...', layer.elevenlabs_prompt, 2), buildELView(i, layer, sc, cat, dark), `el-${i}`),
  );

  if (S.sfxAvailable) {
    const label = createSectionLabel('SFXSCOUT');
    label.appendChild(createNode('span', {
      text: 'LOCAL',
      style: { fontSize: '0.4rem', letterSpacing: '1px', color: '#cc88ff' },
    }));
    body.append(createCustomSection(
      label,
      layerTextarea(i, 'sfxscout_query', 'l-edit query-field', 'Local library search...', layer.sfxscout_query || '', 1),
      buildSFXView(i, layer, sc),
      `sfx-${i}`,
    ));
  }

  div.append(header, body);
  container.appendChild(div);
}

function buildELView(i, layer, sc, cat, dark) {
  if (!S.keyStatus.el) return actionButton('button', 'btn', 'open-settings', {}, '⚙ ADD ELEVENLABS KEY', { style: { color: 'var(--dim)' } });
  const ld = (sc.layerData[i] || {}).el;
  const tc = dark ? cat.text : cat.textL;
  const bc = dark ? cat.border : cat.borderL;
  if (!ld) return actionButton('button', 'btn', 'generate-el', { layerIndex: i }, '▶ GENERATE', { style: { color: tc } });
  if (ld.status === 'generating') return statusText('GENERATING...');
  if (ld.status === 'error') return inlineErrorWithRetry('Failed - check key/quota', 'generate-el', { layerIndex: i }, tc);
  if (ld.status === 'ready') return audioRow({
    borderColor: bc,
    playId: `el-${i}`,
    url: ld.audioUrl,
    label: layer.label || '',
    actions: [
      actionButton('button', 'btn sm', 'download-el', { layerIndex: i }, '↓', { style: { color: tc } }),
      actionButton('button', 'btn sm', 'generate-el', { layerIndex: i }, '↻', { style: { color: 'var(--dim)' } }),
    ],
  });
  return document.createTextNode('');
}

function buildSFXView(i, layer, sc) {
  const ld    = (sc.layerData[i] || {}).sfx;
  const query = layer.sfxscout_query || '';
  const wrap  = createNode('div', {});

  // Local search state
  let localView;
  if (!ld) {
    localView = actionButton('button', 'btn', 'search-sfx', { layerIndex: i }, '⌕ SEARCH LOCAL', { style: { color: '#cc88ff' } });
  } else if (ld.status === 'searching') {
    localView = statusText('SEARCHING...');
  } else if (ld.status === 'error') {
    localView = inlineErrorWithRetry(ld.reason || 'Search failed', 'search-sfx', { layerIndex: i }, '#cc88ff');
  } else if (ld.status === 'ready') {
    if (!ld.results.length) {
      localView = smallNote('No results in library.');
    } else {
      const list = createNode('div', { className: 'fs-list' });
      ld.results.forEach((r, ri) => {
        const item      = createNode('div', { className: 'sfx-item' });
        const name      = createNode('div', { className: 'sfx-name', text: r.filename || '' });
        name.title      = r.path || '';
        const exportBtn = actionButton('button', 'btn-circ sfx-export', 'export-sfx-file', { filePath: r.path || '' }, '↓', { title: 'Save file…', style: { color: '#cc88ff' } });
        item.append(
          playButton(`sfx-${i}-${ri}`, r.url || ''),
          name,
          createNode('div', { className: 'sfx-dur', text: r.duration ? `${r.duration.toFixed(1)}s` : '' }),
          createNode('span', { className: 'sfx-badge', text: 'LOCAL' }),
          exportBtn,
        );
        list.appendChild(item);
      });
      list.appendChild(actionButton('button', 'btn sm', 'search-sfx', { layerIndex: i }, '↻', { style: { color: '#cc88ff', marginTop: '3px' } }));
      localView = list;
    }
  } else {
    localView = document.createTextNode('');
  }

  wrap.appendChild(localView);

  // Open in SFXScout — fires sfxscout:// URL scheme (works independently of CLI)
  if (query) {
    wrap.appendChild(actionButton(
      'button', 'btn sm', 'open-in-sfxscout', { layerIndex: i },
      '↗ OPEN IN SFXSCOUT',
      { style: { color: '#cc88ff', display: 'block', marginTop: '5px', letterSpacing: '1px' } },
    ));
  }

  return wrap;
}

function refreshLayer(i) {
  const sc    = scene();
  if (!sc.result) return;
  const layer = sc.result.layers[i];
  if (!layer) return;
  const dark = isDark();
  const cat  = CAT[layer.category] || CAT.SFX;

  const elEl  = document.getElementById(`el-${i}`);
  const sfxEl = document.getElementById(`sfx-${i}`);
  if (elEl)  replaceChildrenSafe(elEl, buildELView(i, layer, sc, cat, dark));
  if (sfxEl) replaceChildrenSafe(sfxEl, buildSFXView(i, layer, sc));
}

// ─────────────────────────────────────────────────────────────────────────────
// LAYER OPERATIONS  (#6)
// ─────────────────────────────────────────────────────────────────────────────
function toggleLayer(i) {
  const bd   = document.getElementById(`bd-${i}`);
  const chev = document.getElementById(`chev-${i}`);
  const lel  = document.getElementById(`layer-${i}`);
  const dark = isDark();
  const cat  = CAT[scene().result.layers[i].category] || CAT.SFX;
  const open = bd.classList.contains('open');

  document.querySelectorAll('.layer-bd').forEach(b => b.classList.remove('open'));
  document.querySelectorAll('.chev').forEach(c => c.textContent = '▼');
  document.querySelectorAll('.layer').forEach(l => { l.style.borderColor=''; l.style.background=''; });

  if (!open) {
    bd.classList.add('open');
    chev.textContent   = '▲';
    lel.style.borderColor = dark ? cat.border : cat.borderL;
    lel.style.background  = dark ? cat.bg     : cat.bgL;
  }
}

function moveLayer(e, i, dir) {
  e.stopPropagation();
  const sc     = scene();
  const layers = sc.result.layers;
  const newIdx = i + dir;
  if (newIdx < 0 || newIdx >= layers.length) return;
  [layers[i], layers[newIdx]] = [layers[newIdx], layers[i]];
  const tmp = sc.layerData[i];
  sc.layerData[i]      = sc.layerData[newIdx];
  sc.layerData[newIdx] = tmp;
  renderResults(S.activeScene);
}

function deleteLayer(e, i) {
  e.stopPropagation();
  const sc     = scene();
  const layers = sc.result.layers;
  if (i < 0 || i >= layers.length) { console.warn('deleteLayer: index out of bounds', i); return; }
  // Revoke blob URL for the layer being removed
  const deletedUrl = sc.layerData[i]?.el?.audioUrl;
  if (deletedUrl) URL.revokeObjectURL(deletedUrl);
  layers.splice(i, 1);
  // Re-index layerData
  const newLD = {};
  Object.entries(sc.layerData).forEach(([k, v]) => {
    const ki = parseInt(k);
    if (ki < i) newLD[ki] = v;
    else if (ki > i) newLD[ki-1] = v;
  });
  sc.layerData = newLD;
  renderResults(S.activeScene);
}

function updateLayerField(i, field, value) {
  const sc = scene();
  if (sc.result?.layers[i]) sc.result.layers[i][field] = value;
}

function addLayer() {
  const sc = scene();
  if (!sc.result) return;
  const cat = document.getElementById('new-layer-cat').value;
  sc.result.layers.push({
    category:'', label:'New Layer', description:'', timing:'throughout',
    elevenlabs_prompt:'', sfxscout_query:'', priority:'nice-to-have',
  });
  // Set category after push so we can reference index
  const idx = sc.result.layers.length - 1;
  sc.result.layers[idx].category = cat;
  renderResults(S.activeScene);
}

// ─────────────────────────────────────────────────────────────────────────────
// ELEVENLABS  (#3 #13)
// ─────────────────────────────────────────────────────────────────────────────
async function genEL(i) {
  const sc       = scene();
  const layer    = sc.result.layers[i];
  const fr       = sc.frameRange;
  const seconds  = (fr?.start != null && fr?.end != null && fr?.fps)
    ? (fr.end - fr.start) / fr.fps
    : null;
  const duration = seconds != null
    ? Math.max(ELEVENLABS_DURATION_MIN_S, Math.min(ELEVENLABS_DURATION_MAX_S, seconds))
    : ELEVENLABS_DURATION_FALLBACK_S;
  const influence = parseFloat(document.getElementById('el-influence').value) || EL_INFLUENCE_DEFAULT;

  if (!sc.layerData[i]) sc.layerData[i] = {};
  sc.layerData[i].el = { status: 'generating' };
  refreshLayer(i);

  try {
    const res = await window.soundmap.generateSound({
      text: layer.elevenlabs_prompt,
      durationSeconds: duration,
      promptInfluence: influence,
    });
    if (!res.ok) throw new Error(res.reason || 'generation_failed');
    const blob = new Blob([res.buffer], { type: res.contentType || 'audio/mpeg' });
    const existingUrl = sc.layerData[i]?.el?.audioUrl;
    if (existingUrl) URL.revokeObjectURL(existingUrl);
    sc.layerData[i].el = { status:'ready', audioUrl: URL.createObjectURL(blob), blob };
  } catch(e) {
    sc.layerData[i].el = { status: 'error' };
  }
  refreshLayer(i);
}

// ─────────────────────────────────────────────────────────────────────────────
// SFXSCOUT  (#16)
// ─────────────────────────────────────────────────────────────────────────────
async function searchSFX(i) {
  const sc    = scene();
  const layer = sc.result.layers[i];
  const query = layer.sfxscout_query || layer.label;
  if (!sc.layerData[i]) sc.layerData[i] = {};
  sc.layerData[i].sfx = { status: 'searching', results: [] };
  refreshLayer(i);
  const res = await window.soundmap.sfxSearch(query);
  sc.layerData[i].sfx = res.ok
    ? { status: 'ready',  results: res.results || [] }
    : { status: 'error',  reason:  res.reason  || 'unknown' };
  refreshLayer(i);
}

async function exportSfxFile(filePath) {
  if (!filePath) return;
  await window.soundmap.exportSfxFile(filePath);
}

function openInSFXScout(i) {
  const layer = scene()?.result?.layers?.[i];
  const query = layer?.sfxscout_query || layer?.label;
  if (!query) return;
  window.soundmap.sfxOpenUrl(query).catch(() => {});
}

// ─────────────────────────────────────────────────────────────────────────────
// PLAYBACK
// ─────────────────────────────────────────────────────────────────────────────
let playingAudio = null, playingId = null;
function playAudio(url, id) {
  if (playingId === id) {
    stopAudio();
    return;
  }
  stopAudio();
  const a = new Audio(url); a.play();
  playingAudio = a; playingId = id;
  const b = document.getElementById('play-' + id);
  if (b) b.textContent = '■';
  a.onended = () => { playingId = null; if (b) b.textContent = '▶'; };
}
function stopAudio() {
  if (playingAudio) { playingAudio.pause(); playingAudio.src = ''; }
  if (playingId) { const b = document.getElementById('play-' + playingId); if (b) b.textContent = '▶'; }
  playingId = null;
}

function dlAudio(i) {
  const sc = scene();
  const ld = (sc.layerData[i] || {}).el;
  if (!ld?.blob) return;
  const label = toSafeStem(sc.result.layers[i].label || 'layer');
  const url = URL.createObjectURL(ld.blob);
  const a = document.createElement('a');
  a.href = url; a.download = label + '.mp3'; a.click();
  URL.revokeObjectURL(url);
}

// ─────────────────────────────────────────────────────────────────────────────
// DOM HELPERS
// ─────────────────────────────────────────────────────────────────────────────
function createNode(tag, options = {}) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.id) node.id = options.id;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.attrs) {
    Object.entries(options.attrs).forEach(([key, value]) => {
      if (value !== undefined && value !== null) node.setAttribute(key, String(value));
    });
  }
  if (options.style) Object.assign(node.style, options.style);
  if (options.dataset) {
    Object.entries(options.dataset).forEach(([key, value]) => {
      if (value !== undefined && value !== null) node.dataset[key] = String(value);
    });
  }
  return node;
}

function actionButton(tag, className, action, dataset, text, options = {}) {
  const attrs = { ...(options.attrs || {}) };
  if (options.title) attrs.title = options.title;
  const button = createNode(tag, {
    className,
    text,
    style: options.style,
    attrs,
  });
  button.dataset.action = action;
  Object.entries(dataset || {}).forEach(([key, value]) => {
    button.dataset[key] = String(value);
  });
  return button;
}

function layerTextarea(layerIndex, field, className, placeholder, value, rows) {
  const textarea = createNode('textarea', {
    className,
    attrs: { rows, placeholder },
    dataset: { layerIndex, layerField: field },
  });
  textarea.value = value || '';
  return textarea;
}

function metaStat(label, value) {
  const wrap = createNode('span');
  wrap.append(
    createNode('span', { className: 'ml', text: `${label} ` }),
    document.createTextNode(value || ''),
  );
  return wrap;
}

function createSectionLabel(text) {
  return createNode('div', { className: 'sec-label', text });
}

function createProviderSection(labelText, inputNode, contentNode, contentId) {
  return createCustomSection(createSectionLabel(labelText), inputNode, contentNode, contentId);
}

function createCustomSection(labelNode, inputNode, contentNode, contentId) {
  const section = createNode('div', { className: 'section' });
  const content = createNode('div', { id: contentId });
  replaceChildrenSafe(content, contentNode);
  section.append(labelNode, inputNode, content);
  return section;
}

function replaceChildrenSafe(parent, child) {
  if (child instanceof Node) parent.replaceChildren(child);
  else parent.replaceChildren();
}

function statusText(text) {
  return createNode('span', {
    className: 'pulse',
    text,
    style: { fontSize: '8px', color: 'var(--label)', letterSpacing: '2px' },
  });
}

function inlineErrorWithRetry(message, action, dataset, buttonColor) {
  const wrap = createNode('div');
  wrap.append(
    createNode('span', { text: message, style: { fontSize: '9px', color: '#ff4d4d' } }),
    document.createTextNode(' '),
    actionButton('button', 'btn sm', action, dataset, '↻', { style: { color: buttonColor, marginLeft: '6px' } }),
  );
  return wrap;
}

function smallNote(text) {
  return createNode('div', { text, style: { fontSize: '9px', color: 'var(--label)' } });
}

function playButton(playId, url) {
  return actionButton('button', 'btn-circ', 'play-audio', { playId, url }, '▶', { attrs: { id: `play-${playId}` } });
}

function audioRow({ borderColor, playId, url, label, actions }) {
  const row = createNode('div', { className: 'audio-row', style: { borderColor } });
  row.append(
    playButton(playId, url),
    createNode('div', { className: 'audio-lbl', text: label || '' }),
    ...(actions || []),
  );
  return row;
}

// ─────────────────────────────────────────────────────────────────────────────
// UTIL
// ─────────────────────────────────────────────────────────────────────────────

function friendlyError(codeOrReason) {
  const c = String(codeOrReason || '');
  if (c.includes('401')) return 'API key invalid — check your key in Settings';
  if (c.includes('429')) return 'Rate limit hit — wait a moment and try again';
  if (c === 'TIMEOUT')   return 'Request timed out — check your connection and retry';
  if (c === 'ENOENT')    return 'File not found — it may have been moved or deleted';
  if (c === 'PARSE_ERROR') return 'Something went wrong — please try again';
  return 'Something went wrong — please try again';
}

// ── Export progress overlay ───────────────────────────────────────────────────

function showExportProgress(label, { indeterminate = false } = {}) {
  exportCancelled = false;
  document.getElementById('ep-title').textContent = label.toUpperCase();
  const bar = document.getElementById('ep-bar');
  bar.style.width = '0%';
  bar.style.transition = indeterminate ? 'none' : 'width 0.25s ease';
  document.getElementById('ep-detail').textContent = '';
  document.getElementById('export-progress-modal').classList.add('open');
}

function updateExportProgress(current, total, detail = '') {
  const pct = total > 0 ? Math.round((current / total) * 100) : 0;
  document.getElementById('ep-bar').style.width = pct + '%';
  document.getElementById('ep-detail').textContent = detail;
}

function hideExportProgress() {
  document.getElementById('export-progress-modal').classList.remove('open');
}

function cancelExport() {
  exportCancelled = true;
  window.soundmap.cancelExport().catch(() => {});
  hideExportProgress();
  showToast('Export cancelled');
}

// ─────────────────────────────────────────────────────────────────────────────

function showToast(msg, duration = 4000, action = null) {
  let toast = document.getElementById('sm-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'sm-toast';
    toast.style.cssText = 'position:fixed;bottom:20px;right:20px;background:#2a2a2a;color:#c0c0c0;padding:8px 14px;border-radius:4px;font-size:11px;letter-spacing:1px;z-index:9999;display:none;font-family:var(--font-mono);border:1px solid #444;align-items:center;gap:10px;max-width:420px';
    document.body.appendChild(toast);
  }
  toast.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = msg;
  toast.appendChild(span);
  if (action) {
    const btn = document.createElement('button');
    btn.textContent = action.label;
    btn.style.cssText = 'background:none;border:1px solid #666;color:#aaa;font-family:var(--font-mono);font-size:9px;letter-spacing:1px;padding:2px 8px;border-radius:2px;cursor:pointer;flex-shrink:0';
    btn.onclick = action.onClick;
    toast.appendChild(btn);
  }
  toast.style.display = action ? 'flex' : 'block';
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { toast.style.display = 'none'; }, duration);
}

function esc(s) {
  return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function toSafeStem(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '') || 'soundmap';
}

// =============================================================================
// v0.3.0 — SCRIPT PIPELINE
// =============================================================================

// ─────────────────────────────────────────────────────────────────────────────
// PROJECT MODE HELPERS
// ─────────────────────────────────────────────────────────────────────────────

function setProjectDirty(dirty) {
  S.projectDirty = dirty;
  const dot = document.getElementById('unsaved-dot');
  if (dot) dot.classList.toggle('visible', dirty);
}

function enterProjectMode(projectData, filePath) {
  S.projectMode     = true;
  S.projectFilePath = filePath || null;
  S.projectData     = projectData;
  S.scenes          = projectData.scenes || [];
  S.activeScene     = 0;

  // Swap titlebar buttons
  const show  = (id, v) => { const el = document.getElementById(id); if (el) el.style.display = v ? '' : 'none'; };
  show('save-btn',           false);
  show('load-btn',           false);
  show('load-script-btn',    false);
  show('new-project-btn',    true);
  show('open-project-btn',   true);
  show('save-project-btn',   true);
  show('export-btn',         false);
  show('export-project-btn', true);
  show('export-csv-btn',     true);
  show('export-txt-btn',     true);

  // Show scene list panel, hide scene tabs
  document.getElementById('scene-list-pane').classList.add('visible');
  document.getElementById('scene-tabs').style.display = 'none';

  renderSceneList();
  if (S.scenes.length > 0) {
    switchScriptScene(0);
  } else {
    setMode('empty');
    updateEmptyState();
  }
  setProjectDirty(false);
}

function exitProjectMode() {
  S.projectMode      = false;
  S.projectFilePath  = null;
  S.projectData      = null;
  S.scenes           = [newScene()];
  S.activeScene      = 0;

  const show = (id, v) => { const el = document.getElementById(id); if (el) el.style.display = v ? '' : 'none'; };
  show('save-btn',           true);
  show('load-btn',           true);
  show('new-project-btn',    false);
  show('open-project-btn',   false);
  show('save-project-btn',   false);
  show('export-btn',         false);
  show('export-project-btn', false);
  show('export-csv-btn',     false);
  show('export-txt-btn',     false);

  document.getElementById('scene-list-pane').classList.remove('visible');
  document.getElementById('scene-tabs').style.display = '';
  document.getElementById('scene-heading-block').classList.remove('visible');
  document.getElementById('action-text-block').classList.remove('visible');
  document.getElementById('mark-complete-btn').classList.remove('visible');

  renderSceneTabs();
  loadSceneIntoForm(0);
  setProjectDirty(false);
}

// ─────────────────────────────────────────────────────────────────────────────
// SCENE LIST RENDERING  (Step 6)
// ─────────────────────────────────────────────────────────────────────────────

function getFilteredScenes() {
  const text   = S.sceneFilter.toLowerCase().trim();
  const status = S.sceneStatusFilter;
  return S.scenes.reduce((acc, sc, i) => {
    if (sc.status === 'removed') return acc; // removed scenes rendered separately
    const matchText = !text || [
      sc.location  || '',
      sc.heading   || '',
      sc.timeOfDay || '',
      String(sc.sceneNumber || i + 1),
    ].some(s => s.toLowerCase().includes(text));
    const matchStatus = !status || sc.status === status;
    if (matchText && matchStatus) acc.push({ sc, i });
    return acc;
  }, []);
}

function renderSceneList() {
  const body  = document.getElementById('scene-list-body');
  const count = document.getElementById('scene-list-count');
  if (!body) return;

  const all      = S.scenes;
  const filtered = getFilteredScenes();
  const active   = all.filter(s => s.status !== 'removed');
  count.textContent = `${filtered.length} of ${active.length} scenes`;

  body.replaceChildren();

  if (all.length === 0) {
    const empty = document.createElement('div');
    empty.style.cssText = 'padding:24px 10px;text-align:center;font-size:0.5rem;letter-spacing:1px;color:var(--label);font-family:var(--font-mono);line-height:2.2';
    empty.innerHTML = 'NO SCENES<br><span style="font-size:0.46rem;color:var(--dimmer)">LOAD A SCRIPT TO GET STARTED</span>';
    body.appendChild(empty);
    return;
  }

  if (filtered.length === 0) {
    const msg = document.createElement('div');
    msg.style.cssText = 'padding:20px 10px;text-align:center;font-size:0.5rem;letter-spacing:1px;color:var(--label);font-family:var(--font-mono)';
    msg.textContent = 'NO SCENES MATCH';
    body.appendChild(msg);
    return;
  }

  filtered.forEach(({ sc, i }) => {
    const card = document.createElement('div');
    card.className = 'scene-card' + (i === S.activeScene ? ' active' : '');
    card.dataset.action      = 'switch-script-scene';
    card.dataset.sceneIndex  = String(i);

    const dot = document.createElement('div');
    dot.className = 'sc-dot ' + (sc.status || 'not_started');

    const info = document.createElement('div');
    info.className = 'sc-info';

    const num = document.createElement('div');
    num.className = 'sc-num';
    num.textContent = 'SC ' + (sc.sceneNumber || i + 1);

    const locRow = document.createElement('div');
    locRow.style.display = 'flex'; locRow.style.alignItems = 'center'; locRow.style.gap = '3px';

    if (sc.intExt) {
      const ie = document.createElement('span');
      ie.className = 'sc-ie ' + (sc.intExt.toUpperCase() === 'EXT' ? 'ext' : 'int');
      ie.textContent = sc.intExt.toUpperCase();
      locRow.appendChild(ie);
    }

    const loc = document.createElement('span');
    loc.className = 'sc-loc';
    loc.textContent = sc.location || sc.heading || '';
    locRow.appendChild(loc);

    const tod = document.createElement('div');
    tod.className = 'sc-tod';
    tod.textContent = sc.timeOfDay || '';

    info.append(num, locRow);
    if (sc.timeOfDay) info.appendChild(tod);

    if (sc.soundscapeTags?.length) {
      const tags = document.createElement('div');
      tags.className = 'sc-tags';
      sc.soundscapeTags.slice(0, 3).forEach(t => {
        const tag = document.createElement('span');
        tag.className = 'sc-tag';
        tag.textContent = t;
        tags.appendChild(tag);
      });
      info.appendChild(tags);
    }

    const renameBtn = document.createElement('button');
    renameBtn.className = 'sc-rename-btn';
    renameBtn.title = 'Rename scene';
    renameBtn.textContent = '✎';
    renameBtn.dataset.action     = 'rename-scene';
    renameBtn.dataset.sceneIndex = String(i);

    card.append(dot, info, renameBtn);

    if (sc.enriching) {
      const enrichBadge = document.createElement('div');
      enrichBadge.className = 'sc-badge-enriching';
      enrichBadge.textContent = 'ENRICHING…';
      card.appendChild(enrichBadge);
    } else if (sc.enrichmentFailed) {
      const failBadge = document.createElement('div');
      failBadge.className = 'sc-badge-failed';
      failBadge.textContent = 'RETRY';
      failBadge.dataset.action  = 'retry-enrich-scene';
      failBadge.dataset.sceneId = sc.id;
      card.appendChild(failBadge);
    }

    body.appendChild(card);
  });

  // Removed scenes — appended at the bottom with distinct visual treatment
  const removedScenes = all.reduce((acc, sc, i) => {
    if (sc.status === 'removed') acc.push({ sc, i });
    return acc;
  }, []);

  if (removedScenes.length > 0) {
    const divider = document.createElement('div');
    divider.style.cssText = 'padding:6px 10px 4px;font-size:0.44rem;letter-spacing:1.4px;color:var(--muted);font-family:var(--font-mono);border-top:1px solid var(--border);margin-top:6px';
    divider.textContent = 'REMOVED FROM SCRIPT';
    body.appendChild(divider);

    removedScenes.forEach(({ sc, i }) => {
      const card = document.createElement('div');
      card.className = 'scene-card removed';

      const badge = document.createElement('div');
      badge.className = 'sc-badge-removed';
      badge.textContent = 'REMOVED';

      const info = document.createElement('div');
      info.className = 'sc-info';

      const num = document.createElement('div');
      num.className = 'sc-num';
      num.textContent = 'SC ' + (sc.sceneNumber || i + 1);

      const locRow = document.createElement('div');
      locRow.style.cssText = 'display:flex;align-items:center;gap:3px';

      const loc = document.createElement('span');
      loc.className = 'sc-loc';
      loc.textContent = sc.location || sc.heading || '';
      locRow.appendChild(loc);

      info.append(num, locRow);
      card.append(badge, info);
      body.appendChild(card);
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SCENE NAVIGATION — SCRIPT MODE  (Step 7)
// ─────────────────────────────────────────────────────────────────────────────

function switchScriptScene(i) {
  saveWorkspaceToScene();
  S.activeScene = i;
  renderSceneList();
  loadScriptSceneIntoWorkspace(i);
}

function saveWorkspaceToScene() {
  const sc = S.scenes[S.activeScene];
  if (!sc) return;
  sc.style = document.getElementById('style-constraints').value;
  sc.notes = document.getElementById('scene-notes').value;
  if (!S.projectMode) {
    sc.desc = document.getElementById('scene-desc').value;
  }
  _syncFrameRangeFromInputs(sc);
}

function loadScriptSceneIntoWorkspace(i) {
  const sc = S.scenes[i];

  // Heading block
  const headBlock = document.getElementById('scene-heading-block');
  const headText  = document.getElementById('scene-heading-text');
  const headTags  = document.getElementById('scene-heading-tags');
  const statusLbl = document.getElementById('scene-status-label');
  headBlock.classList.add('visible');
  headText.textContent = sc.heading || '';
  statusLbl.textContent = sc.status === 'complete' ? '✓ COMPLETE' : sc.status === 'in_progress' ? '● IN PROGRESS' : '';
  statusLbl.style.color = sc.status === 'complete' ? '#44bb44' : sc.status === 'in_progress' ? '#cc8833' : 'var(--muted)';

  headTags.replaceChildren();
  (sc.soundscapeTags || []).forEach(t => {
    const tag = document.createElement('span');
    tag.className = 'sc-tag';
    tag.textContent = t;
    headTags.appendChild(tag);
  });

  // Tag edit input — pre-fill from scene; don't overwrite if user has focus
  const tagsInput = document.getElementById('scene-tags-input');
  if (tagsInput && document.activeElement !== tagsInput) {
    tagsInput.value = (sc.soundscapeTags || []).join(', ');
    tagsInput.style.display = '';
  }

  // Action text block
  const actionBlock   = document.getElementById('action-text-block');
  const actionContent = document.getElementById('action-text-content');
  const actionToggle  = document.getElementById('action-text-toggle');
  if (sc.actionText) {
    actionBlock.classList.add('visible');
    actionContent.textContent = sc.actionText;
    actionContent.classList.remove('open');
    actionToggle.textContent = '▶ ACTION TEXT';
  } else {
    actionBlock.classList.remove('visible');
  }

  // Scene description (read-only in script mode — derived from script).
  // Backward-compat: legacy .soundmap files used desc instead of actionText.
  document.getElementById('scene-desc').value = sc.actionText !== undefined
    ? (sc.actionText ? `${sc.heading}\n\n${sc.actionText}` : sc.heading || '')
    : (sc.desc || sc.heading || '');

  // Frame range, fps, style/notes
  const fr = sc.frameRange || {};
  const projectFps = S.projectData?.fps ? String(S.projectData.fps) : '23.976';
  document.getElementById('frame-start').value       = fr.start != null ? String(fr.start) : '';
  document.getElementById('frame-end').value         = fr.end   != null ? String(fr.end)   : '';
  document.getElementById('fps').value               = sc.fps || projectFps;
  document.getElementById('style-constraints').value = sc.style || '';
  document.getElementById('scene-notes').value       = sc.notes || '';
  document.getElementById('genre-preset').value      = '';
  onFrameInputChange();

  // Mark complete button
  const mcBtn = document.getElementById('mark-complete-btn');
  mcBtn.classList.add('visible');
  if (sc.status === 'complete') {
    mcBtn.textContent = '✓ COMPLETE';
    mcBtn.classList.add('done');
  } else {
    mcBtn.textContent = '✓ MARK SCENE COMPLETE';
    mcBtn.classList.remove('done');
  }

  // Results
  if (sc.brief) {
    sc.result = sc.brief;
    renderResults(i);
    setMode('results');
  } else {
    sc.result = null;
    setMode('empty');
  }
}

function markSceneComplete() {
  const sc = S.scenes[S.activeScene];
  if (!sc || sc.status === 'complete') return;
  sc.status      = 'complete';
  sc.completedAt = new Date().toISOString();
  if (sc.brief) sc.brief = sc.result || sc.brief;
  setProjectDirty(true);
  renderSceneList();
  loadScriptSceneIntoWorkspace(S.activeScene);
  triggerAutoSave();

  // Auto-advance to next incomplete scene
  const currentIdx = S.activeScene;
  const nextIdx = S.scenes.findIndex(
    (s, i) => i > currentIdx && (s.status === 'not_started' || s.status === 'in_progress')
  );
  if (nextIdx !== -1) {
    setTimeout(() => switchScriptScene(nextIdx), 400);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ACTION TEXT TOGGLE
// ─────────────────────────────────────────────────────────────────────────────

function toggleActionText() {
  const content = document.getElementById('action-text-content');
  const toggle  = document.getElementById('action-text-toggle');
  const open    = content.classList.toggle('open');
  toggle.textContent = (open ? '▼' : '▶') + ' ACTION TEXT';
}

// ─────────────────────────────────────────────────────────────────────────────
// SCRIPT IMPORT FLOW  (Step 8)
// ─────────────────────────────────────────────────────────────────────────────

async function loadScript() {
  const result = await window.soundmap.scriptOpenDialog();
  if (!result.ok) return;

  let scenes, warnings = [];

  if (result.format === 'fountain') {
    const parsed = await window.soundmap.scriptParseFountain(result.text);
    if (!parsed.ok) { alert('Failed to parse Fountain file: ' + parsed.reason); return; }
    scenes = parsed.scenes;
    if (!scenes.length) warnings.push('No scene headings found in file.');
    warnings.push(...(parsed.warnings || []));
  } else if (result.format === 'pdf') {
    if (result.isScanned) {
      showScannedPDFWarning();
      return;
    }
    setMode('analyzing');
    document.getElementById('analyzing-label').textContent = 'PARSING SCRIPT...';
    const requestId = 'pdf_' + Date.now();
    window.soundmap.onScriptParseStream(() => {}); // absorb stream
    const parsed = await window.soundmap.scriptParsePDF({ text: result.text, requestId });
    setMode('empty');
    if (!parsed.ok) { alert('Failed to parse PDF: ' + parsed.reason); return; }
    warnings.push(...(parsed.warnings || []));
    scenes = parsed.scenes.map((s, idx) => ({
      id:           'scene_' + String(s.sceneNumber || idx + 1).padStart(3, '0'),
      sceneNumber:  s.sceneNumber || String(idx + 1),
      heading:      (s.heading || '').toUpperCase(),
      intExt:       s.intExt || '',
      location:     s.location || s.heading || '',
      timeOfDay:    s.timeOfDay || '',
      actionText:   s.actionText || '',
      pageRange:    '',
      status:       'not_started',
      soundscapeTags: [], suggestedMood: '', dominantLayers: [],
      brief: null, notes: '', createdAt: null, completedAt: null,
      frameRange: { start: null, end: null, fps: 23.976 },
      range: '', fps: '23.976', style: '', layerData: {},
    }));
  } else {
    return;
  }

  // Re-import: project already has active scenes — show diff modal instead.
  const activeScenes = S.projectMode
    ? S.scenes.filter(s => s.status !== 'removed')
    : [];

  if (activeScenes.length > 0) {
    const mergeResult = mergeScenes(S.scenes, scenes);
    S.pendingReimport = { mergeResult, filename: result.filename };
    showReimportModal(result.filename, mergeResult);
    return;
  }

  S.pendingImport = { scenes, filename: result.filename, warnings };
  showImportModal(result.filename, scenes, warnings);
}

function showImportModal(filename, scenes, warnings) {
  document.getElementById('import-modal-sub').textContent =
    `${scenes.length} scene${scenes.length !== 1 ? 's' : ''} detected in ${filename}`;

  const warnEl = document.getElementById('import-modal-warning');
  if (warnings.length) {
    warnEl.style.display = '';
    warnEl.textContent   = warnings.join(' — ');
  } else {
    warnEl.style.display = 'none';
  }

  // showScannedPDFWarning renders into import-scene-list — clearing it covers any error state

  document.getElementById('import-confirm-btn').style.display = '';
  renderImportSceneList();
  document.getElementById('import-modal').classList.add('open');
}

function renderImportSceneList() {
  const scenes = S.pendingImport?.scenes || [];
  const list   = document.getElementById('import-scene-list');
  list.replaceChildren();

  scenes.forEach((s, idx) => {
    const row = document.createElement('div');
    row.className = 'ip-scene-row';

    const num = document.createElement('span');
    num.className = 'ip-scene-num';
    num.textContent = idx + 1;

    const head = document.createElement('span');
    head.className = 'ip-scene-head';
    head.textContent = s.heading;
    head.title = 'Click to edit';
    head.style.cursor = 'text';
    head.addEventListener('click', () => startImportHeadingEdit(head, s));

    const ie = document.createElement('span');
    ie.className = 'ip-scene-ie';
    ie.textContent = s.intExt || '—';

    const actions = document.createElement('div');
    actions.className = 'ip-row-actions';

    if (idx < scenes.length - 1) {
      const mergeBtn = document.createElement('button');
      mergeBtn.className = 'ip-row-btn';
      mergeBtn.textContent = '↓ MERGE';
      mergeBtn.title = 'Merge with next scene';
      mergeBtn.addEventListener('click', () => importMergeWithNext(idx));
      actions.appendChild(mergeBtn);
    }

    const insertBtn = document.createElement('button');
    insertBtn.className = 'ip-row-btn';
    insertBtn.textContent = '+ INSERT';
    insertBtn.title = 'Insert a blank scene after this one';
    insertBtn.addEventListener('click', () => importInsertAfter(idx));
    actions.appendChild(insertBtn);

    const delBtn = document.createElement('button');
    delBtn.className = 'ip-row-btn danger';
    delBtn.textContent = '×';
    delBtn.title = 'Remove from import';
    delBtn.addEventListener('click', () => importDeleteScene(idx));
    actions.appendChild(delBtn);

    row.append(num, head, ie, actions);
    list.appendChild(row);
  });

  // Keep sub count in sync after mutations
  const sub2 = document.getElementById('import-modal-sub');
  if (sub2) {
    const filename = S.pendingImport?.filename || '';
    sub2.textContent = `${scenes.length} scene${scenes.length !== 1 ? 's' : ''} detected${filename ? ' in ' + filename : ''}`;
  }
}

function startImportHeadingEdit(headSpan, sceneObj) {
  const input = document.createElement('input');
  input.className = 'ip-head-edit';
  input.value = sceneObj.heading;
  headSpan.replaceWith(input);
  input.focus();
  input.select();
  const commit = () => {
    const val = input.value.trim().toUpperCase();
    if (val) sceneObj.heading = val;
    renderImportSceneList();
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter')  input.blur();
    if (e.key === 'Escape') { renderImportSceneList(); } // cancel
  });
}

function importMergeWithNext(idx) {
  const scenes = S.pendingImport?.scenes;
  if (!scenes || idx >= scenes.length - 1) return;
  const a = scenes[idx];
  const b = scenes[idx + 1];
  a.actionText = [a.actionText, b.actionText].filter(Boolean).join('\n\n');
  scenes.splice(idx + 1, 1);
  renderImportSceneList();
}

function importInsertAfter(idx) {
  const scenes = S.pendingImport?.scenes;
  if (!scenes) return;
  scenes.splice(idx + 1, 0, {
    id:          'scene_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    sceneNumber: '',
    heading:     'NEW SCENE',
    intExt:      '',
    location:    '',
    timeOfDay:   '',
    actionText:  '',
    pageRange:   '',
    status:      'not_started',
    soundscapeTags: [],
    brief:       null,
    notes:       '',
    createdAt:   null,
    completedAt: null,
  });
  renderImportSceneList();
}

function importDeleteScene(idx) {
  const scenes = S.pendingImport?.scenes;
  if (!scenes) return;
  scenes.splice(idx, 1);
  renderImportSceneList();
}

function closeImportModal() {
  document.getElementById('import-modal').classList.remove('open');
}

// ─────────────────────────────────────────────────────────────────────────────
// RE-IMPORT MODAL — script revised into existing project
// ─────────────────────────────────────────────────────────────────────────────

function showReimportModal(filename, mergeResult) {
  const { scenes, added, removed, updated, preserved } = mergeResult;

  const parts = [];
  if (added.length)     parts.push(`${added.length} scene${added.length !== 1 ? 's' : ''} added`);
  if (removed.length)   parts.push(`${removed.length} removed`);
  if (updated.length)   parts.push(`${updated.length} updated`);
  if (preserved.length) parts.push(`${preserved.length} unchanged`);

  document.getElementById('reimport-modal-sub').textContent =
    `${filename} — ${parts.join(', ') || 'no changes detected'}`;

  const addedSet   = new Set(added);
  const removedSet = new Set(removed);
  const updatedSet = new Set(updated);

  const list = document.getElementById('reimport-scene-list');
  list.replaceChildren();

  scenes.forEach(s => {
    let diffType = null;
    if (addedSet.has(s.id))   diffType = 'added';
    else if (removedSet.has(s.id)) diffType = 'removed';
    else if (updatedSet.has(s.id)) diffType = 'updated';
    else return; // unchanged — not listed

    const row   = document.createElement('div');
    row.className = `ip-scene-row ${diffType}`;

    const num   = document.createElement('span');
    num.className = 'ip-scene-num';
    num.textContent = s.sceneNumber || '';

    const head  = document.createElement('span');
    head.className = 'ip-scene-head';
    head.textContent = s.heading || '';

    const badge = document.createElement('span');
    badge.className = `ip-diff-badge ${diffType}`;
    badge.textContent = diffType.toUpperCase();

    row.append(num, head, badge);
    list.appendChild(row);
  });

  if (list.children.length === 0) {
    const msg = document.createElement('div');
    msg.style.cssText = 'padding:20px;text-align:center;font-size:0.52rem;color:var(--muted);font-family:var(--font-mono)';
    msg.textContent = 'NO CHANGES DETECTED';
    list.appendChild(msg);
  }

  document.getElementById('reimport-modal').classList.add('open');
}

function closeReimportModal() {
  document.getElementById('reimport-modal').classList.remove('open');
  S.pendingReimport = null;
}

async function applyReimport() {
  if (!S.pendingReimport) return;
  const { mergeResult } = S.pendingReimport;
  closeReimportModal();

  S.scenes = mergeResult.scenes;
  if (S.projectData) S.projectData.scenes = S.scenes;

  const firstActive = S.scenes.findIndex(s => s.status !== 'removed');
  S.activeScene = Math.max(0, firstActive);

  setProjectDirty(true);
  renderSceneList();
  if (firstActive >= 0) {
    loadScriptSceneIntoWorkspace(firstActive);
  }
  triggerAutoSave();

  // Enrich newly added / updated scenes
  runEnrichmentQueue();
}

async function confirmImport() {
  if (!S.pendingImport) return;
  const { scenes } = S.pendingImport;

  S.pendingImport = null;
  closeImportModal();

  const projectData = {
    version: '0.3.0',
    projectName: scenes[0]?.heading?.split(' — ')[0] || 'Untitled Project',
    createdAt: new Date().toISOString(),
    lastModified: new Date().toISOString(),
    scenes,
  };

  enterProjectMode(projectData, null);
  setProjectDirty(true);

  // Prompt to save
  const saved = await saveProjectAs();
  if (saved) setProjectDirty(false);

  // Start background enrichment
  runEnrichmentQueue();
}

// ─────────────────────────────────────────────────────────────────────────────
// BACKGROUND ENRICHMENT QUEUE  (Step 9)
// Queue runs in main.js; renderer sends a batch then reacts to progress events.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Dispatches unenriched scenes to the main-process enrichment queue.
 *
 * Collects all non-removed scenes in `S.scenes` that have no `soundscapeTags`,
 * are not currently flagged `enriching`, and have not previously failed enrichment.
 * Each is mapped to `{ id, heading, actionText }` (falls back to `sc.desc` when
 * `sc.actionText` is undefined) and sent via `window.soundmap.queueEnrichment()`.
 *
 * Does nothing if `S.projectMode` is false. Does not update scene state directly;
 * enrichment results arrive asynchronously via `handleEnrichProgress()`.
 */
function runEnrichmentQueue() {
  if (!S.projectMode) return;
  const toEnrich = S.scenes
    .filter(sc =>
      sc.status !== 'removed' &&
      !sc.soundscapeTags?.length &&
      !sc.enriching &&
      !sc.enrichmentFailed,
    )
    .map(sc => ({ id: sc.id, heading: sc.heading, actionText: sc.actionText ?? sc.desc ?? '' }));
  if (toEnrich.length) window.soundmap.queueEnrichment(toEnrich);
}

function handleEnrichProgress({ id, status, enrichment }) {
  const idx = S.scenes.findIndex(s => s.id === id);
  if (idx === -1) return;
  const sc = S.scenes[idx];

  if (status === 'enriching') {
    sc.enriching = true;
    sc.enrichmentFailed = false;
  } else if (status === 'done') {
    sc.enriching = false;
    if (enrichment && !sc.isEditing) {
      sc.soundscapeTags = enrichment.soundscapeTags || [];
      sc.suggestedMood  = enrichment.suggestedMood  || '';
      sc.dominantLayers = enrichment.dominantLayers || [];
      renderSceneList();
      if (idx === S.activeScene) loadScriptSceneIntoWorkspace(idx);
      return;
    }
  } else {
    sc.enriching = false;
    sc.enrichmentFailed = true;
  }

  const card = document.querySelector(`.scene-card[data-scene-index="${idx}"]`);
  if (!card) { renderSceneList(); return; }
  card.querySelectorAll('.sc-badge-enriching, .sc-badge-failed').forEach(el => el.remove());
  if (sc.enriching) {
    const badge = document.createElement('div');
    badge.className = 'sc-badge-enriching';
    badge.textContent = 'ENRICHING…';
    card.appendChild(badge);
  } else if (sc.enrichmentFailed) {
    const badge = document.createElement('div');
    badge.className = 'sc-badge-failed';
    badge.textContent = 'RETRY';
    badge.dataset.action = 'retry-enrich-scene';
    badge.dataset.sceneId = sc.id;
    card.appendChild(badge);
  }
}

function retryEnrichScene(sceneId) {
  const sc = S.scenes.find(s => s.id === sceneId);
  if (!sc) return;
  sc.enrichmentFailed = false;
  sc.enriching = false;
  window.soundmap.queueEnrichment([{
    id: sc.id,
    heading: sc.heading,
    actionText: sc.actionText ?? sc.desc ?? '',
  }]);
}

// ─────────────────────────────────────────────────────────────────────────────
// ENHANCED BRIEF GENERATION  (Step 10)
// ─────────────────────────────────────────────────────────────────────────────

// Extended system prompt for script mode
const CLAUDE_SYSTEM_SCRIPT = CLAUDE_SYSTEM + `

You are working from a screenplay scene. The scene heading, action text, location, time of day, and pre-analyzed soundscape tags are provided. Use all of this context to produce a richer, more specific brief than you would from a bare description.`;

// ── buildBriefPrompt ──────────────────────────────────────────────────────────
// Pure function: scene object + user description → prompt string for payload.scene.
// When sceneObj.heading is absent (freeform/ad-hoc mode) returns userDesc unchanged
// so the Claude call is identical to v0.2.0.
// BEGIN_BUILD_BRIEF_PROMPT
function buildBriefPrompt(sceneObj, userDesc) {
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

/**
 * Triggers a streaming Claude analysis for the active scene in project/script mode.
 *
 * Differs from `_analyzeScene()` in four ways:
 * 1. Uses `CLAUDE_SYSTEM_SCRIPT` (the base system prompt extended with screenplay-
 *    context instructions) rather than `CLAUDE_SYSTEM`.
 * 2. Builds the scene prompt via `buildBriefPrompt(sc, sc.desc)`, which packages
 *    the scene's heading, setting, action text, soundscape tags, mood, frame range,
 *    and editor notes into a structured block.
 * 3. Advances a `not_started` scene to `in_progress` and records `sc.createdAt`.
 * 4. On success, persists the result to both `sc.result` (for immediate rendering)
 *    and `sc.brief` (for project persistence), marks the project dirty, and
 *    triggers an auto-save.
 *
 * Opens Settings if the Claude key is absent. Never returns a value.
 */
// Override analyze() for script mode
async function analyzeScriptScene() {
  saveWorkspaceToScene();
  const sc = S.scenes[S.activeScene];
  if (!S.keyStatus.claude) { openSettings(); return; }

  // Mark as in_progress if not already complete
  if (sc.status === 'not_started') {
    sc.status = 'in_progress';
    sc.createdAt = new Date().toISOString();
    setProjectDirty(true);
    renderSceneList();
  }

  sc.result    = null;
  sc.layerData = {};
  setMode('analyzing');

  const fpsKey   = sc.fps || '23.976';
  const rate     = getFrameRate(fpsKey);
  const fr       = sc.frameRange;
  const hasRange = fr?.start != null && fr?.end != null && fr?.fps;
  const frames   = hasRange ? fr.end - fr.start : null;
  const seconds  = hasRange ? frames / fr.fps : null;
  const rateLabel = rate.dropFrame ? `${rate.label} DF` : rate.label;
  const durNote  = hasRange ? `Duration: ${seconds.toFixed(2)}s (${frames} frames @ ${rateLabel} fps).` : '';
  const rangeStr = hasRange ? `${fr.start}–${fr.end}` : 'full scene';

  const btn = document.getElementById('generate-btn');
  if (btn) btn.disabled = true;

  activeAnalyzeRequestId = 'an_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  activeAnalyzeText = '';

  try {
    const res = await window.soundmap.analyzeScene({
      requestId:    activeAnalyzeRequestId,
      scene:        buildBriefPrompt(sc, sc.desc),
      range:        rangeStr,
      fps:          fpsKey,
      durationNote: durNote,
      style:        '',
      systemPrompt: CLAUDE_SYSTEM_SCRIPT,
    });
    if (!res.ok) { showErr(friendlyError(res.code || res.error || res.reason)); return; }

    sc.result = res.result;
    sc.brief  = res.result; // persist in the scene object
    setProjectDirty(true);
    triggerAutoSave();
    renderResults(S.activeScene);
    setMode('results');
  } catch(err) {
    showErr(friendlyError(err.message));
  } finally {
    activeAnalyzeRequestId = null;
    if (btn) btn.disabled = false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SEARCH / FILTER  (Step 14)
// ─────────────────────────────────────────────────────────────────────────────

function onSceneSearchInput(value) {
  S.sceneFilter = value;
  const clearBtn = document.getElementById('scene-search-clear');
  if (clearBtn) clearBtn.style.display = value ? '' : 'none';
  renderSceneList();
}

function clearSceneFilter() {
  S.sceneFilter = '';
  const input = document.getElementById('scene-list-search');
  if (input) input.value = '';
  const clearBtn = document.getElementById('scene-search-clear');
  if (clearBtn) clearBtn.style.display = 'none';
  renderSceneList();
}

function onSceneFilterStatus(status) {
  S.sceneStatusFilter = status;
  // Update filter button active states
  document.querySelectorAll('.sl-filter-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.status === status);
  });
  renderSceneList();
}

// ─────────────────────────────────────────────────────────────────────────────
// PROJECT SAVE / LOAD  (Steps 12, 13)
// ─────────────────────────────────────────────────────────────────────────────

function buildProjectPayload() {
  return {
    ...S.projectData,
    version: '0.3.0',
    lastModified: new Date().toISOString(),
    scenes: S.scenes.map(sc => {
      // Don't persist transient runtime data (layerData audio blobs, result duplicates,
      // enrichment in-progress flags). Exclude legacy desc — canonical data lives in heading + actionText.
      const { layerData, desc, enriching, enrichmentFailed, ...rest } = sc; // eslint-disable-line no-unused-vars
      return rest;
    }),
  };
}

async function saveProjectAs() {
  const project = buildProjectPayload();
  const res = await window.soundmap.projectSaveDialog(project);
  if (!res.ok) return false;
  S.projectFilePath = res.filePath;
  setProjectDirty(false);
  showSaveIndicator();
  return true;
}

async function saveProject() {
  if (!S.projectMode) { saveSession(); return; }
  if (!S.projectFilePath) { return saveProjectAs(); }
  const project = buildProjectPayload();
  const res = await window.soundmap.projectSave(S.projectFilePath, project);
  if (res.ok) {
    setProjectDirty(false);
    showSaveIndicator();
  } else {
    throw new Error(res.reason || 'Write failed');
  }
}

async function openProject() {
  const res = await window.soundmap.projectOpenDialog();
  if (!res.ok) return;
  enterProjectMode(res.project, res.filePath);
}

async function newProject() {
  if (S.projectDirty) {
    if (!confirm('You have unsaved changes. Discard and create a new project?')) return;
  }
  showNewProjectModal();
}

async function loadRecentProject(filePath, exists) {
  if (!exists) {
    if (!confirm(`Project not found at:\n${filePath}\n\nRemove it from the recent list?`)) return;
    try { await window.projectAPI.removeRecent(filePath); } catch (_) {}
    await renderRecentProjectsInHome();
    return;
  }
  const res = await window.soundmap.projectLoad(filePath);
  if (!res.ok) {
    try { await window.projectAPI.removeRecent(filePath); } catch (_) {}
    await renderRecentProjectsInHome();
    showToast('Project not found — it may have been moved or deleted.');
    return;
  }
  closeSessions();
  enterProjectMode(res.project, res.filePath);
}

// ─────────────────────────────────────────────────────────────────────────────
// DEBOUNCE UTILITY
// ─────────────────────────────────────────────────────────────────────────────
// BEGIN_DEBOUNCE
// Same logic as src/utils.js — inlined here since renderer.js cannot require().
function debounce(fn, ms) {
  let timer = null;
  return function debounced(...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), ms);
  };
}
// END_DEBOUNCE

// ─────────────────────────────────────────────────────────────────────────────
// SCRIPT MERGER  (inlined from src/scriptMerger.js)
// Same logic as src/scriptMerger.js — inlined here since renderer.js cannot require().
// ─────────────────────────────────────────────────────────────────────────────
// BEGIN_SCRIPT_MERGER
const POSITION_FALLBACK_THRESHOLD = 0.3;
const FUZZY_HEADING_THRESHOLD     = 0.85;
const FUZZY_HEADING_MIN_LEN       = 10;

function normalizeHeading(h) {
  return String(h || '')
    .toUpperCase()
    .replace(/\./g, '')
    .replace(/[-–—,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function headingEditDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      curr[j] = a[i - 1] === b[j - 1]
        ? prev[j - 1]
        : 1 + Math.min(prev[j], curr[j - 1], prev[j - 1]);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

function mergeScenes(existingScenes, incomingScenes) {
  const byHeading = new Map();
  const byNumber  = new Map();

  existingScenes.forEach(sc => {
    if (sc.status === 'removed') return;
    if (sc.heading)     byHeading.set(sc.heading, sc);
    if (sc.sceneNumber) byNumber.set(String(sc.sceneNumber), sc);
  });

  const matchedExistingIds = new Set();
  const matched = new Map();

  for (let i = 0; i < incomingScenes.length; i++) {
    const inc = incomingScenes[i];

    // 1. Exact heading match
    if (inc.heading && byHeading.has(inc.heading)) {
      const ex = byHeading.get(inc.heading);
      if (!matchedExistingIds.has(ex.id)) {
        matched.set(i, { existing: ex, reason: 'heading' });
        matchedExistingIds.add(ex.id);
        continue;
      }
    }

    // 2. Scene-number match
    const incNum = String(inc.sceneNumber || '');
    if (incNum && byNumber.has(incNum)) {
      const ex = byNumber.get(incNum);
      if (!matchedExistingIds.has(ex.id) && ex.heading !== inc.heading) {
        matched.set(i, { existing: ex, reason: 'number' });
        matchedExistingIds.add(ex.id);
        continue;
      }
    }

    // 3. Fuzzy heading match — catches typos + punctuation/spacing differences
    const normInc = normalizeHeading(inc.heading);
    if (normInc.length >= FUZZY_HEADING_MIN_LEN) {
      let bestScore = 0;
      let bestEx    = null;
      let exactNorm = null;

      for (const [heading, ex] of byHeading) {
        if (matchedExistingIds.has(ex.id)) continue;
        const normEx = normalizeHeading(heading);
        if (normEx === normInc) { exactNorm = ex; break; }
        if (normEx.length >= FUZZY_HEADING_MIN_LEN) {
          const dist  = headingEditDistance(normInc, normEx);
          const score = 1 - dist / Math.max(normInc.length, normEx.length);
          if (score > bestScore) { bestScore = score; bestEx = ex; }
        }
      }

      const fuzzy = exactNorm ?? (bestScore >= FUZZY_HEADING_THRESHOLD ? bestEx : null);
      if (fuzzy && !matchedExistingIds.has(fuzzy.id)) {
        matched.set(i, { existing: fuzzy, reason: 'fuzzy' });
        matchedExistingIds.add(fuzzy.id);
        continue;
      }
    }
  }

  const unmatchedIncoming = [];
  for (let i = 0; i < incomingScenes.length; i++) {
    if (!matched.has(i)) unmatchedIncoming.push(i);
  }

  const fractionUnmatched = incomingScenes.length > 0
    ? unmatchedIncoming.length / incomingScenes.length
    : 0;

  if (fractionUnmatched < POSITION_FALLBACK_THRESHOLD && unmatchedIncoming.length > 0) {
    const unmatchedExisting = existingScenes.filter(
      sc => sc.status !== 'removed' && !matchedExistingIds.has(sc.id)
    );
    const pairCount = Math.min(unmatchedIncoming.length, unmatchedExisting.length);
    for (let j = 0; j < pairCount; j++) {
      const incIdx = unmatchedIncoming[j];
      const ex     = unmatchedExisting[j];
      matched.set(incIdx, { existing: ex, reason: 'position' });
      matchedExistingIds.add(ex.id);
    }
  }

  const added     = [];
  const updated   = [];
  const preserved = [];
  const mergedScenes = [];

  for (let i = 0; i < incomingScenes.length; i++) {
    const inc   = incomingScenes[i];
    const match = matched.get(i);

    if (match) {
      const { existing, reason } = match;
      const mergedScene = {
        ...inc,
        id:          existing.id,
        brief:       existing.brief != null ? existing.brief : (inc.brief ?? null),
        status:      existing.status && existing.status !== 'removed'
                       ? existing.status
                       : 'not_started',
        completedAt: existing.completedAt ?? null,
        notes:       existing.notes       ?? '',
        frameRange:  existing.frameRange  ?? { start: null, end: null, fps: null },
      };

      if (reason === 'heading' || reason === 'fuzzy') {
        preserved.push(existing.id);
      } else {
        updated.push(existing.id);
      }
      mergedScenes.push(mergedScene);
    } else {
      mergedScenes.push({ ...inc });
      added.push(inc.id);
    }
  }

  const removed = [];
  const now = new Date().toISOString();

  existingScenes.forEach(sc => {
    if (matchedExistingIds.has(sc.id)) return;
    if (sc.status === 'removed') {
      mergedScenes.push(sc);
    } else {
      mergedScenes.push({ ...sc, status: 'removed', removedAt: now });
    }
    removed.push(sc.id);
  });

  return { scenes: mergedScenes, added, removed, updated, preserved };
}
// END_SCRIPT_MERGER

// ─────────────────────────────────────────────────────────────────────────────
// AUTO-SAVE  (Step 12)
// ─────────────────────────────────────────────────────────────────────────────

let saving = false;

function showSaveIndicator() {
  const el = document.getElementById('save-indicator');
  if (!el) return;
  el.style.display = '';
  clearTimeout(el._hideTimer);
  el._hideTimer = setTimeout(() => { el.style.display = 'none'; }, 2000);
}

const _debouncedDoSave = debounce(async function() {
  if (!S.projectMode || !S.projectFilePath || saving) return;
  saving = true;
  try {
    await saveProject();
  } catch (err) {
    showToast('Auto-save failed — ' + (err.message || 'check that the project file is accessible'));
  } finally {
    saving = false;
  }
}, AUTOSAVE_DEBOUNCE_MS);

function triggerAutoSave() {
  if (!S.projectMode || !S.projectFilePath || saving) return;
  _debouncedDoSave();
}

// Keyboard shortcuts: Cmd+S (save), Cmd+, (settings)
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 's') {
    e.preventDefault();
    saveProject().catch(err => showToast('Save failed — ' + (err.message || 'unknown error')));
  }
  if ((e.metaKey || e.ctrlKey) && e.key === ',') {
    e.preventDefault();
    if (document.getElementById('settings-modal').classList.contains('open')) {
      closeSettings();
    } else {
      openSettings();
    }
  }
});

// Warn before closing with unsaved project changes
window.addEventListener('beforeunload', (e) => {
  if (S.projectDirty) {
    e.returnValue = '';
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// RECENT PROJECTS — launch screen + sessions panel  (Step 13)
// ─────────────────────────────────────────────────────────────────────────────

function formatRecentDate(ts) {
  const dt = new Date(ts);
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${dd} ${MONTHS[dt.getMonth()]} ${dt.getFullYear()}`;
}

async function renderRecentProjectsInHome() {
  const listEl = document.getElementById('recent-projects-list');
  if (!listEl) return;
  let recent = [];
  try { recent = await window.projectAPI.getRecent(); } catch (_) {}
  listEl.replaceChildren();
  if (!recent.length) {
    const msg = document.createElement('div');
    msg.style.cssText = 'font-size:0.48rem;color:var(--dimmer);letter-spacing:0.8px;font-family:var(--font-mono);text-align:center';
    msg.textContent = 'NO RECENT PROJECTS';
    listEl.appendChild(msg);
    return;
  }
  recent.slice(0, 5).forEach(r => {
    const exists = r.exists !== false;
    const item = document.createElement('div');
    item.className = 'recent-project-item' + (exists ? '' : ' not-found');
    item.dataset.action   = 'load-recent-project';
    item.dataset.filePath = r.filePath;
    item.dataset.exists   = String(exists);

    const name = document.createElement('div');
    name.className   = 'rp-name';
    name.textContent = r.projectName || 'Untitled';

    const pathEl = document.createElement('div');
    pathEl.className = 'rp-path';
    const p = r.filePath || '';
    pathEl.textContent = p.length > 42 ? '…' + p.slice(-42) : p;
    pathEl.title = p;

    const dateEl = document.createElement('div');
    dateEl.className = 'rp-date';
    const dateStr = r.lastModified || r.openedAt;
    dateEl.textContent = dateStr ? formatRecentDate(dateStr) : '';

    item.append(name, pathEl, dateEl);

    if (!exists) {
      const badge = document.createElement('span');
      badge.className = 'rp-notfound';
      badge.textContent = 'NOT FOUND';
      item.appendChild(badge);
    }

    listEl.appendChild(item);
  });
}

async function openSessionsOrRecent() {
  if (S.projectMode) {
    openSessions();
    return;
  }
  const [sessions, recent] = await Promise.all([
    window.soundmap.listSessions(),
    window.soundmap.projectListRecent(),
  ]);
  const el = document.getElementById('sessions-list');
  el.replaceChildren();

  if (!sessions.length && !recent.length) {
    const empty = document.createElement('div');
    empty.className = 'sp-empty';
    empty.textContent = 'NO SAVED SESSIONS OR PROJECTS';
    el.appendChild(empty);
  } else {
    if (recent.length) {
      const hdr = document.createElement('div');
      hdr.style.cssText = 'font-size:0.46rem;letter-spacing:1.4px;color:var(--label);padding:6px 11px 4px;font-family:var(--font-mono)';
      hdr.textContent = 'RECENT PROJECTS';
      el.appendChild(hdr);
      recent.forEach(r => {
        const d = document.createElement('div');
        d.className = 'recent-project-item';
        d.dataset.action    = 'load-recent-project';
        d.dataset.filePath  = r.filePath;
        const name = document.createElement('div'); name.className = 'rp-name'; name.textContent = r.projectName || 'Untitled';
        const pathEl = document.createElement('div'); pathEl.className = 'rp-path'; pathEl.textContent = r.filePath || '';
        pathEl.title = r.filePath || '';
        const dt = new Date(r.openedAt);
        const dateEl = document.createElement('div'); dateEl.className = 'rp-date'; dateEl.textContent = dt.toLocaleDateString();
        d.append(name, pathEl, dateEl);
        el.appendChild(d);
      });
    }
    if (sessions.length) {
      const hdr = document.createElement('div');
      hdr.style.cssText = 'font-size:0.46rem;letter-spacing:1.4px;color:var(--label);padding:6px 11px 4px;font-family:var(--font-mono)';
      hdr.textContent = 'SCRATCH SESSIONS';
      el.appendChild(hdr);
      sessions.forEach(s => {
        const d = document.createElement('div');
        d.className = 'session-item';
        d.dataset.action = 'load-session';
        d.dataset.sessionId = s.id;
        const dt = new Date(s.savedAt).toLocaleDateString('en-CA', { year:'numeric', month:'short', day:'numeric' });
        const name = document.createElement('div'); name.className = 'si-name'; name.textContent = s.name || 'Untitled';
        const meta = document.createElement('div'); meta.className = 'si-meta'; meta.textContent = `${s.sceneCount} scene${s.sceneCount!==1?'s':''} · ${dt}`;
        const del = document.createElement('button'); del.className = 'si-del'; del.dataset.action = 'delete-session'; del.dataset.sessionId = s.id; del.textContent = '✕';
        d.append(name, meta, del);
        el.appendChild(d);
      });
    }
  }
  document.getElementById('sessions-modal').classList.add('open');
}

// ─────────────────────────────────────────────────────────────────────────────
// EXPORT  (Steps 15, 16, 17)
// ─────────────────────────────────────────────────────────────────────────────

function openExportMenu() {
  document.getElementById('export-menu-modal').classList.add('open');
}
function closeExportMenu() {
  document.getElementById('export-menu-modal').classList.remove('open');
}

function exportPDFReport() {
  closeExportMenu();
  const scopeModal = document.getElementById('pdf-scope-modal');
  const radio = document.getElementById('pdf-scope-complete');
  if (radio) radio.checked = true;
  scopeModal.classList.add('open');
}

function closePDFScopeModal() {
  document.getElementById('pdf-scope-modal').classList.remove('open');
}

async function confirmPDFExport() {
  const includeAll = document.getElementById('pdf-scope-all')?.checked ?? false;
  closePDFScopeModal();

  const check = includeAll ? S.scenes : S.scenes.filter(sc => sc.status === 'complete');
  if (!check.length) {
    showToast(includeAll ? 'No scenes to export.' : 'No completed scenes — mark a scene complete first, or choose "All scenes".');
    return;
  }

  const project = { ...(S.projectData || {}), scenes: S.scenes, includeAll };
  showExportProgress('Exporting PDF');
  const res = await window.projectAPI.exportBriefReport(project);
  hideExportProgress();
  if (exportCancelled || res?.cancelled) return;
  if (res?.success) {
    const filePath = res.path || '';
    const filename = filePath.split('/').pop() || 'brief.pdf';
    showToast(`Exported: ${filename}`, 6000, {
      label: 'REVEAL',
      onClick: () => window.soundmap.showInFolder(filePath),
    });
  } else {
    showToast('Export failed — check console for details.');
  }
}

async function exportCSV() {
  closeExportMenu();
  const project = { ...(S.projectData || {}), scenes: S.scenes };
  showExportProgress('Exporting CSV', { indeterminate: true });
  const res = await window.projectAPI.exportSpottingLog(project);
  hideExportProgress();
  if (exportCancelled || res?.cancelled) return;
  if (res?.success) {
    const filePath = res.path || '';
    const filename = filePath.split('/').pop() || 'spotting-log.csv';
    showToast(`Exported: ${filename}`, 6000, {
      label: 'REVEAL',
      onClick: () => window.soundmap.showInFolder(filePath),
    });
  } else {
    showToast('CSV export failed — check console for details.');
  }
}

async function exportSceneTxt() {
  closeExportMenu();
  const completed = S.scenes.filter(sc => sc.status === 'complete' && sc.brief);
  if (!completed.length) { alert('No completed scene briefs to export.'); return; }
  const project = { ...(S.projectData || {}), scenes: S.scenes };
  const res = await window.projectAPI.exportSceneTxt(project);
  if (res?.cancelled) return;
  if (res?.success) {
    showToast(`${res.count} scene brief${res.count !== 1 ? 's' : ''} exported to ${res.folderPath}`);
  } else {
    showToast('TXT export failed — check console for details.');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SCANNED PDF WARNING  (Step 19)
// ─────────────────────────────────────────────────────────────────────────────

function showScannedPDFWarning() {
  document.getElementById('import-modal-sub').textContent = 'This file cannot be imported';
  document.getElementById('import-modal-warning').style.display = 'none';
  document.getElementById('import-confirm-btn').style.display = 'none';

  const list = document.getElementById('import-scene-list');
  list.replaceChildren();
  const msg = document.createElement('div');
  msg.className = 'ip-error-msg';
  msg.textContent = 'This PDF appears to be scanned or image-only — text extraction failed.\n\nPlease use a text-based PDF, or export a Fountain file from your screenwriting app (Highland, Fade In, or Final Draft).';
  list.appendChild(msg);

  document.getElementById('import-modal').classList.add('open');
}

// ─────────────────────────────────────────────────────────────────────────────
// EMPTY STATE  (Step 5 — home vs workspace)
// ─────────────────────────────────────────────────────────────────────────────

function updateEmptyState() {
  const homeEl = document.getElementById('empty-home');
  const workEl = document.getElementById('empty-workspace');
  if (homeEl) homeEl.style.display = S.projectMode ? 'none' : 'flex';
  if (workEl) workEl.style.display = S.projectMode ? 'flex' : 'none';
}

// ─────────────────────────────────────────────────────────────────────────────
// NEW PROJECT MODAL  (Step 11)
// ─────────────────────────────────────────────────────────────────────────────

function showNewProjectModal() {
  document.getElementById('np-name').value = '';
  document.getElementById('np-fps').value  = '23.976';
  document.getElementById('new-project-modal').classList.add('open');
  setTimeout(() => document.getElementById('np-name').focus(), 50);
}

function closeNewProjectModal() {
  document.getElementById('new-project-modal').classList.remove('open');
}

async function confirmNewProject() {
  const name = document.getElementById('np-name').value.trim() || 'Untitled Project';
  const fps  = parseFloat(document.getElementById('np-fps').value) || 23.976;
  closeNewProjectModal();

  const res = await window.projectAPI.create(name, fps);
  if (!res.success) {
    alert('Failed to create project: ' + (res.error || 'unknown error'));
    return;
  }

  // Exit any existing project mode before entering the new one
  if (S.projectMode) exitProjectMode();
  enterProjectMode(res.project, null);
  setProjectDirty(true);
}

// Keydown handler for new-project modal
document.addEventListener('keydown', (e) => {
  const modal = document.getElementById('new-project-modal');
  if (!modal?.classList.contains('open')) return;
  if (e.key === 'Enter')  { e.preventDefault(); confirmNewProject(); }
  if (e.key === 'Escape') closeNewProjectModal();
});

// ─────────────────────────────────────────────────────────────────────────────
// WIRE UP NEW ACTIONS (extend handleActionClick)
// ─────────────────────────────────────────────────────────────────────────────

// Extend the existing handleActionClick by registering a secondary handler
const _originalHandleActionClick = handleActionClick;

function handleV3ActionClick(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;

  const { action } = target.dataset;
  switch (action) {
    case 'switch-script-scene':     switchScriptScene(Number(target.dataset.sceneIndex)); break;
    case 'load-script':             loadScript(); break;
    case 'new-project':             newProject(); break;
    case 'open-project':            openProject(); break;
    case 'close-new-project-modal': closeNewProjectModal(); break;
    case 'confirm-new-project':     confirmNewProject(); break;
    case 'save-project':        saveProject(); break;
    case 'export-project-menu': openExportMenu(); break;
    case 'export-project':      openExportMenu(); break;
    case 'export-pdf-report':    exportPDFReport(); break;
    case 'confirm-pdf-export':   confirmPDFExport(); break;
    case 'close-pdf-scope-modal': closePDFScopeModal(); break;
    case 'export-csv':           exportCSV(); break;
    case 'export-scene-txt':     exportSceneTxt(); break;
    case 'export-single-pdf':    closeExportMenu(); doExport(); break;
    case 'close-export-menu':    closeExportMenu(); break;
    case 'cancel-export':        cancelExport(); break;
    case 'confirm-import':       confirmImport(); break;
    case 'close-import-modal':   closeImportModal(); break;
    case 'apply-reimport':       applyReimport(); break;
    case 'close-reimport-modal': closeReimportModal(); break;
    case 'toggle-action-text':  toggleActionText(); break;
    case 'mark-complete':       markSceneComplete(); break;
    case 'filter-status':        onSceneFilterStatus(target.dataset.status || ''); break;
    case 'clear-scene-filter':   clearSceneFilter(); break;
    case 'load-recent-project':  loadRecentProject(target.dataset.filePath, target.dataset.exists !== 'false'); break;
    default: break;
  }
}

document.addEventListener('click', handleV3ActionClick);

// Override 'open-sessions' to show recent projects
document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  if (target.dataset.action === 'open-sessions') {
    event.stopImmediatePropagation();
    openSessionsOrRecent();
  }
}, true /* capture = true, runs before bubble */);

// Scene search input
document.addEventListener('input', (event) => {
  const target = event.target;
  if (target.id === 'scene-list-search') {
    onSceneSearchInput(target.value);
  }
});

function analyze() {
  if (S.projectMode) { analyzeScriptScene(); }
  else { _analyzeScene(); }
}

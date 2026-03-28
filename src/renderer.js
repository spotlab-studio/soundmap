// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTS
// ─────────────────────────────────────────────────────────────────────────────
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
};

let activeAnalyzeRequestId = null;
let activeAnalyzeText = '';

function newScene(name) {
  return {
    id:        'sc_' + Date.now() + '_' + Math.random().toString(36).slice(2,6),
    name:      name || 'Scene 1',
    desc:      '',
    range:     '',
    fps:       '24',
    style:     '',
    result:    null,
    layerData: {},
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
  if (!S.keyStatus.claude) openSettings();

  window.soundmap.onAnalyzeStream(({ requestId, text }) => {
    if (!requestId || requestId !== activeAnalyzeRequestId) return;
    activeAnalyzeText += text;
    document.getElementById('stream-preview').textContent = activeAnalyzeText.slice(-120);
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
}
init();

function setupEventHandlers() {
  document.addEventListener('click', handleActionClick);
  document.addEventListener('dblclick', handleActionDoubleClick);
  document.getElementById('frame-range').addEventListener('input', onFrameRangeChange);
  document.getElementById('fps').addEventListener('change', onFrameRangeChange);
  document.getElementById('genre-preset').addEventListener('change', applyPreset);
  document.getElementById('el-influence').addEventListener('input', updateInfluenceLabel);
  document.getElementById('nm-input').addEventListener('keydown', handleNameInputKeydown);
  document.getElementById('layers').addEventListener('input', handleLayerInput);
  updateInfluenceLabel();

  // Track editing state per-scene to prevent enrichment overwriting active edits
  ['scene-desc', 'frame-range', 'style-constraints'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('focus', () => { const sc = scene(); if (sc) sc.isEditing = true; });
    el.addEventListener('blur',  () => { const sc = scene(); if (sc) sc.isEditing = false; });
  });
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
    case 'save-keys': saveKeys(); break;
    case 'close-sessions': closeSessions(); break;
    case 'close-name-modal': closeNameModal(); break;
    case 'do-save-session': doSaveSession(); break;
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
  currentZoom = Math.min(2.0, Math.max(0.7, currentZoom + delta));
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
function openSettings() {
  const claude = document.getElementById('k-claude');
  const el     = document.getElementById('k-el');
  claude.value = '';
  el.value     = '';
  claude.placeholder = S.keyStatus.claude ? 'saved key (enter new to replace)' : 'sk-ant-...';
  el.placeholder     = S.keyStatus.el     ? 'saved key (enter new to replace)' : 'sk_...';
  document.getElementById('settings-modal').classList.add('open');
}
function closeSettings() { document.getElementById('settings-modal').classList.remove('open'); }
async function saveKeys() {
  S.keyStatus = await window.soundmap.saveKeys({
    claude: document.getElementById('k-claude').value.trim(),
    el:     document.getElementById('k-el').value.trim(),
  });
  closeSettings();
  updateBadges();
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

function onFrameRangeChange() {
  const rangeStr = document.getElementById('frame-range').value;
  const rate     = getFrameRate(document.getElementById('fps').value);
  const disp     = document.getElementById('tc-display');
  const info     = parseFrameRange(rangeStr, rate);
  if (info) {
    const rateLabel = info.rate.dropFrame ? `${info.rate.label} DF` : info.rate.label;
    disp.textContent = `${info.frames} frames · ${info.seconds.toFixed(2)}s · ${info.durationTc} · ${rateLabel}`;
  } else {
    disp.textContent = '';
  }
  if (scene()) scene().range = rangeStr;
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
  S.scenes.splice(i, 1);
  if (S.activeScene >= S.scenes.length) S.activeScene = S.scenes.length - 1;
  renderSceneTabs();
  loadSceneIntoForm(S.activeScene);
}

function renameScene(i) {
  const name = prompt('Rename scene:', S.scenes[i].name);
  if (name && name.trim()) { S.scenes[i].name = name.trim(); renderSceneTabs(); }
}

function saveCurrentFormToScene() {
  const sc = scene();
  if (!sc) return;
  if (!S.projectMode) sc.desc = document.getElementById('scene-desc').value;
  sc.range = document.getElementById('frame-range').value;
  sc.fps   = document.getElementById('fps').value;
  sc.style = document.getElementById('style-constraints').value;
  if (S.projectMode) sc.notes = sc.style;
}

function loadSceneIntoForm(i) {
  const sc = S.scenes[i];
  document.getElementById('scene-desc').value          = sc.desc  || '';
  document.getElementById('frame-range').value         = sc.range || '';
  document.getElementById('fps').value                 = sc.fps   || '24';
  document.getElementById('style-constraints').value   = sc.style || '';
  document.getElementById('genre-preset').value        = '';
  onFrameRangeChange();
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
  if (!sc.result) return;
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
  if (audioFiles.length) {
    const files = await Promise.all(audioFiles.map(async f => ({
      name: f.name, buffer: await f.blob.arrayBuffer(),
    })));
    await window.soundmap.exportAudio(files);
  }
}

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
async function _analyzeScene() {
  saveCurrentFormToScene();
  const sc = scene();
  if (!sc.desc.trim()) return;
  if (!S.keyStatus.claude) { openSettings(); return; }

  sc.result    = null;
  sc.layerData = {};
  setMode('analyzing');

  const rate    = getFrameRate(sc.fps);
  const info    = parseFrameRange(sc.range, rate);
  const rateLabel = info?.rate?.dropFrame ? `${info.rate.label} DF` : rate.label;
  const durNote = info ? `Duration: ${info.seconds.toFixed(2)}s (${info.frames} frames @ ${rateLabel} fps).` : '';

  activeAnalyzeRequestId = 'an_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  activeAnalyzeText = '';

  try {
    const res = await window.soundmap.analyzeScene({
      requestId: activeAnalyzeRequestId,
      scene: sc.desc,
      range: sc.range || 'full scene',
      fps: sc.fps,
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
  const ld = (sc.layerData[i] || {}).sfx;
  if (!ld) return actionButton('button', 'btn', 'search-sfx', { layerIndex: i }, '⌕ SEARCH', { style: { color: '#cc88ff' } });
  if (ld.status === 'searching') return statusText('SEARCHING...');
  if (ld.status === 'error') return inlineErrorWithRetry(ld.reason || 'Search failed', 'search-sfx', { layerIndex: i }, '#cc88ff');
  if (ld.status==='ready') {
    if (!ld.results.length) return smallNote('No results in library.');
    const list = createNode('div', { className: 'fs-list' });
    ld.results.forEach((r, ri) => {
      const item = createNode('div', { className: 'sfx-item' });
      const name = createNode('div', { className: 'sfx-name', text: r.filename || '' });
      name.title = r.path || '';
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
    return list;
  }
  return document.createTextNode('');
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
  const rate      = getFrameRate(sc.fps);
  const info      = parseFrameRange(sc.range, rate);
  const duration = info ? Math.max(0.5, Math.min(22, info.seconds)) : 5;
  const influence = parseFloat(document.getElementById('el-influence').value) || 0.3;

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

function showToast(msg, duration = 4000) {
  let toast = document.getElementById('sm-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'sm-toast';
    toast.style.cssText = 'position:fixed;bottom:20px;right:20px;background:#2a2a2a;color:#c0c0c0;padding:8px 14px;border-radius:4px;font-size:11px;letter-spacing:1px;z-index:9999;display:none;font-family:var(--font-mono);border:1px solid #444';
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.style.display = 'block';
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

  // Show scene list panel, hide scene tabs
  document.getElementById('scene-list-pane').classList.add('visible');
  document.getElementById('scene-tabs').style.display = 'none';

  renderSceneList();
  if (S.scenes.length > 0) {
    switchScriptScene(0);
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
    const matchText   = !text   || (sc.heading || '').toLowerCase().includes(text) || (sc.location || '').toLowerCase().includes(text);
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
  const complete = all.filter(s => s.status === 'complete').length;
  const remaining = all.length - complete;
  count.textContent = `${all.length} scenes · ${complete} complete · ${remaining} remaining`;

  body.replaceChildren();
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

    card.append(dot, info);
    body.appendChild(card);
  });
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
  sc.range = document.getElementById('frame-range').value;
  sc.fps   = document.getElementById('fps').value;
  sc.notes = document.getElementById('style-constraints').value;
  sc.style = sc.notes; // keep legacy field in sync
  if (!S.projectMode) {
    sc.desc = document.getElementById('scene-desc').value;
  }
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
  document.getElementById('frame-range').value       = sc.range || '';
  document.getElementById('fps').value               = sc.fps   || '23.976';
  document.getElementById('style-constraints').value = sc.notes || '';
  document.getElementById('genre-preset').value      = '';
  onFrameRangeChange();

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
    const noNums = scenes.some(s => !s.sceneNumber);
    if (noNums) warnings.push('Scene numbers not found — auto-numbered.');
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

  const list = document.getElementById('import-scene-list');
  list.replaceChildren();
  scenes.forEach(s => {
    const row = document.createElement('div');
    row.className = 'ip-scene-row';
    const num  = document.createElement('span'); num.className = 'ip-scene-num'; num.textContent = s.sceneNumber;
    const head = document.createElement('span'); head.className = 'ip-scene-head'; head.textContent = s.heading;
    const ie   = document.createElement('span'); ie.className   = 'ip-scene-ie';  ie.textContent   = s.intExt || '—';
    row.append(num, head, ie);
    list.appendChild(row);
  });

  document.getElementById('import-modal').classList.add('open');
}

function closeImportModal() {
  document.getElementById('import-modal').classList.remove('open');
}

async function confirmImport() {
  if (!S.pendingImport) return;
  const { scenes } = S.pendingImport;

  // If project already loaded: attempt to match existing scenes (re-import)
  if (S.projectMode && S.scenes.length > 0) {
    const existing = new Map(S.scenes.map(s => [s.heading, s]));
    scenes.forEach(s => {
      const prev = existing.get(s.heading);
      if (prev) {
        s.brief     = prev.brief || null;
        s.result    = prev.result || null;
        s.status    = prev.status || 'not_started';
        s.notes     = prev.notes || '';
        s.layerData = prev.layerData || {};
        s.range     = prev.range || '';
        s.fps       = prev.fps || '23.976';
        s.soundscapeTags = prev.soundscapeTags || [];
        s.suggestedMood  = prev.suggestedMood  || '';
      }
    });
  }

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
// BACKGROUND ENRICHMENT PASS  (Step 9)
// ─────────────────────────────────────────────────────────────────────────────

let enrichmentRunning = false;

async function runEnrichmentQueue() {
  if (enrichmentRunning) return;
  enrichmentRunning = true;
  // Process scenes one at a time (low priority)
  for (let i = 0; i < S.scenes.length; i++) {
    const sc = S.scenes[i];
    if (!S.projectMode) break;
    if (sc.soundscapeTags?.length) continue; // already enriched
    try {
      const res = await window.soundmap.enrichScene({ heading: sc.heading, actionText: sc.actionText ?? sc.desc ?? '' });
      if (res.ok && res.enrichment) {
        if (sc.isEditing) continue; // skip if user is actively editing this scene
        sc.soundscapeTags = res.enrichment.soundscapeTags || [];
        sc.suggestedMood  = res.enrichment.suggestedMood  || '';
        sc.dominantLayers = res.enrichment.dominantLayers || [];
        // Refresh list + heading block if this is the active scene
        renderSceneList();
        if (i === S.activeScene) loadScriptSceneIntoWorkspace(i);
      }
    } catch (err) { console.warn('Enrichment failed for scene:', sc.heading, err); }
    // Small yield between calls to avoid rate limits
    await new Promise(r => setTimeout(r, 400));
  }
  enrichmentRunning = false;
}

// ─────────────────────────────────────────────────────────────────────────────
// ENHANCED BRIEF GENERATION  (Step 10)
// ─────────────────────────────────────────────────────────────────────────────

// Extended system prompt for script mode
const CLAUDE_SYSTEM_SCRIPT = CLAUDE_SYSTEM + `

You are working from a screenplay scene. The scene heading, action text, location, time of day, and pre-analyzed soundscape tags are provided. Use all of this context to produce a richer, more specific brief than you would from a bare description.`;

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

  const rate     = getFrameRate(sc.fps || '23.976');
  const info     = parseFrameRange(sc.range, rate);
  const rateLabel = info?.rate?.dropFrame ? `${info.rate.label} DF` : rate.label;
  const durNote  = info ? `Duration: ${info.seconds.toFixed(2)}s (${info.frames} frames @ ${rateLabel} fps).` : '';

  // Build enriched scene description.
  // Backward-compat: fall back to desc for legacy project files.
  const sceneActionText = sc.actionText ?? sc.desc ?? '';
  const sceneContext = [
    `Scene ${sc.sceneNumber}: ${sc.heading}`,
    sceneActionText ? `\nACTION:\n${sceneActionText}` : '',
    sc.suggestedMood ? `\nMood: ${sc.suggestedMood}` : '',
    sc.soundscapeTags?.length ? `\nSoundscape tags: ${sc.soundscapeTags.join(', ')}` : '',
    sc.dominantLayers?.length ? `\nDominant layers: ${sc.dominantLayers.join(', ')}` : '',
    sc.notes ? `\nEditor notes: ${sc.notes}` : '',
  ].filter(Boolean).join('');

  activeAnalyzeRequestId = 'an_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  activeAnalyzeText = '';

  try {
    const res = await window.soundmap.analyzeScene({
      requestId:    activeAnalyzeRequestId,
      scene:        sceneContext,
      range:        sc.range || 'full scene',
      fps:          sc.fps || '23.976',
      durationNote: durNote,
      style:        sc.notes || '',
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
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SEARCH / FILTER  (Step 14)
// ─────────────────────────────────────────────────────────────────────────────

function onSceneSearchInput(value) {
  S.sceneFilter = value;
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
      // Don't persist transient runtime data (layerData audio blobs, result duplicates)
      // Exclude legacy desc — canonical data lives in heading + actionText
      const { layerData, desc, ...rest } = sc; // eslint-disable-line no-unused-vars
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
  return true;
}

async function saveProject() {
  if (!S.projectMode) { saveSession(); return; }
  if (!S.projectFilePath) { return saveProjectAs(); }
  const project = buildProjectPayload();
  const res = await window.soundmap.projectSave(S.projectFilePath, project);
  if (res.ok) setProjectDirty(false);
}

async function openProject() {
  const res = await window.soundmap.projectOpenDialog();
  if (!res.ok) return;
  enterProjectMode(res.project, res.filePath);
}

async function newProject() {
  if (S.projectDirty) {
    // Browser-native confirm (Electron shows native dialog)
    if (!confirm('You have unsaved changes. Discard and create a new project?')) return;
  }
  exitProjectMode();
}

async function loadRecentProject(filePath) {
  const res = await window.soundmap.projectLoad(filePath);
  if (!res.ok) { alert('Could not open project: ' + (res.reason || 'file not found')); return; }
  closeSessions();
  enterProjectMode(res.project, res.filePath);
}

// ─────────────────────────────────────────────────────────────────────────────
// AUTO-SAVE  (Step 12)
// ─────────────────────────────────────────────────────────────────────────────

let autoSaveTimer = null;
let saving = false;
function triggerAutoSave() {
  if (!S.projectMode || !S.projectFilePath) return;
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(async () => {
    if (saving) return;
    saving = true;
    try {
      await saveProject();
    } catch (err) {
      showToast('Auto-save failed — check that the project file is accessible');
    } finally {
      saving = false;
    }
  }, 2000);
}

// Keyboard shortcut: Cmd+S
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 's') {
    e.preventDefault();
    saveProject().catch(err => console.error('Save failed:', err));
  }
});

// Warn before closing with unsaved project changes
window.addEventListener('beforeunload', (e) => {
  if (S.projectDirty) {
    e.returnValue = '';
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// RECENT PROJECTS (shown inside sessions panel when no project loaded)  (Step 13)
// ─────────────────────────────────────────────────────────────────────────────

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

async function exportPDFReport() {
  closeExportMenu();
  const completed = S.scenes.filter(sc => sc.brief);
  if (!completed.length) { alert('No scenes with generated briefs to export.'); return; }

  const dk = isDark();
  const bg = dk ? '#080808' : '#ffffff';
  const fg = dk ? '#c0c0c0' : '#1a1a1a';
  const dm = dk ? '#444'    : '#888';
  const bd = dk ? '#1a1a1a' : '#e0e0e0';

  const sceneHTMLs = completed.map(sc => {
    const r = sc.brief;
    const layersHTML = (r.layers || []).map(l => {
      const cat = CAT[l.category] || CAT.SFX;
      const tc  = dk ? cat.text : cat.textL;
      const bc  = dk ? cat.border : cat.borderL;
      const priColor = l.priority==='essential' ? '#ff4d4d' : l.priority==='important' ? '#ffcc33' : dm;
      return `<div style="margin-bottom:8px;padding:8px 10px;border:1px solid ${bd};border-left:3px solid ${priColor};border-radius:3px">
        <div style="display:flex;gap:6px;align-items:center;margin-bottom:4px">
          <span style="font-size:7px;letter-spacing:2px;padding:1px 4px;border:1px solid ${bc};border-radius:2px;color:${tc}">${esc(l.category)}</span>
          <strong style="font-size:11px;color:${fg}">${esc(l.label)}</strong>
          <span style="font-size:7px;color:${dm};margin-left:auto">${esc(l.priority)}</span>
        </div>
        <p style="font-size:10px;color:${dm};line-height:1.6;margin:0">${esc(l.description)}</p>
      </div>`;
    }).join('');
    return `
<div style="page-break-inside:avoid;margin-bottom:30px;border:1px solid ${bd};border-radius:4px;padding:14px 18px">
  <h2 style="font-size:11px;letter-spacing:3px;margin-bottom:3px;color:${fg}">${esc(sc.heading)}</h2>
  <p style="font-size:9px;color:${dm};margin-bottom:10px">${esc(r.scene_summary||'')} · Tone: ${esc(r.emotional_tone||'')}</p>
  ${layersHTML}
  ${r.editorial_notes ? `<p style="font-size:9px;color:${dm};font-style:italic;border-top:1px solid ${bd};padding-top:8px;margin-top:8px">${esc(r.editorial_notes)}</p>` : ''}
</div>`;
  }).join('');

  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>body{background:${bg};color:${fg};font-family:'Courier New',monospace;padding:36px 48px;font-size:11px;line-height:1.6}h1{font-size:18px;letter-spacing:6px;margin-bottom:3px}h3{font-size:8px;letter-spacing:3px;color:${dm};margin-bottom:22px}</style>
</head><body>
<h1>SOUNDMAP</h1>
<h3>${esc((S.projectData?.projectName || 'SOUND DESIGN BRIEF').toUpperCase())} · ${completed.length} SCENES</h3>
${sceneHTMLs}
</body></html>`;

  const projectName = S.projectData?.projectName || 'soundmap';
  await window.soundmap.exportPDF({ html, defaultName: toSafeStem(projectName) + '-brief-report' });
}

async function exportCSV() {
  closeExportMenu();
  const rate = getFrameRate('23.976');
  const rows = S.scenes.map(sc => {
    const info = parseFrameRange(sc.range, getFrameRate(sc.fps || '23.976'));
    const startFrame = sc.frameRange?.start ?? (info?.start ?? '');
    const endFrame   = sc.frameRange?.end   ?? (info?.end   ?? '');
    const tcIn  = info ? framesToTimecode(info.start, info.rate) : '';
    const tcOut = info ? framesToTimecode(info.end,   info.rate) : '';
    return {
      sceneNumber: sc.sceneNumber || '',
      heading:     sc.heading || '',
      intExt:      sc.intExt  || '',
      location:    sc.location || '',
      timeOfDay:   sc.timeOfDay || '',
      status:      sc.status || 'not_started',
      soundscapeTags: sc.soundscapeTags || [],
      frameIn:  startFrame,
      frameOut: endFrame,
      tcIn, tcOut,
      notes: sc.notes || '',
    };
  });
  await window.soundmap.exportCSV({ projectName: S.projectData?.projectName, rows });
}

async function exportSceneTxt() {
  closeExportMenu();
  const scenesWithBriefs = S.scenes.filter(sc => sc.brief);
  if (!scenesWithBriefs.length) { alert('No scenes with generated briefs to export.'); return; }
  await window.soundmap.exportSceneTxt({ scenes: scenesWithBriefs });
}

// ─────────────────────────────────────────────────────────────────────────────
// SCANNED PDF WARNING  (Step 19)
// ─────────────────────────────────────────────────────────────────────────────

function showScannedPDFWarning() {
  alert('This appears to be a scanned or image-based PDF — text extraction failed.\n\nSoundMap cannot parse scanned PDFs. Please export your screenplay as a Fountain (.fountain) file from your screenwriting app and import that instead.');
}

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
    case 'switch-script-scene': switchScriptScene(Number(target.dataset.sceneIndex)); break;
    case 'load-script':         loadScript(); break;
    case 'new-project':         newProject(); break;
    case 'open-project':        openProject(); break;
    case 'save-project':        saveProject(); break;
    case 'export-project-menu': openExportMenu(); break;
    case 'export-project':      openExportMenu(); break;
    case 'export-pdf-report':   exportPDFReport(); break;
    case 'export-csv':          exportCSV(); break;
    case 'export-scene-txt':    exportSceneTxt(); break;
    case 'export-single-pdf':   closeExportMenu(); doExport(); break;
    case 'close-export-menu':   closeExportMenu(); break;
    case 'confirm-import':      confirmImport(); break;
    case 'close-import-modal':  closeImportModal(); break;
    case 'toggle-action-text':  toggleActionText(); break;
    case 'mark-complete':       markSceneComplete(); break;
    case 'filter-status':       onSceneFilterStatus(target.dataset.status || ''); break;
    case 'load-recent-project': loadRecentProject(target.dataset.filePath); break;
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

import { S, scene } from '../state.js';
import { CAT } from '../export.js';

function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }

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
// RENDER
// ─────────────────────────────────────────────────────────────────────────────
export function renderResults(scIdx) {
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

export function refreshLayer(i) {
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
// LAYER OPERATIONS
// ─────────────────────────────────────────────────────────────────────────────
export function toggleLayer(i) {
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

export function moveLayer(e, i, dir) {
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

export function deleteLayer(e, i) {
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

export function updateLayerField(i, field, value) {
  const sc = scene();
  if (sc.result?.layers[i]) sc.result.layers[i][field] = value;
}

export function addLayer() {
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

import { S } from '../state.js';

// ─────────────────────────────────────────────────────────────────────────────
// SCENE LIST RENDERING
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

export function renderSceneList() {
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
// SEARCH / FILTER
// ─────────────────────────────────────────────────────────────────────────────

export function onSceneSearchInput(value) {
  S.sceneFilter = value;
  const clearBtn = document.getElementById('scene-search-clear');
  if (clearBtn) clearBtn.style.display = value ? '' : 'none';
  renderSceneList();
}

export function clearSceneFilter() {
  S.sceneFilter = '';
  const input = document.getElementById('scene-list-search');
  if (input) input.value = '';
  const clearBtn = document.getElementById('scene-search-clear');
  if (clearBtn) clearBtn.style.display = 'none';
  renderSceneList();
}

export function onSceneFilterStatus(status) {
  S.sceneStatusFilter = status;
  // Update filter button active states
  document.querySelectorAll('.sl-filter-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.status === status);
  });
  renderSceneList();
}

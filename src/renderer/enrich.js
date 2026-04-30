import { S } from './state.js';

let cb = {};
export function registerCallbacks(callbacks) { cb = callbacks; }

export function runEnrichmentQueue() {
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

export function handleEnrichProgress({ id, status, enrichment }) {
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
      cb.renderSceneList();
      if (idx === S.activeScene) cb.loadScriptSceneIntoWorkspace(idx);
      return;
    }
  } else {
    sc.enriching = false;
    sc.enrichmentFailed = true;
  }

  const card = document.querySelector(`.scene-card[data-scene-index="${idx}"]`);
  if (!card) { cb.renderSceneList(); return; }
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

export function retryEnrichScene(sceneId) {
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

'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// scriptMerger — merges an existing project scene array with a freshly-parsed
// incoming scene array produced by fountainParser or pdfParser.
//
// Pure function: no I/O, no side effects. Arrays in, result object out.
// Also inlined in renderer.js (BEGIN/END_SCRIPT_MERGER markers) since the
// renderer cannot require() CommonJS modules directly.
// ─────────────────────────────────────────────────────────────────────────────

/** When fewer than this fraction of incoming scenes are unmatched, apply the
 *  position-based fallback to absorb the remaining unmatched pairs. */
const POSITION_FALLBACK_THRESHOLD = 0.3;

/**
 * Levenshtein similarity threshold for fuzzy heading match.
 * A score of 1.0 = identical; 0.0 = completely different.
 * 0.85 catches single-word typos (e.g. HARBOUR→HARBOR) without false-positives
 * on headings that differ only in time-of-day (DAY→NIGHT scores ~0.75).
 */
const FUZZY_HEADING_THRESHOLD = 0.85;

/** Minimum normalised heading length to attempt Levenshtein comparison.
 *  Short strings produce high similarity scores by chance. */
const FUZZY_HEADING_MIN_LEN = 10;

/**
 * Strips formatting noise from a scene heading for comparison purposes.
 * Removes periods, normalises dashes/commas to spaces, collapses whitespace.
 * @param {string} h
 * @returns {string}
 */
function normalizeHeading(h) {
  return String(h || '')
    .toUpperCase()
    .replace(/\./g, '')
    .replace(/[-–—,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Levenshtein edit distance between two strings (space-optimised, two-row DP).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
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

/**
 * Merges two scene arrays, preserving editor work (brief, status, notes,
 * frameRange) for matched scenes and appending removed scenes at the end.
 *
 * Matching priority (per incoming scene, in order):
 *   1. Exact heading match
 *   2. Scene-number match when headings differ
 *   3. Fuzzy heading match (normalised exact, then Levenshtein ≥ FUZZY_HEADING_THRESHOLD)
 *   4. Index-position fallback (only when < POSITION_FALLBACK_THRESHOLD of
 *      incoming scenes are unmatched)
 *
 * @param {object[]} existingScenes  — current project.scenes
 * @param {object[]} incomingScenes  — freshly parsed scenes from new script
 * @returns {{
 *   scenes:    object[],  merged array ready to replace project.scenes
 *   added:     string[],  ids of brand-new scenes
 *   removed:   string[],  ids of scenes no longer in the incoming script
 *   updated:   string[],  ids where heading changed (number/position match)
 *   preserved: string[],  ids where brief/status were carried over (heading match)
 * }}
 */
function mergeScenes(existingScenes, incomingScenes) {
  // ── Build lookup maps for non-removed existing scenes ──────────────────────
  const byHeading = new Map(); // heading → scene
  const byNumber  = new Map(); // sceneNumber string → scene

  existingScenes.forEach(sc => {
    if (sc.status === 'removed') return;
    if (sc.heading)     byHeading.set(sc.heading, sc);
    if (sc.sceneNumber) byNumber.set(String(sc.sceneNumber), sc);
  });

  const matchedExistingIds = new Set();
  // Map from incoming index → { existing, reason: 'heading'|'number'|'position' }
  const matched = new Map();

  // ── Pass 1: exact heading + scene-number + fuzzy heading ─────────────────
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

    // 2. Scene-number match (headings must differ — otherwise already caught above)
    const incNum = String(inc.sceneNumber || '');
    if (incNum && byNumber.has(incNum)) {
      const ex = byNumber.get(incNum);
      if (!matchedExistingIds.has(ex.id) && ex.heading !== inc.heading) {
        matched.set(i, { existing: ex, reason: 'number' });
        matchedExistingIds.add(ex.id);
        continue;
      }
    }

    // 3. Fuzzy heading match — handles typos (HARBOUR→HARBOR) and minor formatting
    //    changes (period/dash normalisation) that slip past exact matching.
    const normInc = normalizeHeading(inc.heading);
    if (normInc.length >= FUZZY_HEADING_MIN_LEN) {
      let bestScore = 0;
      let bestEx    = null;
      let exactNorm = null;

      for (const [heading, ex] of byHeading) {
        if (matchedExistingIds.has(ex.id)) continue;
        const normEx = normalizeHeading(heading);
        if (normEx === normInc) { exactNorm = ex; break; } // normalised-exact wins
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

  // ── Pass 2: position fallback (if < threshold unmatched) ─────────────────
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

  // ── Build result lists ────────────────────────────────────────────────────
  const added     = [];
  const updated   = [];
  const preserved = [];

  const mergedScenes = [];

  for (let i = 0; i < incomingScenes.length; i++) {
    const inc   = incomingScenes[i];
    const match = matched.get(i);

    if (match) {
      const { existing, reason } = match;

      // Incoming fields are the new source of truth for script content.
      // Editor-produced fields from existing are preserved.
      const mergedScene = {
        ...inc,
        id:          existing.id,
        // Never overwrite a completed brief with null.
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
        // number or position match — heading changed
        updated.push(existing.id);
      }

      mergedScenes.push(mergedScene);
    } else {
      // No match → new scene
      mergedScenes.push({ ...inc });
      added.push(inc.id);
    }
  }

  // ── Append removed scenes ─────────────────────────────────────────────────
  const removed = [];
  const now = new Date().toISOString();

  existingScenes.forEach(sc => {
    if (matchedExistingIds.has(sc.id)) return;

    if (sc.status === 'removed') {
      // Previously removed — carry it forward unchanged.
      mergedScenes.push(sc);
    } else {
      // Newly removed — stamp it.
      mergedScenes.push({ ...sc, status: 'removed', removedAt: now });
    }
    removed.push(sc.id);
  });

  return { scenes: mergedScenes, added, removed, updated, preserved };
}

module.exports = { mergeScenes, POSITION_FALLBACK_THRESHOLD, normalizeHeading, headingEditDistance, FUZZY_HEADING_THRESHOLD };

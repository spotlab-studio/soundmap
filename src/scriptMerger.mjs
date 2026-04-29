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

export function mergeScenes(existingScenes, incomingScenes) {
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

    if (inc.heading && byHeading.has(inc.heading)) {
      const ex = byHeading.get(inc.heading);
      if (!matchedExistingIds.has(ex.id)) {
        matched.set(i, { existing: ex, reason: 'heading' });
        matchedExistingIds.add(ex.id);
        continue;
      }
    }

    const incNum = String(inc.sceneNumber || '');
    if (incNum && byNumber.has(incNum)) {
      const ex = byNumber.get(incNum);
      if (!matchedExistingIds.has(ex.id) && ex.heading !== inc.heading) {
        matched.set(i, { existing: ex, reason: 'number' });
        matchedExistingIds.add(ex.id);
        continue;
      }
    }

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

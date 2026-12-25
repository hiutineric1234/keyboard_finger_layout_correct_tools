/**
 * Pure per-key and per-finger persistent accuracy store.
 * Tracks both English typing ('en') and Chinese/IME typing ('zh') keystrokes
 * without depending on DOM or browser globals.
 */

import { FINGERS, FINGER_ORDER, KEYS } from './keyboard-map.js';

export const STATS_VERSION = 1;

export function createEmptyStats() {
  return {
    version: STATS_VERSION,
    updatedAt: null,
    byKey: {},
  };
}

/**
 * Classify key/finger accuracy into Green / Yellow / Red tiers.
 *
 * @param {number} correct
 * @param {number} wrong
 * @returns {{ tier: 'nodata'|'good'|'little'|'bad', rate: number|null, total: number, label: string }}
 */
export function classifyAccuracy(correct, wrong) {
  const c = Math.max(0, Number(correct) || 0);
  const w = Math.max(0, Number(wrong) || 0);
  const total = c + w;
  if (total === 0) {
    return { tier: 'nodata', rate: null, total: 0, label: 'No data' };
  }
  const rate = c / total;
  if (rate >= 0.85) {
    return { tier: 'good', rate, total, label: 'Good' };
  }
  if (rate >= 0.6) {
    return { tier: 'little', rate, total, label: 'Little mistake' };
  }
  return { tier: 'bad', rate, total, label: 'Very wrong' };
}

function normalizeCounts(entry) {
  const wrongFingers = {};
  if (entry?.wrongFingers && typeof entry.wrongFingers === 'object') {
    for (const [k, v] of Object.entries(entry.wrongFingers)) {
      const n = Math.max(0, Number(v) || 0);
      if (n > 0 && Object.hasOwn(FINGERS, k)) wrongFingers[k] = n;
    }
  }
  return {
    correct: Math.max(0, Number(entry?.correct) || 0),
    wrong: Math.max(0, Number(entry?.wrong) || 0),
    wrongFingers,
  };
}

function normalizeSession(raw) {
  const counts = normalizeCounts(raw);
  const total = counts.correct + counts.wrong;
  // Older saves only know lifetime counts. Seed the trend with that language's
  // own rate, and never infer a finger from a combined list of mistakes.
  const recentErrorRate = Number.isFinite(raw?.recentErrorRate)
    ? Math.max(0, Math.min(1, raw.recentErrorRate))
    : total ? counts.wrong / total : 0;
  return { ...counts, recentErrorRate };
}

function normalizeEntry(entry) {
  return {
    ...normalizeCounts(entry),
    sessions: {
      en: normalizeSession(entry?.sessions?.en),
      zh: normalizeSession(entry?.sessions?.zh),
    },
  };
}

function selectScope(entry, sessionType) {
  return sessionType === 'en' || sessionType === 'zh' ? entry?.sessions?.[sessionType] : entry;
}

export function normalizeStats(raw) {
  const out = createEmptyStats();
  if (!raw || typeof raw !== 'object') return out;
  out.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;
  if (raw.byKey && typeof raw.byKey === 'object') {
    for (const [code, entry] of Object.entries(raw.byKey)) {
      if (!KEYS[code]) continue;
      out.byKey[code] = normalizeEntry(entry);
    }
  }
  return out;
}

/**
 * Record one verified keypress verdict ('correct' or 'wrong') into `stats`.
 * Ignores 'unknown' / 'unverified' / 'suspicious' so stats stay clean.
 *
 * @param {object} stats
 * @param {{ code: string, status: string, predictedFinger?: string|null, sessionType?: 'en'|'zh' }} event
 * @returns {boolean} true if recorded
 */
export function recordKeyResult(stats, { code, status, predictedFinger = null, sessionType = 'en' }) {
  if (!stats || !KEYS[code]) return false;
  if (status !== 'correct' && status !== 'wrong') return false;

  if (!stats.byKey || typeof stats.byKey !== 'object') stats.byKey = {};
  const entry = normalizeEntry(stats.byKey[code]);
  const sType = sessionType === 'zh' ? 'zh' : 'en';
  const session = entry.sessions[sType];
  for (const bucket of [entry, session]) {
    bucket[status] += 1;
    if (status === 'wrong' && Object.hasOwn(FINGERS, predictedFinger)) {
      bucket.wrongFingers[predictedFinger] = (bucket.wrongFingers[predictedFinger] || 0) + 1;
    }
  }
  // Running average for the first 16 verified presses, then exponential
  // smoothing. Keep lifetime accuracy exact and store no key sequence.
  const window = Math.min(16, session.correct + session.wrong);
  session.recentErrorRate += (Number(status === 'wrong') - session.recentErrorRate) / window;
  stats.byKey[code] = entry;
  stats.updatedAt = new Date().toISOString();
  return true;
}

function largerSnapshot(a, b, preferB) {
  const difference = (b.correct + b.wrong) - (a.correct + a.wrong);
  return difference > 0 || (difference === 0 && preferB) ? b : a;
}

function mergeSession(a, b, preferB) {
  const chosen = largerSnapshot(a, b, preferB);
  const other = chosen === a ? b : a;
  // An older client can save the same count without the newer per-language
  // finger breakdown. Keep the richer map if all known labels agree.
  if (a.correct === b.correct && a.wrong === b.wrong &&
      Object.entries(chosen.wrongFingers).every(([id, n]) => other.wrongFingers[id] >= n)) {
    return { ...chosen, wrongFingers: other.wrongFingers };
  }
  return chosen;
}

function unscopedCounts(entry) {
  const { en, zh } = entry.sessions;
  return {
    correct: Math.max(0, entry.correct - en.correct - zh.correct),
    wrong: Math.max(0, entry.wrong - en.wrong - zh.wrong),
  };
}

function mergeFingerCounts(sessions, wrong, snapshots) {
  const known = {};
  let remaining = wrong;
  for (const session of Object.values(sessions)) {
    for (const [id, count] of Object.entries(session.wrongFingers)) {
      known[id] = (known[id] || 0) + count;
      remaining -= count;
    }
  }
  if (remaining <= 0) return known;

  // Old aggregate labels can overlap across saves. Keep just one compatible
  // history after removing its scoped labels. Never assign it to a language.
  let best = known;
  let bestCount = 0;
  for (const snapshot of snapshots) {
    const combined = { ...known };
    let count = 0;
    for (const [id, total] of Object.entries(snapshot.wrongFingers)) {
      let residual = total;
      for (const lang of ['en', 'zh']) {
        const source = snapshot.sessions[lang];
        const chosen = sessions[lang];
        const sameCounts = source.correct === chosen.correct && source.wrong === chosen.wrong;
        // Remove superseded labels too: an old scoped prediction cannot become
        // an unscoped mistake merely because a newer save disagrees with it.
        residual -= Math.max(source.wrongFingers[id] || 0, sameCounts ? chosen.wrongFingers[id] || 0 : 0);
      }
      if (residual > 0) {
        combined[id] = (combined[id] || 0) + residual;
        count += residual;
      }
    }
    if (count > bestCount && count <= remaining) {
      best = combined;
      bestCount = count;
    }
  }
  return best;
}

/**
 * These are snapshots, not deltas. Keep the larger sample for each key and
 * language independently, using the latest timestamp on equal totals.
 */
export function mergeStats(localRaw, remoteRaw) {
  const local = normalizeStats(localRaw);
  const remote = normalizeStats(remoteRaw);
  const merged = createEmptyStats();

  const allCodes = new Set([
    ...Object.keys(local.byKey),
    ...Object.keys(remote.byKey),
  ]);

  const localTs = local.updatedAt ? Date.parse(local.updatedAt) || 0 : 0;
  const remoteTs = remote.updatedAt ? Date.parse(remote.updatedAt) || 0 : 0;

  for (const code of allCodes) {
    const l = local.byKey[code];
    const r = remote.byKey[code];
    if (l && !r) {
      merged.byKey[code] = l;
      continue;
    }
    if (r && !l) {
      merged.byKey[code] = r;
      continue;
    }
    const preferRemote = remoteTs > localTs;
    const en = mergeSession(l.sessions.en, r.sessions.en, preferRemote);
    const zh = mergeSession(l.sessions.zh, r.sessions.zh, preferRemote);
    const legacy = largerSnapshot(unscopedCounts(l), unscopedCounts(r), preferRemote);
    const sessions = { en, zh };
    const correct = en.correct + zh.correct + legacy.correct;
    const wrong = en.wrong + zh.wrong + legacy.wrong;
    const wrongFingers = mergeFingerCounts(sessions, wrong, preferRemote ? [r, l] : [l, r]);
    merged.byKey[code] = { correct, wrong, wrongFingers, sessions };
  }

  merged.updatedAt =
    remoteTs >= localTs ? remote.updatedAt || local.updatedAt : local.updatedAt || remote.updatedAt;
  return merged;
}

/**
 * Get classified stats for a single key code.
 */
export function getKeySummary(stats, code, sessionType) {
  const key = KEYS[code];
  const aggregate = normalizeEntry(stats?.byKey?.[code]);
  const entry = selectScope(aggregate, sessionType);
  const cls = classifyAccuracy(entry.correct, entry.wrong);
  const topWrongEntry = Object.entries(entry.wrongFingers).sort((a, b) => b[1] - a[1])[0] || null;
  return {
    code,
    char: key?.char ?? '',
    label: key?.label ?? code,
    expectedFingers: key?.expectedFingers ?? [],
    correct: entry.correct,
    wrong: entry.wrong,
    total: cls.total,
    rate: cls.rate,
    tier: cls.tier,
    tierLabel: cls.label,
    topWrongFinger: topWrongEntry ? topWrongEntry[0] : null,
    topWrongCount: topWrongEntry ? topWrongEntry[1] : 0,
    wrongFingers: entry.wrongFingers,
    sessions: {
      en: {
        ...aggregate.sessions.en,
        total: aggregate.sessions.en.correct + aggregate.sessions.en.wrong,
      },
      zh: {
        ...aggregate.sessions.zh,
        total: aggregate.sessions.zh.correct + aggregate.sessions.zh.wrong,
      },
    },
  };
}

/**
 * Aggregate per-key accuracy stats across all 10 expected fingers.
 */
export function computeFingerStats(stats, sessionType) {
  return FINGER_ORDER.map((fingerId) => {
    const meta = FINGERS[fingerId];
    let correct = 0;
    let wrong = 0;
    const keyRows = [];

    for (const [code, key] of Object.entries(KEYS)) {
      if (!key.expectedFingers.includes(fingerId)) continue;
      const entry = selectScope(stats?.byKey?.[code], sessionType);
      if (!entry) continue;
      const c = Math.max(0, Number(entry.correct) || 0);
      const w = Math.max(0, Number(entry.wrong) || 0);
      if (c + w === 0) continue;
      correct += c;
      wrong += w;
      if (w > 0) {
        const cls = classifyAccuracy(c, w);
        keyRows.push({
          code,
          label: key.label,
          char: key.char,
          correct: c,
          wrong: w,
          rate: cls.rate,
          tier: cls.tier,
        });
      }
    }

    keyRows.sort((a, b) => b.wrong - a.wrong || (a.rate ?? 1) - (b.rate ?? 1));
    const cls = classifyAccuracy(correct, wrong);
    return {
      fingerId,
      label: meta.label,
      shortLabel: meta.shortLabel,
      color: meta.color,
      correct,
      wrong,
      total: cls.total,
      rate: cls.rate,
      tier: cls.tier,
      tierLabel: cls.label,
      worstKeys: keyRows.slice(0, 3),
    };
  });
}

/**
 * Rank weakest keys where wrong > 0 using weakness score: wrong * (1 - rate + 0.25).
 */
export function getWeakKeys(stats, { minSamples = 1, limit = 8, sessionType } = {}) {
  const rows = [];
  for (const [code, rawEntry] of Object.entries(stats?.byKey || {})) {
    const key = KEYS[code];
    if (!key) continue;
    const entry = selectScope(normalizeEntry(rawEntry), sessionType);
    const total = entry.correct + entry.wrong;
    if (total < minSamples || entry.wrong <= 0) continue;
    const cls = classifyAccuracy(entry.correct, entry.wrong);
    const topWrongEntry = Object.entries(entry.wrongFingers).sort((a, b) => b[1] - a[1])[0] || null;
    const score = entry.wrong * (1 - cls.rate + 0.25);
    rows.push({
      code,
      char: key.char,
      label: key.label,
      correct: entry.correct,
      wrong: entry.wrong,
      total,
      rate: cls.rate,
      tier: cls.tier,
      topWrongFinger: topWrongEntry ? topWrongEntry[0] : null,
      score,
    });
  }

  rows.sort((a, b) => b.score - a.score || b.wrong - a.wrong);
  return rows.slice(0, limit);
}

/**
 * Default two-factor weights for personalized article recommendations:
 * error-prone keys are the primary driver (75%), low-sample keys secondary (25%).
 */
export const RECOMMENDATION_WEIGHTS = {
  errorWeight: 0.75,
  sampleWeight: 0.25,
  targetSamples: 12,
};

/**
 * Rank letter keys (A–Z) for personalized article recommendation. Chinese
 * input often has a much larger sample size, so use English by default.
 * Combines primary error severity (errorWeight = 0.75) with secondary
 * sample-size deficit (sampleWeight = 0.25) so weak keys drive selection
 * while untested/rare keys still get enough practice data.
 */
export function getRecommendedKeyTargets(
  stats,
  {
    mode = 'auto',
    sessionType = 'en',
    limit = 8,
    errorWeight = RECOMMENDATION_WEIGHTS.errorWeight,
    sampleWeight = RECOMMENDATION_WEIGHTS.sampleWeight,
    targetSamples = RECOMMENDATION_WEIGHTS.targetSamples,
    includeUntestedWhenEmpty = false,
  } = {}
) {
  const byKey = stats?.byKey || {};
  let haveSamples = false;
  const rows = [];
  for (const [code, key] of Object.entries(KEYS)) {
    if (!/^[a-z]$/.test(key.char)) continue;
    const entry = selectScope(normalizeEntry(byKey[code]), sessionType);
    const total = entry.correct + entry.wrong;
    if (total > 0) haveSamples = true;
    const cls = classifyAccuracy(entry.correct, entry.wrong);

    let errorScore = 0;
    if (entry.wrong > 0) {
      const lifetime = entry.wrong / total;
      const errorRate = 0.75 * (entry.recentErrorRate ?? lifetime) + 0.25 * lifetime;
      // A single slip should trigger sampling, not outweigh a recurring issue.
      // Taper continuously below the 15% error boundary of the green tier.
      const evidence = (total / (total + 4)) * Math.min(1, entry.wrong / 2);
      errorScore = errorWeight * Math.sqrt(errorRate) * evidence * Math.min(1, errorRate / 0.15);
    }

    const sampleDeficit = targetSamples > 0 ? Math.max(0, (targetSamples - total) / targetSamples) : 0;
    const sampleScore = sampleWeight * sampleDeficit;

    let score = 0;
    let reason = 'error';
    if (mode === 'errors') {
      if (entry.wrong <= 0) continue;
      score = errorScore;
      reason = 'error';
    } else if (mode === 'low-sample') {
      if (total >= targetSamples) continue;
      score = sampleScore;
      reason = 'low-sample';
    } else {
      // Still sample a key after a lone slip. Reserve error priority for
      // repeated mistakes; Errors Only remains available for every miss.
      if (entry.wrong < 2 || errorScore < 0.05) errorScore = 0;
      score = errorScore + sampleScore;
      if (score <= 0) continue;
      if (sampleScore > 0) reason = errorScore > 0 ? 'both' : 'low-sample';
    }

    rows.push({
      code,
      char: key.char,
      label: key.label,
      correct: entry.correct,
      wrong: entry.wrong,
      total,
      rate: cls.rate,
      tier: cls.tier,
      errorScore,
      sampleScore,
      score,
      reason,
    });
  }

  if (!haveSamples && !includeUntestedWhenEmpty && mode !== 'low-sample') return [];
  if (mode === 'auto') {
    // Budget each factor across the alphabet, so a dozen under-sampled keys
    // cannot crowd an established weakness out of the selected passages.
    const totalError = rows.reduce((sum, row) => sum + row.errorScore, 0);
    const totalSample = rows.reduce((sum, row) => sum + row.sampleScore, 0);
    for (const row of rows) {
      if (totalError > errorWeight) row.errorScore *= errorWeight / totalError;
      if (totalSample > sampleWeight) row.sampleScore *= sampleWeight / totalSample;
      row.score = row.errorScore + row.sampleScore;
    }
  }
  rows.sort((a, b) => b.score - a.score || b.wrong - a.wrong || a.total - b.total);
  return rows.slice(0, limit);
}

/**
 * Totals across English ('en') and Chinese/IME ('zh') sessions.
 */
export function getSessionTotals(stats) {
  let allCorrect = 0;
  let allWrong = 0;
  let enCorrect = 0;
  let enWrong = 0;
  let zhCorrect = 0;
  let zhWrong = 0;

  for (const rawEntry of Object.values(stats?.byKey || {})) {
    const e = normalizeEntry(rawEntry);
    allCorrect += e.correct;
    allWrong += e.wrong;
    enCorrect += e.sessions.en.correct;
    enWrong += e.sessions.en.wrong;
    zhCorrect += e.sessions.zh.correct;
    zhWrong += e.sessions.zh.wrong;
  }

  return {
    en: { correct: enCorrect, wrong: enWrong, total: enCorrect + enWrong },
    zh: { correct: zhCorrect, wrong: zhWrong, total: zhCorrect + zhWrong },
    all: {
      correct: allCorrect,
      wrong: allWrong,
      total: allCorrect + allWrong,
    },
  };
}

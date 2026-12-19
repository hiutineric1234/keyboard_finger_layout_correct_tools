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

function normalizeEntry(entry) {
  if (!entry || typeof entry !== 'object') {
    return {
      correct: 0,
      wrong: 0,
      wrongFingers: {},
      sessions: {
        en: { correct: 0, wrong: 0 },
        zh: { correct: 0, wrong: 0 },
      },
    };
  }
  const en = entry.sessions?.en || {};
  const zh = entry.sessions?.zh || {};
  const wrongFingers = {};
  if (entry.wrongFingers && typeof entry.wrongFingers === 'object') {
    for (const [k, v] of Object.entries(entry.wrongFingers)) {
      const n = Math.max(0, Number(v) || 0);
      if (n > 0) wrongFingers[k] = n;
    }
  }
  return {
    correct: Math.max(0, Number(entry.correct) || 0),
    wrong: Math.max(0, Number(entry.wrong) || 0),
    wrongFingers,
    sessions: {
      en: {
        correct: Math.max(0, Number(en.correct) || 0),
        wrong: Math.max(0, Number(en.wrong) || 0),
      },
      zh: {
        correct: Math.max(0, Number(zh.correct) || 0),
        wrong: Math.max(0, Number(zh.wrong) || 0),
      },
    },
  };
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
  if (!stats.byKey[code]) stats.byKey[code] = normalizeEntry(null);
  const entry = stats.byKey[code];
  const sType = sessionType === 'zh' ? 'zh' : 'en';
  if (!entry.sessions) {
    entry.sessions = {
      en: { correct: 0, wrong: 0 },
      zh: { correct: 0, wrong: 0 },
    };
  }
  if (!entry.sessions[sType]) entry.sessions[sType] = { correct: 0, wrong: 0 };

  if (status === 'correct') {
    entry.correct += 1;
    entry.sessions[sType].correct += 1;
  } else {
    entry.wrong += 1;
    entry.sessions[sType].wrong += 1;
    if (predictedFinger) {
      if (!entry.wrongFingers) entry.wrongFingers = {};
      entry.wrongFingers[predictedFinger] = (entry.wrongFingers[predictedFinger] || 0) + 1;
    }
  }

  stats.updatedAt = new Date().toISOString();
  return true;
}

/**
 * Merge local and remote stats without double-counting reloads:
 * for each key, keeps the record with the larger total sample count
 * (breaking ties by most recent `updatedAt`).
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
    const lTotal = l.correct + l.wrong;
    const rTotal = r.correct + r.wrong;
    if (rTotal > lTotal) {
      merged.byKey[code] = r;
    } else if (lTotal > rTotal) {
      merged.byKey[code] = l;
    } else {
      merged.byKey[code] = remoteTs > localTs ? r : l;
    }
  }

  merged.updatedAt =
    remoteTs >= localTs ? remote.updatedAt || local.updatedAt : local.updatedAt || remote.updatedAt;
  return merged;
}

/**
 * Get classified stats for a single key code.
 */
export function getKeySummary(stats, code) {
  const key = KEYS[code];
  const entry = normalizeEntry(stats?.byKey?.[code]);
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
        ...entry.sessions.en,
        total: entry.sessions.en.correct + entry.sessions.en.wrong,
      },
      zh: {
        ...entry.sessions.zh,
        total: entry.sessions.zh.correct + entry.sessions.zh.wrong,
      },
    },
  };
}

/**
 * Aggregate per-key accuracy stats across all 10 expected fingers.
 */
export function computeFingerStats(stats) {
  return FINGER_ORDER.map((fingerId) => {
    const meta = FINGERS[fingerId];
    let correct = 0;
    let wrong = 0;
    const keyRows = [];

    for (const [code, key] of Object.entries(KEYS)) {
      if (!key.expectedFingers.includes(fingerId)) continue;
      const entry = stats?.byKey?.[code];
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
export function getWeakKeys(stats, { minSamples = 1, limit = 8 } = {}) {
  const rows = [];
  for (const [code, rawEntry] of Object.entries(stats?.byKey || {})) {
    const key = KEYS[code];
    if (!key) continue;
    const entry = normalizeEntry(rawEntry);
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
 * Rank English letter keys (A–Z) for personalized article recommendation.
 * Combines primary error severity (errorWeight = 0.75) with secondary
 * sample-size deficit (sampleWeight = 0.25) so weak keys drive selection
 * while untested/rare keys still get enough practice data.
 */
export function getRecommendedKeyTargets(
  stats,
  {
    mode = 'auto',
    limit = 8,
    errorWeight = RECOMMENDATION_WEIGHTS.errorWeight,
    sampleWeight = RECOMMENDATION_WEIGHTS.sampleWeight,
    targetSamples = RECOMMENDATION_WEIGHTS.targetSamples,
    includeUntestedWhenEmpty = false,
  } = {}
) {
  const byKey = stats?.byKey || {};
  let totalAllSamples = 0;
  for (const [code, key] of Object.entries(KEYS)) {
    if (!/^[a-z]$/.test(key.char)) continue;
    const entry = normalizeEntry(byKey[code]);
    totalAllSamples += entry.correct + entry.wrong;
  }

  if (totalAllSamples === 0 && !includeUntestedWhenEmpty && mode !== 'low-sample') {
    return [];
  }

  const rows = [];
  for (const [code, key] of Object.entries(KEYS)) {
    if (!/^[a-z]$/.test(key.char)) continue;
    const entry = normalizeEntry(byKey[code]);
    const total = entry.correct + entry.wrong;
    const cls = classifyAccuracy(entry.correct, entry.wrong);

    let errorScore = 0;
    if (entry.wrong > 0) {
      const smoothedErrorRate = entry.wrong / (total + 2);
      const volumeFactor = Math.min(1, Math.log1p(entry.wrong) / Math.log1p(12));
      let rawSeverity = Math.min(1, 0.65 * smoothedErrorRate + 0.35 * volumeFactor);
      if (cls.tier === 'good') {
        rawSeverity *= 0.2;
      }
      errorScore = errorWeight * rawSeverity;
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
      score = errorScore + sampleScore;
      if (score < 0.05) continue;
      const hasError = errorScore >= 0.08;
      const hasLowSample = sampleDeficit > 0;
      reason = hasError && hasLowSample ? 'both' : hasError ? 'error' : 'low-sample';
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

  rows.sort((a, b) => b.score - a.score || b.wrong - a.wrong || a.total - b.total);
  return rows.slice(0, limit);
}

/**
 * Totals across English ('en') and Chinese/IME ('zh') sessions.
 */
export function getSessionTotals(stats) {
  let enCorrect = 0;
  let enWrong = 0;
  let zhCorrect = 0;
  let zhWrong = 0;

  for (const rawEntry of Object.values(stats?.byKey || {})) {
    const e = normalizeEntry(rawEntry);
    enCorrect += e.sessions.en.correct;
    enWrong += e.sessions.en.wrong;
    zhCorrect += e.sessions.zh.correct;
    zhWrong += e.sessions.zh.wrong;
  }

  return {
    en: { correct: enCorrect, wrong: enWrong, total: enCorrect + enWrong },
    zh: { correct: zhCorrect, wrong: zhWrong, total: zhCorrect + zhWrong },
    all: {
      correct: enCorrect + zhCorrect,
      wrong: enWrong + zhWrong,
      total: enCorrect + enWrong + zhCorrect + zhWrong,
    },
  };
}

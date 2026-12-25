// Calibration estimates use key-pitch distances and the tracker's monotonic clock.
// The camera identifies a finger independently of the drill's target fingering.
const MAX_DELAY_MS = 1500;
const validDelay = ms => Number.isFinite(ms) && ms >= 0 && ms <= MAX_DELAY_MS;

export function measureReachDelay(frames, job, camPred) {
  const { keyInfo: key, code, startTs, endTs, t0, targetTs } = job;
  const finger = camPred?.predictedFinger;
  if (!finger || camPred.status === 'unknown' || code === 'Space' || !key || key.ky === 1) return null;
  if (!(startTs <= targetTs && targetTs < endTs)) return null;

  // Never borrow a pose from the adjacent keystroke, even to prove motion.
  const samples = [];
  for (const frame of frames) {
    if (!(frame.ts >= startTs && frame.ts < endTs)) continue;
    if (samples.length && frame.ts <= samples.at(-1).ts) continue;
    const tip = frame.hands?.find(h => h?.tips?.[finger])?.tips[finger];
    if (!Number.isFinite(tip?.kx) || !Number.isFinite(tip?.ky)) continue;
    if (samples.length && frame.ts - samples.at(-1).ts > 60) return null;
    samples.push({ ts: frame.ts, d: Math.hypot(tip.kx - key.kx, tip.ky - key.ky) });
  }
  if (samples.length < 3) return null;
  const peak = samples.reduce((best, p) => p.d < best.d ? p : best);
  const delay = peak.ts - t0;
  if (!validDelay(delay) || peak.d > 0.65) return null;

  // Require a visible approach AND release. A fingertip hovering over the
  // key, a clipped reach, or a single nearby landmark cannot set the clock.
  const before = samples[0].d - peak.d;
  const after = samples.at(-1).d - peak.d;
  if (before < 0.1 || after < 0.1 || before + after < 0.35) return null;
  if (!samples.some(p => p !== peak && p.d <= 0.75 && Math.abs(p.ts - peak.ts) <= 60)) return null;
  return Math.round(delay);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function suggestedDelayMs(delays) {
  const valid = delays.filter(validDelay);
  if (valid.length < 5) return null;
  const center = median(valid);
  // Allow about one 30 fps frame of jitter. Reject split or scattered samples.
  const inliers = valid.filter(ms => Math.abs(ms - center) <= 35);
  if (inliers.length < 5 || inliers.length < valid.length * 0.7 ||
      median(valid.map(ms => Math.abs(ms - center))) > 20) return null;
  return Math.round(median(inliers) / 10) * 10;
}

export function compareTrials(rows) {
  const run = rows.slice(Math.max(0, rows.findLastIndex(r => r.trial === 1)));
  const result = {
    suggestion: null,
    matches: run.filter(r => r.requested && r.seen === r.requested).length,
    unknown: run.filter(r => !r.seen).length,
  };
  const current = run[0]?.delay;
  if (run.length !== 12 || !validDelay(current) || !run.every((r, i) =>
    r.trial === i + 1 && r.delay === current && r.requested && r.code &&
    r.requested === run[i % 6].requested && r.code === run[i % 6].code &&
    Array.isArray(r.offsets) && r.offsets.length === 16)) return result;

  // Choose on pass one alone. The repeated six taps are a holdout, including
  // the intentionally non-standard fingers requested by the guided check.
  const count = (part, i) => part.filter(r =>
    (i === undefined ? r.seen : r.offsets[i]) === r.requested).length;
  const first = run.slice(0, 6), repeat = run.slice(6);
  const candidates = run[0].offsets.map((_, i) => i);
  candidates.sort((a, b) => count(first, b) - count(first, a) ||
    Math.abs(a * 20 - current) - Math.abs(b * 20 - current));
  const best = candidates[0];
  if (best * 20 !== current && count(first, best) > count(first) && count(repeat, best) > count(repeat)) {
    result.suggestion = best * 20;
  }
  return result;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { KEYS } from '../keyboard-map.js';
import { compareTrials, measureReachDelay, suggestedDelayMs } from '../camera-sync.js';

const job = { code: 'KeyP', keyInfo: KEYS.KeyP, t0: 1000, targetTs: 1120, startTs: 1050, endTs: 1190 };
const ring = { status: 'wrong', predictedFinger: 'R-Ring' };
const frame = (ts, dist, id = 'R-Ring', key = KEYS.KeyP) => ({
  ts, hands: [{ tips: { [id]: { kx: key.kx, ky: dist === null ? null : key.ky + dist } } }],
});
const reach = [frame(1060, 0.55), frame(1093, 0.15), frame(1126, 0.27), frame(1159, 0.48)];

test('measure the identified finger even for a substitution, ignoring later arrivals', () => {
  const frames = [...reach, frame(1170, 0, 'R-Pinky'), frame(1190, 0)];
  assert.equal(measureReachDelay(frames, job, ring), 93);
  assert.equal(measureReachDelay(frames, job, {status: 'unknown'}), null);
  assert.equal(measureReachDelay(reach, job, {status: 'correct', predictedFinger: 'R-Pinky'}), null);
  for (const code of ['Space', 'KeyJ']) {
    const keyInfo = KEYS[code];
    const path = reach.map(f => frame(f.ts, f.hands[0].tips['R-Ring'].ky, 'R-Ring', keyInfo));
    assert.equal(measureReachDelay(path, {...job, code, keyInfo}, ring), null);
  }
});

test('reach needs motion and fresh observations inside this key’s own interval', () => {
  for (const frames of [
    reach.map(f => frame(f.ts, 0.15)),
    [frame(1060, 0.21), frame(1093, 0.15), frame(1126, 0.2)],
    [frame(1060, 1.1), frame(1093, 0.15), frame(1126, 1.05)],
    [frame(1060, 1.1), frame(1093, 0.70), frame(1126, 0.95)],
    [frame(1060, 0.5), frame(1093, 0.15), frame(1093, 0.5)],
    [frame(1060, 0.5), frame(1093, 0.15), frame(1180, 0.5)],
    [frame(1060, 0.5), frame(1093, null), frame(1126, 0.5)],
  ]) assert.equal(measureReachDelay(frames, job, ring), null);
  assert.equal(measureReachDelay(reach, {...job, startTs: 1093}, ring), null);
  assert.equal(measureReachDelay(reach, {...job, endTs: 1126}, ring), null);
  assert.equal(measureReachDelay(reach, {...job, t0: 1093, targetTs: 1093}, ring), 0);
});

test('only a consistent group of five or more reaches can suggest timing', () => {
  assert.equal(suggestedDelayMs([0, 4, 2, 0, 0]), 0);
  assert.equal(suggestedDelayMs([110, 118, 122, 125, 126, 350, null, NaN, -1, 1501]), 120);
  assert.equal(suggestedDelayMs([110, 120, 130, 125, null]), null);
  assert.equal(suggestedDelayMs([90, 90, 90, 150, 150, 150]), null);
  assert.equal(suggestedDelayMs([0, 60, 120, 180, 240, 300]), null);
});

function trials() {
  const taps = [
    ['KeyP', 'R-Pinky'], ['KeyY', 'L-Index'], ['KeyC', 'L-Middle'],
    ['KeyP', 'R-Ring'], ['KeyY', 'R-Index'], ['KeyC', 'L-Index'],
  ];
  return [...taps, ...taps].map(([code, requested], i) => {
    const seen = KEYS[code].expectedFingers[0];
    const offsets = Array(16).fill(seen);
    offsets[0] = requested;
    return { trial: i + 1, code, requested, seen, delay: 120, offsets };
  });
}

test('guided check measures requested fingers, including nonstandard choices, on both passes', () => {
  const rows = trials();
  rows[1].seen = null;
  assert.deepEqual(compareTrials(rows), { suggestion: 0, matches: 6, unknown: 1 });
  rows.forEach(r => { r.offsets[5] = r.requested; });
  assert.equal(compareTrials(rows).suggestion, 100);
  // No hunting for a better candidate after inspecting the repeat.
  rows.slice(6).forEach(r => { r.offsets[5] = r.seen; });
  assert.equal(compareTrials(rows).suggestion, null);
});

test('do not mix partial, inconsistent or restarted checks', () => {
  assert.deepEqual(compareTrials([]), { suggestion: null, matches: 0, unknown: 0 });
  assert.equal(compareTrials([...trials(), ...trials().slice(0, 4)]).suggestion, null);
  for (const change of [{delay: 180}, {offsets: []}, {trial: 5}, {requested: 'R-Index'}]) {
    const rows = trials();
    Object.assign(rows[6], change);
    assert.equal(compareTrials(rows).suggestion, null);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFingerMatch, KEYS } from '../keyboard-map.js';
import { TimingAnalyzer, fusePredictions } from '../timing-analyzer.js';
import { cameraGuidance } from '../camera-diagnostics.js';
import { HandTracker } from '../hand-tracker.js';

function frame(ts, points) {
  return { ts, hands: [{ hand: 'Left', tips: Object.fromEntries(
    Object.entries(points).map(([id, [kx, ky]]) => [id, { kx, ky }])
  ) }] };
}
const correct = { 'L-Index': [3.25, 1], 'L-Middle': [2.25, 1] };

test('a high-weight frame cannot settle a split vote or a near tie', () => {
  const other = { 'L-Middle': [3.25, 1], 'L-Index': [4.25, 1] };
  const tie = { 'L-Index': [3.25, 1], 'L-Middle': [3.29, 1] };
  for (const [first, second] of [[other, correct], [correct, other], [correct, tie]]) {
    const result = evaluateFingerMatch('KeyF', [frame(0, first), frame(60, second)], {targetTs: 0});
    assert.equal(result.status, 'unknown');
    assert.equal(result.evidence.clearVotes, 1);
  }
  const result = evaluateFingerMatch('KeyF', [frame(0, other), frame(33, other), frame(60, correct)], {targetTs: 0});
  assert.equal(result.status, 'wrong');
  assert.equal(result.evidence.clearVotes, 2);
});

test('several nearby samples identify the actual finger, including a wrong finger', () => {
  assert.equal(evaluateFingerMatch('KeyF', [frame(0, correct), frame(33, correct)]).status, 'correct');
  const wrong = { 'L-Middle': [3.25, 1], 'L-Index': [4.25, 1] };
  const result = evaluateFingerMatch('KeyF', [frame(0, wrong), frame(33, wrong)]);
  assert.equal(result.status, 'wrong');
  assert.equal(result.predictedFinger, 'L-Middle');
});

test('one noisy detection cannot beat the consistently matching finger', () => {
  const stable = { 'L-Index': [3.45, 1], 'L-Middle': [2.25, 1] };
  const noisy = { 'L-Index': [3.45, 1], 'L-Middle': [3.25, 1] };
  const result = evaluateFingerMatch('KeyF', [frame(0, stable), frame(33, noisy), frame(66, stable)]);
  assert.equal(result.status, 'correct');
});

test('ambiguous, far away, one-frame, and repeated-frame matches stay unverified', () => {
  const ambiguous = { 'L-Index': [3.15, 1], 'L-Middle': [3.35, 1] };
  const far = { 'L-Index': [5, 1] };
  for (const samples of [
    [frame(0, ambiguous), frame(33, ambiguous)],
    [frame(0, far), frame(33, far)],
    [frame(0, correct)],
    [frame(0, correct), frame(0, correct)],
  ]) assert.equal(evaluateFingerMatch('KeyF', samples).status, 'unknown');
});

test('fast 60-80 WPM reach with clear margin scores cleanly while distant points stay unverified', () => {
  const reach = { 'L-Index': [3.97, 1], 'L-Middle': [2.25, 1] }; // 0.72u from F, 1.0u margin
  const res = evaluateFingerMatch('KeyF', [frame(0, reach), frame(33, reach)]);
  assert.equal(res.status, 'correct');
  assert.equal(res.predictedFinger, 'L-Index');

  const tooFar = { 'L-Index': [5.0, 1] }; // 1.75u from F
  assert.equal(evaluateFingerMatch('KeyF', [frame(0, tooFar), frame(33, tooFar)]).status, 'unknown');
});

test('space accepts either thumb anywhere within the physical spacebar', () => {
  const points = { 'L-Thumb': [2.2, 3.1], 'R-Thumb': [6.5, 3.1], 'R-Index': [6, 1] };
  assert.equal(evaluateFingerMatch('Space', [frame(0, points), frame(33, points)]).status, 'correct');
});

function fakeTracker() {
  const context = Object.fromEntries(['save', 'setTransform', 'fillRect', 'translate', 'scale', 'rotate', 'drawImage', 'restore'].map((name) => [name, () => {}]));
  globalThis.document = { createElement: (tag) => tag === 'video'
    ? { readyState: 2, videoWidth: 1280, videoHeight: 720, currentTime: 0 }
    : { width: 0, height: 0, getContext: () => context } };
  const tracker = new HandTracker();
  tracker.stream = { active: true };
  return tracker;
}

test('deferred recognition reads the original cached press, not the hand position one second later', () => {
  const tracker = fakeTracker();
  const later = { 'L-Index': [4.25, 1], 'L-Middle': [3.25, 1] };
  tracker.buffer = [frame(1033, correct), frame(1066, correct), frame(1100, correct), frame(2000, later)];
  const result = tracker.predictFingerInWindow('KeyF', 1010, 1150, 1080);
  assert.equal(result.status, 'correct');
  assert.equal(tracker.predictFingerInWindow('KeyF', 1500, 1600).status, 'unknown');
});

test('processing counts only new video frames and never fills dropouts with old poses', (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const tracker = fakeTracker();
  let calls = 0;
  let visible = true;
  tracker.handLandmarker = { detectForVideo() { calls++; return { landmarks: [] }; } };
  tracker._extractHands = () => visible ? frame(0, correct).hands : [];
  tracker.processFrame(null);
  now = 1010;
  tracker.processFrame(null);
  assert.equal(calls, 1);
  assert.equal(tracker.buffer.length, 1);
  assert.equal(tracker.fps, 1);
  visible = false;
  tracker.video.currentTime = 0.033;
  now = 1033;
  assert.deepEqual(tracker.processFrame(null).hands, []);
  assert.deepEqual(tracker.buffer[1].hands, []);
  now = 2500;
  assert.equal(tracker.processFrame(null).fps, 0);
});

function landmarks(x) {
  return Array.from({ length: 21 }, () => ({ x, y: 0.5, z: 0 }));
}

test('hand identity survives a brief one-hand dropout despite a flipped model label', () => {
  const tracker = fakeTracker();
  tracker._extractHands({ landmarks: [landmarks(0.3), landmarks(0.7)] }, null, 1000);
  const result = tracker._extractHands({ landmarks: [landmarks(0.31)], handednesses: [[{ categoryName: 'Right', score: 0.99 }]] }, null, 1033);
  assert.equal(result[0].hand, 'Left');
  assert.equal(tracker._extractHands({ landmarks: [landmarks(0.31)] }, null, 2000).length, 0);
});

test('mirror and swap controls assign hand sides consistently and discard incompatible cached frames', () => {
  const tracker = fakeTracker();
  tracker.setOrientation({ mirrorX: true });
  const result = tracker._extractHands({ landmarks: [landmarks(0.3), landmarks(0.7)] }, null, 1000);
  assert.equal(result[0].hand, 'Right');
  tracker.buffer = [frame(1000, correct)];
  const revision = tracker.revision;
  tracker.setOrientation({ swapHands: true });
  assert.equal(tracker.buffer.length, 0);
  assert.ok(tracker.revision > revision);
  assert.equal(tracker._extractHands({ landmarks: [landmarks(0.3), landmarks(0.7)] }, null, 1033)[0].hand, 'Left');
});

test('cache retains enough independent frames for a two-second feedback wait', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const tracker = fakeTracker();
  tracker.handLandmarker = { detectForVideo: () => ({ landmarks: [] }) };
  tracker._extractHands = () => frame(0, correct).hands;
  for (let i = 0; i < 200; i++) {
    now = i * (1000 / 60);
    tracker.video.currentTime = i / 60;
    tracker.processFrame(null);
  }
  assert.ok(tracker.buffer.some((f) => f.ts < now - 2000));
  assert.equal(tracker.predictFingerInWindow('KeyF', 950, 1100, 1000).status, 'correct');
});

test('overlap is a warning and cannot add a wrong-finger verdict without camera evidence', () => {
  const timing = new TimingAnalyzer();
  timing.recordKeyDown('KeyT', 1000);
  const result = timing.recordKeyDown('KeyR', 1040);
  assert.equal(result.kind, 'overlap');
  assert.equal(result.status, 'suspicious');
  assert.equal(fusePredictions({ status: 'unknown' }, result, KEYS.KeyR).status, 'suspicious');
  assert.equal(fusePredictions({ status: 'correct', predictedFinger: 'L-Index', confidence: 90 }, result, KEYS.KeyR).status, 'correct');
  const shift = new TimingAnalyzer().recordKeyDown('KeyA', 1000, new Set(['ShiftLeft']));
  assert.equal(shift.status, 'violation');
});

test('setup diagnostics flag the screenshot scenario, calibration, clipped hands, slow or frozen feeds', () => {
  const base = { running: true, modelReady: true, calibrated: true, fps: 30 };
  assert.match(cameraGuidance({ ...base, hands: [], zoom: 3 }).text, /Reduce Zoom/);
  const hands = [{ landmarks: landmarks(0.3) }, { landmarks: landmarks(0.7) }];
  assert.equal(cameraGuidance({ ...base, hands }).state, 'ok');
  assert.match(cameraGuidance({ ...base, hands, calibrated: false }).text, /Click 4 Corners/);
  assert.match(cameraGuidance({ ...base, hands, fps: 10 }).text, /10 tracking fps/);
  assert.match(cameraGuidance({ ...base, hands, ageMs: 900 }).text, /frozen/);
  assert.match(cameraGuidance({ ...base, hands: [{ landmarks: landmarks(0.99) }] }).text, /edge/);
});

test('a single centered observation during a dropout cannot identify a finger', () => {
  const frames = [frame(0, correct), frame(65, { 'L-Middle': [2.25, 1] })];
  assert.equal(evaluateFingerMatch('KeyF', frames, {targetTs: 0}).status, 'unknown');
});

test('a midpoint frame is only available to the later key', () => {
  const tracker = fakeTracker();
  tracker.buffer = [0, 33, 66].map(ts => frame(ts, correct));
  assert.equal(tracker.predictFingerInWindow('KeyF', 0, 33).status, 'unknown');
  assert.equal(tracker.predictFingerInWindow('KeyF', 33, 99).status, 'correct');
});

test('only unanimous simultaneous leads resolve jitter, even for the wrong finger', () => {
  const pairs = [[.1,.42],[.15,.47],[.4,.52],[.45,.77],[.45,.77]];
  for (const swap of [false, true]) {
    const samples = pairs.map(([d,r],i) => frame(i * 30, {
      'L-Index':[3.25 + (swap ? r : d),1], 'L-Middle':[3.25 - (swap ? d : r),1],
    }));
    const result = evaluateFingerMatch('KeyF', samples);
    assert.equal(result.status, swap ? 'wrong' : 'correct');
    assert.equal(result.evidence.medianGap, .12);
    assert.equal(result.evidence.pairedGap, .32);
    const ambiguous = [...samples];
    ambiguous[0] = frame(0, { 'L-Index':[3.35,1], 'L-Middle':[3.12,1] });
    assert.equal(evaluateFingerMatch('KeyF', ambiguous).status,'unknown');
  }
});

test('a new run, a new character, and Space retain raw timing but never train the baseline', () => {
  const t = new TimingAnalyzer();
  for (let i=0; i<8; i++) {
    const p = t.recordKeyDown(i%2 ? 'KeyC' : 'KeyF', i*500, undefined, {runId:'r', index:i});
    if (i) { assert.equal(p.iki,500); assert.equal(p.boundary,true); }
  }
  assert.equal(t.recordKeyDown('KeyR', 4000, undefined, {runId:'s', index:7}).boundary,true);
  t.recordKeyDown('Space', 4120);
  t.recordKeyDown('KeyF', 4330);
  assert.equal(t.isKeyHeld('KeyR'), true);
  assert.equal(t.bigramStats.size,0);
  assert.equal(t.getBaselineMs(),null);
  t.clearActive();
  assert.equal(t.recordKeyDown('KeyF', 4400).iki, null);
});

test('rhythm feedback needs repeated pauses, expires, and does not name a finger', () => {
  const t = new TimingAnalyzer();
  let ts = 0;
  function tap(key, gap) {
    ts += gap;
    const event = t.recordKeyDown(key, ts);
    t.recordKeyUp(key, ts + 10);
    return event;
  }
  for (let i=0; i<10; i++) tap(i%2 ? 'KeyA' : 'KeyS',100);
  assert.equal(tap('KeyD',400).status,'ok');
  tap('KeyA',100);
  const repeat = tap('KeyD',360);
  assert.equal(repeat.kind,'rhythm');
  assert.doesNotMatch(repeat.message, /finger|wrong/i);
  assert.equal(t.getSuspiciousDelays()[0].medianIki,380);
  for(let i=0;i<3;i++) {tap('KeyA',100); tap('KeyD',100);}
  assert.equal(t.getSuspiciousDelays().length,0);
  assert.equal(t.getBaselineMs(),100);
});

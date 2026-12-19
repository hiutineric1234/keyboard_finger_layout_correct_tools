import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as keyboard from '../keyboard-map.js';
import * as homography from '../homography.js';
import * as timing from '../timing-analyzer.js';
import { HandTracker } from '../hand-tracker.js';
import { cameraGuidance } from '../camera-diagnostics.js';
import * as statsStore from '../stats-store.js';
import * as articleMatcher from '../article-matcher.js';
import { initBridge } from '../fingersense-bridge.js';
import { VideoCacheRecorder, formatRelTime } from '../video-cache.js';

// Exercise the real controller with a minimal DOM and synthetic camera samples.
// Skip browser startup; actual rendering and physical input are checked in-browser.
const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8')
  .replace(/^import\s[\s\S]*?;\r?\n/gm, '')
  .replace(/\binit\(\);\s*$/, '');

function controller(mode = 'sandbox', prompt = null) {
  let now = 1000;
  const nodes = new Map();
  const element = () => ({
    hidden: true, dataset: {}, width: 960, height: 540, style: {},
    getContext: () => ({}), querySelectorAll: () => [],
    classList: { toggle() {}, add() {}, remove() {} },
  });
  const document = {
    createElement: element,
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    },
  };
  class TestTracker extends HandTracker {
    constructor() {
      // HandTracker needs only canvas/video factories at construction time.
      const previous = globalThis.document;
      globalThis.document = document;
      try { super(); } finally { globalThis.document = previous; }
    }
  }
  const timers = [];
  const context = vm.createContext({
    ...keyboard, ...homography, ...timing, ...statsStore, ...articleMatcher,
    initBridge, VideoCacheRecorder, formatRelTime, HandTracker: TestTracker,
    HAND_CONNECTIONS: [], cameraGuidance, document,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    performance: { now: () => now },
    setTimeout: (fn, wait) => timers.push({ fn, wait }),
  });
  vm.runInContext(source, context);
  const app = vm.runInContext('({ state, tracker, toggleCheck, checkResults, setMode, handleKeyDown, attachCangjieFrame, resolvePendingEvals, recomputeHomographies })', context);
  app.setMode(mode, prompt);
  app.state.calibrated = true;
  app.tracker.stream = { active: true };
  return {
    ...app, timers, nodes,
    at(value) { now = value; },
    press(code, key = keyboard.KEYS[code]?.char || code) {
      app.handleKeyDown({ code, key, target: { tagName: 'DIV' }, preventDefault() {} });
    },
  };
}

function samples() {
  return [1033, 1066, 1100].map((ts) => ({ ts, hands: [{ hand: 'Left', tips: {
    'L-Index': { kx: 3.25, ky: 1 }, 'L-Middle': { kx: 2.25, ky: 1 },
  } }] }));
}

test('native IME keys cannot advance, erase, or score a Latin drill', () => {
  for (const marker of [{ isComposing: true }, { keyCode: 229 }, { key: 'Process' }]) {
    const app = controller('habits', 'ff');
    app.press('KeyF');
    let prevented = false;
    for (const code of ['KeyF', 'Space', 'Backspace']) {
      app.handleKeyDown({
        code, key: code === 'Backspace' ? 'Backspace' : keyboard.KEYS[code]?.char,
        ...marker, target: { tagName: 'DIV' },
        preventDefault() { prevented = true; },
      });
    }
    assert.equal(app.state.cursor, 1);
    assert.equal(app.state.totalTyped, 1);
    assert.equal(app.state.pendingEvals.length, 1);
    assert.equal(prevented, false);
    app.press('KeyF');
    assert.equal(app.state.cursor, 2);
  }
});

test('Chinese mode observes Windows Process/229 presses without consuming candidate controls', () => {
  const app = controller('ime');
  const target = app.nodes.get('imeInput');
  target.tagName = 'TEXTAREA';
  let prevented = false;
  for (const code of ['KeyN', 'KeyH', 'KeyO', 'KeyK', 'KeyS', 'Space', 'Digit1']) {
    app.handleKeyDown({ code, key: 'Process', keyCode: 229, isComposing: true,
      target, preventDefault() { prevented = true; } });
  }
  app.handleKeyDown({ code: 'Backspace', key: 'Backspace', target, preventDefault() { prevented = true; } });
  // Digit1 selects a candidate but the number row is excluded from grading.
  assert.equal(app.state.totalTyped, 6);
  assert.equal(app.state.results.length, 6);
  assert.equal(prevented, false);
  assert.equal(app.nodes.get('metricKeyAcc').textContent, '—');
  assert.equal(app.nodes.get('metricSpeedLabel').textContent, 'Keys / min');
  app.handleKeyDown({ code: 'KeyA', key: 'a', target: { tagName: 'BUTTON' }, preventDefault() {} });
  assert.equal(app.state.totalTyped, 6);
  app.setMode('habits', 'f');
  assert.equal(app.nodes.get('metricSpeedLabel').textContent, 'WPM');
  assert.equal(app.state.pendingEvals.length, 0);
});

test('embedded V2 entry relays each physical key once on the parent clock and excludes notes', () => {
  const app = controller('ime');
  const events = {};
  const frameDoc = { addEventListener(type, fn) { events[type] = fn; } };
  app.nodes.get('cangjieFrame').contentDocument = frameDoc;
  app.attachCangjieFrame();
  const listener = events.keydown;
  app.attachCangjieFrame();
  assert.equal(events.keydown, listener);
  const press = target => events.keydown({ code: 'KeyF', key: 'Process', keyCode: 229,
    isComposing: true, timeStamp: 12, target });
  press({ id: 'note', ownerDocument: frameDoc });
  press({ id: 'entry', disabled: true, ownerDocument: frameDoc });
  assert.equal(app.state.totalTyped, 0);
  press({ id: 'entry', ownerDocument: frameDoc });
  assert.equal(app.state.totalTyped, 1);
  assert.equal(app.state.pendingEvals[0].t0, 1000);
  app.setMode('habits', 'f');
  press({ id: 'entry', ownerDocument: frameDoc });
  assert.equal(app.state.totalTyped, 0);
});

test('key input is immediate but finger scoring waits 300ms and reads cached frames', () => {
  const app = controller();
  app.press('KeyF');
  assert.equal(app.state.results[0].char, 'f');
  assert.equal(app.state.fingerEvaluated, 0);
  app.tracker.buffer = samples();
  app.at(1299);
  app.resolvePendingEvals(1299);
  assert.equal(app.state.fingerEvaluated, 0);
  app.at(1300);
  app.resolvePendingEvals(1300);
  assert.equal(app.state.fingerCorrect, 1);
  assert.equal(app.state.results[0].cls, 'ok');
});

test('rapid consecutive keys receive separate camera windows', () => {
  const app = controller();
  app.press('KeyF');
  app.at(1080);
  app.press('KeyG');
  const [first, second] = app.state.pendingEvals;
  assert.equal(first.endTs, 1160);
  assert.equal(second.startTs, 1160);
  assert.ok(first.endTs < second.targetTs);
});

test('backspace cancels pending scoring and a grid change cannot score an old press', () => {
  const app = controller();
  app.press('KeyF');
  app.press('Backspace');
  assert.equal(app.state.pendingEvals.length, 0);
  assert.equal(app.state.results.length, 0);
  app.at(1100);
  app.press('KeyF');
  app.recomputeHomographies();
  app.tracker.buffer = samples();
  app.at(2100);
  app.resolvePendingEvals(2100);
  assert.equal(app.state.fingerEvaluated, 0);
});

test('prompt completion waits for the final cached evaluation', () => {
  const app = controller('habits', 'f');
  app.press('KeyF');
  assert.equal(app.state.cursor, 1);
  assert.ok(app.timers[0].wait > app.state.pendingEvals[0].deadline - 1000);
  app.press('KeyG'); // Additional presses during completion do not crash or shift the prompt.
  assert.equal(app.state.totalTyped, 1);
  app.tracker.buffer = samples();
  app.at(1300);
  app.resolvePendingEvals(1300);
  assert.equal(app.state.fingerCorrect, 1);
});

test('guided check distinguishes a requested substitution from an ordinary typing mistake', () => {
  const app = controller();
  app.tracker.lastHands = [{}, {}];
  app.toggleCheck();
  app.press('KeyF');
  assert.equal(app.timers.length, 0);
  for (const [code, finger] of [['KeyP', 'R-Pinky'], ['KeyY', 'L-Index']]) {
    const { kx, ky } = keyboard.KEYS[code];
    app.tracker.buffer = [1100, 1133].map(ts => ({ ts, hands: [{ tips: { [finger]: { kx, ky } } }] }));
    app.press(code);
    app.timers.shift().fn();
  }
  assert.match(app.checkResults.textContent, /2 matched/);
  assert.equal(app.state.totalTyped, 0);
  assert.equal(app.state.habitStats.size, 0);
});

test('a later pinky near P cannot shift Auto-Sync away from the original ring finger press', () => {
  const app = controller();
  app.state.settings.cameraDelayMs = 80;
  app.state.settings.analysisWaitMs = 1000;
  app.press('KeyP');
  app.at(1142);
  app.press('KeyA');
  app.tracker.buffer = [1060, 1093, 1411].map(ts => ({
    ts, hands: [{ tips: ts === 1411
      ? { 'R-Pinky': { kx: 9.04, ky: 0 } }
      : { 'R-Ring': { kx: 8.69, ky: 0 }, 'R-Pinky': { kx: 10.16, ky: 0 } } }]
  }));
  app.at(2000);
  app.resolvePendingEvals(2000);
  assert.equal(app.state.arrivalDeltas.length, 0);
  assert.equal(app.state.cameraMatches, 1);
  assert.equal(app.state.cameraAttempts, 1);
  assert.equal(app.state.results[0].cls, 'warn');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as keyboard from '../keyboard-map.js';
import * as homography from '../homography.js';
import * as cameraSync from '../camera-sync.js';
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
    ...keyboard, ...homography, ...timing, ...cameraSync, ...statsStore, ...articleMatcher,
    initBridge, VideoCacheRecorder, formatRelTime, HandTracker: TestTracker,
    HAND_CONNECTIONS: [], cameraGuidance, document,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    performance: { now: () => now },
    setTimeout: (fn, wait) => timers.push({ fn, wait }),
  });
  vm.runInContext(source, context);
  const app = vm.runInContext('({ state, tracker, videoCache, timing, applyTrackerOrientation, saveCorners, heatmapScope, startCalibrationWizard, cancelCalibrationWizard, commitCalibrationStep, toggleCheck, checkResults, setMode, setLettersOnly, handleKeyDown, attachCangjieFrame, resolvePendingEvals, recomputeHomographies })', context);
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
  let active = null;
  app.nodes.get('cangjieFrame').contentWindow = {getCangjieFingerContext: () => active};
  app.attachCangjieFrame();
  const listener = events.keydown;
  app.attachCangjieFrame();
  assert.equal(events.keydown, listener);
  const press = target => events.keydown({ code: 'KeyF', key: 'Process', keyCode: 229,
    isComposing: true, timeStamp: 12, target });
  press({ id: 'note', ownerDocument: frameDoc });
  press({ id: 'entry', disabled: true, ownerDocument: frameDoc });
  press({ id: 'entry', ownerDocument: frameDoc });
  assert.equal(app.state.totalTyped, 0);
  active = { runId: 'r', char: '測', index: 0 };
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

test('clip uses keydown time in each slot even if the verdict arrives after a character event', () => {
  const app = controller();
  const cache = app.videoCache;
  cache.active = true;
  cache.slots = [500, 950].map(startedAt => ({ startedAt, events: [] }));
  app.press('KeyF');
  app.at(1010);
  cache.recordEvent({type: 'chinese-character'});
  app.tracker.buffer = samples();
  app.at(1300);
  app.resolvePendingEvals(1300);
  for (const slot of cache.slots) {
    const [press, commit] = slot.events;
    assert.equal(press.code, 'KeyF');
    assert.equal(press.relMs, 1000 - slot.startedAt);
    assert.equal(commit.relMs - press.relMs, 10);
    assert.equal(press.verdictDelayMs, 300);
    assert.equal(press.camStatus, 'correct');
    assert.equal(press.evidence.clearVotes, 2);
  }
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

test('renderPrompt groups each full word with its trailing space and marks space spans', () => {
  const app = controller('habits', 'by try');
  const html = app.nodes.get('promptText').innerHTML;
  const words = html.split('<span class="prompt-word">').slice(1);
  assert.equal(words.length, 2);
  assert.ok(words[0].includes('>b</span>') && words[0].includes('>y</span>') && words[0].includes('ch-space') && words[0].includes('>·</span>'));
  assert.ok(words[0].includes('current'));
  assert.ok(words[1].includes('>t</span>') && words[1].includes('>r</span>') && words[1].includes('>y</span>'));
  assert.ok(!words[1].includes('ch-space'));
});

test('Letters Only mode strips symbols from prompts while keeping Space and filters sandbox symbols', () => {
  const app = controller('homerow');
  app.setLettersOnly(true);
  assert.equal(app.state.targetText, 'asdf jkl fdsa lkj adsf jlk fj dk sl a');
  assert.ok(!/[.,;/]/.test(app.state.targetText));
  assert.ok(app.state.targetText.includes(' '));

  app.setMode('habits', 'a, b; c. d/e');
  assert.equal(app.state.targetText, 'a b c d e');
  for (const code of ['KeyA', 'Space', 'KeyB', 'Space', 'KeyC', 'Space', 'KeyD', 'Space', 'KeyE']) {
    app.press(code);
  }
  assert.equal(app.state.cursor, app.state.targetText.length);
  assert.equal(app.state.correctKeys, 9);

  app.setMode('sandbox');
  app.press('Semicolon');
  app.press('Comma');
  app.press('Period');
  app.press('Slash');
  assert.equal(app.state.totalTyped, 0);
  app.press('KeyF');
  app.press('Space');
  assert.equal(app.state.totalTyped, 2);
});

test('backspacing a wrong or previously typed key marks it corrected and keeps it counted wrong', () => {
  const app = controller('habits', 'cat');
  app.press('KeyC');
  app.press('KeyX'); // wrong key at index 1 ('a')
  app.press('Backspace');
  app.press('KeyA'); // corrected 'a' at index 1 — must stay marked 'corrected' and wrong
  assert.equal(app.state.results[1], 'corrected');
  assert.equal(app.state.correctKeys, 1);
  assert.equal(app.state.totalTyped, 2);

  // Even when the camera verifies the right finger on the corrected press, it must not turn green ('ok').
  const { kx, ky } = keyboard.KEYS.KeyA;
  app.tracker.buffer = [1033, 1066, 1100].map((ts) => ({
    ts,
    hands: [{ hand: 'Left', tips: { 'L-Pinky': { kx, ky } } }],
  }));
  app.at(1300);
  app.resolvePendingEvals(1300);
  assert.equal(app.state.results[1], 'corrected');
  assert.ok(app.nodes.get('promptText').innerHTML.includes('class="ch corrected"'));

  app.press('KeyT');
  assert.equal(app.state.correctKeys, 2);
  assert.equal(app.state.totalTyped, 3);
  assert.equal(app.nodes.get('metricKeyAcc').textContent, '67%');

  // Backspacing over a previously credited character revokes credit and marks re-type 'corrected'.
  const app2 = controller('habits', 'ab');
  app2.press('KeyA');
  assert.equal(app2.state.correctKeys, 1);
  assert.equal(app2.state.totalTyped, 1);
  app2.press('Backspace');
  assert.equal(app2.state.correctKeys, 0);
  app2.press('KeyA');
  assert.equal(app2.state.results[0], 'corrected');
  assert.equal(app2.state.correctKeys, 0);
  assert.equal(app2.state.totalTyped, 1);
  assert.equal(app2.nodes.get('metricKeyAcc').textContent, '0%');
});

test('backspacing a wrong-finger (yellow) key and retyping with the right finger keeps wrong stats intact', () => {
  const app = controller('habits', 'c');
  const { kx, ky } = keyboard.KEYS.KeyC;

  // Initial press uses wrong finger (L-Index) -> yellow 'warn' and logged as wrong.
  app.press('KeyC');
  app.tracker.buffer = [1033, 1066, 1100].map((ts) => ({
    ts,
    hands: [{ hand: 'Left', tips: { 'L-Index': { kx, ky } } }],
  }));
  app.at(1300);
  app.resolvePendingEvals(1300);
  assert.equal(app.state.results[0], 'warn');
  assert.equal(app.state.fingerEvaluated, 1);
  assert.equal(app.state.fingerCorrect, 0);
  const firstSummary = statsStore.getKeySummary(app.state.lifetimeStats, 'KeyC');
  assert.equal(firstSummary.wrong, 1);
  assert.equal(firstSummary.correct, 0);

  // Backspace and retry with right finger (L-Middle) -> marked 'corrected' (not 'ok')
  // and must NOT credit fingerCorrect, lifetimeStats, or correctKeys.
  app.press('Backspace');
  app.at(1400);
  app.press('KeyC');
  app.tracker.buffer = [1433, 1466, 1500].map((ts) => ({
    ts,
    hands: [{ hand: 'Left', tips: { 'L-Middle': { kx, ky } } }],
  }));
  app.at(1700);
  app.resolvePendingEvals(1700);

  assert.equal(app.state.results[0], 'corrected');
  assert.equal(app.state.fingerEvaluated, 1);
  assert.equal(app.state.fingerCorrect, 0);
  const retrySummary = statsStore.getKeySummary(app.state.lifetimeStats, 'KeyC');
  assert.equal(retrySummary.wrong, 1);
  assert.equal(retrySummary.correct, 0);
  assert.equal(app.state.correctKeys, 0);
});

test('finishing an article auto-switches to the next recommended article without immediate repeats', () => {
  const app = controller('sandbox');
  const arts = articleMatcher.indexArticles([
    { id: 'a1', title: 'First', text: 'ab' },
    { id: 'a2', title: 'Second', text: 'cd' },
  ]);
  app.state.articles = arts;
  app.state.recommendedArticles = arts;
  app.state.selectedArticleId = 'a1';
  app.state.articleFocus = 'all';
  app.setMode('articles');
  assert.equal(app.state.targetText, 'ab');

  app.timers.length = 0;
  app.press('KeyA');
  app.press('KeyB');
  assert.equal(app.timers.length, 1);
  app.timers.shift().fn();

  assert.equal(app.state.selectedArticleId, 'a2');
  assert.equal(app.state.targetText, 'cd');
  assert.equal(app.state.cursor, 0);

  // Completing the last article in the pool wraps cleanly without immediately repeating a2.
  app.timers.length = 0;
  app.press('KeyC');
  app.press('KeyD');
  assert.equal(app.timers.length, 1);
  app.timers.shift().fn();

  assert.equal(app.state.selectedArticleId, 'a1');
  assert.equal(app.state.targetText, 'ab');
});
test('Chinese target is captured at keydown even when IME advances before delayed scoring', () => {
  const app = controller('ime');
  let target = {runId:'zh-test', char:'郵', index:4};
  const queued = [], completed = [];
  const frame = app.nodes.get('cangjieFrame');
  frame.contentDocument = {};
  frame.contentWindow = {getCangjieFingerContext:()=>target,
    queueCangjieFinger: row => queued.push(row), recordCangjieFinger: row => completed.push(row)};
  app.handleKeyDown({code:'KeyH',key:'Process',keyCode:229,isComposing:true,
    target:{id:'entry',ownerDocument:frame.contentDocument},preventDefault(){}});
  target = {runId:'zh-test',char:'地',index:5};
  assert.equal(app.state.pendingEvals[0].chinese.char,'郵');
  assert.equal(app.state.pendingEvals[0].chinese.index,4);
  assert.equal(queued.length, 1);
  app.resolvePendingEvals(1400);
  assert.equal(completed[0].seq, queued[0].seq);
  assert.equal(completed[0].pressTs, queued[0].pressTs);
  assert.equal(completed[0].chinese.char, '郵');
});

test('camera evidence, Shift technique and keyboard errors have independent scores', () => {
  const app = controller();
  app.press('ShiftLeft');
  app.press('KeyF');
  app.tracker.buffer = samples();
  app.resolvePendingEvals(1350);
  assert.equal(app.state.results[0].cls, 'ok');
  assert.match(app.nodes.get('feedbackTitle').textContent, /Shift/);
  assert.equal(app.state.fingerCorrect, 1);
  assert.equal(app.state.habitStats.size, 0);
  assert.equal(statsStore.getKeySummary(app.state.lifetimeStats, 'KeyF', 'en').correct, 1);
  app.tracker.stream = null;
  app.press('KeyD');
  assert.equal(app.state.fingerEvaluated, 1);
  assert.equal(app.state.cameraAttempts, 1);
  assert.equal(app.state.results[1].cls, 'unknown');
  assert.equal(statsStore.getKeySummary(app.state.lifetimeStats, 'KeyD').total, 0);
});

test('language changes reset rhythm, held modifiers and automatic heatmap scope', () => {
  const app = controller();
  app.press('ShiftLeft');
  app.press('KeyT');
  assert.equal(app.heatmapScope(), 'en');
  app.setMode('ime');
  assert.equal(app.heatmapScope(), 'zh');
  assert.equal(app.timing.isKeyHeld('KeyT'), false);
  assert.equal(app.timing.lastDown, null);
  assert.equal(app.state.activeShifts.size, 0);
  app.nodes.get('heatmapScope').value = 'all';
  assert.equal(app.heatmapScope(), undefined);
});

test('partial or crossed calibration never changes the saved working grid', () => {
  const app = controller();
  const previous = JSON.stringify(app.state.corners);
  app.startCalibrationWizard('click');
  app.commitCalibrationStep({x:0.12, y:0.11});
  app.cancelCalibrationWizard();
  assert.equal(JSON.stringify(app.state.corners), previous);
  app.startCalibrationWizard('click');
  for (const [x,y] of [[.1,.2],[.9,.2],[.2,.9],[.8,.9]]) app.commitCalibrationStep({x,y});
  assert.equal(JSON.stringify(app.state.corners), previous);
  assert.equal(app.state.calibStep, 0);
  for (const [x,y] of [[.1,.2],[.9,.2],[.8,.9],[.2,.9]]) app.commitCalibrationStep({x,y});
  assert.equal(app.state.calibMode, null);
  assert.equal(app.state.hasSavedCalibration, true);
  app.state.arrivalDeltas = [0,10,20,10,20];
  app.applyTrackerOrientation({mirrorX:true});
  assert.equal(app.state.hasSavedCalibration, false);
  assert.equal(app.state.calibrated, false);
  assert.equal(app.state.arrivalDeltas.length, 0);
});

test('guided reach checks are accessible from IME mode and do not score practice', () => {
  const app = controller('ime');
  app.nodes.get('trialGroup').value = 'reach';
  app.tracker.lastHands = [{},{}];
  app.toggleCheck();
  app.press('KeyU');
  assert.equal(app.timers.length,1);
  app.timers[0].fn();
  assert.match(app.checkResults.textContent, /U requested R-Index/);
  assert.equal(app.state.totalTyped,0);
  app.press('Escape');
  assert.equal(app.nodes.get('trialGroup').disabled, false);
});

test('an explicit article selection survives ranking with a real option list', () => {
  const app = controller();
  const select = app.nodes.get('articleSelect');
  select.appendChild = () => {};
  app.state.articles = articleMatcher.indexArticles([
    { id:'first',title:'A',text:'a quick example' },
    { id:'second',title:'Z',text:'another example' },
  ]);
  app.state.articleFocus = 'all';
  app.state.selectedArticleId = 'second';
  app.setMode('articles');
  assert.equal(select.value, 'second');
  assert.equal(app.state.targetText, 'another example');
});

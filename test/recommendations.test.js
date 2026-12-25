import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFingerStats, createEmptyStats, getKeySummary, getRecommendedKeyTargets,
  getSessionTotals, getWeakKeys, mergeStats, normalizeStats, recordKeyResult,
} from '../stats-store.js';
import { indexArticles, recommendArticles } from '../article-matcher.js';

function press(stats, code, status, count, sessionType = 'en', predictedFinger = null) {
  for (let i = 0; i < count; i++) {
    recordKeyResult(stats, { code, status, sessionType, predictedFinger });
  }
}

test('English recommendations ignore IME history, including during a cold start', () => {
  const stats = createEmptyStats();
  press(stats, 'KeyU', 'correct', 120, 'zh');
  press(stats, 'KeyC', 'wrong', 14, 'zh', 'L-Index');
  assert.deepEqual(getRecommendedKeyTargets(stats), []);
  press(stats, 'KeyU', 'wrong', 8, 'en', 'R-Middle');
  press(stats, 'KeyU', 'correct', 2);
  const [target] = getRecommendedKeyTargets(stats);
  assert.equal(target.code, 'KeyU');
  assert.equal(target.total, 10);
  assert.equal(target.wrong, 8);
  assert.equal(target.reason, 'both');
  assert.equal(getRecommendedKeyTargets(stats, { sessionType: 'zh' })[0].code, 'KeyC');
  assert.equal(getWeakKeys(stats, { sessionType: 'en' }).length, 1);
  assert.equal(getKeySummary(stats, 'KeyU').total, 130);
});

test('key and finger summaries keep per-language counts and mistakes after reload', () => {
  const stats = createEmptyStats();
  press(stats, 'KeyC', 'wrong', 2, 'zh', 'L-Index');
  press(stats, 'KeyC', 'wrong', 1, 'en', 'L-Ring');
  press(stats, 'KeyC', 'correct', 3);
  press(stats, 'KeyC', 'unknown', 20, 'en', 'L-Index');
  const saved = normalizeStats(JSON.parse(JSON.stringify(stats)));
  const en = getKeySummary(saved, 'KeyC', 'en');
  assert.equal(en.total, 4);
  assert.equal(en.topWrongFinger, 'L-Ring');
  assert.equal(en.topWrongCount, 1);
  assert.equal(en.sessions.zh.total, 2);
  assert.equal(getKeySummary(saved, 'KeyC', 'zh').topWrongFinger, 'L-Index');
  assert.equal(getKeySummary(saved, 'KeyC').total, 6);
  const middle = (scope) => computeFingerStats(saved, scope).find(f => f.fingerId === 'L-Middle');
  assert.equal(middle('zh').wrong, 2);
  assert.equal(middle('en').correct, 3);
  assert.equal(middle('en').worstKeys[0].wrong, 1);
  assert.equal(middle().total, 6);
  assert.equal(getSessionTotals(saved).all.total, 6);
});

test('legacy saves retain combined counts without inventing which language used a wrong finger', () => {
  const stats = normalizeStats({ byKey: { KeyC: {
    correct: 16, wrong: 4, wrongFingers: { 'L-Index': 4 },
    sessions: { en: { correct: 8, wrong: 2 }, zh: { correct: 8, wrong: 2 } },
  } } });
  assert.equal(getKeySummary(stats, 'KeyC').topWrongCount, 4);
  assert.equal(getKeySummary(stats, 'KeyC', 'en').topWrongFinger, null);
  press(stats, 'KeyC', 'wrong', 1, 'en', 'L-Ring');
  assert.equal(getKeySummary(stats, 'KeyC', 'zh').topWrongFinger, null);
  assert.deepEqual(getKeySummary(stats, 'KeyC', 'en').wrongFingers, { 'L-Ring': 1 });
  assert.equal(getKeySummary(stats, 'KeyC').topWrongCount, 4);
});

test('merging v1 snapshots keeps the larger language sample for each key across repeated syncs', () => {
  const local = { version: 1, updatedAt: '2026-01-02T00:00:00Z', byKey: { KeyU: {
    correct: 97, wrong: 3, wrongFingers: { 'R-Middle': 3 },
    sessions: { en: { correct: 90, wrong: 2 }, zh: { correct: 7, wrong: 1 } },
  } } };
  const remote = { version: 1, updatedAt: '2026-01-01T00:00:00Z', byKey: { KeyU: {
    correct: 210, wrong: 5, wrongFingers: { 'R-Middle': 5 },
    sessions: { en: { correct: 10, wrong: 1 }, zh: { correct: 200, wrong: 4 } },
  } } };
  const merged = mergeStats(local, remote);
  assert.deepEqual(getSessionTotals(merged), {
    en: { correct: 90, wrong: 2, total: 92 },
    zh: { correct: 200, wrong: 4, total: 204 },
    all: { correct: 290, wrong: 6, total: 296 },
  });
  assert.equal(getKeySummary(merged, 'KeyU').topWrongCount, 5);
  assert.equal(getKeySummary(merged, 'KeyU', 'en').topWrongFinger, null);
  assert.equal(getKeySummary(merged, 'KeyU', 'zh').topWrongFinger, null);
  assert.deepEqual(mergeStats(remote, local), merged);
  assert.deepEqual(mergeStats(merged, local), merged);
  assert.deepEqual(mergeStats(merged, remote), merged);
});

test('equal-size sessions use newer counts while matching legacy counts retain scoped labels', () => {
  const local = createEmptyStats();
  press(local, 'KeyC', 'wrong', 2, 'en', 'L-Index');
  press(local, 'KeyC', 'wrong', 2, 'zh', 'L-Ring');
  local.updatedAt = '2026-01-01T00:00:00Z';
  const remote = { updatedAt: '2026-01-02T00:00:00Z', byKey: { KeyC: {
    correct: 2, wrong: 2, wrongFingers: { 'L-Index': 2 },
    sessions: { en: { correct: 0, wrong: 2 }, zh: { correct: 2, wrong: 0 } },
  } } };
  const merged = mergeStats(local, remote);
  assert.equal(getKeySummary(merged, 'KeyC', 'zh').correct, 2);
  assert.equal(getKeySummary(merged, 'KeyC', 'zh').topWrongFinger, null);
  assert.deepEqual(getKeySummary(merged, 'KeyC', 'en').wrongFingers, { 'L-Index': 2 });
  assert.deepEqual(getKeySummary(merged, 'KeyC').wrongFingers, { 'L-Index': 2 });
  assert.deepEqual(mergeStats(merged, remote), merged);
});

test('unscoped counts and legacy labels survive divergent language progress exactly once', () => {
  const initial = { byKey: { KeyC: { correct: 10, wrong: 4, wrongFingers: { 'L-Index': 3 } } } };
  const local = normalizeStats(initial);
  const remote = normalizeStats(initial);
  press(local, 'KeyC', 'wrong', 3, 'en', 'L-Index');
  press(remote, 'KeyC', 'wrong', 2, 'zh', 'L-Ring');
  const merged = mergeStats(local, remote);
  assert.deepEqual(getSessionTotals(merged).all, { correct: 10, wrong: 9, total: 19 });
  assert.equal(getKeySummary(merged, 'KeyC', 'en').topWrongCount, 3);
  assert.equal(getKeySummary(merged, 'KeyC', 'zh').topWrongCount, 2);
  assert.deepEqual(getKeySummary(merged, 'KeyC').wrongFingers, { 'L-Index': 6, 'L-Ring': 2 });
  assert.deepEqual(mergeStats(merged, remote), merged);
  assert.deepEqual(mergeStats(merged, initial), merged);
});

test('superseded scoped predictions do not fill unrelated unknown wrong fingers', () => {
  const local = createEmptyStats();
  const remote = createEmptyStats();
  press(local, 'KeyC', 'wrong', 1, 'en', 'L-Index');
  press(remote, 'KeyC', 'wrong', 1, 'en', 'L-Ring');
  press(remote, 'KeyC', 'wrong', 1, 'zh');
  local.updatedAt = '2026-01-01T00:00:00Z';
  remote.updatedAt = '2026-01-02T00:00:00Z';
  const merged = mergeStats(local, remote);
  assert.equal(getKeySummary(merged, 'KeyC').wrong, 2);
  assert.deepEqual(getKeySummary(merged, 'KeyC').wrongFingers, { 'L-Ring': 1 });
});

test('consistent mistakes outrank one-off errors and correctly label well-sampled keys', () => {
  const stats = createEmptyStats();
  press(stats, 'KeyP', 'wrong', 5);
  press(stats, 'KeyP', 'correct', 15);
  press(stats, 'KeyJ', 'wrong', 1);
  press(stats, 'KeyV', 'wrong', 1);
  press(stats, 'KeyV', 'correct', 3);
  const [first] = getRecommendedKeyTargets(stats);
  assert.equal(first.code, 'KeyP');
  assert.equal(first.reason, 'error');
});

test('auto caps sparse-key weight across the alphabet and retains isolated slips in Errors Only', () => {
  const stats = createEmptyStats();
  for (const letter of 'JKL') {
    press(stats, 'Key' + letter, 'wrong', 8);
    press(stats, 'Key' + letter, 'correct', 4);
  }
  press(stats, 'KeyQ', 'wrong', 1);
  const targets = getRecommendedKeyTargets(stats, { limit: 26 });
  assert.ok(targets.reduce((w, key) => w + key.errorScore, 0) <= 0.750001);
  assert.ok(targets.reduce((w, key) => w + key.sampleScore, 0) <= 0.250001);
  assert.equal(targets.find(key => key.code === 'KeyQ').reason, 'low-sample');
  assert.ok(getRecommendedKeyTargets(stats, { mode: 'errors' }).some(key => key.code === 'KeyQ'));
});

test('recent improvement affects recommendation priority without rewriting lifetime accuracy', () => {
  const stats = createEmptyStats();
  press(stats, 'KeyU', 'wrong', 10);
  press(stats, 'KeyU', 'correct', 30);
  press(stats, 'KeyP', 'correct', 30);
  press(stats, 'KeyP', 'wrong', 10);
  const saved = normalizeStats(JSON.parse(JSON.stringify(stats)));
  const [first, second] = getRecommendedKeyTargets(saved, { mode: 'errors' });
  assert.equal(first.code, 'KeyP');
  assert.equal(second.code, 'KeyU');
  assert.equal(first.rate, 0.75);
  assert.equal(second.rate, 0.75);
  assert.ok(first.score > second.score);
});

test('passages with useful repeated practice outrank short, high-density snippets', () => {
  const indexed = indexArticles([
    { id: 'snippet', text: 'u' },
    { id: 'practice', text: 'Use the usual route during lunch to ensure you return on time.' },
    { id: 'unrelated', text: 'Jazz zigzag jazz zigzag jazz zigzag' },
  ]);
  const targets = [{ char: 'u', score: 0.65 }, { char: 'z', score: 0 }];
  const [first] = recommendArticles(indexed, targets);
  assert.equal(first.id, 'practice');
  assert.equal(first.matchedKeys[0].char, 'u');
  assert.equal(recommendArticles(indexed, [], { focusChar: 'u' })[0].id, 'practice');
});

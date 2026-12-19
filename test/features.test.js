import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  classifyAccuracy,
  computeFingerStats,
  createEmptyStats,
  getKeySummary,
  getSessionTotals,
  getWeakKeys,
  mergeStats,
  recordKeyResult,
} from '../stats-store.js';
import {
  analyzeArticleText,
  cleanExternalText,
  indexArticles,
  recommendArticles,
} from '../article-matcher.js';

test('classifyAccuracy maps green (>=85%), yellow (60-84%), red (<60%), and nodata', () => {
  assert.equal(classifyAccuracy(0, 0).tier, 'nodata');
  assert.equal(classifyAccuracy(17, 3).tier, 'good'); // 85%
  assert.equal(classifyAccuracy(10, 0).tier, 'good'); // 100%
  assert.equal(classifyAccuracy(6, 4).tier, 'little'); // 60%
  assert.equal(classifyAccuracy(84, 16).tier, 'little'); // 84%
  assert.equal(classifyAccuracy(59, 41).tier, 'bad'); // 59%
  assert.equal(classifyAccuracy(0, 5).tier, 'bad'); // 0%
});

test('recordKeyResult ignores unverified verdicts and separates EN vs ZH/IME sessions', () => {
  const stats = createEmptyStats();
  assert.equal(recordKeyResult(stats, { code: 'KeyC', status: 'unknown', sessionType: 'en' }), false);
  assert.equal(recordKeyResult(stats, { code: 'KeyC', status: 'suspicious', sessionType: 'en' }), false);

  assert.equal(recordKeyResult(stats, { code: 'KeyC', status: 'wrong', predictedFinger: 'L-Index', sessionType: 'en' }), true);
  assert.equal(recordKeyResult(stats, { code: 'KeyC', status: 'wrong', predictedFinger: 'L-Index', sessionType: 'zh' }), true);
  assert.equal(recordKeyResult(stats, { code: 'KeyC', status: 'correct', sessionType: 'zh' }), true);
  assert.equal(recordKeyResult(stats, { code: 'KeyF', status: 'correct', sessionType: 'en' }), true);

  const cSummary = getKeySummary(stats, 'KeyC');
  assert.equal(cSummary.correct, 1);
  assert.equal(cSummary.wrong, 2);
  assert.equal(cSummary.tier, 'bad');
  assert.equal(cSummary.topWrongFinger, 'L-Index');
  assert.equal(cSummary.sessions.en.wrong, 1);
  assert.equal(cSummary.sessions.zh.total, 2);

  const totals = getSessionTotals(stats);
  assert.equal(totals.en.total, 2);
  assert.equal(totals.zh.total, 2);
  assert.equal(totals.all.total, 4);

  const fingerStats = computeFingerStats(stats);
  const lMiddle = fingerStats.find((f) => f.fingerId === 'L-Middle');
  assert.equal(lMiddle.wrong, 2);
  assert.equal(lMiddle.correct, 1);
  assert.equal(lMiddle.tier, 'bad');
  assert.equal(lMiddle.worstKeys[0].code, 'KeyC');

  const weak = getWeakKeys(stats);
  assert.equal(weak[0].code, 'KeyC');
  assert.equal(weak[0].char, 'c');
});

test('mergeStats keeps the larger sample record per key without double-counting', () => {
  const local = createEmptyStats();
  recordKeyResult(local, { code: 'KeyC', status: 'wrong', predictedFinger: 'L-Index' });
  recordKeyResult(local, { code: 'KeyP', status: 'correct' });

  const remote = createEmptyStats();
  recordKeyResult(remote, { code: 'KeyC', status: 'wrong', predictedFinger: 'L-Index' });
  recordKeyResult(remote, { code: 'KeyC', status: 'correct' });
  recordKeyResult(remote, { code: 'KeyC', status: 'correct' });

  const merged = mergeStats(local, remote);
  assert.equal(getKeySummary(merged, 'KeyC').total, 3);
  assert.equal(getKeySummary(merged, 'KeyP').total, 1);
});

test('built-in open-source article library is valid and recommends high-C articles when C is weak', () => {
  const raw = JSON.parse(readFileSync(new URL('../data/articles.json', import.meta.url), 'utf8'));
  assert.ok(Array.isArray(raw) && raw.length >= 25, `Expected >= 25 articles, got ${raw.length}`);

  for (const a of raw) {
    assert.ok(a.id && a.title && a.license && a.text.length >= 80);
  }

  const indexed = indexArticles(raw);
  const weakC = [{ code: 'KeyC', char: 'c', label: 'C', score: 5 }];
  const recs = recommendArticles(indexed, weakC, { limit: 5 });
  assert.equal(recs.length, 5);
  // Top recommendation should be strongly C-dense (e.g., Carbon Chemistry, Classic Cinema, or Clockwork)
  assert.ok(recs[0].stats.density.c >= 0.08, `Expected top C density >= 0.08, got ${recs[0].stats.density.c} (${recs[0].title})`);
  assert.match(recs[0].summary, /^C:/);

  const pFocus = recommendArticles(indexed, [], { focusChar: 'p', limit: 3 });
  assert.ok(pFocus[0].stats.density.p >= 0.06, `Expected top P density >= 0.06, got ${pFocus[0].stats.density.p} (${pFocus[0].title})`);
});

test('cleanExternalText normalizes smart punctuation and unsupported symbols', () => {
  const messy = '“Hello,” — she said…  café! (test) 123\u00A0world';
  const cleaned = cleanExternalText(messy, 200);
  assert.equal(cleaned, 'Hello, she said... cafe test 123 world');
  assert.equal(analyzeArticleText('ccc aaa').density.c, 0.5);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RECOMMENDATION_WEIGHTS,
  classifyAccuracy,
  computeFingerStats,
  createEmptyStats,
  getKeySummary,
  getRecommendedKeyTargets,
  getSessionTotals,
  getWeakKeys,
  mergeStats,
  recordKeyResult,
} from '../stats-store.js';
import {
  analyzeArticleText,
  buildPersonalizedSearchQueries,
  cleanExternalText,
  groupPromptWordIndices,
  indexArticles,
  isCleanEnglishProse,
  parseDoajSearchResults,
  parseWikipediaSearchPages,
  recommendArticles,
  selectBestOnlineCandidates,
  stripPromptSymbols,
} from '../article-matcher.js';
import { KEYS, KEY_ROWS } from '../keyboard-map.js';
import { VideoCacheRecorder, formatRelTime } from '../video-cache.js';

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
  assert.ok(Array.isArray(raw) && raw.length >= 250, `Expected >= 250 articles, got ${raw.length}`);

  const ids = new Set();
  for (const a of raw) {
    assert.ok(a.id && a.title && a.license && a.text.length >= 100, `Invalid article: ${a?.id}`);
    assert.ok(!ids.has(a.id), `Duplicate article id: ${a.id}`);
    ids.add(a.id);
    assert.ok(!/\d/.test(a.text), `Article ${a.id} should not contain digits`);
    if (String(a.id).startsWith('doaj-')) {
      assert.ok(isCleanEnglishProse(a.text), `DOAJ article ${a.id} (${a.author}) is not clean English prose`);
    }
  }

  const indexed = indexArticles(raw);
  const weakC = [{ code: 'KeyC', char: 'c', label: 'C', score: 5, reason: 'error' }];
  const recs = recommendArticles(indexed, weakC, { limit: 5 });
  assert.equal(recs.length, 5);
  // Top recommendation should be strongly C-dense (e.g., Carbon Chemistry, Classic Cinema, or Clockwork)
  assert.ok(recs[0].stats.density.c >= 0.08, `Expected top C density >= 0.08, got ${recs[0].stats.density.c} (${recs[0].title})`);
  assert.match(recs[0].summary, /^C:/);

  const pFocus = recommendArticles(indexed, [], { focusChar: 'p', limit: 3 });
  assert.ok(pFocus[0].stats.density.p >= 0.06, `Expected top P density >= 0.06, got ${pFocus[0].stats.density.p} (${pFocus[0].title})`);
});

test('cleanExternalText normalizes smart punctuation, strips digits and unsupported symbols', () => {
  const messy = '“Hello,” — she said…  café! (test) 123\u00A0world';
  const cleaned = cleanExternalText(messy, 200);
  assert.equal(cleaned, 'Hello, she said... cafe test world');
  assert.equal(cleanExternalText('large-scale thin-film study', 200), 'large scale thin film study');
  assert.equal(analyzeArticleText('ccc aaa').density.c, 0.5);
});

test('number row is excluded from KEYS, KEY_ROWS, and built-in articles', () => {
  const digitCodes = Object.keys(KEYS).filter((c) => c.startsWith('Digit'));
  assert.deepEqual(digitCodes, []);
  const flatRows = KEY_ROWS.flat();
  assert.ok(flatRows.every((c) => !c.startsWith('Digit')));
  const raw = JSON.parse(readFileSync(new URL('../data/articles.json', import.meta.url), 'utf8'));
  for (const a of raw) {
    assert.ok(!/\d/.test(a.text), `Article ${a.id} should not contain digits`);
  }
});

test('VideoCacheRecorder ping-pong buffer stays bounded and exports valid clip + synced events', async () => {
  let fakeNow = 100_000;
  const created = [];

  class FakeMediaRecorder {
    constructor(stream, opts) {
      this.stream = stream;
      this.mimeType = opts?.mimeType || 'video/webm';
      this.state = 'inactive';
      this.ondataavailable = null;
      this.onstop = null;
      created.push(this);
    }
    static isTypeSupported(mime) {
      return mime === 'video/webm;codecs=vp8';
    }
    start() {
      this.state = 'recording';
      this.ondataavailable?.({ data: new Blob(['hdr'], { type: this.mimeType }) });
    }
    requestData() {
      if (this.state === 'recording') {
        this.ondataavailable?.({ data: new Blob(['tail'], { type: this.mimeType }) });
      }
    }
    stop() {
      this.state = 'inactive';
      this.onstop?.();
    }
  }

  const cache = new VideoCacheRecorder({
    maxDurationMs: 180_000,
    RecorderClass: FakeMediaRecorder,
    nowFn: () => fakeNow,
  });
  cache.start({ id: 'mock-stream' });
  try {
    assert.equal(cache.slots.length, 1);

    fakeNow += 12_450;
    cache.recordEvent({ code: 'KeyC', status: 'wrong' });
    assert.equal(cache.slots[0].events[0].relMs, 12_450);
    assert.equal(cache.slots[0].events[0].relTime, '00:12.45');
    assert.equal(formatRelTime(12_450), '00:12.45');

    // At 90s (halfway), staggered backup Slot B should start
    fakeNow = 190_000;
    cache.tick();
    assert.equal(cache.slots.length, 2);

    // At 180s, Slot A expires and is retired; Slot B (now 90s old) becomes primary
    // and fresh backup Slot C immediately opens for continuous zero-gap coverage.
    fakeNow = 280_000;
    cache.tick();
    assert.equal(cache.slots.length, 2);
    assert.equal(cache.slots[0].startedAt, 190_000);
    assert.equal(cache.slots[1].startedAt, 280_000);

    // Export returns a valid Blob + events while keeping recording active
    fakeNow = 295_000;
    const pending = cache.recordEvent({ code: 'KeyP', status: 'unknown' });
    const exporting = cache.exportClip();
    for (const event of pending) event.status = 'correct';
    const clip = await exporting;
    assert.equal(clip.events[0].status, 'unknown');
    assert.equal(cache.slots[0].events[0].status, 'correct');
    assert.equal(clip.overlayStartMs, 90_000);
    assert.equal(cache.getSessionElapsedMs(), clip.overlayStartMs + clip.durationMs);
    assert.ok(clip && clip.blob && clip.blob.size > 0);
    assert.equal(clip.durationMs, 105_000);
    assert.equal(clip.events.length, 1);
    assert.equal(clip.events[0].code, 'KeyP');
    assert.equal(clip.events[0].relMs, 105_000);
    assert.equal(cache.active, true);
    assert.equal(cache.slots.length, 1);
  } finally {
    cache.stop();
  }
  assert.equal(cache.active, false);
  assert.equal(cache.slots.length, 0);
});

test('stripPromptSymbols removes punctuation and digits while keeping A-Z and single spaces', () => {
  assert.equal(stripPromptSymbols('asdf jkl; fdsa ;lkj'), 'asdf jkl fdsa lkj');
  assert.equal(stripPromptSymbols('p; ol. a/b, c-d! e? "f\'g" 123'), 'p ol a b c d e fg');
  assert.equal(stripPromptSymbols('  café — naïve/test,  one.  '), 'cafe naive test one');
  assert.equal(stripPromptSymbols(''), '');
});

test('groupPromptWordIndices keeps each full word attached to its trailing space', () => {
  const sample = 'by try cap';
  const groups = groupPromptWordIndices(sample.length, (i) => sample[i]);
  assert.deepEqual(groups, [
    [0, 1, 2],
    [3, 4, 5, 6],
    [7, 8, 9],
  ]);
  assert.deepEqual(
    groups.map((idxs) => idxs.map((i) => sample[i]).join('')),
    ['by ', 'try ', 'cap']
  );
  assert.deepEqual(groupPromptWordIndices(0, () => ''), []);
  const edge = ' a  b ';
  assert.deepEqual(
    groupPromptWordIndices(edge.length, (i) => edge[i]).map((idxs) => idxs.map((i) => edge[i]).join('')),
    [' ', 'a ', ' ', 'b ']
  );
});

test('getRecommendedKeyTargets weights errors (75%) above low-sample keys (25%) and demotes mastered keys', () => {
  assert.equal(RECOMMENDATION_WEIGHTS.errorWeight, 0.75);
  assert.equal(RECOMMENDATION_WEIGHTS.sampleWeight, 0.25);

  const stats = createEmptyStats();
  // U: heavy error key (10 wrong, 2 right)
  for (let i = 0; i < 10; i++) recordKeyResult(stats, { code: 'KeyU', status: 'wrong' });
  for (let i = 0; i < 2; i++) recordKeyResult(stats, { code: 'KeyU', status: 'correct' });

  // E: mastered green key with 1 slip (19 right, 1 wrong -> 95% good tier)
  for (let i = 0; i < 19; i++) recordKeyResult(stats, { code: 'KeyE', status: 'correct' });
  recordKeyResult(stats, { code: 'KeyE', status: 'wrong' });

  // F: partially sampled clean key (4 right, 0 wrong)
  for (let i = 0; i < 4; i++) recordKeyResult(stats, { code: 'KeyF', status: 'correct' });

  // N: well-sampled clean key (12 right, 0 wrong) -> should not appear in auto or low-sample
  for (let i = 0; i < 12; i++) recordKeyResult(stats, { code: 'KeyN', status: 'correct' });

  const auto = getRecommendedKeyTargets(stats, { mode: 'auto', limit: 26 });
  assert.equal(auto[0].char, 'u');
  assert.equal(auto[0].reason, 'error');
  const qEntry = auto.find((t) => t.char === 'q'); // 0 samples
  const fEntry = auto.find((t) => t.char === 'f'); // 4 samples
  const eEntry = auto.find((t) => t.char === 'e'); // 95% mastered
  const nEntry = auto.find((t) => t.char === 'n'); // 12 clean samples

  assert.ok(qEntry && fEntry, 'Expected untested Q and low-sample F in auto targets');
  assert.ok(auto[0].score > qEntry.score, 'Error key U must outrank untested Q');
  assert.ok(qEntry.score > fEntry.score, 'Untested Q must outrank partially sampled F');
  assert.ok(!eEntry || qEntry.score > eEntry.score, 'Untested Q must outrank mastered green E');
  assert.equal(nEntry, undefined, 'Well-sampled clean key N should be excluded');

  const errorsOnly = getRecommendedKeyTargets(stats, { mode: 'errors', limit: 10 });
  assert.ok(errorsOnly.every((t) => t.wrong > 0 && t.reason === 'error'));

  const lowSampleOnly = getRecommendedKeyTargets(stats, { mode: 'low-sample', limit: 26 });
  assert.ok(lowSampleOnly.every((t) => t.total < 12 && t.reason === 'low-sample'));
  assert.equal(lowSampleOnly.find((t) => t.char === 'n'), undefined);
});

test('recommendArticles uses normalized baseline lift so error and rare target keys balance cleanly', () => {
  const articles = indexArticles([
    { id: 'both', title: 'Both U and Z', text: 'azure ultra fluid buzz turn pure bronze curve unit zone' },
    { id: 'u-only', title: 'Only U', text: 'turn under upper ultra run current structure future curve' },
    { id: 'z-only', title: 'Only Z', text: 'jazz zebra plaza bronze horizon dazzle zigzag' },
    { id: 'e-heavy', title: 'Common E', text: 'every serene evening breeze keeps three deep trees evergreen' },
  ]);

  const targets = [
    { char: 'u', score: 0.75, reason: 'error' },
    { char: 'z', score: 0.25, reason: 'low-sample' },
  ];
  const ranked = recommendArticles(articles, targets, { limit: 4 });
  assert.equal(ranked[0].id, 'both');
  assert.equal(ranked[1].id, 'u-only');
  assert.equal(ranked[2].id, 'z-only');
  assert.equal(ranked[3].id, 'e-heavy');
  assert.equal(ranked[0].matchedKeys[0].reason, 'error');
});

test('personalized Wikipedia query builder, parser, and candidate selector filter and rank accurately', () => {
  const custom = buildPersonalizedSearchQueries([{ char: 'u' }], { userQuery: 'space telescope' });
  assert.deepEqual(custom, ['space telescope']);

  const q0 = buildPersonalizedSearchQueries([{ char: 'u' }, { char: 'q' }], { seed: 0 });
  const q1 = buildPersonalizedSearchQueries([{ char: 'u' }, { char: 'q' }], { seed: 1 });
  assert.equal(q0.length, 2);
  assert.notDeepEqual(q0, q1);

  const apiPayload = {
    query: {
      pages: {
        1: { pageid: 1, title: 'Stub', extract: 'Too short.' },
        2: { pageid: 2, title: 'Disambig', extract: 'Quartz may refer to several minerals and places in geography and science across Europe and Asia.' },
        3: { pageid: 3, title: 'Existing Title', extract: 'Quartz crystals form in igneous rocks and display unusual piezoelectric properties prized in exact clock oscillators.' },
        4: { pageid: 4, title: 'Ultraviolet Astronomy', extract: 'Ultraviolet astronomy observes luminous celestial structures using orbital telescopes above turbulent atmospheric humidity, unlocking subtle chemical clues.' },
        5: { pageid: 5, title: 'Plain Meadow', extract: 'Green fields spread across gentle rolling hills where sheep graze peacefully under soft drifting clouds all afternoon long.' },
      },
    },
  };
  const parsed = parseWikipediaSearchPages(apiPayload);
  assert.equal(parsed.length, 3); // Stub and Disambig dropped

  const selected = selectBestOnlineCandidates(
    parsed,
    [{ id: 'old-3', title: 'existing title', text: 'already present' }],
    [{ char: 'u', score: 0.75, reason: 'error' }],
    { maxAdd: 2 }
  );
  assert.equal(selected.length, 2);
  assert.equal(selected[0].title, 'Ultraviolet Astronomy');
});

test('parseDoajSearchResults filters language, strips HTML/URLs/digits, and rejects equations', () => {
  const payload = {
    results: [
      {
        id: 'en-ok',
        bibjson: {
          title: '<b>Ocean</b> Currents and Optics',
          journal: { title: 'Journal of Marine Optics', language: ['EN'] },
          abstract: '<p>Marine optical sensors measure subtle blue and green scattering across coastal currents every season, giving researchers clear insight into deep circulation patterns and drifting plankton blooms near calm harbors. See https://example.org/paper for tables and figures from 2024.</p>',
        },
      },
      {
        id: 'non-en',
        bibjson: {
          title: 'Etude Marine',
          journal: { title: 'Revue Marine', language: ['FR'] },
          abstract: 'Cette etude analyse les courants marins et la lumiere bleue dans les oceans profonds pendant plusieurs saisons consecutives pour observer le plancton et la circulation.',
        },
      },
      {
        id: 'math-heavy',
        bibjson: {
          title: 'Matrix Proofs',
          journal: { title: 'Pure Algebra', language: ['EN'] },
          abstract: 'x=1+2+3+4+5+6+7+8+9=45; y=10*20*30; z=11+22+33+44; f(x)=x^2+2x+1; g(y)=3y^3-4y+5; h(z)=7z+8; alpha=0.123456; beta=9.876543.',
        },
      },
      {
        id: 'polish-bilingual',
        bibjson: {
          title: 'Wadliwa pozycja jezyka w realizacjach fonemu',
          journal: { title: 'Logopedia', language: ['PL', 'EN'] },
          abstract: 'W pracy podjeto zagadnienia ukladania jezyka w realizacjach fonemu samogloskowego oraz spolgloskowych, w ktorych realizacje wpisany jest taki uklad jezyka. Omowiono wyniki wspolczesnych badan logopedycznych nad wybranymi uwarunkowaniami wadliwych realizacji.',
        },
      },
    ],
  };

  const parsed = parseDoajSearchResults(payload, { maxChars: 650, minChars: 140 });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, 'doaj-en-ok');
  assert.equal(parsed[0].title, 'Ocean Currents and Optics');
  assert.equal(parsed[0].author, 'Journal of Marine Optics');
  assert.equal(parsed[0].license, 'DOAJ Open Access');
  assert.ok(!/<[^>]+>/.test(parsed[0].text));
  assert.ok(!/https?:\/\//i.test(parsed[0].text));
  assert.ok(!/\d/.test(parsed[0].text));
});

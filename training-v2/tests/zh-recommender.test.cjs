const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Load browser UMD scripts via vm (root package.json uses "type": "module").
const dictSource = fs.readFileSync(path.join(__dirname, '..', 'cangjie-dict.js'), 'utf8');
const articlesSource = fs.readFileSync(path.join(__dirname, '..', 'zh-articles.js'), 'utf8');
const recommenderSource = fs.readFileSync(path.join(__dirname, '..', 'zh-recommender.js'), 'utf8');
const vmCtx = { window: {} };
vm.createContext(vmCtx);
vm.runInContext(dictSource, vmCtx);
vm.runInContext(articlesSource, vmCtx);
vm.runInContext(recommenderSource, vmCtx);
const articles = vmCtx.window.ZH_ACO_ARTICLES;
const recommender = vmCtx.window.ZhRecommender;
const cjMap = new Map();
for (const entry of vmCtx.window.CANGJIE_DICT.cj3.split(',')) {
  if (!entry) continue;
  const ch = Array.from(entry)[0];
  cjMap.set(ch, entry.slice(ch.length));
}
const lookup = (ch) => cjMap.get(ch) || '';

test('zh-articles.js contains >=35 unique HK government ACO passages including user Transport Dept text', () => {
  assert.ok(Array.isArray(articles) && articles.length >= 35, `Expected >=35 articles, got ${articles.length}`);
  const ids = new Set();
  for (const a of articles) {
    assert.ok(a.id && a.title && a.category && a.text, `Invalid article metadata: ${a?.id}`);
    assert.ok(!ids.has(a.id), `Duplicate article id: ${a.id}`);
    ids.add(a.id);
    const han = Array.from(a.text).filter((c) => /^\p{Script=Han}$/u.test(c));
    assert.ok(han.length >= 70, `Article ${a.id} too short: ${han.length} Han chars`);
  }

  const userArt = articles.find((a) => a.id === 'aco-transport-shatin-cycle');
  assert.ok(userArt, 'Missing user-provided Transport Dept article');
  assert.ok(userArt.text.includes('運輸署宣布，連接沙田及馬鞍山的全新單車徑將於本月底正式啟用'));
  assert.ok(userArt.text.includes('市民可瀏覽署方網頁獲取更多資訊。'));
});

test('classifyHanCharGroups classifies all 8 groups accurately using real Cangjie 3 codes', () => {
  assert.equal(recommender.ZH_WORD_GROUPS.length, 8);
  // 日 -> 'a' (phil)
  assert.ok(recommender.classifyHanCharGroups('日', lookup('日')).includes('phil'));
  // 竹 -> 'h' (stroke)
  assert.ok(recommender.classifyHanCharGroups('竹', lookup('竹')).includes('stroke'));
  // 人 -> 'o' (body)
  assert.ok(recommender.classifyHanCharGroups('人', lookup('人')).includes('body'));
  // 山 -> 'u' (shape)
  assert.ok(recommender.classifyHanCharGroups('山', lookup('山')).includes('shape'));
  // 輸 -> 5-code complex char (jjomn) + ACO official char
  const shuGroups = recommender.classifyHanCharGroups('輸', lookup('輸'));
  assert.ok(shuGroups.includes('complex'));
  assert.ok(shuGroups.includes('aco_official'));
  // 難 -> tricky / special group
  assert.ok(recommender.classifyHanCharGroups('難', lookup('難')).includes('special'));
  // 明 -> 'ab' (left hand) vs 朋 -> 'bb' vs 問 -> 'anr' vs 命 -> 'omrl' (right hand >=60%)
  assert.ok(recommender.classifyHanCharGroups('命', lookup('命')).includes('right_hand'));
  assert.ok(recommender.classifyHanCharGroups('署', lookup('署')).includes('aco_official'));
});

test('computeGroupPerformance weights weak groups above low-sample/good groups and applies AI multipliers', () => {
  const charStats = {
    // Special / tricky chars with skips & slow time
    '難': { attempts: 6, completed: 3, skipped: 3, seconds: 16, corrections: 4 },
    '驗': { attempts: 6, completed: 4, skipped: 2, seconds: 15, corrections: 3 },
    // Fast accurate phil chars
    '日': { attempts: 12, completed: 12, skipped: 0, seconds: 12, corrections: 0 },
    '明': { attempts: 12, completed: 12, skipped: 0, seconds: 12, corrections: 0 },
    '昌': { attempts: 12, completed: 12, skipped: 0, seconds: 12, corrections: 0 },
  };
  const perf = recommender.computeGroupPerformance(charStats, lookup, null);
  assert.equal(perf.byId.special.status, 'weak');
  assert.ok(perf.byId.special.priority > perf.byId.phil.priority);

  const tuned = recommender.computeGroupPerformance(charStats, lookup, {
    groupWeights: { body: 2.8, special: 0.5 },
  });
  assert.equal(tuned.byId.body.tuningMultiplier, 2.8);
  assert.equal(tuned.byId.special.tuningMultiplier, 0.5);
  assert.ok(tuned.byId.body.priority > perf.byId.body.priority);
});

test('recommendChineseArticles boosts weak/focus chars and applies anti-stuck cooldown to recent articles', () => {
  const sampleArts = recommender.indexChineseArticles([
    { id: 'a1', title: 'Tricky 1', category: '行政通告', text: '難驗顯聽體衛嚴屬舉覺變灣關聯議證購覆續安排處理檢查數量完成核對' },
    { id: 'a2', title: 'Tricky 2', category: '交通運輸', text: '難驗顯聽體衛嚴屬舉覺變灣關聯議證購覆續運輸交通設施指示提醒遵守' },
    { id: 'a3', title: 'Plain', category: '教育康文', text: '日月水火木金土人大中一弓人口手尸廿山女田卜重大家一起早安今天' },
  ], lookup);

  const stats = {
    '難': { attempts: 8, completed: 4, skipped: 4, seconds: 20, corrections: 5 },
    '驗': { attempts: 8, completed: 5, skipped: 3, seconds: 18, corrections: 4 },
  };

  // First round prefers tricky articles over plain
  const r1 = recommender.recommendChineseArticles(sampleArts, stats, lookup, { focusGroup: 'auto' });
  assert.ok(r1[0].id === 'a1' || r1[0].id === 'a2');
  const firstId = r1[0].id;
  const secondId = firstId === 'a1' ? 'a2' : 'a1';

  // After finishing firstId, anti-stuck cooldown must rotate to secondId!
  const r2 = recommender.recommendChineseArticles(sampleArts, stats, lookup, {
    focusGroup: 'auto',
    recentArticleIds: [firstId],
  });
  assert.equal(r2[0].id, secondId);

  // AI tuning avoidChars suppresses matching articles and focusChars promotes matching ones
  const rTuned = recommender.recommendChineseArticles(sampleArts, {}, lookup, {
    focusGroup: 'auto',
    aiTuning: { focusChars: ['日', '月', '水', '火'], avoidChars: ['難', '驗', '顯'] },
  });
  assert.equal(rTuned[0].id, 'a3');
});

test('per-attempt averages and practice-key ranking account for skips and exposure', () => {
  const stats = {
    '甲': {attempts:100,completed:100,skipped:0,seconds:200,corrections:4},
    '乙': {attempts:5,completed:4,skipped:1,seconds:15,corrections:1},
    '丙': {attempts:1,completed:1,skipped:0,seconds:8,corrections:0}
  };
  const codes = ch => ({甲:'aa',乙:'c',丙:'a'})[ch];
  const perf = recommender.computeGroupPerformance(stats,codes);
  assert.equal(perf.byId.phil.avgSec,2.1);
  assert.equal(perf.byId.phil.weakChars.find(x=>x.char==='乙').avgSec,3);
  const keys = recommender.rankPracticeKeys(stats,codes);
  assert.equal(keys[0].key,'c','one skip and one correction in five attempts outweigh four corrections in 100');
  assert.equal(keys[1].attempts,101,'a repeated code counts the same character only once');
  assert.equal(keys[1].avgSec,208/101);
  assert.match(recommender.buildChatGptBatchPrompt({charStats:stats},codes),/C\(5次\/3.0s/);
});

test('focused passages contain the requested code group and respect down-weighted characters',()=>{
  const codes = ch => ({甲:'a',乙:'b',丙:'o'})[ch];
  const articles = recommender.indexChineseArticles(Array.from('甲乙丙',ch=>({id:ch,text:ch.repeat(10)})),codes);
  const ranking = recommender.recommendChineseArticles(articles,{},codes,{focusGroup:'phil',aiTuning:{avoidChars:['甲']}});
  assert.equal(ranking.map(a=>a.id).join(''),'乙甲');
  assert.equal(recommender.recommendChineseArticles(articles,{},codes,{focusGroup:'complex'}).length,0);
});

test('next article skips the finished prompt and advances through all-articles mode',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const code=html.slice(html.indexOf('function nextZhArticle('),html.indexOf('function renderNextRecommendedPreview('));
  const ctx={chars:['甲'],extractHanChars:text=>[...text].filter(ch=>ch!=='。'),zhFocusGroup:'auto',
    zhRecommendedList:[{text:'甲。'},{text:'乙'},{text:'丙'}]};
  const next=vm.runInNewContext(code+';nextZhArticle',ctx);
  assert.equal(next().text,'乙');
  ctx.zhFocusGroup='all';
  ctx.chars=['乙'];
  assert.equal(next().text,'丙');
  ctx.chars=['丙'];
  assert.equal(next().text,'甲。');
  ctx.zhRecommendedList=[{text:'丙'}];
  assert.equal(next(),null);
});

test('buildChatGptBatchPrompt and parseChatGptTuningJson handle full round-trip safely', () => {
  const prompt = recommender.buildChatGptBatchPrompt({
    history: [
      { date: 1000, count: 80, skipped: 2, seconds: 160, corrections: 5 },
      { date: 2000, count: 90, skipped: 1, seconds: 170, corrections: 3 },
    ],
    charStats: {
      '難': { attempts: 5, completed: 3, skipped: 2, seconds: 15, corrections: 3 },
      '署': { attempts: 6, completed: 6, skipped: 0, seconds: 11, corrections: 0 },
    },
  }, lookup, { sinceTs: 0 });

  assert.match(prompt, /批次摘要/);
  assert.match(prompt, /groupWeights/);
  assert.match(prompt, /難/);

  const reply = '分析完成！請貼回以下 JSON：\n```json\n{"version":1,"summary":"加強難字與長碼","groupWeights":{"special":9.5,"complex":1.8,"phil":0.05,"bad":2},"focusChars":["難","驗","abc"],"avoidChars":["日"],"preferredCategories":["交通運輸"]}\n```';
  const parsed = recommender.parseChatGptTuningJson(reply);
  assert.ok(parsed);
  assert.equal(parsed.summary, '加強難字與長碼');
  assert.equal(parsed.groupWeights.special, 3.0); // clamped max
  assert.equal(parsed.groupWeights.complex, 1.8);
  assert.equal(parsed.groupWeights.phil, 0.2); // clamped min
  assert.equal(parsed.groupWeights.bad, undefined);
  assert.deepEqual([...parsed.focusChars], ['難', '驗']);
  assert.deepEqual([...parsed.avoidChars], ['日']);
  assert.deepEqual([...parsed.preferredCategories], ['交通運輸']);

  assert.equal(recommender.parseChatGptTuningJson('not json at all'), null);
  assert.equal(recommender.parseChatGptTuningJson('{}'), null);
});

test('cangjie-dict.js matches exact Windows built-in Microsoft Cangjie 3 codes for ACO characters', () => {
  const expectedWinCj3 = {
    '遵': 'ytwi', '電': 'mbwu', '開': 'anmt', '急': 'nsp', '條': 'olod',
    '務': 'nhoks', '產': 'yhhqm', '廣': 'itmc', '考': 'jkys', '屬': 'syyi',
    '修': 'oloh', '圖': 'wryw', '界': 'woll', '雨': 'mlby', '送': 'ytk',
    '號': 'rsypu', '誤': 'yrrvk', '致': 'mgok', '紀': 'vfsu', '負': 'nbuc',
    '樓': 'dlwv', '隊': 'nltpo', '海': 'eowy', '於': 'ysoy', '微': 'houuk',
    '認': 'yrsip',
  };
  for (const [ch, want] of Object.entries(expectedWinCj3)) {
    assert.equal(lookup(ch), want, `Windows CJ3 mismatch for ${ch}: got ${lookup(ch)}, want ${want}`);
  }
  assert.deepEqual(
    [...recommender.FIVE_COLOR_PALETTE],
    ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7']
  );
  assert.match(recommender.buildFiveColorUrl('遵'), /^https:\/\/cangjieking\.com\//);
});

test('skip pauses timer, renders neutral tile & code chips, highlights keys, and respects autoOpenFiveColor', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.includes('id="skipAnswerBox"'));
  assert.ok(html.includes('id="skipCharTile"'));
  assert.ok(html.includes('id="continueAfterSkipBtn"'));
  assert.ok(html.includes('data-pref="autoOpenFiveColor"'));

  const fnStart = html.indexOf('function pauseSkipAndShowAnswer(){');
  const fnEnd = html.indexOf("document.addEventListener('keydown'", fnStart);
  assert.ok(fnStart !== -1 && fnEnd > fnStart);
  const fnSlice = html.slice(fnStart, fnEnd);

  let fakeNow = 2000;
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) {
      elements.set(id, { value: '', textContent: '', href: '', disabled: false, hidden: true, className: '', focus() {} });
    }
    return elements.get(id);
  };
  let advancedSkipped = null;
  let clockRestarts = 0;
  let highlightedCode = null;
  let clearedKeys = 0;
  const opened = [];

  const ctx = {
    $: get,
    window: {
      ZhRecommender: recommender,
      open(url, name) { opened.push({ url, name }); return { focus() {} }; },
    },
    performance: { now: () => fakeNow },
    clearInterval() {},
    resetInputValidation() {},
    renderCodePreview(id, ch) { get(id).textContent = `code:${ch}`; get(id).hidden = false; },
    highlightPracticeAnswerKeys(code) { highlightedCode = code; },
    clearPracticeAnswerKeys() { clearedKeys++; },
    lookupCangjie: (ch) => lookup(ch),
    show(id, visible) { get(id).hidden = !visible; },
    setStatus(msg) { get('status').textContent = msg; },
    startPracticeClock() { clockRestarts++; },
    advance(skipped) { advancedSkipped = skipped; ctx.index += 1; },
    chars: ['遵', '署'],
    index: 0,
    running: true,
    composing: false,
    skipPaused: false,
    skipPausedAt: 0,
    skipElapsedMs: 0,
    started: 1000,
    wordStarted: 1200,
    timer: 1,
    progressData: { charNotes: { '遵': '卜廿田戈' }, prefs: { autoOpenFiveColor: false } },
  };
  vm.createContext(ctx);
  vm.runInContext(fnSlice, ctx);

  // autoOpenFiveColor: false -> no popup, clean neutral tile + Windows CJ3 code 'ytwi'
  ctx.pauseSkipAndShowAnswer();
  assert.equal(ctx.skipPaused, true);
  assert.equal(get('entry').disabled, true);
  assert.equal(get('skipCharTile').textContent, '遵');
  assert.equal(get('skipAnswerBox').hidden, false);
  assert.equal(get('skipAnswerCode').textContent, 'code:遵');
  assert.equal(get('skipAnswerNote').hidden, false);
  assert.equal(highlightedCode, 'ytwi');
  assert.equal(opened.length, 0);
  assert.ok(get('skipFiveColorLink').href.includes(encodeURIComponent('遵')));
  assert.equal(advancedSkipped, null);
  assert.equal(ctx.index, 0);

  // Confirm continue excludes study time and advances
  fakeNow = 7000;
  ctx.confirmSkipContinue();
  assert.equal(ctx.skipPaused, false);
  assert.equal(ctx.started, 6000);
  assert.equal(get('entry').disabled, false);
  assert.equal(get('skipAnswerBox').hidden, true);
  assert.equal(clearedKeys, 1);
  assert.equal(clockRestarts, 1);
  assert.equal(advancedSkipped, true);
  assert.equal(ctx.index, 1);

  // autoOpenFiveColor: true -> opens reusable named tab 'cangjie_fivecolor'
  ctx.progressData.prefs.autoOpenFiveColor = true;
  ctx.pauseSkipAndShowAnswer();
  assert.equal(opened.length, 1);
  assert.equal(opened[0].name, 'cangjie_fivecolor');
  assert.ok(opened[0].url.includes(encodeURIComponent('署')));
});

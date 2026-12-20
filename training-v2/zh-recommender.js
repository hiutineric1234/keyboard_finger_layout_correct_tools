// Pure 8-group Chinese ACO article recommendation engine + ChatGPT batch tuning helpers.
// Zero DOM dependencies so it runs directly in both browser and Node tests.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ZhRecommender = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const RIGHT_HAND_KEYS = new Set(['y', 'u', 'i', 'o', 'p', 'h', 'j', 'k', 'l', 'n', 'm']);

  const TRICKY_CJ_CHARS = new Set(
    Array.from('龜齊鼠齒龍嚴歸屬舉學覺發飛變灣贏難隨聽顯驗體鬱慶應處衛術興與為無寫肅戴盔覽')
  );

  const ACO_OFFICIAL_CHARS = new Set(
    Array.from(
      '署局處部門司政務府規例條款申報批核審查覆監管執法撥款採購招標預算公眾諮詢通告指引程序檔案紀錄電郵系統設施運輸交通房屋衛生衞環保教育康文稅入境勞工社會福利安全緊急聯絡資訊瀏覽提醒遵守啟用沿途規則優先通過佩戴頭盔指示按鈕即時網獲取申請核對通知登記確認簽收更新負責安排完成時間限期標準資料'
    )
  );

  const ZH_WORD_GROUPS = [
    { id: 'phil', label: '哲理字首 (A–G)', shortLabel: '哲理 A-G', baseline: 0.25 },
    { id: 'stroke', label: '筆畫字首 (H–N)', shortLabel: '筆畫 H-N', baseline: 0.22 },
    { id: 'body', label: '人體字首 (O–R)', shortLabel: '人體 O-R', baseline: 0.20 },
    { id: 'shape', label: '字型字首 (S–Y)', shortLabel: '字型 S-Y', baseline: 0.22 },
    { id: 'complex', label: '繁複長碼 (4–5碼)', shortLabel: '長碼 4-5', baseline: 0.36 },
    { id: 'special', label: '難字重疊碼 (X/易卡)', shortLabel: '難字 X', baseline: 0.06 },
    { id: 'right_hand', label: '右手密集碼 (≥60%右)', shortLabel: '右手密集', baseline: 0.30 },
    { id: 'aco_official', label: 'ACO 公文高頻字', shortLabel: 'ACO公文', baseline: 0.30 },
  ];

  const GROUP_BY_ID = Object.fromEntries(ZH_WORD_GROUPS.map((g) => [g.id, g]));

  const ZH_REC_WEIGHTS = {
    errorWeight: 0.75,
    sampleWeight: 0.25,
    targetGroupChars: 12,
    targetGroupAttempts: 18,
  };

  function extractHan(text) {
    return Array.from(String(text || '')).filter((ch) => /^\p{Script=Han}$/u.test(ch));
  }

  function clamp(num, min, max) {
    return Math.max(min, Math.min(max, num));
  }

  /**
   * Classify one Han character into one or more of the 8 orthogonal groups.
   */
  function classifyHanCharGroups(ch, cjCode) {
    const groups = [];
    const code = typeof cjCode === 'string' ? cjCode.toLowerCase().trim() : '';
    if (code) {
      const first = code[0];
      if ('abcdefg'.includes(first)) groups.push('phil');
      else if ('hijklmn'.includes(first)) groups.push('stroke');
      else if ('opqr'.includes(first)) groups.push('body');
      else if ('stuvwy'.includes(first)) groups.push('shape');

      if (code.length >= 4) groups.push('complex');

      let rightCount = 0;
      for (const k of code) {
        if (RIGHT_HAND_KEYS.has(k)) rightCount += 1;
      }
      if (rightCount / code.length >= 0.6) groups.push('right_hand');
    }

    if (code.includes('x') || TRICKY_CJ_CHARS.has(ch)) {
      groups.push('special');
    }

    if (ACO_OFFICIAL_CHARS.has(ch)) {
      groups.push('aco_official');
    }

    return groups;
  }

  function analyzeChineseArticle(article, lookupCodeFn) {
    const han = extractHan(article && article.text);
    const charCounts = {};
    const groupCounts = {};
    for (const g of ZH_WORD_GROUPS) groupCounts[g.id] = 0;

    for (const ch of han) {
      charCounts[ch] = (charCounts[ch] || 0) + 1;
      const code = typeof lookupCodeFn === 'function' ? lookupCodeFn(ch) : '';
      const groups = classifyHanCharGroups(ch, code);
      for (const gid of groups) {
        groupCounts[gid] = (groupCounts[gid] || 0) + 1;
      }
    }

    const hanCount = han.length;
    const distinctCount = Object.keys(charCounts).length;
    const groupDensity = {};
    for (const g of ZH_WORD_GROUPS) {
      groupDensity[g.id] = hanCount > 0 ? groupCounts[g.id] / hanCount : 0;
    }

    const topGroups = ZH_WORD_GROUPS
      .map((g) => ({
        id: g.id,
        label: g.shortLabel,
        count: groupCounts[g.id],
        density: groupDensity[g.id],
        pct: +(groupDensity[g.id] * 100).toFixed(1),
        lift: groupDensity[g.id] / g.baseline,
      }))
      .filter((x) => x.count > 0)
      .sort((a, b) => b.lift - a.lift || b.count - a.count)
      .slice(0, 3);

    return {
      ...article,
      hanCount,
      distinctCount,
      charCounts,
      groupCounts,
      groupDensity,
      topGroups,
    };
  }

  function indexChineseArticles(articles, lookupCodeFn) {
    if (!Array.isArray(articles)) return [];
    return articles
      .filter((a) => a && typeof a.text === 'string' && a.text.trim().length > 0)
      .map((a) => analyzeChineseArticle(a, lookupCodeFn))
      .filter((a) => a.hanCount >= 10);
  }

  function getGroupWeightMultiplier(aiTuning, groupId) {
    const raw = aiTuning && aiTuning.groupWeights && aiTuning.groupWeights[groupId];
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? clamp(num, 0.2, 3.0) : 1.0;
  }

  /**
   * Compute per-group error severity (75%) + sample-size deficit (25%), scaled
   * by optional ChatGPT fine-tuning groupWeights multipliers.
   */
  function computeGroupPerformance(charStats, lookupCodeFn, aiTuning = null) {
    const agg = {};
    for (const g of ZH_WORD_GROUPS) {
      agg[g.id] = {
        id: g.id,
        label: g.label,
        shortLabel: g.shortLabel,
        baseline: g.baseline,
        attempts: 0,
        completed: 0,
        skipped: 0,
        corrections: 0,
        seconds: 0,
        chars: [],
      };
    }

    const statsObj = charStats && typeof charStats === 'object' ? charStats : {};
    let totalAttempts = 0;

    for (const [ch, s] of Object.entries(statsObj)) {
      if (!/^\p{Script=Han}$/u.test(ch) || !s || !(s.attempts > 0)) continue;
      const attempts = Math.max(0, Number(s.attempts) || 0);
      const completed = Math.max(0, Number(s.completed) || 0);
      const skipped = Math.max(0, Number(s.skipped) || 0);
      const corrections = Math.max(0, Number(s.corrections) || 0);
      const seconds = Math.max(0, Number(s.seconds) || 0);
      const avgSec = completed > 0 ? seconds / completed : seconds / Math.max(1, attempts);
      const charWeakScore = (skipped / Math.max(1, attempts)) * 18 + (corrections / Math.max(1, attempts)) * 6 + avgSec;

      totalAttempts += attempts;
      const code = typeof lookupCodeFn === 'function' ? lookupCodeFn(ch) : '';
      const groups = classifyHanCharGroups(ch, code);
      for (const gid of groups) {
        const bucket = agg[gid];
        bucket.attempts += attempts;
        bucket.completed += completed;
        bucket.skipped += skipped;
        bucket.corrections += corrections;
        bucket.seconds += seconds;
        bucket.chars.push({ char: ch, attempts, skipped, corrections, avgSec, score: charWeakScore });
      }
    }

    const groups = ZH_WORD_GROUPS.map((g) => {
      const b = agg[g.id];
      const distinctChars = b.chars.length;
      const avgSec = b.completed > 0 ? b.seconds / b.completed : b.attempts > 0 ? b.seconds / b.attempts : 0;
      const skipRate = b.attempts > 0 ? b.skipped / b.attempts : 0;
      const errRate = b.attempts > 0 ? b.corrections / b.attempts : 0;
      const slowFactor = b.attempts > 0 ? clamp((avgSec - 1.8) / 3.5, 0, 1) : 0;

      let rawSeverity = clamp(0.45 * Math.min(1, skipRate * 2.5) + 0.35 * Math.min(1, errRate * 1.4) + 0.2 * slowFactor, 0, 1);
      const isGood = b.attempts >= 6 && b.skipped === 0 && errRate < 0.05 && avgSec < 2.2;
      if (isGood) rawSeverity *= 0.25;
      const errorScore = b.attempts > 0 ? ZH_REC_WEIGHTS.errorWeight * rawSeverity : 0;

      const attDeficit = Math.max(0, (ZH_REC_WEIGHTS.targetGroupAttempts - b.attempts) / ZH_REC_WEIGHTS.targetGroupAttempts);
      const charDeficit = Math.max(0, (ZH_REC_WEIGHTS.targetGroupChars - distinctChars) / ZH_REC_WEIGHTS.targetGroupChars);
      const sampleScore = ZH_REC_WEIGHTS.sampleWeight * (0.6 * attDeficit + 0.4 * charDeficit);

      const tuningMultiplier = getGroupWeightMultiplier(aiTuning, g.id);
      const basePriority = totalAttempts === 0 ? 0.25 : errorScore + sampleScore;
      const priority = basePriority * tuningMultiplier;

      let status = 'nodata';
      if (b.attempts === 0) status = 'nodata';
      else if (errorScore >= 0.14 || skipRate >= 0.08 || errRate >= 0.18 || avgSec >= 3.2) status = 'weak';
      else if (b.attempts < ZH_REC_WEIGHTS.targetGroupAttempts || distinctChars < ZH_REC_WEIGHTS.targetGroupChars) status = 'low-sample';
      else status = 'good';

      const weakChars = b.chars
        .filter((x) => x.skipped > 0 || x.corrections > 0 || x.avgSec >= 2.2)
        .sort((a, c) => c.score - a.score)
        .slice(0, 5);

      return {
        id: g.id,
        label: g.label,
        shortLabel: g.shortLabel,
        baseline: g.baseline,
        attempts: b.attempts,
        completed: b.completed,
        skipped: b.skipped,
        corrections: b.corrections,
        distinctChars,
        avgSec: +avgSec.toFixed(2),
        skipRate,
        errRate,
        errorScore,
        sampleScore,
        tuningMultiplier,
        priority,
        status,
        weakChars,
      };
    });

    const byId = Object.fromEntries(groups.map((g) => [g.id, g]));
    return { groups, byId, totalAttempts };
  }

  /**
   * Recommend Chinese ACO articles without getting stuck on the same article or char.
   */
  function recommendChineseArticles(indexedArticles, charStats, lookupCodeFn, options = {}) {
    if (!Array.isArray(indexedArticles) || indexedArticles.length === 0) return [];
    const {
      focusGroup = 'auto',
      aiTuning = null,
      recentArticleIds = [],
      recentCharCounts = {},
      limit = 60,
    } = options;

    const perf = computeGroupPerformance(charStats, lookupCodeFn, aiTuning);
    const recentList = Array.isArray(recentArticleIds) ? recentArticleIds : [];
    const focusSet = new Set(Array.isArray(aiTuning?.focusChars) ? aiTuning.focusChars : []);
    const avoidSet = new Set(Array.isArray(aiTuning?.avoidChars) ? aiTuning.avoidChars : []);
    const preferredCats = new Set(Array.isArray(aiTuning?.preferredCategories) ? aiTuning.preferredCategories : []);

    // Per-char weakness map from charStats
    const weakCharMap = new Map();
    const statsObj = charStats && typeof charStats === 'object' ? charStats : {};
    for (const [ch, s] of Object.entries(statsObj)) {
      if (!/^\p{Script=Han}$/u.test(ch) || !s || !(s.attempts > 0)) continue;
      const avgSec = s.completed > 0 ? s.seconds / s.completed : s.seconds / Math.max(1, s.attempts);
      const skipRate = (s.skipped || 0) / Math.max(1, s.attempts);
      const errRate = (s.corrections || 0) / Math.max(1, s.attempts);
      if (s.skipped > 0 || s.corrections > 0 || avgSec >= 2.4) {
        const w = clamp(skipRate * 2.5 + errRate * 1.2 + Math.max(0, avgSec - 2.0) * 0.25, 0.1, 3.0);
        weakCharMap.set(ch, w);
      }
    }

    const applyCooldown = (baseScore, articleId, article) => {
      let score = baseScore;
      // Strong anti-stuck penalty based on recency in recentArticleIds (index 0 = most recent)
      const recIdx = recentList.indexOf(articleId);
      if (recIdx === 0) score *= 0.12;
      else if (recIdx === 1) score *= 0.35;
      else if (recIdx === 2) score *= 0.6;
      else if (recIdx >= 3) score *= 0.85;

      // Mildly dampen articles heavily overlapping with recently over-drilled chars
      if (recentCharCounts && typeof recentCharCounts === 'object') {
        let overlap = 0;
        for (const [ch, cnt] of Object.entries(article.charCounts || {})) {
          const seen = Number(recentCharCounts[ch]) || 0;
          if (seen >= 4) overlap += cnt;
        }
        if (overlap > 0 && article.hanCount > 0) {
          const ratio = Math.min(0.45, (overlap / article.hanCount) * 0.6);
          score *= 1 - ratio;
        }
      }
      return score;
    };

    if (focusGroup === 'all') {
      return indexedArticles.slice(0, limit).map((article) => ({
        ...article,
        matchScore: 0,
        matchedGroups: article.topGroups.map((tg) => ({
          ...tg,
          status: perf.byId[tg.id]?.status || 'nodata',
        })),
        matchedWeakChars: [],
        summary: article.topGroups.map((tg) => `${tg.label} ${tg.pct}%`).join(' · '),
      }));
    }

    if (focusGroup && GROUP_BY_ID[focusGroup]) {
      const targetMeta = GROUP_BY_ID[focusGroup];
      return indexedArticles
        .map((article) => {
          const dens = article.groupDensity[focusGroup] || 0;
          const cnt = article.groupCounts[focusGroup] || 0;
          let weakBonus = 0;
          const matchedWeakChars = [];
          for (const [ch, c] of Object.entries(article.charCounts || {})) {
            const w = weakCharMap.get(ch) || 0;
            if (w > 0 || focusSet.has(ch)) {
              weakBonus += (w + (focusSet.has(ch) ? 1.2 : 0)) * (c / article.hanCount);
              matchedWeakChars.push(ch);
            }
          }
          let score = dens * 10 + weakBonus * 2;
          if (preferredCats.has(article.category)) score *= 1.15;
          score = applyCooldown(score, article.id, article);
          const pct = +(dens * 100).toFixed(1);
          return {
            ...article,
            matchScore: +score.toFixed(4),
            matchedGroups: [
              {
                id: focusGroup,
                label: targetMeta.shortLabel,
                count: cnt,
                pct,
                status: perf.byId[focusGroup]?.status || 'nodata',
              },
            ],
            matchedWeakChars: matchedWeakChars.slice(0, 5),
            summary: `${targetMeta.shortLabel}: ${cnt}字 (${pct}%)`,
          };
        })
        .sort((a, b) => b.matchScore - a.matchScore || (b.groupCounts[focusGroup] || 0) - (a.groupCounts[focusGroup] || 0))
        .slice(0, limit);
    }

    // Default 'auto': Error groups (75%) + low-sample groups (25%) + AI tuning + weak/focus chars + anti-stuck
    return indexedArticles
      .map((article) => {
        let groupScore = 0;
        const groupContributions = [];

        for (const g of perf.groups) {
          const dens = article.groupDensity[g.id] || 0;
          const cnt = article.groupCounts[g.id] || 0;
          const lift = Math.min(3.5, dens / g.baseline);
          const contrib = g.priority * lift;
          groupScore += contrib;
          if (cnt > 0) {
            groupContributions.push({
              id: g.id,
              label: g.shortLabel,
              count: cnt,
              pct: +(dens * 100).toFixed(1),
              status: g.status,
              contrib,
            });
          }
        }

        let charBoost = 0;
        let avoidPenalty = 0;
        const matchedWeakChars = [];
        for (const [ch, cnt] of Object.entries(article.charCounts || {})) {
          const ratio = cnt / article.hanCount;
          const wk = weakCharMap.get(ch) || 0;
          if (wk > 0) {
            charBoost += wk * ratio * 2.5;
            matchedWeakChars.push({ char: ch, w: wk });
          }
          if (focusSet.has(ch)) {
            charBoost += ratio * 12.0;
            if (!matchedWeakChars.some((m) => m.char === ch)) {
              matchedWeakChars.push({ char: ch, w: 2.0 });
            }
          }
          if (avoidSet.has(ch)) {
            avoidPenalty += ratio * 10.0;
          }
        }

        let score = Math.max(0.01, groupScore + charBoost - avoidPenalty);
        if (preferredCats.has(article.category)) {
          score *= 1.2;
        }
        score = applyCooldown(score, article.id, article);

        groupContributions.sort((a, b) => b.contrib - a.contrib || b.count - a.count);
        const topMatchedGroups = groupContributions.slice(0, 3);
        const topWeak = matchedWeakChars.sort((a, b) => b.w - a.w).slice(0, 5).map((m) => m.char);
        const summaryParts = topMatchedGroups.slice(0, 2).map((g) => `${g.label} ${g.pct}%`);
        if (topWeak.length > 0) summaryParts.push(`弱字: ${topWeak.slice(0, 3).join('')}`);

        return {
          ...article,
          matchScore: +score.toFixed(4),
          matchedGroups: topMatchedGroups,
          matchedWeakChars: topWeak,
          summary: summaryParts.join(' · '),
        };
      })
      .sort((a, b) => b.matchScore - a.matchScore)
      .slice(0, limit);
  }

  /**
   * Build a compact Traditional Chinese batch-analysis prompt for ChatGPT
   * so one message covers an entire session and returns machine-readable JSON tuning.
   */
  function buildChatGptBatchPrompt(progressData, lookupCodeFn, { sinceTs = 0, maxRounds = 30 } = {}) {
    const history = Array.isArray(progressData?.history) ? progressData.history : [];
    const filtered = sinceTs > 0 ? history.filter((r) => r.date > sinceTs) : history;
    const batch = (filtered.length > 0 ? filtered : history).slice(-maxRounds);

    const totalChars = batch.reduce((s, r) => s + Math.max(0, (r.count || 0) - (r.skipped || 0)), 0);
    const totalSec = batch.reduce((s, r) => s + Math.max(0, Number(r.seconds) || 0), 0);
    const totalSkips = batch.reduce((s, r) => s + (Number(r.skipped) || 0), 0);
    const totalErrs = batch.reduce((s, r) => s + (Number(r.corrections) || 0), 0);
    const avgCpm = totalSec > 0 ? (totalChars * 60 / totalSec).toFixed(1) : '0.0';

    const perf = computeGroupPerformance(progressData?.charStats, lookupCodeFn, progressData?.aiTuning || null);
    const groupLines = perf.groups.map(
      (g) => `- ${g.id}（${g.shortLabel}）：${g.attempts}次 / ${g.distinctChars}字 / 均${g.avgSec.toFixed(1)}s / 錯${g.corrections} / 跳${g.skipped} / 狀態:${g.status} / 權重:${g.tuningMultiplier.toFixed(2)}`
    );

    const weakChars = Object.entries(progressData?.charStats || {})
      .filter(([ch, s]) => /^\p{Script=Han}$/u.test(ch) && s && s.attempts > 0)
      .map(([ch, s]) => {
        const avgSec = s.completed > 0 ? s.seconds / s.completed : s.seconds / Math.max(1, s.attempts);
        const code = typeof lookupCodeFn === 'function' ? lookupCodeFn(ch) : '';
        const score = (s.skipped / Math.max(1, s.attempts)) * 18 + (s.corrections / Math.max(1, s.attempts)) * 6 + avgSec;
        return { ch, code, attempts: s.attempts, avgSec, errs: s.corrections, skips: s.skipped, score };
      })
      .filter((x) => x.skips > 0 || x.errs > 0 || x.avgSec >= 2.2)
      .sort((a, b) => b.score - a.score)
      .slice(0, 15);

    const weakCharLines = weakChars.length
      ? weakChars.map((w) => `${w.ch}(${w.code || '?'}:${w.avgSec.toFixed(1)}s/${w.errs}錯/${w.skips}跳)`).join('、')
      : '暫無明顯弱字';

    const keyAgg = new Map();
    for (const [ch, s] of Object.entries(progressData?.charStats || {})) {
      const code = typeof lookupCodeFn === 'function' ? lookupCodeFn(ch) : '';
      if (!code || !s || !(s.attempts > 0)) continue;
      const avgSec = s.completed > 0 ? s.seconds / s.completed : s.seconds / Math.max(1, s.attempts);
      for (const k of new Set(code)) {
        const cur = keyAgg.get(k) || { k, secs: 0, n: 0, errs: 0, skips: 0 };
        cur.secs += avgSec;
        cur.n += 1;
        cur.errs += s.corrections || 0;
        cur.skips += s.skipped || 0;
        keyAgg.set(k, cur);
      }
    }
    const slowKeys = [...keyAgg.values()]
      .map((x) => ({ k: x.k.toUpperCase(), avg: x.secs / x.n, errs: x.errs, skips: x.skips, score: x.skips * 16 + x.errs * 5 + x.secs / x.n }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
    const slowKeyLine = slowKeys.length
      ? slowKeys.map((x) => `${x.k}(${x.avg.toFixed(1)}s/${x.errs}錯/${x.skips}跳)`).join('、')
      : '暫無';

    return [
      '請分析以下香港政府 ACO / CA 倉頡逐字練習批次數據，並只回傳一段可直接貼回系統的 JSON 微調設定（不要重複出練習句，亦不要反覆鎖定同一兩個字，避免重複卡死）。',
      `【批次摘要】輪數：${batch.length}｜完成字數：${totalChars}｜平均速度：${avgCpm} 字/分｜總修正：${totalErrs}｜總跳過：${totalSkips}`,
      '【8 個字組表現】',
      ...groupLines,
      `【Top 弱字】${weakCharLines}`,
      `【最慢倉頡鍵】${slowKeyLine}`,
      '【可用文章類別】交通運輸、行政通告、房屋民生、公共衛生、環保水務、市民服務、教育康文、經濟法規',
      '請用以下 JSON 格式回覆（groupWeights 範圍 0.2 至 3.0；focusChars 為建議優先字；avoidChars 為暫時減權重避免卡住的過練字）：',
      '```json',
      JSON.stringify({
        version: 1,
        summary: '一句總結本批強弱項與下一階段方向',
        groupWeights: {
          phil: 1.0,
          stroke: 1.0,
          body: 1.0,
          shape: 1.0,
          complex: 1.0,
          special: 1.0,
          right_hand: 1.0,
          aco_official: 1.0,
        },
        focusChars: [],
        avoidChars: [],
        preferredCategories: [],
      }),
      '```',
    ].join('\n');
  }

  /**
   * Parse and sanitize a JSON tuning payload returned by ChatGPT
   * (supports raw JSON, ```json ... ``` fenced blocks, or JSON embedded in prose).
   */
  function parseChatGptTuningJson(rawText) {
    if (typeof rawText !== 'string' || !rawText.trim()) return null;
    const trimmed = rawText.trim();

    let jsonStr = trimmed;
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch) {
      jsonStr = fenceMatch[1].trim();
    } else if (!jsonStr.startsWith('{')) {
      const start = trimmed.indexOf('{');
      const end = trimmed.lastIndexOf('}');
      if (start !== -1 && end > start) {
        jsonStr = trimmed.slice(start, end + 1);
      }
    }

    let obj;
    try {
      obj = JSON.parse(jsonStr);
    } catch {
      return null;
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

    const groupWeights = {};
    if (obj.groupWeights && typeof obj.groupWeights === 'object') {
      for (const g of ZH_WORD_GROUPS) {
        const val = Number(obj.groupWeights[g.id]);
        if (Number.isFinite(val) && val > 0) {
          groupWeights[g.id] = +clamp(val, 0.2, 3.0).toFixed(2);
        }
      }
    }

    const cleanCharList = (arr) => {
      if (!Array.isArray(arr)) return [];
      const out = [];
      for (const item of arr) {
        for (const ch of extractHan(String(item || ''))) {
          if (!out.includes(ch)) out.push(ch);
          if (out.length >= 40) return out;
        }
      }
      return out;
    };

    const focusChars = cleanCharList(obj.focusChars);
    const avoidChars = cleanCharList(obj.avoidChars);
    const preferredCategories = Array.isArray(obj.preferredCategories)
      ? obj.preferredCategories
          .map((x) => String(x || '').trim().slice(0, 20))
          .filter(Boolean)
          .slice(0, 8)
      : [];
    const summary = typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 240) : '';

    const hasSignal =
      Object.keys(groupWeights).length > 0 ||
      focusChars.length > 0 ||
      avoidChars.length > 0 ||
      preferredCategories.length > 0 ||
      summary.length > 0;
    if (!hasSignal) return null;

    return {
      version: 1,
      summary,
      groupWeights,
      focusChars,
      avoidChars,
      preferredCategories,
      updatedAt: new Date().toISOString(),
    };
  }

  const FIVE_COLOR_PALETTE = ['#f87171', '#fbbf24', '#4ade80', '#38bdf8', '#c084fc'];

  function distributeIndices(indices, colorOffset, colorCount) {
    const out = [];
    if (colorCount <= 1 || indices.length === 0) {
      for (const idx of indices) out.push([idx, colorOffset]);
      return out;
    }
    for (let i = 0; i < indices.length; i++) {
      const bucket = Math.min(colorCount - 1, Math.floor((i * colorCount) / indices.length));
      out.push([indices[i], colorOffset + bucket]);
    }
    return out;
  }

  /**
   * Assign each stroke index (0..strokeCount-1) to a 0-based Five-Color Cangjie
   * palette index (0..4) matching the 1st–5th code positions.
   */
  function assignFiveColorStrokes(strokeCount, radStrokes, codeLength) {
    const n = Math.max(0, Math.floor(Number(strokeCount) || 0));
    if (n === 0) return [];
    const colors = clamp(Math.floor(Number(codeLength) || 1), 1, 5);
    if (colors <= 1) return new Array(n).fill(0);

    const radSet = new Set();
    if (Array.isArray(radStrokes)) {
      for (const r of radStrokes) {
        if (Number.isInteger(r) && r >= 0 && r < n) radSet.add(r);
      }
    }

    const result = new Array(n).fill(0);
    if (radSet.size > 0 && radSet.size < n) {
      const radIndices = [];
      const bodyIndices = [];
      for (let i = 0; i < n; i++) {
        if (radSet.has(i)) radIndices.push(i);
        else bodyIndices.push(i);
      }
      const radIsFirst = radIndices[0] <= bodyIndices[0];
      const head = radIsFirst ? radIndices : bodyIndices;
      const tail = radIsFirst ? bodyIndices : radIndices;

      const headColors =
        colors >= 3 && head.length >= 2 && head.length / n >= 0.34 ? 2 : 1;
      const tailColors = Math.max(1, colors - headColors);

      for (const [idx, c] of distributeIndices(head, 0, headColors)) {
        result[idx] = Math.min(4, c);
      }
      for (const [idx, c] of distributeIndices(tail, headColors, tailColors)) {
        result[idx] = Math.min(4, c);
      }
      return result;
    }

    for (let i = 0; i < n; i++) {
      result[i] = Math.min(4, Math.floor((i * colors) / n));
    }
    return result;
  }

  /**
   * Build an inline SVG Five-Color stroke breakdown diagram with a subtle 田字格 guide.
   */
  function buildFiveColorSvgMarkup(strokeData, code) {
    const strokes = strokeData && Array.isArray(strokeData.strokes) ? strokeData.strokes : [];
    if (strokes.length === 0) return '';
    const colorIdx = assignFiveColorStrokes(
      strokes.length,
      strokeData.radStrokes,
      String(code || '').length || 1
    );
    const paths = strokes
      .map((d, i) => {
        const safeD = String(d || '').replace(/"/g, '&quot;');
        const fill = FIVE_COLOR_PALETTE[colorIdx[i]] || FIVE_COLOR_PALETTE[0];
        return `<path d="${safeD}" fill="${fill}" />`;
      })
      .join('');
    return [
      '<svg class="fivecolor-svg" viewBox="0 0 1024 1024" role="img" aria-label="五色拆碼示意圖">',
      '<rect x="24" y="24" width="976" height="976" rx="48" fill="none" stroke="rgba(148,163,184,0.28)" stroke-width="18" />',
      '<line x1="512" y1="24" x2="512" y2="1000" stroke="rgba(148,163,184,0.18)" stroke-width="12" stroke-dasharray="28 24" />',
      '<line x1="24" y1="512" x2="1000" y2="512" stroke="rgba(148,163,184,0.18)" stroke-width="12" stroke-dasharray="28 24" />',
      `<g transform="scale(1, -1) translate(0, -900)">${paths}</g>`,
      '</svg>',
    ].join('');
  }

  function buildFiveColorUrl(ch) {
    return 'https://cangjieking.com/倉頡字典?char=' + encodeURIComponent(ch || '');
  }

  return {
    ZH_WORD_GROUPS,
    ZH_REC_WEIGHTS,
    FIVE_COLOR_PALETTE,
    classifyHanCharGroups,
    analyzeChineseArticle,
    indexChineseArticles,
    computeGroupPerformance,
    recommendChineseArticles,
    buildChatGptBatchPrompt,
    parseChatGptTuningJson,
    assignFiveColorStrokes,
    buildFiveColorSvgMarkup,
    buildFiveColorUrl,
  };
});

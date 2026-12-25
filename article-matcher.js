/**
 * Pure article text cleaner, character-frequency analyzer, and weak-key recommender.
 * Zero DOM dependencies so it runs directly in Node tests.
 */

const DISTINCTIVE_CHARS = new Set([
  'b', 'c', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm',
  'p', 'q', 'r', 's', 'u', 'v', 'w', 'x', 'y', 'z',
]);

/**
 * Standard English letter frequencies used to normalize density lift so rare
 * weak or untested keys (e.g. Q, Z, P, J, X) aren't drowned out by E/T.
 */
export const ENGLISH_BASELINE_FREQ = {
  e: 0.127, t: 0.091, a: 0.082, o: 0.075, i: 0.070,
  n: 0.067, s: 0.063, h: 0.061, r: 0.060, d: 0.043,
  l: 0.040, c: 0.028, u: 0.028, m: 0.024, w: 0.024,
  f: 0.022, g: 0.020, y: 0.020, p: 0.019, b: 0.015,
  v: 0.010, k: 0.008, j: 0.002, x: 0.002, q: 0.001,
  z: 0.001,
};

const LETTER_TOPIC_QUERIES = {
  a: ['alpine avalanche', 'amaranth agriculture', 'antarctic armada'],
  b: ['bamboo botany', 'baroque brass', 'bubble buoyancy'],
  c: ['ceramic architecture', 'classical acoustics', 'clockwork mechanics'],
  d: ['desert dune geology', 'deepwood biodiversity', 'driftwood delta'],
  e: ['electric engineering', 'emerald ecology', 'evening breeze'],
  f: ['forest firefly', 'fossil formation', 'freshwater fjord'],
  g: ['glacier geography', 'greenhouse gardening', 'granite geology'],
  h: ['highland harbor', 'heliosphere astrophysics', 'hydrology watershed'],
  i: ['island ecology', 'iris optics', 'iceberg glaciology'],
  j: ['jazz improvisation', 'fjord geology', 'trajectory physics'],
  k: ['kayak expedition', 'kiln pottery', 'kinetic sculpture'],
  l: ['lighthouse navigation', 'limestone cavern', 'lunar eclipse'],
  m: ['mammoth paleontology', 'maritime meteorology', 'minimalist music'],
  n: ['nocturnal navigation', 'nebula astronomy', 'nitrogen cycle'],
  o: ['oceanography current', 'orchard botany', 'obsidian volcano'],
  p: ['printing press paper', 'copper propulsion', 'pendulum physics'],
  q: ['quasar astrophysics', 'quartz crystal', 'aqueduct architecture'],
  r: ['riverbed erosion', 'radar astronomy', 'railroad engineering'],
  s: ['solar spectroscopy', 'sandstone sculpture', 'stellar synthesis'],
  t: ['tectonic plateau', 'telescope optics', 'timber truss'],
  u: ['ultraviolet astronomy', 'cumulus cloud', 'quantum fluid'],
  v: ['volcanic valley', 'velvet astronomy', 'river valley'],
  w: ['windmill weather', 'wildflower meadow', 'waterfall canyon'],
  x: ['xenon spectroscopy', 'xylem botany', 'matrix optics'],
  y: ['yellowstone geyser', 'symmetry crystal', 'hydrology study'],
  z: ['zephyr meteorology', 'bronze sculpture', 'horizon astronomy'],
};

const ENGLISH_FUNCTION_WORDS = new Set([
  'the', 'and', 'of', 'to', 'in', 'is', 'for', 'that', 'with', 'as', 'are', 'on', 'by', 'this',
  'from', 'be', 'an', 'or', 'which', 'have', 'was', 'were', 'at', 'we', 'our', 'their', 'its',
  'these', 'those', 'can', 'been', 'has', 'not', 'but', 'more', 'into', 'between', 'through',
  'using', 'while', 'when', 'where', 'also', 'such', 'than', 'about', 'over', 'under', 'after',
  'before', 'each', 'every', 'both', 'during', 'within', 'across', 'among', 'however', 'although',
  'because', 'results', 'study', 'method', 'methods', 'analysis', 'data', 'model', 'system',
  'based', 'show', 'shows', 'showed', 'found', 'used', 'paper', 'research',
]);

const NON_ENGLISH_MARKERS = new Set([
  'el', 'la', 'los', 'las', 'del', 'que', 'por', 'para', 'con', 'una', 'uno', 'como', 'pero',
  'entre', 'sobre', 'este', 'esta', 'estos', 'estas', 'son', 'fue', 'ser', 'dos', 'das', 'nao',
  'sao', 'uma', 'pelo', 'pela', 'com', 'aos', 'resumo', 'resumen', 'estudio', 'estudo', 'pesquisa',
  'trabalho', 'investigacion', 'objetivos', 'metodologia', 'resultados', 'conclusiones', 'les',
  'des', 'une', 'dans', 'pour', 'avec', 'sur', 'par', 'est', 'sont', 'cette', 'aux', 'nous',
  'vous', 'qui', 'mais', 'comme', 'etude', 'recherche', 'der', 'die', 'und', 'ist', 'mit', 'von',
  'fur', 'auf', 'den', 'dem', 'ein', 'eine', 'einer', 'einem', 'sich', 'wird', 'werden', 'sind',
  'nicht', 'auch', 'durch', 'bei', 'nach', 'zusammenfassung', 'nie', 'sie', 'jest', 'oraz',
  'przez', 'dla', 'jako', 'lub', 'nad', 'pod', 'przy', 'pracy', 'badan', 'podjeto', 'wyniki',
  'abstrakt', 'yang', 'dan', 'di', 'ini', 'dari', 'untuk', 'dengan', 'pada', 'dalam', 'adalah',
  'merupakan', 'sebagai', 'oleh', 'terhadap', 'penelitian', 'metode', 'hasil', 'che', 'della',
  'delle', 'degli', 'nel', 'nella', 'sono', 'anche', 'van', 'het', 'een', 'voor', 'zijn', 'wordt',
  'naar', 'bir', 've', 'bu', 'icin', 'ile',
]);

function nonAsciiLetterRatio(raw) {
  const s = String(raw || '');
  const nonAscii = (s.match(/[\u00C0-\u024F\u0400-\u1FFF]/g) || []).length;
  const ascii = (s.match(/[A-Za-z]/g) || []).length;
  const total = nonAscii + ascii;
  return total === 0 ? 1 : nonAscii / total;
}

/**
 * Heuristic detector for genuine English prose — blocks bilingual DOAJ journals
 * whose metadata lists `EN` even when the abstract is Polish, Spanish, etc.
 */
export function isCleanEnglishProse(text) {
  const raw = String(text || '');
  if (!raw || nonAsciiLetterRatio(raw) > 0.04) return false;
  const words = raw.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (words.length < 25) return false;
  let enHits = 0;
  let nonEnHits = 0;
  for (const w of words) {
    if (ENGLISH_FUNCTION_WORDS.has(w)) enHits += 1;
    if (NON_ENGLISH_MARKERS.has(w)) nonEnHits += 1;
  }
  return (
    enHits >= 8 &&
    enHits / words.length >= 0.16 &&
    nonEnHits <= 2 &&
    nonEnHits / words.length < 0.03
  );
}

/**
 * Normalize smart quotes, dashes, and unsupported Unicode symbols into clean,
 * typeable ASCII prose capped at `maxChars`.
 */
export function cleanExternalText(raw, maxChars = 500) {
  if (typeof raw !== 'string') return '';
  let text = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212-]+/g, ' ')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    // Keep only printable ASCII letters and punctuation (no numbers)
    .replace(/[^A-Za-z .,;:'"!?()]/g, ' ')
    // Keep characters cleanly typeable on our trainer layout (letters, space, , . ; /)
    .replace(/["'!?()]/g, '')
    .replace(/\s+([,;])/g, '$1')
    .replace(/([,;])\s*[,;]+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length > maxChars) {
    const cut = text.lastIndexOf(' ', maxChars);
    text = (cut > 80 ? text.slice(0, cut) : text.slice(0, maxChars)).trim();
    text = text.replace(/[,;]+$/, '');
  }

  return text;
}

/**
 * Strip punctuation, symbols, and digits for Letters Only mode while keeping
 * English letters (A–Z, a–z) and single ASCII spaces.
 */
export function stripPromptSymbols(rawText) {
  return String(rawText || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[-/\u2013\u2014]+/g, ' ')
    .replace(/[^A-Za-z ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Partition prompt character indices into indivisible word groups where each
 * word stays attached to its trailing space so lines wrap only between words.
 */
export function groupPromptWordIndices(length, getCharAt) {
  const groups = [];
  let current = [];
  for (let i = 0; i < length; i++) {
    current.push(i);
    if (getCharAt(i) === ' ') {
      groups.push(current);
      current = [];
    }
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

/**
 * Compute letter counts, densities, word count, and top distinctive letters.
 */
export function analyzeArticleText(text) {
  const counts = {};
  for (let code = 97; code <= 122; code++) {
    counts[String.fromCharCode(code)] = 0;
  }

  const lower = String(text || '').toLowerCase();
  let totalLetters = 0;
  for (let i = 0; i < lower.length; i++) {
    const ch = lower[i];
    if (ch >= 'a' && ch <= 'z') {
      counts[ch] += 1;
      totalLetters += 1;
    }
  }

  const density = {};
  for (const [ch, cnt] of Object.entries(counts)) {
    density[ch] = totalLetters > 0 ? cnt / totalLetters : 0;
  }

  const wordCount = lower.trim() ? lower.trim().split(/\s+/).length : 0;
  const topFocusChars = Object.entries(counts)
    .filter(([ch, cnt]) => DISTINCTIVE_CHARS.has(ch) && cnt > 0)
    .map(([ch, count]) => ({
      char: ch,
      count,
      density: density[ch],
      pct: +(density[ch] * 100).toFixed(1),
    }))
    .sort((a, b) => b.density - a.density || b.count - a.count)
    .slice(0, 5);

  return { wordCount, totalLetters, counts, density, topFocusChars };
}

/**
 * Enrich every article object with precomputed character frequency statistics.
 */
export function indexArticles(articles) {
  if (!Array.isArray(articles)) return [];
  return articles
    .filter((a) => a && typeof a.text === 'string' && a.text.trim().length > 0)
    .map((a) => ({
      ...a,
      stats: analyzeArticleText(a.text),
    }));
}

// A tiny excerpt can have very high density but provide only one or two
// attempts. Give full credit once the passage offers eight repetitions.
function repetitionFactor(count) {
  return Math.min(1, count / 8);
}

/**
 * Rank and annotate articles for either a single `focusChar` (e.g. 'c'),
 * weighted two-factor `targetKeys` (error + low-sample), or default order.
 */
export function recommendArticles(indexedArticles, targetKeys = [], { focusChar = null, limit = 80 } = {}) {
  if (!Array.isArray(indexedArticles) || indexedArticles.length === 0) return [];

  const cleanFocus =
    typeof focusChar === 'string' && /^[a-z]$/i.test(focusChar.trim())
      ? focusChar.trim().toLowerCase()
      : null;

  if (cleanFocus) {
    return indexedArticles
      .map((article) => {
        const count = article.stats.counts[cleanFocus] || 0;
        const dens = article.stats.density[cleanFocus] || 0;
        const pct = +(dens * 100).toFixed(1);
        return {
          ...article,
          matchScore: Math.sqrt(dens) * repetitionFactor(count),
          matchedKeys: [{ char: cleanFocus, count, pct, reason: 'focus' }],
          summary: `${cleanFocus.toUpperCase()}: ${count}x (${pct}%)`,
        };
      })
      .sort((a, b) => b.matchScore - a.matchScore || (b.stats.counts[cleanFocus] || 0) - (a.stats.counts[cleanFocus] || 0))
      .slice(0, limit);
  }

  const alphaWeak = Array.isArray(targetKeys)
    ? targetKeys.filter((w) => w && typeof w.char === 'string' && /^[a-z]$/.test(w.char))
    : [];

  if (alphaWeak.length > 0) {
    return indexedArticles
      .map((article) => {
        let matchScore = 0;
        const matchedKeys = [];
        for (const wk of alphaWeak) {
          const count = article.stats.counts[wk.char] || 0;
          const dens = article.stats.density[wk.char] || 0;
          const weight = Math.max(0, Number(wk.score ?? 1) || 0);
          if (!count || !weight) continue;
          // Blend natural and uniform letter frequencies. Rare letters retain
          // a boost without overwhelming several repeatedly missed keys.
          const baseline = (ENGLISH_BASELINE_FREQ[wk.char] + 1 / 26) / 2;
          const lift = Math.min(6, dens / baseline);
          const contribution = weight * Math.sqrt(lift) * repetitionFactor(count);
          matchScore += contribution;
          matchedKeys.push({
            char: wk.char,
            count,
            pct: +(dens * 100).toFixed(1),
            reason: wk.reason || 'error',
            contribution,
          });
        }
        matchedKeys.sort((a, b) => b.contribution - a.contribution || b.count - a.count);
        const top = matchedKeys.slice(0, 3);
        const summary = top.length
          ? top.map((m) => `${m.char.toUpperCase()}: ${m.count}x (${m.pct}%)`).join(', ')
          : 'No target key matches';
        return {
          ...article,
          matchScore,
          matchedKeys: top,
          summary,
        };
      })
      .sort((a, b) => b.matchScore - a.matchScore)
      .slice(0, limit);
  }

  return indexedArticles
    .slice(0, limit)
    .map((article) => ({
      ...article,
      matchScore: 0,
      matchedKeys: article.stats.topFocusChars
        .slice(0, 3)
        .map(({ char, count, pct }) => ({ char, count, pct, reason: 'featured' })),
      summary: article.stats.topFocusChars
        .slice(0, 3)
        .map((m) => `${m.char.toUpperCase()}: ${m.count}x (${m.pct}%)`)
        .join(', '),
    }));
}

/**
 * Build personalized Wikipedia search queries targeting the user's top error
 * and low-sample keys (or a custom topic query when supplied).
 */
export function buildPersonalizedSearchQueries(
  targetKeys = [],
  { focusChar = null, userQuery = '', seed = 0 } = {}
) {
  const trimmed = String(userQuery || '').trim();
  if (trimmed) return [trimmed];

  const cleanSeed = Math.max(0, Math.floor(Number(seed) || 0));
  const cleanFocus =
    typeof focusChar === 'string' && /^[a-z]$/i.test(focusChar.trim())
      ? focusChar.trim().toLowerCase()
      : null;

  if (cleanFocus) {
    const list = LETTER_TOPIC_QUERIES[cleanFocus] || LETTER_TOPIC_QUERIES.c;
    return [list[cleanSeed % list.length]];
  }

  const chars = [];
  if (Array.isArray(targetKeys)) {
    for (const wk of targetKeys) {
      const ch = typeof wk?.char === 'string' ? wk.char.toLowerCase() : '';
      if (/^[a-z]$/.test(ch) && !chars.includes(ch)) {
        chars.push(ch);
      }
      if (chars.length >= 2) break;
    }
  }
  if (chars.length === 0) {
    chars.push('c', 'p');
  }

  const queries = [];
  chars.forEach((ch, idx) => {
    const list = LETTER_TOPIC_QUERIES[ch] || LETTER_TOPIC_QUERIES.c;
    const q = list[(cleanSeed + idx) % list.length];
    if (!queries.includes(q)) queries.push(q);
  });
  return queries;
}

/**
 * Extract clean, typeable article candidates from a MediaWiki query API JSON payload.
 */
export function parseWikipediaSearchPages(apiJson, { maxChars = 650, minChars = 100 } = {}) {
  const pages = Object.values(apiJson?.query?.pages || {});
  const results = [];

  for (const page of pages) {
    if (!page || page.missing !== undefined) continue;
    const extract = typeof page.extract === 'string' ? page.extract : '';
    if (!extract || /may refer to\b/i.test(extract)) continue;
    const cleaned = cleanExternalText(extract, maxChars);
    if (cleaned.length < minChars) continue;
    results.push({
      id: `wiki-${page.pageid || Date.now()}`,
      title: String(page.title || 'Wikipedia Article').trim().slice(0, 80),
      author: 'Wikipedia (CC BY-SA 4.0)',
      license: 'CC BY-SA 4.0',
      category: 'Wikipedia',
      text: cleaned,
    });
  }

  return results;
}

/**
 * Extract clean, English-only, typeable passages from a DOAJ search API JSON payload.
 */
export function parseDoajSearchResults(apiJson, { maxChars = 650, minChars = 160 } = {}) {
  const items = Array.isArray(apiJson?.results) ? apiJson.results : [];
  const results = [];

  for (const item of items) {
    const b = item?.bibjson || {};
    const langs = b.journal?.language;
    if (Array.isArray(langs) && langs.length > 0) {
      const hasEnglish = langs.some((l) => String(l || '').trim().toUpperCase() === 'EN');
      if (!hasEnglish) continue;
    }

    const rawTitle = String(b.title || 'DOAJ Open Access Article')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (nonAsciiLetterRatio(rawTitle) > 0.08) continue;

    const rawAbstract = typeof b.abstract === 'string' ? b.abstract : '';
    if (!rawAbstract) continue;

    const stripped = rawAbstract
      .replace(/<[^>]+>/g, ' ')
      .replace(/\bhttps?:\/\/\S+/gi, ' ')
      .replace(/^\s*(?:abstract|background|summary)\s*[:.-]?\s*/i, '');
    if (nonAsciiLetterRatio(stripped) > 0.04) continue;

    const nonWs = stripped.replace(/\s+/g, '');
    const letters = nonWs.replace(/[^A-Za-z]/g, '');
    if (nonWs.length === 0 || letters.length / nonWs.length < 0.72) continue;

    const cleaned = cleanExternalText(stripped, maxChars);
    if (cleaned.length < minChars) continue;
    if (/\bDepartment of\b/i.test(cleaned.slice(0, 140))) continue;
    if (!isCleanEnglishProse(cleaned)) continue;

    results.push({
      id: `doaj-${item.id || Date.now()}`,
      title: rawTitle.slice(0, 80),
      author: String(b.journal?.title || b.author?.[0]?.name || 'DOAJ Open Access')
        .trim()
        .slice(0, 70),
      license: 'DOAJ Open Access',
      category: 'DOAJ Journal',
      text: cleaned,
    });
  }

  return results;
}

/**
 * Deduplicate online candidates against existing articles and return the top `maxAdd`
 * personalized matches ranked by target error + low-sample keys.
 */
export function selectBestOnlineCandidates(
  candidates,
  existingArticles = [],
  targetKeys = [],
  { focusChar = null, maxAdd = 3 } = {}
) {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  const existingIds = new Set();
  const existingTitles = new Set();
  for (const item of Array.isArray(existingArticles) ? existingArticles : []) {
    if (item?.id) existingIds.add(String(item.id));
    if (item?.title) existingTitles.add(String(item.title).trim().toLowerCase());
  }

  const seenIds = new Set();
  const seenTitles = new Set();
  const fresh = [];
  for (const c of candidates) {
    if (!c || typeof c.text !== 'string') continue;
    const id = String(c.id || '');
    const titleKey = String(c.title || '').trim().toLowerCase();
    if (id && (existingIds.has(id) || seenIds.has(id))) continue;
    if (titleKey && (existingTitles.has(titleKey) || seenTitles.has(titleKey))) continue;
    if (id) seenIds.add(id);
    if (titleKey) seenTitles.add(titleKey);
    fresh.push(c);
  }

  if (fresh.length === 0) return [];
  const indexed = indexArticles(fresh);
  return recommendArticles(indexed, targetKeys, { focusChar, limit: maxAdd });
}

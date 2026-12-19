/**
 * Pure article text cleaner, character-frequency analyzer, and weak-key recommender.
 * Zero DOM dependencies so it runs directly in Node tests.
 */

const DISTINCTIVE_CHARS = new Set([
  'b', 'c', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm',
  'p', 'q', 'r', 's', 'u', 'v', 'w', 'x', 'y', 'z',
]);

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
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    // Keep only printable ASCII letters and punctuation (no numbers)
    .replace(/[^A-Za-z .,;:'"!?()-]/g, ' ')
    // Keep characters cleanly typeable on our trainer layout (letters, digits, space, , . ; /)
    .replace(/["'!?()-]/g, '')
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

/**
 * Rank and annotate articles for either a single `focusChar` (e.g. 'c'),
 * the user's `weakKeys`, or default order when no weak keys exist yet.
 */
export function recommendArticles(indexedArticles, weakKeys = [], { focusChar = null, limit = 30 } = {}) {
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
          matchScore: dens,
          matchedKeys: [{ char: cleanFocus, count, pct }],
          summary: `${cleanFocus.toUpperCase()}: ${count}x (${pct}%)`,
        };
      })
      .sort((a, b) => b.matchScore - a.matchScore || (b.stats.counts[cleanFocus] || 0) - (a.stats.counts[cleanFocus] || 0))
      .slice(0, limit);
  }

  const alphaWeak = Array.isArray(weakKeys)
    ? weakKeys.filter((w) => w && typeof w.char === 'string' && /^[a-z]$/.test(w.char))
    : [];

  if (alphaWeak.length > 0) {
    return indexedArticles
      .map((article) => {
        let matchScore = 0;
        const matchedKeys = [];
        for (const wk of alphaWeak) {
          const count = article.stats.counts[wk.char] || 0;
          const dens = article.stats.density[wk.char] || 0;
          const weight = Number(wk.score) || 1;
          matchScore += weight * dens;
          if (count > 0) {
            matchedKeys.push({
              char: wk.char,
              count,
              pct: +(dens * 100).toFixed(1),
            });
          }
        }
        matchedKeys.sort((a, b) => b.pct - a.pct || b.count - a.count);
        const top = matchedKeys.slice(0, 3);
        const summary = top.length
          ? top.map((m) => `${m.char.toUpperCase()}: ${m.count}x (${m.pct}%)`).join(', ')
          : 'No weak key matches';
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
      matchedKeys: article.stats.topFocusChars.slice(0, 3).map(({ char, count, pct }) => ({ char, count, pct })),
      summary: article.stats.topFocusChars
        .slice(0, 3)
        .map((m) => `${m.char.toUpperCase()}: ${m.count}x (${m.pct}%)`)
        .join(', '),
    }));
}

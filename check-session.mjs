// Local, read-only session review. No key sequences, prompts or user paths in output.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { compareTrials } from './camera-sync.js';
import { TimingAnalyzer } from './timing-analyzer.js';

export function readLogs(files) {
  const rows = [], seen = new Set();
  let malformed = 0, duplicate = 0;
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line.trim());
        if (!row?.kind) throw new TypeError();
        if (row.serverTs) {
          const signature = JSON.stringify(row);
          if (seen.has(signature)) { duplicate++; continue; }
          seen.add(signature);
        }
        rows.push(row);
      } catch { malformed++; }
    }
  }
  rows.sort((a,b) => String(a.serverTs || '').localeCompare(String(b.serverTs || '')));
  return { rows, malformed, duplicate };
}

export function review(rows) {
  const byMode = new Map(), flags = new Map();
  const timing = new TimingAnalyzer();
  let prevMode, clock = 0;
  for (const row of rows) {
    if (row.kind !== 'eval') continue;
    const mode = row.mode || 'unlabelled';
    if (!byMode.has(mode)) byMode.set(mode, {
      mode, presses: 0, off: 0, matched: 0, flagged: 0, unverified: 0,
      timingAlerts: 0, boundaries: 0, repeatedPauses: 0,
    });
    const group = byMode.get(mode);
    group.presses++;
    if (row.usedCamera === false || (row.usedCamera == null && row.reason === 'Camera off')) group.off++;
    else if (row.camStatus === 'correct') group.matched++;
    else if (row.camStatus === 'wrong') {
      group.flagged++;
      const label = mode + ' / ' + row.code + ' via ' + row.predictedFinger;
      flags.set(label, (flags.get(label) || 0) + 1);
    } else group.unverified++;
    if (row.timingStatus === 'suspicious') group.timingAlerts++;

    // Historical logs omit keyup, so replay only inter-key pauses, never overlaps.
    if (prevMode !== mode || !Number.isFinite(row.iki) || row.iki < 0) timing.reset();
    prevMode = mode;
    clock += Math.max(0, Number(row.iki) || 0);
    const timingResult = timing.recordKeyDown(row.code, clock, new Set(), row.chinese);
    timing.recordKeyUp(row.code, clock);
    if (timingResult?.boundary) group.boundaries++;
    if (timingResult?.kind === 'rhythm') group.repeatedPauses++;
  }
  return { groups: [...byMode.values()], flags: [...flags].sort((a,b) => b[1] - a[1]) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { rows, duplicate, malformed } = readLogs(process.argv.length > 2 ? process.argv.slice(2) : ['session-log.jsonl']);
  const { groups, flags } = review(rows);
  console.log('Evaluations', groups.reduce((sum, g) => sum + g.presses, 0),
    '· Chinese characters', rows.filter(r => r.kind === 'chinese-character').length,
    '· duplicates skipped', duplicate, '· unreadable rows', malformed);
  console.table(groups);
  console.log('Off is excluded from camera coverage. Flags are estimates. Replayed pauses exclude overlaps (no keyup timestamps).');
  console.table(Object.fromEntries(flags.slice(0, 12)));
  const trials = rows.filter(row => row.kind === 'trial');
  const start = trials.findLastIndex(row => row.trial === 1);
  const run = start < 0 ? [] : trials.slice(start);
  if (run.length === 12) {
    const { matches, unknown, suggestion } = compareTrials(run);
    console.table(run.map(({code, requested, seen, delay}) => ({code, requested, seen, delay})));
    console.log('Matched requested finger', matches, '/ 12. Unverified', unknown);
    console.log(suggestion == null ? 'No consistent delay change found.' : 'Try ' + suggestion + ' ms and repeat.');
  } else console.log('Complete a 12-tap check at one delay to compare both passes.');
}

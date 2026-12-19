import { readFileSync } from 'node:fs';

const rows = readFileSync(process.argv[2] || 'session-log.jsonl', 'utf8')
  .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
const practice = rows.filter(row => row.kind === 'eval');
const scored = practice.filter(row => row.predictedFinger);
console.log('Practice presses with camera predictions', scored.length, '/', practice.length);
const flags = new Map();
for (const row of scored.filter(row => row.camStatus === 'wrong')) {
  const label = row.code + ' via ' + row.predictedFinger;
  flags.set(label, (flags.get(label) || 0) + 1);
}
console.table(Object.fromEntries([...flags].sort((a,b) => b[1] - a[1]).slice(0, 8)));

const trials = rows.filter(row => row.kind === 'trial');
const start = trials.findLastIndex(row => row.trial === 1);
const run = start < 0 ? [] : trials.slice(start);
console.table(run.map(({code, requested, seen, delay}) => ({code, requested, seen, delay})));
if (run.length === 12 && run.every((row,i) => row.trial === i+1 && row.delay === run[0].delay)) {
  const count = (part, index) => part.filter(row =>
    (index === -1 ? row.seen : row.offsets[index]) === row.requested).length;
  const first = run.slice(0,6), last = run.slice(6);
  const current = run[0].delay;
  console.log('Matched requested finger', count(run,-1), '/ 12. Unverified', run.filter(r => !r.seen).length);
  // Choose using the first pass only. Require improvement on the repeat too.
  const candidates = run[0].offsets.map((_,i) => i);
  candidates.sort((a,b) => count(first,b) - count(first,a) ||
    Math.abs(a*20-current) - Math.abs(b*20-current));
  const best = candidates[0];
  if (count(first,best) > count(first,-1) && count(last,best) > count(last,-1)) {
    console.log('Try', best*20, 'ms and repeat. Second pass matches', count(last,-1), '→', count(last,best), 'of 6');
  } else console.log('No consistent reason to change delay across both passes.');
} else console.log('Complete a 12-tap check at a single delay to compare timing.');

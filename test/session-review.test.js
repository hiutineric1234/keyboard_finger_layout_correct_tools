import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readLogs, review } from '../check-session.mjs';

test('session review counts snapshots once, separates camera-off and tolerates partial writes', t => {
  const directory = mkdtempSync(join(tmpdir(), 'typing-session-'));
  t.after(() => rmSync(directory, { recursive:true, force:true }));
  const file = join(directory, 'history.jsonl');
  const line = JSON.stringify({serverTs:'2026-01-02T03:04:00Z',kind:'eval',code:'KeyV',reason:'Camera off'});
  writeFileSync(file, '\uFEFF' + line + '\r\n' + line + '\r\n{"incomplete":');
  const {rows, malformed, duplicate} = readLogs([file]);
  assert.equal(duplicate, 1);
  assert.equal(malformed, 1);
  const {groups} = review(rows);
  assert.equal(groups[0].mode,'unlabelled');
  assert.equal(groups[0].off,1);
  assert.equal(groups[0].unverified,0);
});

test('review keeps keydown boundaries and coverage distinct from finger matches', () => {
  const base = {kind:'eval',mode:'ime',code:'KeyU',iki:200};
  const {groups:[group],flags} = review([
    {...base,camStatus:'wrong',predictedFinger:'R-Middle',chinese:{runId:'r',index:0}},
    {...base,camStatus:'correct',chinese:{runId:'r',index:1}},
    {...base,code:'Space',camStatus:'unknown',usedCamera:true},
    {...base,code:'KeyB',camStatus:'unknown',usedCamera:false},
  ]);
  assert.equal(group.off,1);
  assert.equal(group.unverified,1);
  assert.equal(group.matched,1);
  assert.equal(group.flagged,1);
  assert.equal(group.boundaries,3);
  assert.deepEqual(flags,[['ime / KeyU via R-Middle',1]]);
});

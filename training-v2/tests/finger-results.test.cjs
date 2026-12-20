const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const summaryCode = html.slice(html.indexOf('function fingerSummary('), html.indexOf('function paintFingerBadge('));
const summary = vm.runInNewContext(summaryCode + ';fingerSummary');
test('character badges distinguish wrong fingers from missing camera evidence',()=>{
  assert.equal(summary([]).status,'unknown');
  assert.equal(summary([{camStatus:'correct'}]).status,'correct');
  assert.equal(summary([{camStatus:'correct'},{camStatus:'unknown'}]).status,'unknown');
  const bad={code:'KeyC',camStatus:'wrong',predictedFinger:'L-Index',expected:['L-Middle']};
  const s=summary([bad,bad,{camStatus:'unknown'}]);
  assert.equal(s.status,'wrong');
  assert.match(s.text,/C 用了左食指，應用左中指/);
  assert.equal((s.text.match(/C 用了/g)||[]).length,1);
  assert.match(s.text,/1 次未確認/);
});
test('late camera result updates only the matching character in the active round',()=>{
  const tiles=[{dataset:{fingerRun:'new',fingerIndex:'0'}},{dataset:{fingerRun:'new',fingerIndex:'1'}}];
  const drawn=[];
  const context={window:{},document:{querySelectorAll:()=>tiles},
    paintFingerBadge:(tile,run,idx)=>drawn.push(idx)};
  vm.createContext(context);
  const callback=html.slice(html.indexOf('window.recordCangjieFinger ='),html.indexOf('function start(){'));
  vm.runInContext("let fingerRunId='new',fingerResults=new Map();"+callback,context);
  context.window.recordCangjieFinger({chinese:{runId:'old',index:1},camStatus:'wrong'});
  assert.equal(drawn.length,0);
  context.window.recordCangjieFinger({chinese:{runId:'new',index:1},camStatus:'correct'});
  assert.deepEqual(drawn,[1]);
});

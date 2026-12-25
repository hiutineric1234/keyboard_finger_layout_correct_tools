const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const summaryCode = html.slice(html.indexOf('function fingerKey('), html.indexOf('function paintFingerBadge('));
const {fingerState,fingerSummary:summary,keyTrace,fingerReport} = vm.runInNewContext(summaryCode + ';({fingerState,fingerSummary,keyTrace,fingerReport})');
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
  const context={window:{},document:{querySelectorAll:()=>tiles},running:false,currentRunRecords:[{},{}],
    $:()=>({hidden:false}),editingResultChar:'',updateReportHint(){},
    paintFingerBadge:(tile,run,idx)=>drawn.push(idx)};
  vm.createContext(context);
  const callback=html.slice(html.indexOf('window.recordCangjieFinger ='),html.indexOf('function start(){'));
  vm.runInContext("let fingerRunId='new',fingerResults=new Map();"+callback,context);
  context.window.recordCangjieFinger({chinese:{runId:'old',index:1},camStatus:'wrong'});
  assert.equal(drawn.length,0);
  context.window.recordCangjieFinger({chinese:{runId:'new',index:1},camStatus:'correct'});
  assert.deepEqual(drawn,[1]);
});

test('queued keys remain with the skipped character and are not counted twice on delayed delivery',()=>{
  const context={window:{},running:true,skipPaused:false,chars:['通','通'],index:0};
  vm.createContext(context);
  const code=html.slice(html.indexOf('let fingerRunId ='),html.indexOf('function start(){'));
  vm.runInContext(code+";fingerRunId='new';",context);
  const {getCangjieFingerContext,queueCangjieFinger,recordCangjieFinger}=context.window;
  const first={seq:1,code:'KeyY',pressTs:10,chinese:getCangjieFingerContext()};
  const second={...first,seq:2,code:'KeyB',pressTs:2500};
  queueCangjieFinger(first);
  queueCangjieFinger(second);
  context.skipPaused=true;
  assert.equal(getCangjieFingerContext(),null);
  context.skipPaused=false;
  context.index++;
  queueCangjieFinger({seq:3,code:'KeyC',chinese:getCangjieFingerContext()});
  recordCangjieFinger({...second,camStatus:'wrong',predictedFinger:'R-Index',expected:['L-Index']});
  recordCangjieFinger({...first,camStatus:'correct'});
  recordCangjieFinger({...first,camStatus:'correct'});
  const results=vm.runInContext('fingerResults',context);
  assert.equal(keyTrace(results.get(0)).keys,'Y B');
  assert.equal(keyTrace(results.get(1)).keys,'C');
  const records=[{char:'通',skipped:true},{char:'通'}];
  const normal=fingerReport(records,results,false);
  assert.equal(normal.totals,'鏡頭指法：符合 1 鍵，疑似錯指 1 鍵，未確認 0 鍵，分析中 1 鍵');
  assert.match(normal.details[0],/1. 通：疑似錯指：B 用了右食指，應用左食指/);
  assert.doesNotMatch(normal.details.join(' '),/Y B/);
  const detailed=fingerReport(records,results,true);
  assert.match(detailed.details[0],/Y B；Y → B 相隔 2.5 秒/);
  assert.match(detailed.details[1],/2. 通：1 鍵分析中（C）/);
  recordCangjieFinger({seq:3,code:'KeyC',chinese:getCangjieFingerContext(),usedCamera:true,camStatus:'unknown'});
  const settled=fingerReport(records,results,true);
  assert.match(settled.details[1],/2. 通：1 次未確認（C）/);
  assert.doesNotMatch(settled.totals,/分析中/);
});

test('camera-off practice keeps physical keys without treating them as failed detections',()=>{
  const context={window:{},running:true};
  vm.createContext(context);
  const code=html.slice(html.indexOf('let fingerRunId ='),html.indexOf('function start(){'));
  vm.runInContext(code+";fingerRunId='test';",context);
  const {queueCangjieFinger,recordCangjieFinger}=context.window;
  const key={seq:1,code:'KeyC',pressTs:1,chinese:{runId:'test',index:0}};
  queueCangjieFinger({...key,usedCamera:false});
  const results=vm.runInContext('fingerResults',context);
  assert.equal(summary(results.get(0)).status,'off');
  recordCangjieFinger({...key,camStatus:'unknown'});
  assert.equal(results.get(0)[0].usedCamera,false);
  results.get(0).push({code:'KeyV',camStatus:'unknown',reason:'Camera off'});
  const report=fingerReport([{char:'錄'}],results,true);
  assert.equal(report.totals,'鏡頭未開，只記錄了 2 次按鍵。');
  assert.equal(report.details[0],'1. 錄：C V');
  assert.equal(summary(results.get(0)).label,'未開鏡');
  const mixed=[...results.get(0),{code:'KeyE',usedCamera:true,camStatus:'pending'},
    {code:'KeyN',usedCamera:true,camStatus:'unknown',reason:'Camera off'}];
  const s=summary(mixed);
  assert.equal(s.counts.off,2);
  assert.equal(s.counts.pending,1);
  assert.equal(s.counts.unknown,1);
  assert.match(s.label,/\? 1 · 分析中 · 未開鏡 2/);
  assert.equal(summary([mixed[2]]).status,'pending');
  assert.equal(fingerState({usedCamera:false,camStatus:'wrong'}),'off');
  assert.equal(fingerReport([{char:'錄'}],new Map([[0,mixed]]),false).totals,
    '鏡頭指法：符合 0 鍵，疑似錯指 0 鍵，未確認 1 鍵，分析中 1 鍵，未開鏡 2 鍵');
});

test('IME variants and multiple physical sequences are observations, not committed errors',()=>{
  const keys = s => [...s].map(ch => ({code:ch===' '?'Space':'Key'+ch,camStatus:'correct'}));
  assert.equal(keyTrace(keys('NHOKK ')).extra,'');
  assert.equal(keyTrace(keys('NHOKS  ')).extra,'');
  assert.equal(keyTrace(keys('NHOKKH ')).extra,'超過五碼');
  const records=[{char:'務',corrections:0}];
  const report=fingerReport(records,new Map([[0,keys('NHOKK NHOKS ')]]),true);
  assert.equal(report.details[0],'1. 務：按鍵 2 組；N H O K K ␣ N H O K S ␣');
  assert.equal(records[0].corrections,0);
  assert.equal(fingerReport(records,new Map(),true).totals,'');
});

test('weak-character drill orders skips, corrected commits, camera mistakes and then slow successes',()=>{
  const code=html.slice(html.indexOf('function getRoundWeakChars('),html.indexOf('function finish(now)'));
  const samples=new Map([[1,[{camStatus:'unknown'}]],[3,[{camStatus:'wrong'}]]]);
  const weak=vm.runInNewContext(code+';getRoundWeakChars',{fingerState,fingerRunId:'a',fingerResults:samples});
  const records=Array.from('甲乙丙丁戊己',(char,i)=>({char,seconds:[1,2,3,1,4,10][i],skipped:i===2,corrections:i===0?1:0,fingerRunId:'a'}));
  assert.equal(weak(records,4).join(''),'丙甲丁己');
});

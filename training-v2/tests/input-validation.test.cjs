const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
  if (match[1].trim()) new vm.Script(match[1]);
}
const validation = html.slice(html.indexOf('function resetInputValidation(){'), html.indexOf('function openResultNoteEditor('));
const events = html.slice(html.indexOf("$('entry').addEventListener('compositionstart'"), html.indexOf("$('entry').addEventListener('paste'"));

function setup(prompt) {
  const elements = new Map(), timers = new Map();
  let timerId = 0;
  const get = id => {
    if (!elements.has(id)) elements.set(id, {
      value:'', textContent:'', events:{}, disabled:false,
      classList:{add(){}, remove(){}}, focus(){},
      addEventListener(type, fn){ this.events[type] = fn; }
    });
    return elements.get(id);
  };
  const context = {
    $:get, prompt,
    performance:{now:()=>1000},
    setTimeout(fn){timers.set(++timerId, fn);return timerId;},
    clearTimeout(id){timers.delete(id);},
    setStatus(text){ get('status').textContent = text; },
    updateComboBadge(){}, triggerShake(){}, playCue(){}, show(){}, draw(){}, begin(){}
  };
  vm.createContext(context);
  vm.runInContext(`
    let chars=Array.from(prompt),index=0,records=[],running=true,preparing=false,
      composing=false,corrections=0,lastRejected='',combo=0,maxCombo=0,
      stuckShown=false,wordStarted=0,pendingValidation=null,
      pendingCompositionText=null,compositionCommitGuard=null;
    function finish(){running=false;}
    ${validation}
    ${events}
  `, context);
  const entry = get('entry');
  return {
    entry, get,
    read:expression=>vm.runInContext(expression, context),
    run:code=>vm.runInContext(code, context),
    emit(type, data={}){entry.events[type](data);},
    input(value, data={}){entry.value=value;entry.events.input({inputType:'insertText',isComposing:false,...data});},
    flush(){while(timers.size){const pending=[...timers.values()];timers.clear();pending.forEach(fn=>fn());}}
  };
}

function commit(t, text) {
  t.emit('compositionstart');
  t.input(text,{isComposing:true,inputType:'insertCompositionText'});
  t.emit('compositionend',{data:text});
  t.input(text,{data:text,inputType:'insertFromComposition'});
  t.flush();
}

// A matching pre-edit candidate is not a committed answer.
{
  const t=setup('請');
  t.emit('compositionstart');
  t.input('請',{isComposing:true,inputType:'insertCompositionText'});
  t.flush();
  assert.equal(t.read('index'),0);
  // User chooses a different, wrong character; stale DOM must not pass.
  t.emit('compositionend',{data:'情'});
  t.input('情',{data:'情',inputType:'insertFromComposition'});
  t.flush();
  assert.equal(t.read('index'),0);
  assert.equal(t.read('corrections'),1);
  t.input('情',{data:'情'});t.flush();
  assert.equal(t.read('corrections'),1,'duplicate wrong events count once');
  commit(t,'請');
  assert.equal(t.read('index'),1);
  assert.equal(t.read('records[0].corrections'),1);
}

// Regression: one composition must not complete both consecutive 請 characters.
{
  const t=setup('請請');
  t.emit('compositionstart');
  t.input('請',{isComposing:true,inputType:'insertCompositionText'});
  t.emit('compositionend',{data:'請'});
  assert.equal(t.read('index'),0,'compositionend does not advance synchronously');
  t.input('請',{data:'請',inputType:'insertText'});
  t.flush();
  assert.equal(t.read('index'),1);
  // Also cover a final input event arriving in a later task.
  t.input('請',{data:'請',inputType:'insertFromComposition'});t.flush();
  assert.equal(t.read('index'),1,'late duplicate cannot answer next identical target');
  assert.equal(t.entry.value,'');
  commit(t,'請');
  assert.equal(t.read('index'),2);
  assert.equal(t.read('records.length'),2);
}

// Cancelling a matching candidate is not a correct answer.
{
  const t=setup('請');
  t.emit('compositionstart');
  t.input('請',{isComposing:true,inputType:'insertCompositionText'});
  t.emit('compositionend',{data:''});
  t.input('請',{data:null,inputType:'deleteCompositionText'});t.flush();
  assert.equal(t.read('index'),0);
  assert.equal(t.read('corrections'),0);
  commit(t,'情');
  assert.equal(t.read('index'),0);
  assert.equal(t.read('corrections'),1);
}

// Raw codes are ignored, but committed wrong Han text is rejected.
{
  const t=setup('品品');
  for(const code of ['r','rr','rrr']){
    t.emit('keydown',{key:'r'});t.input(code);t.flush();
  }
  assert.equal(t.read('index'),0);
  assert.equal(t.read('corrections'),0);
  t.emit('keydown',{key:' '});t.input('品');t.flush();
  assert.equal(t.read('index'),1);
  t.emit('keydown',{key:'r'});t.input('rrr');t.flush();
  t.emit('keydown',{key:' '});t.input('品');t.flush();
  assert.equal(t.read('index'),2,'separate new edits can enter repeated characters');
}

// Skip or end-of-round must invalidate pending input callbacks.
{
  const t=setup('請請');
  t.emit('compositionstart');t.entry.value='請';
  t.emit('compositionend',{data:'請'});
  t.run('advance(true)');t.flush();
  t.input('請',{data:'請',inputType:'insertFromComposition'});t.flush();
  assert.equal(t.read('index'),1);
  assert.equal(t.read('records[0].skipped'),true);
  commit(t,'請');assert.equal(t.read('index'),2);
}
{
  const t=setup('請');
  t.input('請');t.run('running=false;resetInputValidation()');t.flush();
  assert.equal(t.read('index'),0);
}

console.log('PASS: final-word equality, preview/cancel rejection, wrong-word counting, IME duplicate coalescing, repeated targets, raw codes, skip/cancel invalidation; full-script syntax.');

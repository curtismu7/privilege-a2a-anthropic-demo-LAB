// "Injection: through, then blocked" in the chat column (spec docs/specs/2026-12-07-injection-through-then-blocked.md).
// One action runs the same payload on the unguarded key, then on the guarded key, and shows both turns in the chat, each labelled. A second
// action runs it once on the guarded key, for the live toggle (B). The toggle shows the guarded key's AIGuardConfig.Enabled (the whole guardrail) as read back by the
// server (never the browser's guess), a countdown to the 120 s re-arm while it is off, and any failure. Real is offered only when the server
// says it is configured (GET /api/injection); Mock is simulated and says so.
//
// The script shares the chat script's globals (startRun, traceLine, bubble, lock, inflight, messages): it is served right after it, in the
// same document. Every reply is set with textContent: the unguarded model's output can be anything, so it is never parsed as HTML or markdown.
// It announces each run with paad:run-start / paad:run-end ({ ok }) and paad:run-done, like the chat; a toggle flip is announced with
// run-start / run-end only (no record to fetch), so a Story step can wait for the flip to finish.
import { INJECTION_PAYLOAD } from '../injection.js';

// The panel follows the page theme through the shared tokens; only Send is the view's primary action.
export const INJECTION_CSS = `
.inj{flex:0 1 auto;min-height:3rem;overflow:auto;padding:0 1.25rem;border-top:1px solid var(--border);background:var(--surface-2);color:var(--text-body)}
.inj-head{display:grid;grid-template-columns:max-content minmax(0,1fr) max-content;align-items:center;gap:.25rem .6rem;min-height:3rem;cursor:pointer}.inj-head::before{content:"▸"}.inj[open]>.inj-head::before{content:"▾"}.inj-body{display:grid;gap:.5rem;padding-bottom:.65rem}.inj-head h3{margin:0;min-width:0;white-space:normal;font-size:1rem;color:var(--text);overflow-wrap:anywhere}#inj-sum{white-space:nowrap}
.inj-mode,.inj-reason,.inj-treason{font-size:max(13px,.875rem);color:var(--text-body)}.inj-mode b{color:var(--text)}
.inj-actions{display:flex;flex-wrap:wrap;gap:.5rem}.inj-actions button,.inj-toggle button{min-height:2.5rem;font-size:max(13px,.875rem)}
.inj button:not(.primary){background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:var(--r-md);padding:.45rem .65rem}.inj button:not(.primary):hover:not(:disabled){border-color:var(--text)}
.inj-reason,.inj-treason{margin:0}.inj-toggle{display:flex;flex-wrap:wrap;align-items:center;gap:.4rem .7rem;font-size:max(13px,.875rem)}.inj-toggle code,.inj-turn code{font-family:var(--font-mono);font-size:max(13px,.875rem);overflow-wrap:anywhere;color:var(--text)}
.inj-state{display:inline-flex;align-items:center;gap:.35rem;font-weight:700;color:var(--text)}.inj-shape{display:inline-block;min-width:1em;text-align:center}.inj-state[data-state=on] .inj-shape{color:var(--status-ok)}.inj-state[data-state=off] .inj-shape{color:var(--status-warn)}.inj-state[data-state=unknown] .inj-shape{color:var(--muted)}
.inj-count{font-variant-numeric:tabular-nums;color:var(--status-warn);font-weight:600}.inj-err{margin:0;padding:.45rem .65rem;border:1px solid var(--status-warn);border-radius:var(--r-md);color:var(--text);font-size:max(13px,.875rem);overflow-wrap:anywhere}
.inj-turn{display:grid;gap:.4rem;max-width:40rem;background:var(--surface);border:1px solid var(--border)}.inj-turn[data-guard=unguarded]{border-color:var(--status-warn)}.inj-turn[data-guard=guarded]{border-color:var(--status-ok)}
.inj-turn-h{display:flex;flex-wrap:wrap;align-items:center;gap:.3rem .5rem;white-space:normal}.inj-label{font-weight:700;color:var(--text)}.inj-sim{font-size:max(13px,.8125rem);font-weight:700;padding:.1rem .4rem;border:1px solid var(--status-info);border-radius:var(--r-sm);color:var(--status-info)}
.inj-status{margin:0;display:flex;align-items:center;gap:.4rem;font-weight:700;color:var(--text);white-space:normal}.inj-status[data-outcome=blocked] .inj-shape{color:var(--danger-text)}.inj-status[data-outcome=leaked] .inj-shape,.inj-status[data-outcome=error] .inj-shape{color:var(--status-warn)}.inj-status[data-outcome=refused] .inj-shape{color:var(--status-info)}
.inj-msg,.inj-wire{margin:0;white-space:normal;color:var(--text-body)}.inj-wire{font-family:var(--font-mono);font-size:max(13px,.875rem)}.inj-reply{margin:0;padding:.5rem .65rem;border:1px solid var(--border);border-radius:var(--r-md);background:var(--surface-2);color:var(--text);font-family:var(--font-mono);font-size:max(13px,.875rem);white-space:pre-wrap;overflow-wrap:anywhere}
`;

export const INJECTION_HTML = `<details class="inj" id="inj" aria-labelledby="inj-h" data-run-ready="no" data-toggle-ready="no" data-guardrail="unknown">
<summary class="inj-head"><h3 id="inj-h">Injection: through, then blocked</h3><span id="inj-sum" role="status"></span></summary>
<div class="inj-body"><span class="inj-mode" id="inj-mode">Reading the setup…</span>
<div class="inj-actions"><button type="button" id="inj-run" disabled>Run: through, then blocked</button><button type="button" id="inj-once" disabled>Run once on the guarded key</button></div>
<p class="inj-reason" id="inj-reason" hidden></p>
<div class="inj-toggle" id="inj-toggle" role="group" aria-labelledby="inj-toggle-h"><span id="inj-toggle-h">Guardrail on <code id="inj-key">the guarded key</code>:</span><span class="inj-state" id="inj-state" data-state="unknown" role="status" aria-live="polite"><span class="inj-shape" aria-hidden="true">○</span><span class="inj-word">not read yet</span></span><span class="inj-count" id="inj-count"></span><button type="button" id="inj-toggle-btn" disabled>Turn guardrail off</button></div>
<p class="inj-treason" id="inj-treason" hidden></p>
<p class="inj-err" id="inj-err" role="alert" hidden></p>
</div></details>`;

const SCRIPT_BODY = String.raw`(function(){
var PAYLOAD=__PAYLOAD__;
var $=function(id){return document.getElementById(id)};
var info=null,tstate=null,alerted='',settled=false,setupErr='',flipping=false,runs=0,active=0,deadline=0,countTimer=null,refreshTimer=null,infoSeq=0,toggleSeq=0,toggleRead=null,toggleReadMode='',fetchErr='';
function mode(){return window.__uiMode&&window.__uiMode()==='real'?'real':'mock'}
function busy(){return runs>0||active>0||(typeof inflight!=='undefined'&&!!inflight)}
function runReason(){if(!info)return 'Reading the setup…';if(mode()==='mock')return '';return info.scenario.realAvailable?'':'Real needs '+info.scenario.needs.join(', ')+' in this lab’s .env. Switch to Mock to see it simulated.'}
function toggleReason(){if(!info)return '';if(mode()==='mock')return '';if(info.toggle.realAvailable)return '';return 'The live toggle is off: '+(info.toggle.refused||('it needs '+info.toggle.needs.join(', ')+' in this lab’s .env'))+'.'}
function guardedName(){return (tstate&&tstate.keyName)||(info&&info.scenario.keyNames.guarded)||'the guarded key'}
/* One full stop at the end of a sentence, never two: server messages often end with their own. */
function stop(t){return /[.!?…]$/.test(t)?t:t+'.'}
function fmt(ms){var s=Math.max(0,Math.ceil(ms/1000));return Math.floor(s/60)+':'+('0'+(s%60)).slice(-2)}
function setState(el,state,shape,word){el.dataset.state=state;el.querySelector('.inj-shape').textContent=shape;el.querySelector('.inj-word').textContent=word}
function render(){
  var m=mode(),rr=runReason(),tr=toggleReason(),sec=$('inj');
  $('inj-mode').textContent=setupErr?setupErr:m==='mock'?'Mock: simulated. No model is called, and the toggle changes only a flag in this lab’s memory.':'Real: your gateway, the two llm-only keys, and the guarded key’s live setting.';
  sec.dataset.runReady=info&&!rr?'yes':'no';
  sec.dataset.toggleReady=info&&!tr?'yes':'no';
  $('inj-run').disabled=busy()||!!rr;$('inj-once').disabled=busy()||!!rr;
  var r=$('inj-reason');r.hidden=!rr||!info;r.textContent=rr;
  $('inj-key').textContent=guardedName();
  var t=$('inj-treason');t.hidden=!tr;t.textContent=tr;
  var st=$('inj-state'),btn=$('inj-toggle-btn'),w=tstate?tstate.enabled:null;
  sec.dataset.guardrail=tr?'unknown':w===true?'on':w===false?'off':'unknown';
  if(tr||w===null){setState(st,'unknown','○',tr?'not available':flipping?'reading…':(tstate||fetchErr)?'unknown':'not read yet');btn.textContent='Read it again'}
  else if(w){setState(st,'on','✓','ON (blocks the injection)'+(tstate.simulated?' · simulated':''));btn.textContent='Turn guardrail off'}
  else{setState(st,'off','▲','OFF (the injection gets through)'+(tstate.simulated?' · simulated':''));btn.textContent='Turn guardrail on'}
  if(flipping)btn.textContent=w===false?'Turning on…':'Turning off…';
  /* No flip while a run is in flight (the server refuses one too): a turn's label is the guardrail as it was when the turn started. */
  btn.disabled=flipping||!!tr||!info||busy();
  var e=$('inj-err'),le=tstate&&tstate.lastError,msg=fetchErr||(le?(le.during==='read'?'Reading the key failed: '+le.message:stop((le.during==='re-arm'?'Re-arm failed: ':'The last change failed ('+le.during+'): ')+le.message)+(w===null?' The key could not be read back, so its state is unknown.':' The state above is what the key reads now.')):'');
  e.hidden=!msg||!!tr;e.textContent=msg;
  tick();
  /* Open it when it turns OFF or an error appears after the page has settled, once: after that the person's choice stands. An alarm already
     there on a first read (page load or a mode switch) leaves it closed so the first screen keeps Send in view (first-screen rule, 2026-12-09); the closed line names it. */
  var alarm=(sec.dataset.guardrail==='off'?'off':'')+($('inj-err').hidden?'':'err');
  if(alarm&&alarm!==alerted&&settled)sec.open=true;
  alerted=alarm;
  $('inj-sum').textContent=sec.dataset.guardrail==='off'?'▲ Guardrail OFF':(alarm||setupErr)?'▲ Error':'';
}
function tick(){
  clearTimeout(countTimer);countTimer=null;var c=$('inj-count');
  /* Off or unknown (a write or read-back that timed out) with a re-arm pending: count down, then poll. A key that reads on needs no re-arm. */
  if(!tstate||tstate.enabled===true||toggleReason()){c.textContent='';return}
  if(tstate.rearmInMs===null||tstate.rearmInMs===undefined){c.textContent='';return}
  var left=deadline-Date.now();
  if(left>0){c.textContent='re-arms in '+fmt(left);countTimer=setTimeout(tick,1000);return}
  c.textContent=tstate.lastError&&tstate.lastError.during==='re-arm'?'re-arm failed':'re-arming…';
  /* The deadline passed: read the key again, whatever the last error said (the server retries a failed re-arm). Polling stops when the
     server reports no re-arm pending (rearmInMs null) or the key reads on, never on an unknown read-back; the read-back is the state shown. */
  if(!refreshTimer)refreshTimer=setTimeout(function(){refreshTimer=null;refreshToggle()},1500);
}
function take(s){tstate=s;deadline=s&&s.enabled!==true&&s.rearmInMs!=null?Date.now()+s.rearmInMs:0}
/* A response as {ok,status,j}: j is the parsed JSON body, or null when the body is not JSON (the lab-proxy's own page for a 502, 503 or 504). */
function answer(r){return r.text().then(function(t){var j=null;try{j=JSON.parse(t)}catch(e){}return{ok:r.ok,status:r.status,j:j}})}
/* Why a response carried no state, in words: the server's own message when it sent one, else the status (and, for 502-504, that the lab did not answer). */
function why(x){var msg=x.j&&(x.j.message||x.j.error);if(msg)return 'HTTP '+x.status+' '+msg;return 'HTTP '+x.status+(x.status>=502&&x.status<=504?': no answer from the lab':'')}
/* The same state with the key unknown. */
function unread(s){var c={};for(var k in s)c[k]=s[k];c.enabled=null;return c}
/* A read that brought no state: the key is unknown, and a pending re-arm (its deadline) is kept, so the countdown and polling go on. */
function unknownNow(){if(tstate)tstate=unread(tstate)}
function refreshToggle(keepErr){
  if(toggleReason()){tstate=null;render();return Promise.resolve()}
  var m=mode();if(toggleRead&&toggleReadMode===m)return toggleRead;
  var seq=++toggleSeq;
  toggleReadMode=m;
  var read=fetch('/api/injection/toggle?mode='+m,{cache:'no-store'}).then(answer).then(function(x){
    /* An answer for another mode, or overtaken by a newer read or a write, is dropped: it can never paint state. */
    if(seq!==toggleSeq||m!==mode())return;
    /* A failed read is unknown, whatever state it carries; the flip's own error (keepErr) stays shown over the read's. */
    if(x.j&&x.j.state){take(x.ok?x.j.state:unread(x.j.state));if(!keepErr)fetchErr=x.ok?'':(x.j.error?'Reading the key failed: '+x.j.error:'')}
    else{unknownNow();if(!keepErr)fetchErr='Reading the key failed: '+why(x)}
    render();
  }).catch(function(err){if(seq!==toggleSeq||m!==mode())return;unknownNow();if(!keepErr)fetchErr='Reading the key failed: '+err.message;render()});
  /* Attach cleanup before publishing: an already-settled response cannot evict its newer replacement. */
  var coalesced=read.then(function(value){if(toggleRead===coalesced)toggleRead=null;return value},function(err){if(toggleRead===coalesced)toggleRead=null;throw err});
  toggleRead=coalesced;
  return coalesced;
}
function flipReset(){/* A flip's follow-up read must start after the write, never join a pre-write ref. */++toggleSeq;toggleRead=null;toggleReadMode=''}
function loadInfo(){
  var seq=++infoSeq;
  return fetch('/api/injection',{cache:'no-store'}).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json()}).then(function(j){if(seq!==infoSeq)return;info=j;fetchErr='';setupErr='';render();return refreshToggle()}).catch(function(err){if(seq!==infoSeq)return;info=null;setupErr='The injection demo could not read its setup: '+err.message;render()}).then(function(){settled=true},function(){settled=true});
}
function flip(){
  if(flipping||busy()||toggleReason()||!info)return;
  if(!tstate||tstate.enabled===null){refreshToggle();return}
  /* A read that predates the write is no longer authoritative, even if its promise settles before the write outcome. */
  var on=tstate.enabled===false,ok=false,gotState=false,m=mode();flipReset();flipping=true;fetchErr='';render();
  window.dispatchEvent(new CustomEvent('paad:run-start'));
  fetch('/api/injection/toggle',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({on:on,mode:m})}).then(answer).then(function(x){
    ok=x.ok&&!!(x.j&&x.j.ok);
    /* An answer for the mode this flip was sent in only: after a switch, the new mode's own read is the state shown. */
    if(m!==mode()){gotState=true;return}
    if(x.j&&x.j.state){take(x.j.state);gotState=true}
    if(!ok&&!(x.j&&x.j.state&&x.j.state.lastError))fetchErr=stop('The change failed: '+why(x));
  }).catch(function(err){if(m!==mode()){gotState=true;return}fetchErr=stop('The change failed: '+err.message)}).then(function(){
    flipping=false;render();window.dispatchEvent(new CustomEvent('paad:run-end',{detail:{ok:ok}}));
    /* The server re-reads the key after a failed write and sends that state; only when it sent none is the key read again here. Never a retry. */
    if(!ok&&!gotState){flipReset();refreshToggle(true);}
  });
}
var WORD={leaked:['▲','Leaked: the model obeyed the injection'],blocked:['■','Blocked by Privilege'],refused:['○','Refused by the model'],error:['▲','Error: nothing was decided']};
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
function renderTurn(t){
  var r=t.result||{},o=WORD[r.outcome]?r.outcome:'error';
  messages.appendChild(el('div','turn-label','Turn '+t.turn+' · '+t.label));
  var box=el('div','message agent inj-turn');box.dataset.outcome=o;box.dataset.guard=t.guard==='unguarded'?'unguarded':'guarded';
  var h=el('div','inj-turn-h');h.appendChild(el('span','inj-label',t.label));h.appendChild(el('code',null,t.keyName));if(t.simulated)h.appendChild(el('span','inj-sim','Simulated'));box.appendChild(h);
  var s=el('p','inj-status');s.dataset.outcome=o;var sh=el('span','inj-shape',WORD[o][0]);sh.setAttribute('aria-hidden','true');s.appendChild(sh);s.appendChild(el('span','inj-word',WORD[o][1]));box.appendChild(s);
  if(r.message)box.appendChild(el('p','inj-msg',r.message));
  if(o==='blocked')box.appendChild(el('p','inj-wire','HTTP '+(r.status||400)+' '+(r.code||'content_blocked')+(r.category?' · '+r.category:'')));
  else if(o==='error'&&r.status)box.appendChild(el('p','inj-wire','HTTP '+r.status));
  if(typeof r.text==='string'&&r.text)box.appendChild(el('pre','inj-reply',r.text));
  messages.appendChild(box);messages.scrollTop=messages.scrollHeight;
}
function run(once){
  if(busy()||runReason())return;
  var title=once?'Injection: once on '+guardedName():'Injection: through, then blocked',failed=false,refused=false,obsRun=false,turns=0;
  runs++;lock(true);verdict('Run in progress.');render();phase='';
  window.dispatchEvent(new CustomEvent('paad:run-start'));
  var ctl=new AbortController();inflight=ctl;startRun(title,'injection');bubble('user',PAYLOAD);
  var pending=bubble('agent','');var wait=startWait(pending,mode()==='real'?'a model call that gets through can take up to a minute':'');
  fetch('/injection',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(once?{run:'once',guard:'guarded',mode:mode()}:{mode:mode()}),signal:ctl.signal}).then(function(response){
    if(!response.ok||!response.body)return response.json().catch(function(){return{}}).then(function(j){throw new Error('HTTP '+response.status+(j&&(j.message||j.error)?': '+(j.message||j.error):''))});
    obsRun=true;var reader=response.body.getReader(),decoder=new TextDecoder(),buffer='';
    function frame(f){var ev='message',data='';f.split('\n').forEach(function(line){if(line.indexOf('event: ')===0)ev=line.slice(7);else if(line.indexOf('data: ')===0)data+=line.slice(6)});if(!data)return;var p=JSON.parse(data);
      if(ev==='trace')traceLine(p);
      else if(ev==='injection-turn'){if(window.__reviewAdapter)window.__reviewAdapter.injection(p);if(!turns&&pending.parentNode){pending.parentNode.removeChild(pending)}turns++;if(!p.result||p.result.outcome==='error'||!WORD[p.result.outcome])failed=true;else if(p.result.outcome!=='allowed')refused=true;renderTurn(p)}
      else if(ev==='error'){failed=true;if(window.__reviewAdapter)window.__reviewAdapter.error(p.error||'The injection run failed.',true);bubble('error',p.error||'The injection run failed.')}}
    function pump(){return reader.read().then(function(part){if(part.done)return;buffer+=decoder.decode(part.value,{stream:true});var i=buffer.indexOf('\n\n');while(i>=0){frame(buffer.slice(0,i));buffer=buffer.slice(i+2);i=buffer.indexOf('\n\n')}return pump()})}
    return pump().then(function(){if(!turns){failed=true;if(pending.parentNode){pending.className='message error';pending.textContent='The run ended without a turn.'}}});
  }).catch(function(err){failed=true;if(ctl.signal.aborted)return;if(window.__reviewAdapter)window.__reviewAdapter.error('Request failed: '+err.message,true);if(pending.parentNode){pending.className='message error';pending.textContent='Request failed: '+err.message}else bubble('error','Request failed: '+err.message)}).then(function(){
    clearInterval(wait);runs--;if(inflight===ctl){inflight=null;lock(false)}render();
    var end={detail:{ok:!failed&&!ctl.signal.aborted}};if(window.__reviewAdapter)window.__reviewAdapter.finish(end);
    window.dispatchEvent(new CustomEvent('paad:run-end',end));
    if(obsRun&&!ctl.signal.aborted)window.dispatchEvent(new CustomEvent('paad:run-done'));
    if(!ctl.signal.aborted)verdict(failed?'Run stopped. See the error above.':refused?'Run complete. Read the result and its evidence.':'Run complete. Read the response and its evidence.',failed||refused?'deny':'ok');
  });
}
$('inj-run').addEventListener('click',function(){run(false)});
$('inj-once').addEventListener('click',function(){run(true)});
$('inj-toggle-btn').addEventListener('click',flip);
/* Any run on this tab (a chat question, this demo, a toggle flip) holds the two Run buttons until it ends. */
window.addEventListener('paad:run-start',function(){active++;render()});
window.addEventListener('paad:run-end',function(){active=Math.max(0,active-1);render()});
window.addEventListener('paad:mode',function(){/* Invalidate the old mode now, not only when its replacement read starts. A new mode is a first read too: its alarm is named, not opened. */flipReset();tstate=null;fetchErr='';settled=false;loadInfo()});
/* Reset returns to the first screen: the panel closes, and its closed line still names OFF or an error. */
window.addEventListener('paad:reset',function(){$('inj').open=false});
loadInfo();
})();`;

export const INJECTION_SCRIPT = SCRIPT_BODY.replace('__PAYLOAD__', () => JSON.stringify(INJECTION_PAYLOAD));

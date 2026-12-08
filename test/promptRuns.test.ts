import assert from 'node:assert/strict';
import { test } from 'node:test';

import { renderPage } from '../src/main-agent/ui.js';
import { AWS_TAB_SCRIPT } from '../src/main-agent/awsTab.js';

const page = renderPage();

test('Reset is the shared top menu button: the form has only Send, and the page script runs resetAll on the paad:reset event', () => {
  assert.match(page, /<button id="send" class="btn primary" type="submit">Send<\/button><\/form>/);
  assert.ok(!page.includes('id="reset"'), 'one Reset, in the top menu (web/src/Shell.jsx sends paad:reset)');
  assert.ok(page.includes("window.addEventListener('paad:reset',resetAll)"));
});

test('Reset stops a run in flight and clears the conversation, trace, handoff panel and session', () => {
  const reset = page.slice(page.indexOf('function resetAll(){'), page.indexOf('function lock(on)'));
  for (const part of ['inflight.abort()', "messages.textContent=''", "trace.textContent=''", 'runs=0', 'runBody=null', 'hops=[]', 'models={}', "sessionId=''", "input.value=''", 'lock(false)', 'renderWho()']) {
    assert.ok(reset.includes(part), part);
  }
});

test('each prompt gets a numbered divider on the left and a numbered trace card on the right', () => {
  const start = page.slice(page.indexOf('function startRun(text){'), page.indexOf('function resetAll(){'));
  assert.ok(start.includes("lab.className='turn-label'") && start.includes("lab.textContent='Prompt '+runs"));
  assert.ok(start.includes("sec.className='run'") && start.includes("n.textContent='Prompt '+runs") && start.includes('q.textContent=text'));
  assert.ok(start.includes('trace.appendChild(sec)'));
  assert.ok(page.includes('(runBody||trace).appendChild(el)'), 'trace lines go into the current prompt card');
  assert.ok(!page.includes('trace-separator'), 'the bare rule between runs is gone');
  const submit = page.slice(page.indexOf('async function submit(text,endpoint){'));
  assert.ok(submit.indexOf('startRun(text)') < submit.indexOf("bubble('user',text)"), 'the divider comes before the prompt bubble');
  assert.match(page, /\.run-h\{display:flex;/, 'the prompt header remains above its evidence without capping the trace');
});

test('while a run is in flight no second request starts: submit, the form, the Try one chips and the All prompts cards all refuse', () => {
  assert.ok(page.includes("async function submit(text,endpoint){if(inflight||!text.trim())return;lock(true);verdict('Run in progress.');"));
  assert.ok(page.includes("if(inflight)return;const text=input.value.trim();"), 'Enter does not clear the typed text while busy');
  assert.ok(page.includes("function lock(on){send.disabled=on;document.querySelectorAll('.prompts button,.try-one button').forEach(function(b){b.disabled=on})}"));
  assert.ok(page.includes('signal:ctl.signal'), 'the request can be aborted');
  assert.ok(page.includes('if(ctl.signal.aborted)return;'), 'an aborted run does not report an error');
  assert.ok(page.includes('if(inflight===ctl){inflight=null;lock(false);if(!ctl.signal.aborted)input.focus()}'), 'a stale run cannot unlock a newer one; an aborted run cannot steal focus back from Start over');
});

test('the AWS tab also refuses a second request while one is running', () => {
  assert.ok(AWS_TAB_SCRIPT.includes('if(!text||send.disabled||inflight)return;'));
  assert.ok(AWS_TAB_SCRIPT.includes("function busy(on){send.disabled=on;document.querySelectorAll('.aws__prompts button')"));
  assert.ok(AWS_TAB_SCRIPT.includes('e.preventDefault();if(send.disabled||inflight||!input.value.trim())return;'));
  assert.doesNotThrow(() => new Function(AWS_TAB_SCRIPT));
});

test('every inline script in the page still compiles', () => {
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1] ?? '');
  for (const source of scripts) assert.doesNotThrow(() => new Function(source));
});

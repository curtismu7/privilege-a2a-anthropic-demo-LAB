import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { INJECTION_SCRIPT } from '../src/main-agent/injectionUi.js';
import { renderPage } from '../src/main-agent/ui.js';

// Rendered client with only deterministic Responses: no provider or tenant.
async function load(fetchImpl: (url: string, init?: RequestInit) => Promise<unknown>) {
  const dom = new JSDOM(renderPage(), { url: 'http://127.0.0.1/', runScripts: 'outside-only' });
  Object.assign(dom.window, { fetch: fetchImpl, AbortController, TextDecoder });
  dom.window.matchMedia = () => ({ matches: false });
  dom.window.eval(`var runs=0,active=0,inflight=null,phase='';
    var messages=document.getElementById('messages');
    function lock(){} function startRun(){} function traceLine(){}
    function verdict(text,tone){const v=document.getElementById('run-verdict');v.textContent=text;v.dataset.tone=tone||'info'}
    function startWait(){return setInterval(()=>{},1000)}
    function bubble(cls,text){const e=document.createElement('div');e.className='message '+cls;e.textContent=text;messages.appendChild(e);return e}
    ${INJECTION_SCRIPT}`);
  await new Promise(resolve => setTimeout(resolve, 25));
  return dom;
}
const config = (url: string) => new Response(JSON.stringify(url.includes('/toggle') ? {
  state: { enabled: true, rearmInMs: null, simulated: true },
} : {
  scenario: { realAvailable: true, needs: [], keyNames: { guarded: 'guarded-key' } },
  toggle: { realAvailable: true, needs: [] },
}), { status: 200 });
const wait = () => new Promise(resolve => setTimeout(resolve, 25));

test('an injection SSE error is a failed run, not stale success', async () => {
  const dom = await load(async url => url === '/injection'
    ? new Response('event: error\ndata: {"error":"stub injection failed"}\n\n', { status: 200 }) : config(url));
  dom.window.eval("verdict('Run complete. Read the response and its evidence.','ok')");
  const events: string[] = [];
  for (const name of ['paad:run-start', 'paad:run-end', 'paad:run-done']) dom.window.addEventListener(name, () => events.push(name));
  (dom.window.document.querySelector('#inj-run') as HTMLButtonElement).click();
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run in progress.');
  await wait();
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run stopped. See the error above.');
  assert.equal((dom.window.document.querySelector('#run-verdict') as HTMLElement).dataset.tone, 'deny');
  assert.deepEqual(events, ['paad:run-start', 'paad:run-end', 'paad:run-done']);
  dom.window.close();
});

test('Reset aborting an injection leaves the Ready verdict', async () => {
  const dom = await load(async (url, init) => url === '/injection' ? new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new dom.window.DOMException('Aborted', 'AbortError')));
  }) : config(url));
  dom.window.eval("verdict('Run complete. Read the response and its evidence.','ok')");
  (dom.window.document.querySelector('#inj-once') as HTMLButtonElement).click();
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run in progress.');
  dom.window.eval("if(inflight){inflight.abort();inflight=null}verdict('Ready for a question.')");
  await wait();
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Ready for a question.');
  dom.window.close();
});

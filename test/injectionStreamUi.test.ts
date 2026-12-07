import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { INJECTION_SCRIPT } from '../src/main-agent/injectionUi.js';
import { renderPage } from '../src/main-agent/ui.js';

// The page's actual Reset handler owns aborting and the Ready verdict.
const resetSource = (): string => {
  const page = renderPage();
  const from = page.indexOf('function resetAll(){');
  return page.slice(from, page.indexOf('/* Mock:', from));
};

// Rendered client with only deterministic Responses: no provider or tenant.
async function load(fetchImpl: (url: string, init?: RequestInit) => Promise<unknown>) {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const dom = new JSDOM(renderPage(), { url: 'http://127.0.0.1/', runScripts: 'outside-only' });
  Object.assign(dom.window, { fetch: (url: string, init?: RequestInit) => { requests.push({ url, init }); return fetchImpl(url, init); }, AbortController, TextDecoder });
  dom.window.matchMedia = () => ({ matches: false });
  dom.window.eval(`var runs=0,active=0,inflight=null,phase='';
    var messages=document.getElementById('messages');
    function lock(){} function startRun(){} function traceLine(){}
    function verdict(text,tone){const v=document.getElementById('run-verdict');v.textContent=text;v.dataset.tone=tone||'info'}
    function startWait(){return setInterval(()=>{},1000)}
    function bubble(cls,text){const e=document.createElement('div');e.className='message '+cls;e.textContent=text;messages.appendChild(e);return e}
    var greeting='Hello',hops=[],models={},runReel=null,input=document.getElementById('input'),sessionId='';
    function greet(){} function renderWho(){}
    ${resetSource()}
    ${INJECTION_SCRIPT}
    window.addEventListener('paad:reset',resetAll);`);
  await new Promise(resolve => setTimeout(resolve, 25));
  return { dom, requests };
}
const config = (url: string) => new Response(JSON.stringify(url.includes('/toggle') ? {
  state: { enabled: true, rearmInMs: null, simulated: true },
} : {
  scenario: { realAvailable: true, needs: [], keyNames: { guarded: 'guarded-key' } },
  toggle: { realAvailable: true, needs: [] },
}), { status: 200 });
const wait = () => new Promise(resolve => setTimeout(resolve, 25));

test('an injection SSE error is a failed run, not stale success', async () => {
  const { dom } = await load(async url => url === '/injection'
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

test('an injection error turn and a turn-less stream are failures, not green completions', async () => {
  for (const body of [
    'event: injection-turn\ndata: {"turn":1,"label":"Guardrail ON","keyName":"guarded-key","result":{"outcome":"error"}}\n\nevent: done\ndata: {}\n\n',
    '',
  ]) {
    const { dom } = await load(async url => url === '/injection' ? new Response(body, { status: 200 }) : config(url));
    let ended: boolean | undefined;
    dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
    (dom.window.document.querySelector('#inj-run') as HTMLButtonElement).click();
    await wait();
    const verdict = dom.window.document.querySelector('#run-verdict') as HTMLElement;
    assert.equal(verdict.textContent, 'Run stopped. See the error above.');
    assert.equal(verdict.dataset.tone, 'deny');
    assert.equal(ended, false);
    dom.window.close();
  }
});

test('blocked, leaked and model-refused outcomes stay completed runs', async () => {
  for (const outcome of ['blocked', 'leaked', 'refused']) {
    const turn = JSON.stringify({ turn: 1, label: 'Guardrail ON', keyName: 'guarded-key', result: { outcome } });
    const { dom } = await load(async url => url === '/injection'
      ? new Response(`event: injection-turn\ndata: ${turn}\n\nevent: done\ndata: {}\n\n`, { status: 200 }) : config(url));
    (dom.window.document.querySelector('#inj-run') as HTMLButtonElement).click();
    await wait();
    assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run complete. Read the response and its evidence.');
    assert.equal((dom.window.document.querySelector('#run-verdict') as HTMLElement).dataset.tone, 'ok');
    dom.window.close();
  }
});

test('Reset aborting an injection leaves the Ready verdict', async () => {
  let dom!: Awaited<ReturnType<typeof load>>['dom'];
  const loaded = await load(async (url, init) => url === '/injection' ? new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new dom.window.DOMException('Aborted', 'AbortError')));
  }) : config(url));
  dom = loaded.dom;
  dom.window.eval("sessionId='injection-reset-session';verdict('Run complete. Read the response and its evidence.','ok')");
  (dom.window.document.querySelector('#inj-once') as HTMLButtonElement).click();
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run in progress.');
  dom.window.dispatchEvent(new dom.window.CustomEvent('paad:reset'));
  await wait();
  assert.equal(loaded.requests.find(request => request.url === '/injection')?.init?.signal?.aborted, true);
  assert.equal(loaded.requests.filter(request => request.url === '/chat/reset').length, 1);
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Ready for a question.');
  dom.window.close();
});

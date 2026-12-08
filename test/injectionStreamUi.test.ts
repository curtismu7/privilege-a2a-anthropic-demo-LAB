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
  dom.window.eval(`var uiMode='mock';window.__uiMode=function(){return uiMode};
    var runs=0,active=0,inflight=null,phase='';
    var messages=document.getElementById('messages');
    function lock(){} function startRun(){} function traceLine(){}
    function verdict(text,tone){const v=document.getElementById('run-verdict');v.textContent=text;v.dataset.tone=tone||'info'}
    function startWait(){return setInterval(()=>{},1000)}
    function bubble(cls,text){const e=document.createElement('div');e.className='message '+cls;e.textContent=text;messages.appendChild(e);return e}
    var greeting='Hello',hops=[],models={},runReel=null,input=document.getElementById('input'),sessionId='';
    function greet(){} function renderWho(){}
    ${resetSource()}
    ${INJECTION_SCRIPT.replace('loadInfo();\n})();', "loadInfo();window.__testRefresh=refreshToggle;window.__testTake=take;window.__testState=()=>tstate;window.__testFlip=flip;window.__testSeq=()=>toggleSeq;\n})();")}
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

test('a dropped stream after its first turn leaves a visible error', async () => {
  const turn = JSON.stringify({ turn: 1, label: 'Guardrail OFF', keyName: 'unguarded-key', result: { outcome: 'leaked' } });
  let calls = 0;
  const response = { ok: true, status: 200, body: { getReader: () => ({ read: async () => {
    calls += 1;
    if (calls === 1) return { done: false, value: new TextEncoder().encode(`event: injection-turn\\ndata: ${turn}\\n\\n`) };
    throw new Error('connection dropped');
  } }) } };
  const { dom } = await load(async url => url === '/injection' ? response : config(url));
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#inj-run') as HTMLButtonElement).click();
  await wait();
  assert.equal(dom.window.document.querySelector('#messages .message.error:last-child')!.textContent, 'Request failed: connection dropped');
  assert.equal(ended, false);
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run stopped. See the error above.');
  dom.window.close();
});

test('a reader cancelled outside Reset is a failed run', async () => {
  const response = { ok: true, status: 200, body: { getReader: () => ({ read: async () => { throw new Error('reader cancelled'); } }) } };
  const { dom } = await load(async url => url === '/injection' ? response : config(url));
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#inj-run') as HTMLButtonElement).click();
  await wait();
  assert.equal(ended, false);
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run stopped. See the error above.');
  dom.window.close();
});

test('a mode change cannot reuse a toggle read from another mode', async () => {
  const reads: Array<{ mode: string; resolve: (response: Response) => void }> = [];
  const infoReads: Array<() => void> = [];
  const { dom } = await load(url => {
    if (url.includes('/toggle?mode=')) return new Promise<Response>(resolve => {
      reads.push({ mode: url.split('mode=')[1], resolve });
    });
    return new Promise<Response>(resolve => infoReads.push(() => resolve(config(url))));
  });
  infoReads.shift()?.();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(reads.map(read => read.mode), ['mock']);
  dom.window.eval("uiMode='real';window.dispatchEvent(new CustomEvent('paad:mode',{detail:{mode:'real'}}))");
  infoReads.shift()?.();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(reads.map(read => read.mode), ['mock', 'real']);
  reads.find(read => read.mode === 'mock')?.resolve(new Response(JSON.stringify({ state: { enabled: true, simulated: true } })));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(dom.window.document.querySelector('#inj-state')!.getAttribute('data-state'), 'unknown');
  reads.find(read => read.mode === 'real')?.resolve(new Response(JSON.stringify({ state: { enabled: false, simulated: false } })));
  await wait();
  assert.equal(dom.window.document.querySelector('#inj-state')!.getAttribute('data-state'), 'off');
  assert.doesNotMatch(dom.window.document.querySelector('#inj-state')!.textContent ?? '', /simulated/);
  assert.equal(JSON.parse(String(dom.window.document.querySelector('#inj-toggle-btn')!.getAttribute('data-next-body') ?? '{}')).mode, undefined);
  dom.window.close();
});

test('a mode change rejects its old toggle read before the new setup returns', async () => {
  const reads: Array<{ mode: string; resolve: (response: Response) => void }> = [];
  const { dom } = await load(url => {
    if (url.includes('/toggle?mode=')) return new Promise<Response>(resolve => reads.push({ mode: url.split('mode=')[1], resolve }));
    return new Promise<Response>(() => {});
  });
  assert.equal(reads.length, 0);
  dom.window.eval('__testRefresh()');
  assert.deepEqual(reads.map(read => read.mode), ['mock']);
  dom.window.eval("uiMode='real';window.dispatchEvent(new CustomEvent('paad:mode',{detail:{mode:'real'}}))");
  reads[0].resolve(new Response(JSON.stringify({ state: { enabled: false, simulated: true } })));
  await wait();
  assert.equal(dom.window.eval('__testState()'), null);
  assert.equal(dom.window.document.querySelector('#inj-state')!.getAttribute('data-state'), 'unknown');
  assert.equal((dom.window.document.querySelector('#inj-toggle-btn') as HTMLButtonElement).disabled, true);
  dom.window.close();
});

test('a failed flip cannot reuse an older in-flight read', async () => {
  const writes: Array<(response: Response) => void> = [];
  let initialRead: (response: Response) => void = () => {};
  let reads = 0;
  let preWrite: (response: Response) => void = () => {};
  let followup: (response: Response) => void = () => {};
  const { dom } = await load(async url => {
    if (url.includes('/toggle?mode=')) {
      reads += 1;
      if (reads === 1) return new Promise<Response>(resolve => { initialRead = resolve; });
      if (reads === 2) return new Promise<Response>(resolve => { preWrite = resolve; });
      if (reads === 3) return new Promise<Response>(resolve => { followup = resolve; });
      return new Response(JSON.stringify({ state: { enabled: true, simulated: true } }));
    }
    if (url === '/api/injection/toggle') return new Promise<Response>(resolve => writes.push(resolve));
    return config(url);
  });
  initialRead(new Response(JSON.stringify({ state: { enabled: true, simulated: true } })));
  await wait();
  const initialState = dom.window.eval('__testState()');
  assert.equal(dom.window.eval('__testSeq()'), 1);
  dom.window.eval('void __testFlip()');
  assert.equal(writes.length, 1);
  // A setup poll is already in flight when the write fails; it predates that write.
  dom.window.eval('void __testRefresh()');
  assert.equal(reads, 2);
  writes[0](new Response(JSON.stringify({ error: 'stub write failed' }), { status: 503 }));
  await wait();
  assert.match(dom.window.document.querySelector('#inj-err')!.textContent ?? '', /The change failed/);
  assert.equal(reads, 3, 'a single fresh read follows the failed flip, never a retried write');
  assert.match(dom.window.document.querySelector('#inj-err')!.textContent ?? '', /The change failed/);
  // The failed write's follow-up is already the current read. A delayed response that predates that write cannot replace its state.
  preWrite(new Response(JSON.stringify({ enabled: false, simulated: true })));
  initialRead(new Response(JSON.stringify({ enabled: true, simulated: true })));
  await wait();
  assert.match(dom.window.document.querySelector('#inj-err')!.textContent ?? '', /The change failed/);
  assert.strictEqual(dom.window.eval('__testState()'), initialState, 'neither obsolete read can paint state; the single follow-up still owns the result');
  assert.equal(dom.window.document.querySelector('#inj-state')!.getAttribute('data-state'), 'on');
  followup(new Response(JSON.stringify({ state: { enabled: false, simulated: true } })));
  await wait();
  assert.equal(dom.window.document.querySelector('#inj-state')!.getAttribute('data-state'), 'off');
  dom.window.close();
});

test('a mode change invalidates an already-resolved obsolete read', async () => {
  const reads: Array<{ mode: string; response: Response }> = [];
  const { dom } = await load(async url => {
    if (url.includes('/toggle?mode=')) {
      const mode = url.split('mode=')[1];
      const response = new Response(JSON.stringify({ state: { enabled: true, simulated: mode === 'mock' } }));
      reads.push({ mode, response });
      return response;
    }
    return config(url);
  });
  await wait();
  dom.window.eval("__testRefresh().then(() => { window.__staleReadSettled = true; });window.__staleReadSettled=false;uiMode='real';window.dispatchEvent(new CustomEvent('paad:mode',{detail:{mode:'real'}}))");
  await wait();
  assert.equal(dom.window.eval('window.__staleReadSettled'), true);
  assert.equal(dom.window.eval('__testState()').simulated, false, 'the current Real read owns state, not the already-resolved Mock read');
  assert.equal(dom.window.document.querySelector('#inj-state')!.getAttribute('data-state'), 'on');
  assert.equal(dom.window.eval('__testSeq()'), 4);
  assert.deepEqual(reads.map(read => read.mode), ['mock', 'mock', 'real']);
  dom.window.close();
});

test('a failed toggle read makes the key unknown; concurrent reads share one request', async () => {
  let dom!: JSDOM;
  let toggleCalls = 0;
  const pending: Array<() => void> = [];
  let failRead = true;
  const loaded = await load(async url => {
    if (url.includes('/api/injection/toggle')) {
      toggleCalls += 1;
      if (!failRead) return new Response(JSON.stringify({ ok: true, state: { enabled: true, keyName: 'guarded-key' } }));
      return new Promise<Response>(resolve => pending.push(() => resolve(new Response('{}', { status: 503 }))));
    }
    return config(url);
  });
  dom = loaded.dom;
  dom.window.eval("__testTake({enabled:false,rearmInMs:1000});__testRefresh();__testRefresh()");
  await wait();
  assert.equal(toggleCalls, 1);
  pending.forEach(resolve => resolve());
  await wait();
  assert.equal(dom.window.eval('__testState().enabled'), null);
  assert.equal(dom.window.document.querySelector('#inj-count')!.textContent, 're-arms in 0:01');
  assert.match(dom.window.document.querySelector('#inj-err')!.textContent ?? '', /HTTP 503/);
  failRead = false;
  dom.window.eval('__testRefresh()');
  await wait();
  assert.equal(dom.window.document.querySelector('#inj-state')!.getAttribute('data-state'), 'on');
  assert.equal(dom.window.document.querySelector('#inj-err')!.textContent, '');
  assert.equal(toggleCalls, 2);
  dom.window.close();
});

test('blocked, leaked and model-refused outcomes stay completed runs', async () => {
  for (const outcome of ['blocked', 'leaked', 'refused']) {
    const turn = JSON.stringify({ turn: 1, label: 'Guardrail ON', keyName: 'guarded-key', result: { outcome } });
    const { dom } = await load(async url => url === '/injection'
      ? new Response(`event: injection-turn\ndata: ${turn}\n\nevent: done\ndata: {}\n\n`, { status: 200 }) : config(url));
    (dom.window.document.querySelector('#inj-run') as HTMLButtonElement).click();
    await wait();
    assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run complete. Read the result and its evidence.');
    assert.equal((dom.window.document.querySelector('#run-verdict') as HTMLElement).dataset.tone, 'deny');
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

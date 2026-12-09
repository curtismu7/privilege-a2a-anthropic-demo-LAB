import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { AWS_TAB_SCRIPT } from '../src/main-agent/awsTab.js';
import { renderPage } from '../src/main-agent/ui.js';
import { createHost } from '../web/src/storyWiring.js';

const EMPTY = 'Send a question. Each step appears here, with what was sent and what came back.';
const wait = () => new Promise(resolve => setTimeout(resolve, 25));

async function load(fetchImpl: (url: string, init?: RequestInit) => Promise<unknown>) {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const dom = new JSDOM(renderPage(), { url: 'http://127.0.0.1/', runScripts: 'outside-only' });
  Object.assign(dom.window, {
    fetch: (url: string, init?: RequestInit) => { requests.push({ url, init }); return fetchImpl(url, init); },
    AbortController, TextDecoder,
  });
  dom.window.eval(AWS_TAB_SCRIPT);
  return { dom, requests };
}

const formSubmit = (dom: JSDOM, text: string) => {
  (dom.window.document.querySelector('#aws-form [data-controller-input]') as HTMLInputElement).value = text;
  dom.window.document.querySelector('#aws-form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
};

test('AWS tells only its adapter that its run ended; the public run-end remains { ok }', async () => {
  const { dom } = await load(async () => new Response('event: token\ndata: {"text":"AWS done"}\n\n'));
  dom.window.eval(`window.__tabAdapters={aws:{start(text){this.text=text},trace(){},token(){},error(){},finish(event){window.__ownFinished={text:this.text,ok:event.detail.ok}}}}`);
  let publicEnd: unknown;
  dom.window.addEventListener('paad:run-end', event => { publicEnd = (event as CustomEvent<{ ok: boolean }>).detail; });
  formSubmit(dom, 'Own this request');
  await wait();
  assert.deepEqual({ ...dom.window.__ownFinished }, { text: 'Own this request', ok: true });
  assert.deepEqual({ ...publicEnd }, { ok: true });
  dom.window.close();
});

test('blank AWS submission preserves input, evidence and run events', async () => {
  const { dom, requests } = await load(async () => new Response('{}'));
  let runs = 0;
  dom.window.addEventListener('paad:run-start', () => { runs += 1; });
  dom.window.document.querySelector('#aws-answer')!.textContent = 'Existing answer';
  formSubmit(dom, '   ');
  await wait();
  assert.equal((dom.window.document.querySelector('#aws-form [data-controller-input]') as HTMLInputElement).value, '   ');
  assert.equal(dom.window.document.querySelector('#aws-answer')!.textContent, 'Existing answer');
  assert.equal(runs, 0);
  assert.equal(requests.filter(request => request.url === '/aws-agent').length, 0);
  dom.window.close();
});

test('an HTTP-rejected AWS submission preserves its question and all previous evidence', async () => {
  const { dom, requests } = await load(async url => url === '/aws-agent'
    ? new Response(JSON.stringify({ error: 'bad request' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
    : new Response(JSON.stringify({ awsAgent: { simulated: false } })));
  dom.window.eval("function verdict(text,tone){var v=document.getElementById('run-verdict');v.textContent=text;v.dataset.tone=tone||'info'}");
  const answer = dom.window.document.querySelector('#aws-answer')!;
  answer.textContent = 'Previous answer';
  const trace = dom.window.document.querySelector('#aws-trace')!;
  trace.innerHTML = '<li class="aws__step">Previous trace</li>';
  const reel = dom.window.document.querySelector('#aws-reel')!;
  reel.innerHTML = '<li>Previous reel</li>';
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  formSubmit(dom, 'Keep this rejected question');
  await wait();
  assert.equal((dom.window.document.querySelector('#aws-form [data-controller-input]') as HTMLInputElement).value, 'Keep this rejected question');
  assert.equal(answer.textContent, 'Previous answer');
  assert.equal(trace.textContent, 'Previous trace');
  assert.equal(reel.textContent, 'Previous reel');
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Request failed: HTTP 400');
  assert.equal((dom.window.document.querySelector('#run-verdict') as HTMLElement).dataset.tone, 'deny');
  assert.equal(ended, false);
  assert.equal(requests.filter(request => request.url === '/aws-agent').length, 1);
  dom.window.close();
});

test('Reset aborts AWS and clears its response, trace, reel, flow and typed question', async () => {
  let dom!: JSDOM;
  const loaded = await load(async (url, init) => url === '/aws-agent' ? new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new dom.window.DOMException('Aborted', 'AbortError')));
  }) : new Response(JSON.stringify({ awsAgent: { simulated: true } })));
  dom = loaded.dom;
  dom.window.Reel = { attach: () => ({ clear() {}, add() {} }), close() {} };
  const events: Array<{ type: string; ok?: boolean }> = [];
  for (const type of ['paad:run-start', 'paad:run-end', 'paad:run-done']) {
    dom.window.addEventListener(type, event => { events.push({ type, ok: (event as CustomEvent<{ ok?: boolean }>).detail?.ok }); });
  }
  const answer = dom.window.document.querySelector('#aws-answer')!;
  answer.textContent = 'Old answer';
  const trace = dom.window.document.querySelector('#aws-trace')!;
  trace.textContent = 'Old trace';
  (dom.window.document.querySelector('#aws-n-main') as HTMLElement).dataset.state = 'ok';
  (dom.window.document.querySelector('#aws-form [data-controller-input]') as HTMLInputElement).value = 'Old question';
  // A live request is aborted, not allowed to restore its old response afterwards.
  formSubmit(dom, 'Keep this until Reset');
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Ready for a question.');
  dom.window.dispatchEvent(new dom.window.CustomEvent('paad:reset'));
  await wait();
  assert.equal(loaded.requests.find(request => request.url === '/aws-agent')?.init?.signal?.aborted, true);
  assert.equal(answer.textContent, '');
  assert.equal(trace.textContent, EMPTY);
  for (const id of ['custodian', 'main', 'gateway', 'aws']) {
    assert.equal((dom.window.document.querySelector(`#aws-n-${id}`) as HTMLElement).dataset.state, 'idle');
    assert.equal(dom.window.document.querySelector(`#aws-s-${id}`)!.textContent, 'waiting');
  }
  assert.equal((dom.window.document.querySelector('#aws-form [data-controller-input]') as HTMLInputElement).value, '');
  assert.equal((dom.window.document.querySelector('#aws-send') as HTMLButtonElement).disabled, false);
  assert.deepEqual(events, [{ type: 'paad:run-start', ok: undefined }, { type: 'paad:run-end', ok: false }]);
  dom.window.close();
});

test('AWS flow stays acting and working while its request is pending, then advances on evidence', async () => {
  let respond!: (response: Response) => void;
  const { dom } = await load(url => url === '/aws-agent'
    ? new Promise<Response>(resolve => { respond = resolve; })
    : Promise.resolve(new Response(JSON.stringify({ awsAgent: { simulated: true } }))));
  formSubmit(dom, 'Question');
  await new Promise(resolve => setTimeout(resolve, 0));
  const state = (id: string) => [
    (dom.window.document.querySelector(`#aws-n-${id}`) as HTMLElement).dataset.state,
    dom.window.document.querySelector(`#aws-s-${id}`)!.textContent,
  ];
  assert.deepEqual(state('custodian'), ['ok', 'acting']);
  assert.deepEqual(state('main'), ['working', 'working…']);
  const trace = JSON.stringify({ kind: 'result', text: 'AWS replied' });
  respond(new Response(`event: trace\ndata: ${trace}\n\nevent: token\ndata: {"text":"Answer"}\n\nevent: done\ndata: {}\n\n`, { status: 200 }));
  await wait();
  assert.deepEqual(state('gateway'), ['ok', 'simulated']);
  assert.deepEqual(state('aws'), ['ok', 'replied']);
  dom.window.close();
});

test('the intentional 401 refusal stays red but is a completed run for Story', async () => {
  const refused = 'event: trace\ndata: {"kind":"error","from":"main agent","to":"aws","text":"Refused (401)","detail":"The key is not allowed","wire":{"status":401},"challenge":{"scheme":"Bearer"}}\n\nevent: error\ndata: {"error":"HTTP 401: The key is not allowed"}\n\n';
  const { dom, requests } = await load(async url => url === '/aws-agent'
    ? new Response(refused, { status: 200 })
    : new Response(JSON.stringify({ awsAgent: { simulated: true } })));
  const host = createHost({ win: dom.window, doc: dom.window.document, settleMs: 0 });
  // The served page defines this in ui.ts; the shared script owns no fallback.
  dom.window.eval("function verdict(text,tone){var v=document.getElementById('run-verdict');v.textContent=text;v.dataset.tone=tone||'info'}");
  const marker = host.mark();
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#aws-refuse') as HTMLButtonElement).click();
  assert.deepEqual(await host.waitForRun(marker, 1000), { ok: true });
  await wait();
  assert.equal(ended, true);
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run complete. Read the refusal and its evidence.');
  assert.equal((dom.window.document.querySelector('#run-verdict') as HTMLElement).dataset.tone, 'deny');
  assert.match(dom.window.document.querySelector('#aws-answer')!.textContent ?? '', /^HTTP 401/);
  assert.match(dom.window.document.querySelector('#aws-answer')!.className, /is-error/);
  assert.equal((dom.window.document.querySelector('#aws-n-aws') as HTMLElement).dataset.state, 'error');
  assert.equal(dom.window.document.querySelector('#aws-s-aws')!.textContent, 'stopped (HTTP 401)');
  const question = dom.window.document.querySelector('.aws__prompts button')!.getAttribute('data-q')!;
  const requestBody = String(requests.find(request => request.url === '/aws-agent')?.init?.body);
  assert.deepEqual(JSON.parse(requestBody), { message: question, refusal: true });
  host.dispose();
  dom.window.close();
});

test('live 400, 401, 403 and 429 HTTP responses are red completed refusals on every AWS entry point', async () => {
  for (const status of [400, 401, 403, 429]) {
    for (const refusal of [false, true]) {
      const body = `event: trace\ndata: ${JSON.stringify({ kind: 'error', text: 'Refused', detail: `HTTP ${status}: no`, wire: { status } })}\n\nevent: error\ndata: ${JSON.stringify({ error: `HTTP ${status}: no` })}\n\n`;
      const { dom } = await load(async url => url === '/aws-agent'
        ? new Response(body, { status: 200 })
        : new Response(JSON.stringify({ awsAgent: { simulated: false } })));
      await new Promise(resolve => setTimeout(resolve, 5));
      let ended: boolean | undefined;
      dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
      if (refusal) (dom.window.document.querySelector('#aws-refuse') as HTMLButtonElement).click();
      else formSubmit(dom, 'Question');
      await wait();
      assert.equal(ended, true, `${status} refusal from request=${refusal}`);
      assert.match(dom.window.document.querySelector('#aws-answer')!.className, /is-error/);
      assert.match(dom.window.document.querySelector('#aws-s-gateway')!.textContent, new RegExp(`refused \\(HTTP ${status}\\)`));
      assert.equal(dom.window.document.querySelector('#aws-s-aws')!.textContent, 'not reached');
      dom.window.close();
    }
  }
});

test('the refusal button reports a fatal response as a failed run', async () => {
  for (const status of [500, undefined]) {
    const body = `event: trace\ndata: ${JSON.stringify({ kind: 'error', text: 'Request failed', detail: 'upstream stopped', ...(status ? { wire: { status } } : {}) })}\n\nevent: error\ndata: {"error":"upstream stopped"}\n\n`;
    const { dom } = await load(async url => url === '/aws-agent'
      ? new Response(body, { status: 200 })
      : new Response(JSON.stringify({ awsAgent: { simulated: false } })));
    let ended: boolean | undefined;
    dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
    (dom.window.document.querySelector('#aws-refuse') as HTMLButtonElement).click();
    await wait();
    assert.equal(ended, false, `status ${status ?? 'missing'} must fail the refusal-button run`);
    assert.match(dom.window.document.querySelector('#aws-answer')!.className, /is-error/);
    dom.window.close();
  }
});

test('an Agent Card refusal does not hide a later fatal AWS response', async () => {
  for (const status of [500, undefined]) {
    const traces = [
      { kind: 'card', text: 'Agent Card refused', wire: { status: 403 } },
      { kind: 'error', text: 'Request failed', detail: 'upstream stopped', ...(status ? { wire: { status } } : {}) },
    ];
    const body = traces.map(data => `event: trace\ndata: ${JSON.stringify(data)}\n\n`).join('') + 'event: error\ndata: {"error":"upstream stopped"}\n\n';
    const { dom } = await load(async url => url === '/aws-agent'
      ? new Response(body, { status: 200 })
      : new Response(JSON.stringify({ awsAgent: { simulated: false } })));
    let ended: boolean | undefined;
    dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
    formSubmit(dom, 'Question');
    await wait();
    assert.equal(ended, false, `status ${status ?? 'missing'} after a card refusal must fail the run`);
    dom.window.close();
  }
});

test('a later refusal does not erase an earlier fatal AWS failure', async () => {
  const traces = [
    { kind: 'error', text: 'A2A delegation failed', detail: 'HTTP 500', wire: { status: 500 } },
    { kind: 'error', text: 'Agent request failed', detail: 'HTTP 403', wire: { status: 403 } },
  ];
  const body = traces.map(data => `event: trace\ndata: ${JSON.stringify(data)}\n\n`).join('') + 'event: error\ndata: {"error":"HTTP 403"}\n\n';
  const { dom } = await load(async url => url === '/aws-agent'
    ? new Response(body, { status: 200 })
    : new Response(JSON.stringify({ awsAgent: { simulated: false } })));
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  formSubmit(dom, 'Question');
  await wait();
  assert.equal(ended, false);
  dom.window.close();
});

test('an empty AWS answer and a post-turn stream error are failed runs', async () => {
  const bodies = [
    'event: done\ndata: {}\n\n',
    'event: error\ndata: {"error":"upstream stopped"}\n\n',
  ];
  for (const body of bodies) {
    const { dom } = await load(async url => url === '/aws-agent'
      ? new Response(body, { status: 200 })
      : new Response(JSON.stringify({ awsAgent: { simulated: true } })));
    let ended: boolean | undefined;
    dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
    formSubmit(dom, 'Question');
    await wait();
    assert.match(dom.window.document.querySelector('#aws-answer')!.textContent ?? '', /without an answer|upstream stopped/i);
    assert.match(dom.window.document.querySelector('#aws-answer')!.className, /is-error/);
    assert.equal(ended, false);
    dom.window.close();
  }
});

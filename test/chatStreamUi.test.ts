import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

import { renderPage } from '../src/main-agent/ui.js';
import { createHost } from '../web/src/storyWiring.js';

// Execute the rendered page's chat script, with all network access replaced by
// deterministic local Responses. No model, gateway or tenant can be reached.
const chatSource = (): string => {
  const page = renderPage();
  const marker = "const messages=document.getElementById('messages')";
  const from = page.indexOf(marker);
  return page.slice(from, page.indexOf('</script>', from));
};

async function loadChat(fetchImpl: (url: string, init?: RequestInit) => Promise<unknown>) {
  const dom = new JSDOM(renderPage(), { url: 'http://127.0.0.1/', runScripts: 'outside-only' });
  dom.window.fetch = fetchImpl;
  dom.window.AbortController = AbortController;
  dom.window.TextDecoder = TextDecoder;
  dom.window.matchMedia = () => ({ matches: false });
  dom.window.eval('function jsonPaneIfJson(){}');
  dom.window.eval(chatSource());
  return dom;
}

const wait = () => new Promise(resolve => setTimeout(resolve, 25));

test('an SSE error frame marks the response as failed and never says Run complete', async () => {
  const dom = await loadChat(async () => new Response('event: error\ndata: {"error":"stub stopped the run"}\n\n', { status: 200 }));
  (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
  dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await wait();
  const verdict = dom.window.document.querySelector('#run-verdict') as HTMLElement & { dataset: { tone: string } };
  assert.equal(verdict.textContent, 'Run stopped. See the error above.');
  assert.equal(verdict.dataset.tone, 'deny');
  assert.equal(dom.window.document.querySelector('#messages .message.error')!.textContent, 'stub stopped the run');
  dom.window.close();
});

test('a provider refusal reported in its trace stays red but is a completed run for Story', async () => {
  const trace = JSON.stringify({ kind: 'error', text: 'Agent request failed', detail: 'Anthropic request returned 403: This key is not allowed', at: '12:00:00', wire: { status: 403 } });
  const body = `event: trace\ndata: ${trace}\n\nevent: error\ndata: {"error":"The gateway blocked the tool result."}\n\n`;
  const dom = await loadChat(async () => new Response(body, { status: 200 }));
  const host = createHost({ win: dom.window, doc: dom.window.document, settleMs: 0 });
  const marker = host.mark();
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
  dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await wait();
  assert.deepEqual(await host.waitForRun(marker, 1000), { ok: true });
  assert.equal(ended, true);
  const verdict = dom.window.document.querySelector('#run-verdict') as HTMLElement;
  assert.equal(verdict.textContent, 'Run complete. Read the response and its evidence.');
  assert.equal(verdict.dataset.tone, 'ok');
  assert.equal(dom.window.document.querySelector('#messages .message.error')!.textContent, 'The gateway blocked the tool result.');
  host.dispose();
  dom.window.close();
});

test('a recovered A2A transport or 5xx failure still leaves the whole run failed', async () => {
  for (const status of [500, undefined]) {
    const trace = JSON.stringify({ kind: 'error', text: 'A2A delegation failed', detail: 'upstream stopped', ...(status ? { wire: { status } } : {}) });
    const body = `event: trace\ndata: ${trace}\n\nevent: token\ndata: {"text":"The model recovered with an answer."}\n\nevent: done\ndata: {}\n\n`;
    const dom = await loadChat(async () => new Response(body, { status: 200 }));
    let ended: boolean | undefined;
    dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
    (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
    dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await wait();
    assert.equal(ended, false, `status ${status ?? 'missing'} must remain a failed run`);
    assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run stopped. See the error above.');
    assert.equal(dom.window.document.querySelector('#messages .message.agent:not(.greeting)')!.textContent, 'The model recovered with an answer.');
    dom.window.close();
  }
});

test('a structured terminal policy block is a completed run, not an unclassified error', async () => {
  const trace = JSON.stringify({ kind: 'error', text: 'get_access_grants failed', detail: 'response blocked by security policy', obs: [{ layer: 'privilege', outcome: 'blocked' }, { layer: 'gateway', outcome: 'blocked' }] });
  const body = `event: trace\ndata: ${trace}\n\nevent: error\ndata: {"error":"response blocked by security policy"}\n\n`;
  const dom = await loadChat(async () => new Response(body, { status: 200 }));
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
  dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await wait();
  assert.equal(ended, true);
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run complete. Read the response and its evidence.');
  dom.window.close();
});

test('mixed structured block and failure evidence cannot complete an otherwise failed run', async () => {
  const trace = JSON.stringify({ kind: 'error', text: 'A2A delegation failed', detail: 'upstream stopped', obs: [{ layer: 'privilege', outcome: 'blocked' }, { layer: 'gateway', outcome: 'info' }] });
  const body = `event: trace\ndata: ${trace}\n\nevent: error\ndata: {"error":"upstream stopped"}\n\n`;
  const dom = await loadChat(async () => new Response(body, { status: 200 }));
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
  dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await wait();
  assert.equal(ended, false);
  dom.window.close();
});

test('an earlier A2A refusal does not hide a later fatal provider failure', async () => {
  for (const status of [500, undefined]) {
    const earlier = JSON.stringify({ kind: 'error', text: 'A2A delegation failed', detail: 'HTTP 403: refused', wire: { status: 403 } });
    const terminal = JSON.stringify({ kind: 'error', text: 'Agent request failed', detail: 'upstream stopped', ...(status ? { wire: { status } } : {}) });
    const body = `event: trace\ndata: ${earlier}\n\nevent: trace\ndata: ${terminal}\n\nevent: error\ndata: {"error":"upstream stopped"}\n\n`;
    const dom = await loadChat(async () => new Response(body, { status: 200 }));
    let ended: boolean | undefined;
    dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
    (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
    dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await wait();
    assert.equal(ended, false, `status ${status ?? 'missing'} must fail the run`);
    assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run stopped. See the error above.');
    dom.window.close();
  }
});

test('a later refusal does not erase an earlier fatal A2A failure', async () => {
  const traces = [
    { kind: 'error', text: 'A2A delegation failed', detail: 'HTTP 500', wire: { status: 500 } },
    { kind: 'error', text: 'Agent request failed', detail: 'HTTP 403', wire: { status: 403 } },
  ];
  const body = traces.map(data => `event: trace\ndata: ${JSON.stringify(data)}\n\n`).join('') + 'event: error\ndata: {"error":"HTTP 403"}\n\n';
  const dom = await loadChat(async () => new Response(body, { status: 200 }));
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
  dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await wait();
  assert.equal(ended, false);
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run stopped. See the error above.');
  dom.window.close();
});

test('an empty successful stream is a failed run, not a completed answer', async () => {
  const dom = await loadChat(async () => new Response('event: done\ndata: {}\n\n', { status: 200 }));
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
  dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await wait();
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run stopped. See the error above.');
  assert.equal(dom.window.document.querySelector('#messages .message.error')!.textContent, 'The request completed without a text reply.');
  assert.equal(ended, false);
  dom.window.close();
});

test('a whitespace-only successful stream is a failed run, not a completed answer', async () => {
  const dom = await loadChat(async () => new Response('event: token\ndata: {"text":"  \\n\\t "}\n\nevent: done\ndata: {}\n\n', { status: 200 }));
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
  dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await wait();
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run stopped. See the error above.');
  assert.equal(dom.window.document.querySelector('#messages .message.error')!.textContent, 'The request completed without a text reply.');
  assert.equal(ended, false);
  dom.window.close();
});

test('Start over during an aborted run leaves the Ready verdict, with no phantom error status', async () => {
  const dom = await loadChat(async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new dom.window.DOMException('Aborted', 'AbortError')));
  }));
  (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
  dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  dom.window.dispatchEvent(new dom.window.CustomEvent('paad:reset'));
  await wait();
  const verdict = dom.window.document.querySelector('#run-verdict') as HTMLElement & { dataset: { tone: string } };
  assert.equal(verdict.textContent, 'Ready for a question.');
  assert.notEqual(verdict.dataset.tone, 'deny');
  dom.window.close();
});

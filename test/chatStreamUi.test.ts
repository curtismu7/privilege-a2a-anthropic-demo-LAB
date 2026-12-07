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

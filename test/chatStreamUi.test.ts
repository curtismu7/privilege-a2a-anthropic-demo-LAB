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

test('trace titles use plain English and retain the MCP method on a separate call line', async () => {
  const dom = await loadChat(async () => new Response('event: trace\ndata: {"kind":"mcp-call","text":"analyst → get_access_grants","from":"analyst","to":"mcp"}\n\n'));
  dom.window.traceLine({ kind: 'mcp-call', text: 'analyst → get_access_grants', from: 'analyst', to: 'mcp' });
  const row = dom.window.document.querySelector('#trace .trace');
  assert.ok(row);
  assert.equal(row.firstChild.firstChild.textContent, 'Call the access-review tool');
  assert.equal(row.querySelector('.trace-detail').textContent, 'MCP method: get_access_grants');
  assert.equal(row.querySelector('.trace-at').textContent, '');
  dom.window.traceLine({ kind: 'result', text: 'analyst_agent returned', from: 'analyst', to: 'main' });
  assert.doesNotMatch(dom.window.document.querySelector('#trace')!.textContent, /MCP method: analyst_agent/, 'an A2A reply is not an MCP method');
  dom.window.close();
});

test('plain-English worker call and result traces both retain their MCP method', async () => {
  const dom = await loadChat(async () => new Response(''));
  for (const [kind, from, to, text] of [
    ['mcp-call', 'analyst', 'mcp', "Read one person's access"],
    ['mcp-result', 'mcp', 'analyst', 'The tool returned data'],
  ] as const) {
    dom.window.traceLine({ kind, from, to, text, detail: 'MCP tool: list_entitlements\n{"records":[]}' });
  }
  const rows = [...dom.window.document.querySelectorAll('#trace .trace')];
  assert.equal(rows.length, 2);
  for (const row of rows) assert.equal(row.querySelector('.trace-detail')?.textContent, 'MCP method: list_entitlements');
  dom.window.close();
});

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

test('a model 400 is a failed request, not a completed refusal; an A2A 400 is still refusal evidence', async () => {
  for (const [text, from, to, stopped] of [
    ['Agent request failed', 'main', 'main', true],
    ['A2A delegation failed', 'main', 'analyst', false],
  ] as const) {
    const trace = JSON.stringify({ kind: 'error', text, detail: 'HTTP 400: invalid request', wire: { status: 400 }, from, to });
    const body = `event: trace\ndata: ${trace}\n\nevent: error\ndata: {"error":"invalid request"}\n\n`;
    const dom = await loadChat(async () => new Response(body, { status: 200 }));
    let ended: boolean | undefined;
    dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
    (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
    dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await wait();
    assert.equal(ended, !stopped, text);
    assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, stopped ? 'Run stopped. See the error above.' : 'Run complete. Read the refusal and its evidence.');
    dom.window.close();
  }
});

test('a structured provider refusal stays red but is a completed run for Story', async () => {
  const trace = JSON.stringify({ kind: 'error', text: 'Agent request failed', detail: 'The gateway blocked the tool result.', at: '12:00:00', wire: { status: 403 }, obs: [{ layer: 'gateway', outcome: 'blocked' }] });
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
  assert.equal(verdict.textContent, 'Run complete. Read the refusal and its evidence.');
  assert.equal(verdict.dataset.tone, 'deny');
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
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run complete. Read the refusal and its evidence.');
  assert.equal((dom.window.document.querySelector('#run-verdict') as HTMLElement).dataset.tone, 'deny');
  dom.window.close();
});

test('a Real relayed MCP policy block completes its later answer without obs', async () => {
  const trace = JSON.stringify({ kind: 'error', text: 'get_access_grants failed', detail: 'Streamable HTTP error: Error POSTing to endpoint: {"error":{"code":"content_blocked","message":"response blocked by security policy"}}', from: 'mcp', to: 'analyst' });
  const body = `event: trace\ndata: ${trace}\n\nevent: token\ndata: {"text":"The tool response was blocked by a security policy."}\n\nevent: done\ndata: {}\n\n`;
  const dom = await loadChat(async () => new Response(body, { status: 200 }));
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
  dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await wait();
  assert.equal(ended, true);
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run complete. Read the refusal and its evidence.');
  assert.equal((dom.window.document.querySelector('#run-verdict') as HTMLElement).dataset.tone, 'deny');
  dom.window.close();
});

test('an MCP 500 or transport failure stays failed even when its detail contains a block phrase', async () => {
  for (const trace of [
    { kind: 'error', text: 'get_access_grants failed', detail: 'HTTP 500 while reporting content_blocked', from: 'mcp', to: 'analyst', wire: { status: 500 } },
    { kind: 'error', text: 'get_access_grants failed', detail: 'HTTP 502 while reporting blocked by security policy', from: 'mcp', to: 'analyst', wire: { status: 502 } },
  ]) {
    const body = `event: trace\ndata: ${JSON.stringify(trace)}\n\nevent: token\ndata: {"text":"A later answer."}\n\nevent: done\ndata: {}\n\n`;
    const dom = await loadChat(async () => new Response(body, { status: 200 }));
    let ended: boolean | undefined;
    dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
    (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
    dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await wait();
    assert.equal(ended, false, trace.detail);
    dom.window.close();
  }
});

test('ordinary relayed worker and auxiliary errors still fail, including denied wording and unavailable traces', async () => {
  for (const trace of [
    { kind: 'error', text: 'get_access_grants failed', detail: 'denied by an upstream tool', from: 'mcp', to: 'analyst' },
    { kind: 'error', text: 'Worker trace unavailable' },
  ]) {
    const body = `event: trace\ndata: ${JSON.stringify(trace)}\n\nevent: token\ndata: {"text":"A later answer."}\n\nevent: done\ndata: {}\n\n`;
    const dom = await loadChat(async () => new Response(body, { status: 200 }));
    let ended: boolean | undefined;
    dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
    (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
    dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await wait();
    assert.equal(ended, false, trace.text);
    dom.window.close();
  }
});

test('the Real MCP blocked-reply fallback cannot hide a separate later fatal trace', async () => {
  const traces = [
    { kind: 'error', text: 'get_access_grants failed', detail: 'content_blocked: response blocked by security policy', from: 'mcp', to: 'analyst' },
    { kind: 'error', text: 'Agent request failed', detail: 'upstream stopped' },
  ];
  const body = traces.map(data => `event: trace\ndata: ${JSON.stringify(data)}\n\n`).join('') + 'event: token\ndata: {"text":"A later answer."}\n\nevent: done\ndata: {}\n\n';
  const dom = await loadChat(async () => new Response(body, { status: 200 }));
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
  dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await wait();
  assert.equal(ended, false, 'an earlier unlabelled block must not erase a later fatal failure');
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Run stopped. See the error above.');
  dom.window.close();
});

test('a policy-blocked trace stays visibly red while its run completes', async () => {
  const trace = JSON.stringify({ kind: 'error', text: 'get_access_grants failed', detail: 'content_blocked: response blocked by security policy', from: 'mcp', to: 'analyst' });
  const body = `event: trace\ndata: ${trace}\n\nevent: token\ndata: {"text":"The response was blocked."}\n\nevent: done\ndata: {}\n\n`;
  const dom = await loadChat(async () => new Response(body, { status: 200 }));
  (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'ask';
  dom.window.document.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await wait();
  assert.equal(dom.window.document.querySelector('#trace .trace.error') !== null, true, 'the completed policy block is still an error trace');
  // Computed deny-colour equality and contrast in both themes are verified in real Chromium.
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

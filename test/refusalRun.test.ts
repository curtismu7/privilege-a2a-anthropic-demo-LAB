import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';

import { createHost } from '../web/src/storyWiring.js';
import { renderPage } from '../src/main-agent/ui.js';
import { withoutConsoleEnv } from './fixtures/consoleEnv.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const tsxCli = join(dirname(dirname(fileURLToPath(import.meta.url))), 'node_modules/tsx/dist/cli.mjs');

async function freePort(): Promise<number> {
  const server = createNetServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

function delegateStream(): string {
  const frames: unknown[] = [
    { type: 'message_start', message: { id: 'stub-message', type: 'message', role: 'assistant', model: 'stub-model', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'stub-call', name: 'delegate_to_analyst', input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"question":"Test refusal"}' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'The A2A response below was refused.' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ];
  return frames.map(frame => `event: ${(frame as { type: string }).type}\ndata: ${JSON.stringify(frame)}\n\n`).join('');
}

async function runUi(base: string, selector: string): Promise<{ ok?: boolean; error: string; trace: string }> {
  const dom = new JSDOM(renderPage(), { url: base, runScripts: 'outside-only' });
  dom.window.fetch = async (input, init) => {
    const url = new URL(String(input), base);
    // Keep the explicit real mode from the textarea's session state: Wire is the real BFF, with the browser Origin kept.
    return fetch(url, { ...init, headers: { ...init?.headers, Origin: base } });
  };
  dom.window.AbortController = AbortController;
  dom.window.TextDecoder = TextDecoder;
  dom.window.matchMedia = () => ({ matches: false }) as MediaQueryList;
  dom.window.eval('function jsonPaneIfJson(){}');
  const page = renderPage();
  const chatMarker = selector === '#form' ? "const messages=document.getElementById('messages')" : null;
  if (chatMarker) {
    const begin = page.indexOf(chatMarker);
    dom.window.eval(page.slice(begin, page.indexOf('</script>', begin)));
    (dom.window.document.querySelector('#input') as HTMLInputElement).value = 'Test refusal';
  } else {
    const { AWS_TAB_SCRIPT } = await import('../src/main-agent/awsTab.js');
    dom.window.eval(AWS_TAB_SCRIPT);
    await delay(10);
    (dom.window.document.querySelector('#aws-form [data-controller-input]') as HTMLInputElement).value = 'Test refusal';
  }
  dom.window.dispatchEvent(new dom.window.CustomEvent('paad:mode', { detail: { mode: 'real' } }));
  const host = createHost({ win: dom.window, doc: dom.window.document, settleMs: 0 });
  const marker = host.mark();
  const result = host.waitForRun(marker, 10000);
  (dom.window.document.querySelector(selector) as HTMLFormElement).dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  const outcome = await result;
  const error = (dom.window.document.querySelector(selector === '#form' ? '#messages .message.error' : '#aws-answer')?.textContent) ?? '';
  const trace = dom.window.document.querySelector('#trace')!.textContent ?? '';
  host.dispose();
  dom.window.close();
  return { ok: outcome.ok, error, trace };
}

test('Real ordinary AWS and A2A HTTP refusals reach the existing UI', async () => {
  const status = 403;
  let a2aRequests = 0;
  const stub = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url?.endsWith('/v1/messages')) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(delegateStream());
        return;
      }
      if (req.url?.endsWith('/trace')) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(':ok\n\n');
        return;
      }
      if (req.url?.endsWith('/a2a/jsonrpc')) a2aRequests++;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(req.url?.endsWith('/a2a/jsonrpc')
        ? { jsonrpc: '2.0', id: 'test-id', error: { code: -32052, message: 'This credential is refused' } }
        : { error: { message: 'This credential is refused' } }));
    });
  });
  stub.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  const stubPort = (stub.address() as AddressInfo).port;
  const port = await freePort();
  const env = withoutConsoleEnv(process.env);
  for (const key of Object.keys(env)) if (/_KEY$|_TOKEN$|_PROVIDER$|BASE_URL$|^AWS_AGENT_/.test(key)) delete env[key];
  const child = spawn(process.execPath, [tsxCli, 'src/main-agent/index.ts'], {
    cwd: root,
    env: {
      ...env,
      MAIN_AGENT_HOST: '127.0.0.1', MAIN_AGENT_PORT: String(port), AWS_MOCK_PORT: String(port + 1),
      WORKER_AGENT_PORT: String(port + 1),
      MAIN_AGENT_PROVIDER: 'anthropic', MAIN_AGENT_KEY: 'test-only-loopback-key',
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${stubPort}`,
      WORKER_A2A_URL: `http://127.0.0.1:${stubPort}/a2a`, WORKER_TRACE_URL: `http://127.0.0.1:${stubPort}/trace`,
      AWS_AGENT_A2A_URL: `http://127.0.0.1:${stubPort}/aws`, AWS_AGENT_KEY: '',
    },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch(`${base}/api/info`)).ok) break; } catch { /* starting */ }
      await delay(50);
    }
    const aws = await runUi(base, '#aws-form');
    assert.equal(aws.ok, true, aws.error);
    assert.match(aws.error, /HTTP 403/);
    const chat = await runUi(base, '#form');
    assert.match(chat.trace, /HTTP 403: .*This credential is refused/);
    assert.doesNotMatch(chat.trace, /Worker trace unavailable/);
    assert.ok(a2aRequests > 0, 'the A2A refusal was observed at the JSON-RPC boundary');
    const response = await fetch(`${base}/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Test refusal', mode: 'real' }),
    });
    const frames = (await response.text()).split('\n\n').filter(Boolean).map(frame => ({
      event: /^event: (.*)$/m.exec(frame)?.[1] ?? 'message',
      data: JSON.parse(frame.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('')),
    }));
    const delegation = frames.find(frame => frame.event === 'trace' && frame.data.text === 'A2A delegation failed');
    assert.ok(delegation, 'the terminal A2A delegation error trace is sent');
    assert.deepEqual(delegation.data.wire, { status: 403 });
    assert.equal(frames.at(-1)?.event, 'done');
  } finally {
    child.kill('SIGTERM');
    await Promise.race([once(child, 'exit'), delay(3000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
    await new Promise<void>(resolve => stub.close(() => resolve()));
  }
});

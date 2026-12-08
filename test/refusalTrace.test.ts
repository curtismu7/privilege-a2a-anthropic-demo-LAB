import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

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

async function readSse(res: Response): Promise<Array<{ event: string; data: any }>> {
  const text = await res.text();
  return text.split('\n\n').filter(Boolean).map(frame => ({
    event: /^event: (.*)$/m.exec(frame)?.[1] ?? 'message',
    data: JSON.parse(frame.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('')),
  }));
}

test('Real chat records a loopback Anthropic 403 as a red HTTP refusal trace, not an invented success', async () => {
  const upstream = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'This key is not allowed' } }));
    });
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const upstreamPort = (upstream.address() as AddressInfo).port;
  const port = await freePort();
  const env = withoutConsoleEnv(process.env);
  for (const key of Object.keys(env)) if (/_KEY$|_TOKEN$|_PROVIDER$|BASE_URL$|^AWS_AGENT_/.test(key)) delete env[key];
  const child = spawn(process.execPath, [tsxCli, 'src/main-agent/index.ts'], {
    cwd: root,
    env: {
      ...env,
      MAIN_AGENT_HOST: '127.0.0.1', MAIN_AGENT_PORT: String(port), AWS_MOCK_PORT: String(port + 1),
      MAIN_AGENT_PROVIDER: 'anthropic', MAIN_AGENT_KEY: 'test-only-loopback-key',
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${upstreamPort}`,
      WORKER_AGENT_PORT: String(port + 1),
      WORKER_A2A_URL: `http://127.0.0.1:${upstreamPort}/a2a`, WORKER_TRACE_URL: `http://127.0.0.1:${upstreamPort}/trace`,
    },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch(`${base}/api/info`)).ok) break; } catch { /* starting */ }
      await delay(50);
    }
    assert.equal((await (await fetch(`${base}/api/info`)).json()).realAvailable, true);
    const res = await fetch(`${base}/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Test a refusal', mode: 'real' }),
    });
    const frames = await readSse(res);
    const failure = frames.find(frame => frame.event === 'trace' && frame.data.kind === 'error' && frame.data.text === 'Agent request failed');
    assert.ok(failure, 'the existing Agent request failed trace is sent');
    assert.deepEqual(failure.data.wire, { status: 403 });
    assert.equal(frames.at(-1)?.event, 'error');
  } finally {
    child.kill('SIGTERM');
    await Promise.race([once(child, 'exit'), delay(3000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
    await new Promise<void>(resolve => upstream.close(() => resolve()));
  }
});

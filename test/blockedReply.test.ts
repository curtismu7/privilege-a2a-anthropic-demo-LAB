import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { test } from 'node:test';
import { withoutConsoleEnv } from './fixtures/consoleEnv.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test('a tool whose reply the gateway blocks is not called again in that run', { timeout: 40_000 }, async () => {
  const offered: string[][] = [];
  const toolCalls: string[] = [];
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  // The model asks for the blocked tool whenever it can still see a tool list: the live loop did exactly that.
  app.post('/v1/messages', (req, res) => {
    const tools = (req.body.tools ?? []).map((t: { name: string }) => t.name);
    offered.push(tools);
    const again = tools.length > 0 && offered.length <= 6;
    res.json({
      id: `msg_${offered.length}`, type: 'message', role: 'assistant', model: 'test-worker', stop_sequence: null,
      stop_reason: again ? 'tool_use' : 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
      content: again ? [{ type: 'tool_use', id: `call_${offered.length}`, name: 'get_access_grants', input: {} }] : [{ type: 'text', text: 'done' }],
    });
  });
  // A stateless MCP server whose tool replies the gateway's content check stops.
  app.post('/mcp', (req, res) => {
    const { id, method, params } = req.body;
    if (id === undefined) return void res.status(202).end();
    if (method === 'tools/call') {
      toolCalls.push(params.name);
      return void res.status(403).json({ error: { code: 'content_blocked', message: 'response blocked by security policy' } });
    }
    const result = method === 'initialize'
      ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'stub', version: '1' } }
      : { tools: ['get_access_grants', 'list_entitlements'].map(name => ({ name, inputSchema: { type: 'object', properties: {} } })) };
    res.json({ jsonrpc: '2.0', id, result });
  });
  app.get('/mcp', (_req, res) => void res.status(405).end());
  const stub = app.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  const stubPort = (stub.address() as AddressInfo).port;
  const port = await freePort();
  const worker = spawn(process.execPath, [join(root, 'node_modules/tsx/dist/cli.mjs'), 'src/worker-agent/index.ts'], {
    cwd: root, stdio: 'ignore',
    env: {
      ...withoutConsoleEnv(process.env), ANTHROPIC_BASE_URL: `http://127.0.0.1:${stubPort}`, WORKER_AGENT_PROVIDER: 'anthropic',
      WORKER_AGENT_KEY: 'test-key', WORKER_AGENT_MODEL: 'test-worker', WORKER_AGENT_PORT: String(port), MCP_URL: `http://127.0.0.1:${stubPort}/mcp`,
    },
  });
  try {
    for (let i = 0; ; i += 1) {
      if (await fetch(`http://127.0.0.1:${port}/.well-known/agent-card.json`).then(r => r.ok, () => false)) break;
      assert.ok(i < 200, 'worker did not start');
      await delay(100);
    }
    const reply = await fetch(`http://127.0.0.1:${port}/a2a/jsonrpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'message/send', params: { message: { kind: 'message', messageId: 'm1', role: 'user', parts: [{ kind: 'text', text: 'Review access' }] } } }),
    });
    assert.equal(reply.status, 200);
    assert.deepEqual(toolCalls, ['get_access_grants'], 'the blocked tool reached the MCP server once');
    assert.ok(!offered[1]?.includes('get_access_grants'), 'it is withdrawn from the next model call');
    assert.ok(offered[1]?.includes('list_entitlements'), 'the other tools stay offered');
  } finally {
    worker.kill('SIGKILL');
    stub.closeAllConnections();
    stub.close();
  }
});

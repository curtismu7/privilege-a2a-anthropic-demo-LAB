// Mock never makes a model call or a call off this machine, even with a model key configured (final UI standard §1 criterion 17; spec
// docs/specs/2026-12-05-mock-model-free.md). The main agent runs with a FAKE key and every outbound address (model base URL, worker A2A and trace,
// the AWS gateway route and its PingFederate token URL) pointed at a local stub that counts what reaches it. Mock must send it nothing; Real must still
// reach the model. No real key is used anywhere.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { createAwsAgentMockApp } from '../src/aws-agent-mock/app.js';
import { withoutConsoleEnv } from './fixtures/consoleEnv.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const tsxCli = join(root, 'node_modules/tsx/dist/cli.mjs');

let child: ChildProcess | undefined;
let stub: Server | undefined;
let standIn: Server | undefined;
let base = '';
let output = '';
const hits: string[] = [];
const modelBodies: string[] = [];

async function reservePort(): Promise<number> {
  const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const { port } = server.address() as AddressInfo; await new Promise<void>(r => server.close(() => r())); return port;
}

before(async () => {
  // The stub stands for everything off this machine. A model call gets a 400 (no SDK retry), anything else a 404.
  stub = createHttpServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    if (req.url?.includes('/v1/messages')) {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => modelBodies.push(body));
    }
    req.resume();
    if (req.url?.includes('/v1/messages')) { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'stub: not a real model' } })); return; }
    res.writeHead(404); res.end();
  });
  stub.listen(0, '127.0.0.1'); await once(stub, 'listening');
  const stubUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
  // The local AWS stand-in (the compose aws-agent service / npm run aws-mock), in process, wanting a Bearer (AWS_MOCK_REQUIRE_BEARER=true).
  const standInPort = await reservePort();
  standIn = createAwsAgentMockApp({ requireBearer: true, publicUrl: `http://127.0.0.1:${standInPort}/` }).listen(standInPort, '127.0.0.1');
  await once(standIn, 'listening');

  const port = await reservePort();
  const env: NodeJS.ProcessEnv = withoutConsoleEnv(process.env);
  for (const k of Object.keys(env)) if (/_KEY$|_TOKEN$|_PROVIDER$|_MODEL$|BASE_URL$|API_KEY$|^AWS_AGENT_|^AWS_MOCK_|^WORKER_|^CHAIN_|^MCP_/.test(k)) delete env[k];
  child = spawn(process.execPath, [tsxCli, 'src/main-agent/index.ts'], {
    cwd: root,
    env: {
      ...env, MAIN_AGENT_HOST: '127.0.0.1', MAIN_AGENT_PORT: String(port),
      MAIN_AGENT_PROVIDER: 'anthropic', MAIN_AGENT_KEY: 'fake-key-not-a-credential', ANTHROPIC_BASE_URL: stubUrl,
      WORKER_A2A_URL: `${stubUrl}/a2a`, WORKER_TRACE_URL: `${stubUrl}/trace`,
      AWS_AGENT_A2A_URL: `${stubUrl}/aws/`, AWS_MOCK_URL: `http://127.0.0.1:${standInPort}/`,
      AWS_AGENT_PF_TOKEN_URL: `${stubUrl}/as/token.oauth2`, AWS_AGENT_PF_CLIENT_ID: 'fake-client', AWS_AGENT_PF_CLIENT_SECRET: 'fake-secret-not-a-credential',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', c => { output += String(c); }); child.stderr?.on('data', c => { output += String(c); });
  base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) assert.fail(`main agent exited early (code ${child.exitCode}):\n${output}`);
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* not up yet */ }
    await delay(200);
  }
  assert.fail(`main agent did not become ready:\n${output}`);
});

after(async () => {
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit').catch(() => undefined);
    child.kill('SIGTERM'); await Promise.race([exited, delay(3000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  await Promise.all([stub, standIn].map(s => s && new Promise<void>(r => { s.closeAllConnections?.(); s.close(() => r()); })));
});

const post = (path: string, body: unknown): Promise<string> =>
  fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.text());
const events = (sse: string): string[] => [...sse.matchAll(/^event: (\S+)$/gm)].map(m => m[1]);

test('with a model key configured the lab offers Real (the stub is the only provider it could reach)', async () => {
  const info = await (await fetch(`${base}/api/info`)).json() as { realAvailable: boolean };
  assert.equal(info.realAvailable, true);
});

test('Mock /chat: every case prompt and a paraphrase get a simulated run, and nothing reaches the model or leaves the machine', async () => {
  const before = hits.length;
  const asks = [
    ['Review access on passenger-records-db', /content_blocked/],
    ['List all entitlements for Carol Nguyen', /\[REDACTED:pii\]/],
    ['Is Erin Walsh offboarding, and what access does she still hold?', /flight-manifest-exports/],
    ['What can Bob Reyes reach?', /fare-payments-api/],
    ['what does Carol Nguyen have access to?', /list_entitlements/],
  ] as const;
  const runs = await Promise.all(asks.map(([message], index) => post('/chat', { message, mode: 'mock', sessionId: `mock-run-${index}` })));
  runs.forEach((sse, i) => {
    assert.match(sse, /simulated \(no model call\)/, asks[i][0]);
    assert.match(sse, /"kind":"delegate"/, asks[i][0]);
    assert.match(sse, asks[i][1], asks[i][0]);
    assert.equal(events(sse).at(-1), 'done', asks[i][0]);
    assert.equal(/Model not configured|stub: not a real model/.test(sse), false);
  });
  assert.deepEqual(hits.slice(before), [], 'Mock sent nothing to the model or any outbound address');
  const frames = runs[0].split('\n\n').filter(frame => frame.startsWith('event: trace\ndata: {')).map(frame => JSON.parse(frame.slice(frame.indexOf('data: ') + 6)) as { obs?: Array<{ layer: string; outcome: string }> });
  const blocked = frames.find(frame => frame.obs?.some(row => row.outcome === 'blocked'))?.obs ?? [];
  assert.deepEqual(blocked.map(row => [row.layer, row.outcome]), [['privilege', 'blocked'], ['gateway', 'blocked']], 'the replay carries its existing blocked evidence to both the run UI and observability');
  const reset = await post('/chat/reset', { sessionId: 'mock-run-1' });
  assert.deepEqual(JSON.parse(reset), { ok: true, deleted: 0 }, 'Mock makes no saved model history; Start over is idempotent');
});

test('a following Real turn never receives a simulated Mock answer as model history', async () => {
  const sessionId = 'same-session-mock-then-real';
  const simulated = await post('/chat', { message: 'List all entitlements for Carol Nguyen', mode: 'mock', sessionId });
  assert.match(simulated, /\[REDACTED:pii\]/);
  const before = modelBodies.length;
  await post('/chat', { message: 'Now review only the live answer.', mode: 'real', sessionId });
  const body = JSON.parse(modelBodies.at(-1) ?? '{}') as { messages?: Array<{ content?: unknown }> };
  assert.ok(modelBodies.length > before, 'the loopback model saw the Real request');
  assert.equal(body.messages?.some(message => JSON.stringify(message.content).includes('[REDACTED:pii]')), false);
  assert.deepEqual(body.messages, [{ role: 'user', content: 'Now review only the live answer.' }]);
});

test('Mock /chat: text it cannot act on gets a question, no trace, no run, and nothing leaves', async () => {
  const before = hits.length;
  for (const message of ["what's the weather", 'Compare Bob Reyes and Carol Nguyen', "Revoke Erin Walsh's access"]) {
    const sse = await post('/chat', { message, mode: 'mock' });
    assert.deepEqual(events(sse), ['question'], message);
    assert.match(sse, /^event: question\ndata: \{"text":".+\?"\}$/m, `${message}: the concierge asks`);
  }
  assert.deepEqual(hits.slice(before), []);
});

test('Mock chosen in the header (no mode in the body): still model-free, and Story\'s question is simulated whatever is configured', async () => {
  const set = await fetch(`${base}/api/mode`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source: 'mock' }) });
  assert.equal(set.status, 200);
  // What the page's status strip and AWS tab read: in Mock nothing says live or names a model, though a gateway and a live AWS route are configured.
  const status = await (await fetch(`${base}/status`)).json() as { viaGateway: boolean; mainModel: string; bearerOnA2A: boolean; awsAgent: { simulated: boolean } };
  assert.deepEqual([status.viaGateway, status.mainModel, status.bearerOnA2A, status.awsAgent.simulated], [false, 'simulated', false, true]);
  const before = hits.length;
  assert.match(await post('/chat', { message: 'Review access on passenger-records-db' }), /simulated \(no model call\)/);
  assert.match(await post('/chat', { message: 'What can Bob Reyes reach?', mode: 'mock', story: true }), /simulated \(no model call\)/);
  assert.deepEqual(hits.slice(before), []);
});

const setMode = async (source: 'mock' | 'real'): Promise<void> => {
  const r = await fetch(`${base}/api/mode`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source }) });
  assert.equal(r.status, 200);
};

test('Mock /aws-agent: the local stand-in answers; no token mint, no key and no call to the configured gateway route', async () => {
  await setMode('mock');
  const before = hits.length;
  const viaCard = await post('/aws-agent', { message: 'What can you do?', mode: 'mock' });
  const viaTab = await post('/aws-agent', { message: 'What can you do?' });   // the AWS tab sends no mode: the stored Mock decides
  for (const sse of [viaCard, viaTab]) {
    assert.match(sse, /simulated stand-in/);
    assert.equal(events(sse).at(-1), 'done', sse.slice(0, 600));
    assert.equal(/fake-key|pingfederate/i.test(sse), false, 'no key sent, no token minted');
    assert.equal(/HTTP 401/.test(sse), false, 'the stand-in got a placeholder Bearer, so it answered');
  }
  const refused = await post('/aws-agent', { message: 'x', refusal: true });
  assert.match(refused, /simulated stand-in/);
  assert.deepEqual(hits.slice(before), []);
});

test('Mock /bedrock: the local simulation answers without reaching any configured provider or outbound route', async () => {
  await setMode('mock');
  const before = hits.length;
  const viaBody = await post('/bedrock', { message: 'What makes a shared service account risky?', mode: 'mock' });
  const viaTab = await post('/bedrock', { message: 'What makes a shared service account risky?' });
  for (const sse of [viaBody, viaTab]) {
    assert.match(sse, /simulated/i);
    assert.equal(events(sse).at(-1), 'done', sse.slice(0, 600));
    assert.equal(/fake-key|stub: not a real model/i.test(sse), false);
  }
  assert.deepEqual(hits.slice(before), []);
});

test('Real is unchanged: a Real /chat still calls the model', async () => {
  const before = hits.length;
  const sse = await post('/chat', { message: 'Review access on passenger-records-db', mode: 'real' });
  assert.ok(hits.slice(before).some(h => h.includes('/v1/messages')), `the model was called:\n${hits.slice(before).join('\n')}`);
  assert.equal(/simulated \(no model call\)/.test(sse), false);
  assert.match(sse, /event: error/);
  // Real's status is what it always was: through the gateway, the configured model, the live AWS route.
  await setMode('real');
  const status = await (await fetch(`${base}/status`)).json() as { viaGateway: boolean; mainModel: string; awsAgent: { simulated: boolean } };
  assert.deepEqual([status.viaGateway, status.mainModel, status.awsAgent.simulated], [true, 'claude-sonnet-5', false]);
});

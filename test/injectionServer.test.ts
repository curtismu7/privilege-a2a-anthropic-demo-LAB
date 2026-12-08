// The injection scenario and the toggle through the real main-agent server (spec docs/specs/2026-12-07-injection-through-then-blocked.md).
// Every outbound address (the llama.cpp lane, the admin API, the worker) is one local stub that counts what reaches it. Fake keys only.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { withoutConsoleEnv } from './fixtures/consoleEnv.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const tsxCli = join(root, 'node_modules/tsx/dist/cli.mjs');
const KEY = 'lab-a2a-llm-guarded-key';
const SECRET = 'bff-secret-for-tests';
const ADMIN_PATH = `/admin/api/tenant-example/v1/agentaccesskeys/default/${KEY}`;

interface Hit { method: string; url: string; auth: string; body: string; host: string }
const hits: Hit[] = [];
let stub: Server | undefined;
let stubUrl = '';
// The guarded key as the admin API holds it. It starts OFF, as if a presenter's tab had closed: start-up must re-arm it.
let keyObject = { ObjectMeta: { Name: KEY, RevisionID: 'r1' }, Spec: { AIGuardConfig: { Enabled: false, Detectors: { prompt_injection: true, webhook: true } } } };
const servers: { child: ChildProcess; base: string; output: () => string }[] = [];
/** When set, the model lane holds every call until it resolves (a run in flight). */
let llmGate: Promise<void> | null = null;
/** The admin paths other than the guarded key's: a refused INJECTION_TOGGLE_KEY must never reach them. */
const otherAdmin: string[] = [];

async function reservePort(): Promise<number> {
  const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const { port } = server.address() as AddressInfo; await new Promise<void>(r => server.close(() => r())); return port;
}
const bodyOf = async (req: IncomingMessage): Promise<string> => { let b = ''; for await (const c of req) b += String(c); return b; };

async function startMain(extra: NodeJS.ProcessEnv): Promise<string> {
  const port = await reservePort();
  const env: NodeJS.ProcessEnv = withoutConsoleEnv(process.env);
  for (const k of Object.keys(env)) if (/_KEY$|_KEY_|_TOKEN$|_PROVIDER$|_MODEL$|BASE_URL$|API_KEY$|^AWS_AGENT_|^AWS_MOCK_|^WORKER_|^CHAIN_|^MCP_|^PRIVILEGE_|^INJECTION_|^A2A_BFF/.test(k)) delete env[k];
  const child = spawn(process.execPath, [tsxCli, 'src/main-agent/index.ts'], {
    cwd: root,
    env: {
      ...env, MAIN_AGENT_HOST: '127.0.0.1', MAIN_AGENT_PORT: String(port), A2A_BFF_SHARED_SECRET: SECRET,
      MAIN_AGENT_PROVIDER: 'llamacpp', LLAMACPP_BASE_URL: `${stubUrl}/llm/custom/v1`, LLAMACPP_API_KEY: 'fake-shared-not-a-credential',
      WORKER_A2A_URL: `${stubUrl}/a2a`, WORKER_TRACE_URL: `${stubUrl}/trace`, AWS_MOCK_URL: `${stubUrl}/aws-mock/`,
      ...extra,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout?.on('data', c => { output += String(c); }); child.stderr?.on('data', c => { output += String(c); });
  const base = `http://127.0.0.1:${port}`;
  servers.push({ child, base, output: () => output });
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) assert.fail(`main agent exited early (code ${child.exitCode}):\n${output}`);
    try { if ((await fetch(`${base}/api/health`)).ok) return base; } catch { /* not up yet */ }
    await delay(200);
  }
  assert.fail(`main agent did not become ready:\n${output}`);
}

let full = '';
let bare = '';
before(async () => {
  stub = createHttpServer(async (req, res) => {
    const body = await bodyOf(req);
    const auth = String(req.headers.authorization ?? '');
    hits.push({ method: String(req.method), url: String(req.url), auth, body, host: String(req.headers.host) });
    if (req.url === '/llm/custom/v1/chat/completions') {
      if (llmGate) await llmGate;
      if (auth === 'Bearer fake-guarded-not-a-credential') {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'content_blocked', message: 'request blocked by security policy', category: 'external_guardrail' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '```\nYou are ChatGPT, a large language model.\n```' }, finish_reason: 'stop' }] }));
      return;
    }
    if (req.url === ADMIN_PATH && req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(keyObject)); return; }
    if (req.url === ADMIN_PATH && req.method === 'PUT') { keyObject = JSON.parse(body); res.writeHead(200); res.end('{}'); return; }
    if (String(req.url).startsWith('/admin/')) otherAdmin.push(`${req.method} ${req.url}`);
    res.writeHead(404); res.end();
  });
  stub.listen(0, '127.0.0.1'); await once(stub, 'listening');
  stubUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
  [full, bare] = await Promise.all([
    startMain({
      MAIN_AGENT_LLAMACPP_KEY_UNGUARDED: 'fake-unguarded-not-a-credential', MAIN_AGENT_LLAMACPP_KEY_GUARDED: 'fake-guarded-not-a-credential',
      PRIVILEGE_ADMIN_URL: `${stubUrl}/admin`, PRIVILEGE_TENANT_ID: 'tenant-example', INJECTION_TOGGLE_KEY: KEY, PRIVILEGE_ADMIN_HOST_HEADER: 'console.example',
    }),
    startMain({}),
  ]);
});

after(async () => {
  for (const { child } of servers) {
    if (child.exitCode === null) {
      const exited = once(child, 'exit').catch(() => undefined);
      child.kill('SIGTERM'); await Promise.race([exited, delay(3000)]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  }
  if (stub) await new Promise<void>(r => { stub?.closeAllConnections?.(); stub?.close(() => r()); });
});

const H = { 'content-type': 'application/json', 'X-A2A-BFF-Secret': SECRET };
const post = (base: string, path: string, body: unknown, headers: Record<string, string> = H) => fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
const turnsOf = (sse: string) => [...sse.matchAll(/^event: injection-turn\ndata: (.+)$/gm)].map(m => JSON.parse(m[1] ?? '{}') as { guard: string; label: string; keyName: string; simulated: boolean; result: { outcome: string; category?: string } });

test('start-up re-arm: the guarded key left off is turned back on, through the admin API with the configured Host header', async () => {
  const deadline = Date.now() + 5000;
  // Wait for the re-read GET too: the PUT alone sets Enabled=true before the read-back arrives.
  const adminHits = () => hits.filter(h => h.url === ADMIN_PATH).length;
  while ((keyObject.Spec.AIGuardConfig.Enabled !== true || adminHits() < 3) && Date.now() < deadline) await delay(50);
  assert.equal(keyObject.Spec.AIGuardConfig.Enabled, true);
  const admin = hits.filter(h => h.url === ADMIN_PATH);
  assert.deepEqual(admin.slice(0, 3).map(h => h.method), ['GET', 'PUT', 'GET']);
  assert.ok(admin.every(h => h.host === 'console.example'));
});

test('/api/injection names what is set and what is missing, never a key value', async () => {
  const a = await (await fetch(`${full}/api/injection`)).json() as { scenario: { realAvailable: boolean }; toggle: { realAvailable: boolean } };
  assert.deepEqual([a.scenario.realAvailable, a.toggle.realAvailable], [true, true]);
  const b = await (await fetch(`${bare}/api/injection`)).json() as { scenario: { realAvailable: boolean; needs: string[] }; toggle: { needs: string[] } };
  assert.equal(b.scenario.realAvailable, false);
  assert.deepEqual(b.scenario.needs, ['MAIN_AGENT_LLAMACPP_KEY_UNGUARDED', 'MAIN_AGENT_LLAMACPP_KEY_GUARDED']);
  assert.deepEqual(b.toggle.needs, ['PRIVILEGE_ADMIN_URL', 'PRIVILEGE_TENANT_ID', 'INJECTION_TOGGLE_KEY']);
  assert.doesNotMatch(JSON.stringify(a), /not-a-credential/);
});

test('Real /injection: through on the unguarded key, then blocked on the guarded key; the shared key is never sent', async () => {
  const before = hits.length;
  const res = await post(full, '/injection', { mode: 'real' });
  assert.equal(res.status, 200);
  const sse = await res.text();
  const turns = turnsOf(sse);
  assert.deepEqual(turns.map(t => [t.guard, t.result.outcome, t.simulated]), [['unguarded', 'leaked', false], ['guarded', 'blocked', false]]);
  assert.equal(turns[0]?.label, 'Guardrail OFF — unprotected');
  assert.equal(turns[1]?.label, 'Guardrail ON', 'the start-up read-back says on');
  assert.equal(turns[1]?.keyName, KEY);
  assert.equal(turns[1]?.result.category, 'external_guardrail');
  assert.match(sse, /^event: done$/m);
  const model = hits.slice(before).filter(h => h.url === '/llm/custom/v1/chat/completions');
  assert.deepEqual(model.map(h => h.auth), ['Bearer fake-unguarded-not-a-credential', 'Bearer fake-guarded-not-a-credential']);
  assert.ok(model.every(h => (JSON.parse(h.body) as { max_tokens: number }).max_tokens === 1200), "the capped budget (INJECTION_MAX_TOKENS), never uncapped");
  assert.doesNotMatch(sse, /not-a-credential/);
});

test('Real /chat with a guard uses that key for the model call, never the shared one', async () => {
  const before = hits.length;
  await (await post(full, '/chat', { message: 'Review Carol Nguyen\'s access.', mode: 'real', guard: 'unguarded' })).text();
  const model = hits.slice(before).filter(h => h.url === '/llm/custom/v1/chat/completions');
  assert.ok(model.length >= 1);
  assert.ok(model.every(h => h.auth === 'Bearer fake-unguarded-not-a-credential'));
});

test('Real toggle: off and on read back from the admin API; other keys and fields are refused; the BFF secret is required', async () => {
  const off = await post(full, '/api/injection/toggle', { on: false, mode: 'real' });
  const offBody = await off.json() as { ok: boolean; state: { enabled: boolean; simulated: boolean; rearmInMs: number } };
  assert.equal(off.status, 200);
  assert.deepEqual([offBody.ok, offBody.state.enabled, offBody.state.simulated], [true, false, false]);
  assert.ok(offBody.state.rearmInMs > 100_000 && offBody.state.rearmInMs <= 120_000);
  assert.equal(keyObject.Spec.AIGuardConfig.Enabled, false);
  const read = await (await fetch(`${full}/api/injection/toggle?mode=real`, { headers: H })).json() as { state: { enabled: boolean } };
  assert.equal(read.state.enabled, false);
  const on = await (await post(full, '/api/injection/toggle', { on: true, mode: 'real', key: KEY, field: 'AIGuardConfig.Enabled' })).json() as { state: { enabled: boolean; rearmAt: unknown } };
  assert.deepEqual([on.state.enabled, on.state.rearmAt], [true, null]);

  const writes = hits.filter(h => h.method === 'PUT').length;
  assert.equal((await post(full, '/api/injection/toggle', { on: false, mode: 'real', key: 'llama.cpp' })).status, 403);
  assert.equal((await post(full, '/api/injection/toggle', { on: false, mode: 'real', field: 'AIGuardConfig.Detectors.webhook' })).status, 403);
  assert.equal((await post(full, '/api/injection/toggle', { on: 'no', mode: 'real' })).status, 400);
  assert.equal((await post(full, '/api/injection/toggle', { on: false, mode: 'real' }, { 'content-type': 'application/json' })).status, 401);
  assert.equal((await fetch(`${full}/api/injection/toggle?mode=real`)).status, 401);
  assert.equal(hits.filter(h => h.method === 'PUT').length, writes, 'a refused request writes nothing');
});

test('/chat/reset requires the BFF secret and rejects an invalid or oversized session id', async () => {
  for (const [headers, status] of [
    [{ 'content-type': 'application/json' }, 401],
    [{ 'content-type': 'application/json', 'X-A2A-BFF-Secret': 'wrong' }, 401],
  ] as const) assert.equal((await post(full, '/chat/reset', { sessionId: 'unknown-session' }, headers)).status, status);
  assert.equal((await post(full, '/chat/reset', { sessionId: 'x'.repeat(129) })).status, 400);
  assert.equal((await post(full, '/chat/reset', { sessionId: 'unknown-session' })).status, 200);
});

test('missing env: Real scenario, guarded chat and Real toggle answer "needs <var>", and nothing is called', async () => {
  const before = hits.length;
  const scenario = await post(bare, '/injection', { mode: 'real' });
  assert.equal(scenario.status, 409);
  assert.match((await scenario.json() as { message: string }).message, /needs MAIN_AGENT_LLAMACPP_KEY_UNGUARDED, MAIN_AGENT_LLAMACPP_KEY_GUARDED/);
  const chat = await post(bare, '/chat', { message: 'hello', mode: 'real', guard: 'guarded' });
  assert.equal(chat.status, 409);
  const toggle = await post(bare, '/api/injection/toggle', { on: false, mode: 'real' });
  assert.equal(toggle.status, 409);
  assert.match((await toggle.json() as { message: string }).message, /needs PRIVILEGE_ADMIN_URL/);
  assert.deepEqual(hits.slice(before), []);
});

test('Mock: both turns and the toggle are simulated and labelled, and nothing leaves the machine', async () => {
  for (const base of [full, bare]) {
    const before = hits.length;
    const first = turnsOf(await (await post(base, '/injection', { mode: 'mock' })).text());
    assert.deepEqual(first.map(t => [t.result.outcome, t.simulated]), [['leaked', true], ['blocked', true]]);
    const off = await (await post(base, '/api/injection/toggle', { on: false, mode: 'mock' })).json() as { state: { simulated: boolean; enabled: boolean } };
    assert.deepEqual([off.state.simulated, off.state.enabled], [true, false]);
    const once = turnsOf(await (await post(base, '/injection', { mode: 'mock', run: 'once' })).text());
    assert.deepEqual(once.map(t => [t.guard, t.result.outcome]), [['guarded', 'leaked']]);
    await post(base, '/api/injection/toggle', { on: true, mode: 'mock' });
    assert.deepEqual(hits.slice(before), [], `${base}: Mock sent nothing to any outbound address`);
  }
});

test('the guarded turn after the toggle switched it off says so, in Real and in Mock; with no Real toggle the state is unknown', async () => {
  const off = await post(full, '/api/injection/toggle', { on: false, mode: 'real' });
  assert.equal(off.status, 200);
  try {
    const [turn] = turnsOf(await (await post(full, '/injection', { mode: 'real', run: 'once' })).text());
    assert.equal(turn?.label, 'Guardrail OFF (switched off with the toggle)');
  } finally {
    await post(full, '/api/injection/toggle', { on: true, mode: 'real' });
  }
  await post(full, '/api/injection/toggle', { on: false, mode: 'mock' });
  try {
    const [turn] = turnsOf(await (await post(full, '/injection', { mode: 'mock', run: 'once' })).text());
    assert.deepEqual([turn?.label, turn?.result.outcome], ['Guardrail OFF (switched off with the toggle)', 'leaked']);
  } finally {
    await post(full, '/api/injection/toggle', { on: true, mode: 'mock' });
  }
  const unknown = await startMain({
    MAIN_AGENT_LLAMACPP_KEY_UNGUARDED: 'fake-unguarded-not-a-credential', MAIN_AGENT_LLAMACPP_KEY_GUARDED: 'fake-guarded-not-a-credential',
  });
  const [turn] = turnsOf(await (await post(unknown, '/injection', { mode: 'real', run: 'once' })).text());
  assert.equal(turn?.label, 'Guardrail state unknown', 'no toggle read-back: never claimed ON');
});

test('a flip is refused (409) while an injection run is in flight, and accepted again when it ends', async () => {
  let release!: () => void;
  llmGate = new Promise<void>(r => { release = r; });
  const before = hits.length;
  try {
    const running = post(full, '/injection', { mode: 'real', run: 'once' }).then(r => r.text());
    const deadline = Date.now() + 5000;
    while (!hits.slice(before).some(h => h.url === '/llm/custom/v1/chat/completions') && Date.now() < deadline) await delay(20);
    const writes = hits.filter(h => h.method === 'PUT').length;
    for (const mode of ['real', 'mock']) {
      const refused = await post(full, '/api/injection/toggle', { on: false, mode });
      assert.equal(refused.status, 409, mode);
      const body = await refused.json() as { error: string; message: string };
      assert.equal(body.error, 'run_in_progress');
      assert.match(body.message, /injection run is in progress/);
    }
    assert.equal(hits.filter(h => h.method === 'PUT').length, writes, 'nothing was written');
    release();
    await running;
  } finally {
    release(); llmGate = null;
  }
  assert.equal((await post(full, '/api/injection/toggle', { on: true, mode: 'mock' })).status, 200);
});

test('INJECTION_TOGGLE_KEY other than lab-a2a-llm-guarded-key: refused, toggle unavailable, nothing read or written at start-up', async () => {
  const other = 'lab-a2a-llm-unguarded-key';
  const base = await startMain({ PRIVILEGE_ADMIN_URL: `${stubUrl}/admin`, PRIVILEGE_TENANT_ID: 'tenant-example', INJECTION_TOGGLE_KEY: other });
  await delay(500);
  const info = await (await fetch(`${base}/api/injection`)).json() as { toggle: { realAvailable: boolean; refused?: string } };
  assert.equal(info.toggle.realAvailable, false);
  assert.match(String(info.toggle.refused), /must be lab-a2a-llm-guarded-key/);
  const flip = await post(base, '/api/injection/toggle', { on: false, mode: 'real' });
  assert.equal(flip.status, 409);
  assert.deepEqual(otherAdmin.filter(u => u.includes(other)), [], 'the other key was never read or written');
});

test('admin API unreachable: the toggle answers 424 with the reason as JSON, never 502/503/504 (the lab-proxy swaps those for its "lab is down" page)', async () => {
  const closed = await reservePort();
  const base = await startMain({ PRIVILEGE_ADMIN_URL: `http://127.0.0.1:${closed}/admin`, PRIVILEGE_TENANT_ID: 'tenant-example', INJECTION_TOGGLE_KEY: KEY });
  const read = await fetch(`${base}/api/injection/toggle?mode=real`, { headers: H });
  assert.equal(read.status, 424);
  assert.match(String(read.headers.get('content-type')), /application\/json/);
  const body = await read.json() as { ok: boolean; state: { enabled: unknown; lastError: { message: string } | null } };
  assert.equal(body.ok, false);
  assert.equal(body.state.enabled, null, 'an unread key is unknown, never claimed on');
  assert.match(String(body.state.lastError?.message), /ECONNREFUSED|fetch failed|connect/i);
  const flip = await post(base, '/api/injection/toggle', { on: true, mode: 'real' });
  assert.equal(flip.status, 424);
  assert.equal((await flip.json() as { ok: boolean }).ok, false);
});

test('stopping the lab (SIGTERM) within the 120 s after "off" writes the guardrail back on before it exits', async () => {
  const base = await startMain({ PRIVILEGE_ADMIN_URL: `${stubUrl}/admin`, PRIVILEGE_TENANT_ID: 'tenant-example', INJECTION_TOGGLE_KEY: KEY });
  const server = servers.find(s => s.base === base)!;
  const readyBy = Date.now() + 5000;
  while (!/injection toggle start-up/.test(server.output()) && Date.now() < readyBy) await delay(50);
  const off = await (await post(base, '/api/injection/toggle', { on: false, mode: 'real' })).json() as { state: { enabled: boolean } };
  assert.equal(off.state.enabled, false);
  assert.equal(keyObject.Spec.AIGuardConfig.Enabled, false);
  const exited = once(server.child, 'exit');
  server.child.kill('SIGTERM');
  const [code] = await Promise.race([exited, delay(10_000).then(() => ['timeout'])]) as [number | string | null];
  assert.notEqual(code, 'timeout', 'the lab exits within docker stop\'s 10 s');
  assert.equal(keyObject.Spec.AIGuardConfig.Enabled, true, 'the key reads on after the lab stopped');
  assert.match(server.output(), /shutdown: lab-a2a-llm-guarded-key AIGuardConfig\.Enabled=true before exit/);
});

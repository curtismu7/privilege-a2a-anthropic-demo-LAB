// The live guardrail toggle (spec docs/specs/2026-12-07-injection-through-then-blocked.md, design (B), Q2, Q3): one key, one field,
// GET-modify-PUT then re-read, serialized, re-armed after 120 s and at start-up, failures shown. The admin API is a stub; no real host.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { RequestOptions } from 'node:https';
import { mock, test } from 'node:test';

import { ADMIN_TIMEOUT_MS,
  adminTransport, allowListError, createInjectionToggle, mockBackend, REARM_MS, realBackend, rearmOnShutdown, TOGGLE_FIELD, TOGGLE_KEY, toggleSettings,
  type AdminTransport, type ToggleSettings,
} from '../src/injectionToggle.js';

const KEY = 'lab-a2a-llm-guarded-key';
const ENV = { PRIVILEGE_ADMIN_URL: 'https://console.example:8643', PRIVILEGE_TENANT_ID: 'tenant-example', INJECTION_TOGGLE_KEY: KEY };
const PATH = `/api/tenant-example/v1/agentaccesskeys/default/${KEY}`;

function keyObject(enabled: boolean) {
  return {
    ObjectMeta: { Name: KEY, Namespace: 'default', RevisionID: 'r1' },
    Spec: {
      Scopes: { Elems: ['llm'] }, AllowedModels: { Elems: ['llama.cpp'] },
      AIGuardConfig: { Enabled: enabled, Detectors: { pii: true, prompt_injection: true, webhook: true }, Webhook: { URL: 'http://localhost:8086/inspect', TimeoutMS: 5000, FailClosed: true, Roles: ['user_prompt', 'tool_result'] } },
    },
  };
}

/** A stub admin API holding one key object. `putStatus` fails writes; `ignorePut` accepts them without changing anything. */
function stubAdmin(initial = true, opts: { putStatus?: number; getStatus?: number; ignorePut?: boolean; delayMs?: number } = {}) {
  let stored = keyObject(initial);
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const transport: AdminTransport = async (method, path, body) => {
    calls.push({ method, path, ...(body ? { body: JSON.parse(body) } : {}) });
    if (opts.delayMs) await new Promise(r => setTimeout(r, opts.delayMs));
    if (path !== PATH) return { status: 404, body: '{"message":"no such key"}' };
    if (method === 'GET') return opts.getStatus ? { status: opts.getStatus, body: '{"message":"console down"}' } : { status: 200, body: JSON.stringify(stored) };
    if (opts.putStatus) return { status: opts.putStatus, body: '{"message":"write refused"}' };
    if (!opts.ignorePut) stored = JSON.parse(String(body));
    return { status: 200, body: '{}' };
  };
  return { calls, transport, stored: () => stored, setStored: (enabled: boolean) => { stored = keyObject(enabled); } };
}

const quiet = () => undefined;
const realToggle = (admin: ReturnType<typeof stubAdmin>, rearmMs?: number) =>
  createInjectionToggle({ backend: realBackend(toggleSettings(ENV), admin.transport), keyName: KEY, simulated: false, log: quiet, ...(rearmMs ? { rearmMs } : {}) });

test('settings: all three variables needed; any key but lab-a2a-llm-guarded-key is refused (owner Q2: that key only)', () => {
  assert.equal(TOGGLE_KEY, 'lab-a2a-llm-guarded-key');
  assert.equal(toggleSettings(ENV).available, true);
  assert.deepEqual(toggleSettings({}).needs, ['PRIVILEGE_ADMIN_URL', 'PRIVILEGE_TENANT_ID', 'INJECTION_TOGGLE_KEY']);
  // Other well-formed lab keys too, the unguarded twin first among them.
  for (const bad of ['lab-a2a-llm-unguarded-key', 'lab-banking-full-key', 'lab-a2a-llm-guarded-key-2', 'llama.cpp', 'lab-a2a-llm-main-key/../llama.cpp', 'pgc-agent-llm', 'LAB-A2A-LLM-GUARDED-KEY']) {
    const s = toggleSettings({ ...ENV, INJECTION_TOGGLE_KEY: bad });
    assert.equal(s.available, false, bad);
    assert.match(String(s.refused), /INJECTION_TOGGLE_KEY must be lab-a2a-llm-guarded-key/);
  }
  assert.equal(toggleSettings({ ...ENV, PRIVILEGE_TENANT_ID: '../x' }).available, false);
});

test('allow-list: only the configured key and only AIGuardConfig.Enabled (the webhook detector alone is refused)', () => {
  const s = { keyName: KEY };
  assert.equal(allowListError(s, {}), null);
  assert.equal(allowListError(s, { key: KEY, field: TOGGLE_FIELD }), null);
  assert.match(String(allowListError(s, { key: 'llama.cpp' })), /one key only/);
  assert.match(String(allowListError(s, { key: 'lab-a2a-llm-unguarded-key' })), /one key only/);
  assert.equal(TOGGLE_FIELD, 'AIGuardConfig.Enabled');
  assert.equal(allowListError(s, { field: 'AIGuardConfig.Enabled' }), null);
  // Live 2026-12-07: the webhook detector alone lets the request through, then the built-in detector blocks the response.
  for (const field of ['AIGuardConfig.Detectors.webhook', 'AIGuardConfig.Detectors.prompt_injection', 'AIGuardConfig.Webhook.Roles', 'Enabled', '']) {
    assert.match(String(allowListError(s, { field })), /AIGuardConfig\.Enabled only/, field);
  }
});

test('Real flip: GET-modify-PUT of the whole object, only AIGuardConfig.Enabled changes, then a re-read is the answer', async () => {
  const admin = stubAdmin(true);
  const toggle = realToggle(admin);
  const result = await toggle.set(false);
  assert.equal(result.ok, true);
  assert.equal(result.state.enabled, false);
  assert.equal(result.state.simulated, false);
  assert.deepEqual(admin.calls.map(c => `${c.method} ${c.path}`), [`GET ${PATH}`, `PUT ${PATH}`, `GET ${PATH}`]);
  const expected = keyObject(true); expected.Spec.AIGuardConfig.Enabled = false;
  assert.deepEqual(admin.calls[1]?.body, expected);
  // The detectors (the webhook among them) and the webhook settings are written back unchanged.
  const put = admin.calls[1]?.body as ReturnType<typeof keyObject>;
  assert.deepEqual(put.Spec.AIGuardConfig.Detectors, keyObject(true).Spec.AIGuardConfig.Detectors);
  assert.equal(put.Spec.AIGuardConfig.Detectors.webhook, true);
  assert.deepEqual(put.Spec.AIGuardConfig.Webhook, keyObject(true).Spec.AIGuardConfig.Webhook);
  assert.ok(result.state.rearmInMs !== null && result.state.rearmInMs > 0);
  toggle.dispose();
});

test('Real flip to the state it already has writes nothing', async () => {
  const admin = stubAdmin(true);
  const toggle = realToggle(admin);
  const result = await toggle.set(true);
  assert.equal(result.ok, true);
  assert.deepEqual(admin.calls.map(c => c.method), ['GET', 'GET']);
});

test('read-back is the source of truth: a write that did not take is reported, not claimed', async () => {
  const admin = stubAdmin(true, { ignorePut: true });
  const toggle = realToggle(admin);
  const result = await toggle.set(false);
  assert.equal(result.ok, false);
  assert.equal(result.state.enabled, true);
  assert.match(String(result.error), /still reads Enabled=true/);
  assert.equal(result.state.rearmAt, null);
});

test('write failure: shown with its status, the key re-read, no retry', async () => {
  const admin = stubAdmin(true, { putStatus: 403 });
  const toggle = realToggle(admin);
  const result = await toggle.set(false);
  assert.equal(result.ok, false);
  assert.match(String(result.error), /writing the key returned HTTP 403: write refused/);
  assert.equal(result.state.lastError?.during, 'toggle');
  assert.equal(result.state.enabled, true);
  assert.equal(admin.calls.filter(c => c.method === 'PUT').length, 1);
});

test('a key without a boolean AIGuardConfig.Enabled is never written (a webhook detector alone is not enough)', async () => {
  for (const guard of [{ Detectors: { webhook: true } }, { Enabled: 'true', Detectors: { webhook: true } }, null]) {
    const admin = stubAdmin(true);
    const transport: AdminTransport = async (method, path, body) => (method === 'GET' ? { status: 200, body: JSON.stringify({ ObjectMeta: { Name: KEY }, Spec: { AIGuardConfig: guard } }) } : admin.transport(method, path, body));
    const toggle = createInjectionToggle({ backend: realBackend(toggleSettings(ENV), transport), keyName: KEY, simulated: false, log: quiet });
    const result = await toggle.set(false);
    assert.equal(result.ok, false);
    assert.match(String(result.error), /no boolean AIGuardConfig\.Enabled; nothing was written/);
    assert.equal(admin.calls.length, 0);
    toggle.dispose();
  }
});

test('flips are serialized: concurrent presenters never interleave GET-modify-PUT', async () => {
  const admin = stubAdmin(true, { delayMs: 5 });
  const toggle = realToggle(admin);
  const [a, b] = await Promise.all([toggle.set(false), toggle.set(true)]);
  assert.equal(a.ok && b.ok, true);
  assert.deepEqual(admin.calls.map(c => c.method), ['GET', 'PUT', 'GET', 'GET', 'PUT', 'GET']);
  assert.equal(admin.stored().Spec.AIGuardConfig.Enabled, true);
  assert.equal(b.state.rearmAt, null);
});

test('re-arm: off is turned back on after 120 s; a failed re-arm is shown, not hidden', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const admin = stubAdmin(true);
    const toggle = realToggle(admin);
    await toggle.set(false);
    assert.equal(admin.stored().Spec.AIGuardConfig.Enabled, false);
    mock.timers.tick(REARM_MS - 1);
    await new Promise(setImmediate);
    assert.equal(admin.stored().Spec.AIGuardConfig.Enabled, false);
    mock.timers.tick(1);
    for (let i = 0; i < 10; i += 1) await new Promise(setImmediate);
    assert.equal(admin.stored().Spec.AIGuardConfig.Enabled, true);
    assert.equal(toggle.state().enabled, true);
    assert.equal(toggle.state().rearmAt, null);

    // The console is down when the re-arm fires.
    const down = createInjectionToggle({ backend: realBackend(toggleSettings(ENV), stubAdmin(false, { getStatus: 503 }).transport), keyName: KEY, simulated: false, log: quiet });
    const r = await down.set(true, 're-arm');
    assert.equal(r.ok, false);
    assert.equal(r.state.lastError?.during, 're-arm');
    assert.match(r.state.lastError?.message ?? '', /reading the key returned HTTP 503/);
  } finally {
    mock.timers.reset();
  }
});

test('re-arm: a timed re-arm that fails arms the next one, so the key is not left off with a countdown stuck at 0', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const opts: { putStatus?: number } = {};
    const admin = stubAdmin(true, opts);
    const toggle = realToggle(admin);
    await toggle.set(false);
    const first = toggle.state().rearmAt;
    assert.ok(first);

    // The console refuses writes when the re-arm fires.
    opts.putStatus = 503;
    mock.timers.tick(REARM_MS);
    for (let i = 0; i < 10; i += 1) await new Promise(setImmediate);
    const failed = toggle.state();
    assert.equal(failed.enabled, false);
    assert.equal(failed.lastError?.during, 're-arm');
    assert.ok(failed.rearmAt && failed.rearmAt !== first, 'a new re-arm is armed after the failed one');
    assert.equal(failed.rearmInMs, REARM_MS);

    // A later read of the key, still off, keeps a live countdown.
    delete opts.putStatus;
    const r = await toggle.refresh();
    assert.equal(r.state.enabled, false);
    assert.ok(r.state.rearmInMs !== null && r.state.rearmInMs > 0);

    // The next re-arm succeeds.
    mock.timers.tick(REARM_MS);
    for (let i = 0; i < 10; i += 1) await new Promise(setImmediate);
    assert.equal(admin.stored().Spec.AIGuardConfig.Enabled, true);
    assert.equal(toggle.state().enabled, true);
    assert.equal(toggle.state().rearmAt, null);
    toggle.dispose();
  } finally {
    mock.timers.reset();
  }
});

test('an off write that lands but never answers, with the read-back down too, still arms the re-arm (state shown unknown)', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    let stored: ReturnType<typeof keyObject> = keyObject(true);
    let consoleDown = false;
    let putsLeftUnanswered = 1;
    // Measured live: the console can store a write and then not answer within the limit.
    const transport: AdminTransport = async (method, _path, body) => {
      if (consoleDown) throw new Error('the admin API did not answer within 45 s');
      if (method === 'GET') return { status: 200, body: JSON.stringify(stored) };
      stored = JSON.parse(String(body));
      if (putsLeftUnanswered === 0) return { status: 200, body: '{}' };
      putsLeftUnanswered -= 1; consoleDown = true;
      throw new Error('the admin API did not answer within 45 s');
    };
    const toggle = createInjectionToggle({ backend: realBackend(toggleSettings(ENV), transport), keyName: KEY, simulated: false, log: quiet });
    await toggle.refresh();
    const r = await toggle.set(false);
    assert.equal(r.ok, false);
    assert.equal(stored.Spec.AIGuardConfig.Enabled, false);
    assert.equal(r.state.enabled, null, 'the lab does not keep showing on');
    assert.ok(r.state.rearmAt, 'a re-arm is armed');

    // The console recovers; the re-arm turns the guardrail back on.
    consoleDown = false;
    mock.timers.tick(REARM_MS);
    for (let i = 0; i < 10; i += 1) await new Promise(setImmediate);
    assert.equal(stored.Spec.AIGuardConfig.Enabled, true);
    assert.equal(toggle.state().enabled, true);
    assert.equal(toggle.state().rearmAt, null);
    toggle.dispose();
  } finally {
    mock.timers.reset();
  }
});

test('repeated offs do not extend the re-arm: an off on a key that already reads off keeps the first deadline', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const admin = stubAdmin(true);
    const toggle = realToggle(admin);
    await toggle.set(false);
    const first = toggle.state().rearmAt;
    mock.timers.tick(100_000);
    const again = await toggle.set(false);
    assert.equal(again.ok, true);
    assert.equal(again.state.rearmAt, first, 'the deadline is not pushed back');
    assert.equal(again.state.rearmInMs, REARM_MS - 100_000);
    mock.timers.tick(REARM_MS - 100_000);
    for (let i = 0; i < 10; i += 1) await new Promise(setImmediate);
    assert.equal(admin.stored().Spec.AIGuardConfig.Enabled, true, 'on 120 s after the first off');
    toggle.dispose();
  } finally {
    mock.timers.reset();
  }
});

test('a good read clears an earlier read failure; a failed write stays shown until a write succeeds', async () => {
  const opts: { getStatus?: number; putStatus?: number } = { getStatus: 503 };
  const admin = stubAdmin(true, opts);
  const toggle = realToggle(admin);
  assert.equal((await toggle.refresh()).state.lastError?.during, 'read');
  delete opts.getStatus;
  const ok = await toggle.refresh();
  assert.equal(ok.ok, true);
  assert.equal(ok.state.lastError, null, 'the read failure is gone once the key reads');
  opts.putStatus = 500;
  assert.equal((await toggle.set(false)).state.lastError?.during, 'toggle');
  assert.equal((await toggle.refresh()).state.lastError?.during, 'toggle', 'a read does not hide a failed write');
  toggle.dispose();
});

test('shutdown: a key that reads off is written on before exit', async () => {
  const admin = stubAdmin(true);
  const toggle = realToggle(admin);
  await toggle.set(false);
  let exited = 0;
  const outcome = await rearmOnShutdown(toggle, () => { exited += 1; }, { log: quiet });
  assert.equal(outcome, 'on');
  assert.equal(exited, 1);
  assert.equal(admin.stored().Spec.AIGuardConfig.Enabled, true);
});

test('shutdown: a key that reads on with no re-arm pending is not touched; no toggle at all exits at once', async () => {
  const admin = stubAdmin(true);
  const toggle = realToggle(admin);
  await toggle.refresh();
  const before = admin.calls.length;
  let exited = 0;
  assert.equal(await rearmOnShutdown(toggle, () => { exited += 1; }, { log: quiet }), 'nothing to do');
  assert.equal(admin.calls.length, before, 'nothing written, nothing read');
  assert.equal(await rearmOnShutdown(null, () => { exited += 1; }, { log: quiet }), 'nothing to do');
  assert.equal(exited, 2);
});

test('shutdown: an unread key is re-armed too; a console that never answers still exits by the deadline', async () => {
  const unread = stubAdmin(false);
  assert.equal(await rearmOnShutdown(realToggle(unread), () => undefined, { log: quiet }), 'on', 'never read (null) counts as maybe off');
  assert.equal(unread.stored().Spec.AIGuardConfig.Enabled, true);

  const hanging: AdminTransport = () => new Promise(() => undefined);
  const stuck = createInjectionToggle({ backend: realBackend(toggleSettings(ENV), hanging), keyName: KEY, simulated: false, log: quiet });
  const lines: string[] = [];
  let exited = 0;
  const started = Date.now();
  const outcome = await rearmOnShutdown(stuck, () => { exited += 1; }, { deadlineMs: 100, log: l => lines.push(l) });
  assert.equal(outcome, 'deadline');
  assert.equal(exited, 1);
  assert.ok(Date.now() - started < 1000, 'exits by the deadline');
  assert.match(lines.join('\n'), /did not finish within 0.1 s/);
});

test('shutdown: an off still in flight counts as maybe off; the re-arm is queued behind it and the key ends on', async () => {
  const admin = stubAdmin(true, { delayMs: 100 });
  const toggle = realToggle(admin);
  await toggle.refresh();
  const off = toggle.set(false);   // not awaited: SIGTERM arrives while the off PUT is still out
  let exited = 0;
  const outcome = await rearmOnShutdown(toggle, () => { exited += 1; }, { log: quiet, deadlineMs: 5000 });
  await off;
  assert.equal(outcome, 'on');
  assert.equal(exited, 1);
  assert.equal(admin.stored().Spec.AIGuardConfig.Enabled, true, 'the re-arm ran after the off landed');
});

test('start-up re-arm with the console down arms the next re-arm, so a key left off is retried', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const opts: { getStatus?: number } = { getStatus: 503 };
    const admin = stubAdmin(false, opts);
    const toggle = realToggle(admin);
    const r = await toggle.startup();
    assert.equal(r.ok, false);
    assert.equal(r.state.lastError?.during, 'start-up');
    assert.ok(r.state.rearmAt);
    delete opts.getStatus;
    mock.timers.tick(REARM_MS);
    for (let i = 0; i < 10; i += 1) await new Promise(setImmediate);
    assert.equal(admin.stored().Spec.AIGuardConfig.Enabled, true);
    toggle.dispose();
  } finally {
    mock.timers.reset();
  }
});

test('start-up re-arm: a key left off is turned on; a key already on is not written', async () => {
  const off = stubAdmin(false);
  const r = await realToggle(off).startup();
  assert.equal(r.ok, true);
  assert.equal(off.stored().Spec.AIGuardConfig.Enabled, true);
  assert.deepEqual(off.calls.map(c => c.method), ['GET', 'PUT', 'GET']);
  const on = stubAdmin(true);
  await realToggle(on).startup();
  assert.deepEqual(on.calls.map(c => c.method), ['GET', 'GET']);
});

test('Mock toggle: an in-memory flag, labelled simulated, same re-arm', async () => {
  const backend = mockBackend(true);
  const toggle = createInjectionToggle({ backend, keyName: KEY, simulated: true, log: quiet });
  const r = await toggle.set(false);
  assert.equal(r.state.simulated, true);
  assert.equal(r.state.field, 'AIGuardConfig.Enabled');
  assert.equal(r.state.enabled, false);
  assert.equal(backend.value(), false);
  assert.ok(r.state.rearmAt);
  await toggle.set(true);
  assert.equal(backend.value(), true);
  assert.equal(toggle.state().rearmAt, null);
});

test('transport: dials the configured URL, with the TLS server name and Host header from env, and a session id', async () => {
  const seen: RequestOptions[] = [];
  const fakeRequest = ((options: RequestOptions, onResponse: (res: NodeJS.EventEmitter & { statusCode: number }) => void) => {
    seen.push(options);
    const req = new EventEmitter() as NodeJS.EventEmitter & { write: () => void; end: () => void; destroy: () => void };
    req.write = () => undefined; req.destroy = () => undefined;
    req.end = () => { const res = Object.assign(new EventEmitter(), { statusCode: 200 }); onResponse(res); res.emit('data', Buffer.from('{"ok":1}')); res.emit('end'); };
    return req;
  }) as unknown as typeof import('node:https').request;
  const settings: ToggleSettings = { ...toggleSettings({ ...ENV, PRIVILEGE_ADMIN_URL: 'https://docker-host.example:8643', PRIVILEGE_ADMIN_SERVERNAME: 'console.example', PRIVILEGE_ADMIN_HOST_HEADER: 'console.example' }) };
  const response = await adminTransport(settings, { https: fakeRequest })('GET', PATH);
  assert.equal(response.status, 200);
  assert.equal(seen[0]?.hostname, 'docker-host.example');
  assert.equal(String(seen[0]?.port), '8643');
  assert.equal(seen[0]?.servername, 'console.example');
  const headers = seen[0]?.headers as Record<string, string>;
  assert.equal(headers.Host, 'console.example');
  assert.match(headers['x-procyon-session-id'] ?? '', /^[0-9a-f-]{36}$/);
  assert.equal(seen[0]?.path, PATH);
  // Without the overrides nothing is set: no host is named in code.
  seen.length = 0;
  await adminTransport(toggleSettings(ENV), { https: fakeRequest })('GET', PATH);
  assert.equal(seen[0]?.servername, undefined);
  assert.equal((seen[0]?.headers as Record<string, string>).Host, undefined);
});

test('Real: the tenant shape is required; a flat object or another key name writes nothing', async () => {
  for (const wrong of [
    { Name: KEY, AIGuardConfig: { Enabled: true } },
    { ObjectMeta: { Name: 'lab-other-key' }, Spec: { AIGuardConfig: { Enabled: true } } },
  ]) {
    const writes: string[] = [];
    const transport: AdminTransport = async (method) => { if (method === 'PUT') writes.push(method); return { status: 200, body: JSON.stringify(wrong) }; };
    const toggle = createInjectionToggle({ backend: realBackend(toggleSettings(ENV), transport), keyName: KEY, simulated: false, log: quiet });
    const result = await toggle.set(false);
    assert.equal(result.ok, false);
    assert.deepEqual(writes, []);
    toggle.dispose();
  }
});

test('the admin timeout allows for a slow console (a 10 s limit cut off a write that landed, live)', () => {
  assert.ok(ADMIN_TIMEOUT_MS >= 30_000 && ADMIN_TIMEOUT_MS < REARM_MS);
});

test('a key read on, then a failed read: the state is unknown (enabled null), never the last known on; a pending re-arm is kept', async () => {
  let down = false;
  const transport: AdminTransport = async (method) => {
    if (down) throw new Error('connect ECONNREFUSED 127.0.0.1:8643');
    if (method === 'GET') return { status: 200, body: JSON.stringify(keyObject(true)) };
    return { status: 200, body: '{}' };
  };
  const toggle = createInjectionToggle({ backend: realBackend(toggleSettings(ENV), transport), keyName: KEY, simulated: false, log: quiet });
  assert.equal((await toggle.refresh()).state.enabled, true);
  down = true;
  const r = await toggle.refresh();
  assert.equal(r.ok, false);
  assert.equal(r.state.enabled, null, 'an unread key is unknown, never the last value read');
  assert.equal(r.state.lastError?.during, 'read');
  toggle.dispose();
});


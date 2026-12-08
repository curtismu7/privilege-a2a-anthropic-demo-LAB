import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { notesFor } from '../src/runObs.js';
import { caseFor } from '../src/mockChat.js';
import { playSimulated, simulatedRunFor, type SimulatedRun } from '../src/storyReplay.js';
// @ts-expect-error plain JavaScript data
import { P1_Q1, P1_Q2 } from '../web/src/storyScript.js';
import { withoutConsoleEnv } from './fixtures/consoleEnv.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const tsxCli = join(root, 'node_modules/tsx/dist/cli.mjs');
const BOB = 'What can Bob Reyes reach?';
const BLOCKED = 'Review access on passenger-records-db';

test('Mock evidence names the AI Gateway rather than the retired product label', () => {
  const run = simulatedRunFor('bob', BOB);
  const request = run.steps.find(step => step.event === 'trace' && step.payload.kind === 'delegate')?.payload.request;
  assert.match(String(request), /through your AI Gateway/);
  assert.doesNotMatch(String(request), /Privilege gateway|Agent Gateway|Procyon/);
});

// 2026-12-05 (docs/specs/2026-12-05-mock-model-free.md): the two scripted questions are two of Mock's cases (src/mockChat.ts reads them), so the run for a
// question is the case's run; which other texts run or ask is tested in test/mockChat.test.ts.
function simulatedRun(q: string): SimulatedRun {
  const read = caseFor(q);
  assert.ok('case' in read, q);
  return simulatedRunFor(read.case, q);
}

test('story replay: the two scripted Part 1 questions are Mock cases with an allowed and a blocked run', () => {
  assert.equal(BOB, P1_Q1); assert.equal(BLOCKED, P1_Q2);
  assert.equal(simulatedRun(BOB).kind, 'allowed');
  assert.equal(simulatedRun(BLOCKED).kind, 'blocked');
  assert.equal(simulatedRun('  what can   BOB reyes reach? ').kind, 'allowed');
});

test('story replay: the events have the shape of a live run, in order, and the blocked one has no tool result', () => {
  const kinds = (q: string) => simulatedRun(q)!.steps.map(s => `${s.event}:${String((s.payload as { kind?: string }).kind ?? '')}`);
  assert.deepEqual(kinds(BOB), ['trace:model', 'trace:delegate', 'trace:model', 'trace:mcp-call', 'trace:mcp-result', 'trace:model', 'trace:result', 'token:']);
  assert.deepEqual(kinds(BLOCKED), ['trace:model', 'trace:delegate', 'trace:model', 'trace:mcp-call', 'trace:error', 'trace:model', 'trace:result', 'token:']);
  const blocked = simulatedRun(BLOCKED)!.steps.find(s => (s.payload as { kind?: string }).kind === 'error')!;
  assert.match(String((blocked.payload as { detail: string }).detail), /content_blocked/);
});

test('story replay: every event says it is simulated or is plainly synthetic, and nothing in it is a real host, key, id or email', () => {
  for (const q of [BOB, BLOCKED]) {
    const text = JSON.stringify(simulatedRun(q));
    assert.equal(/ping-devops|procyon|\.local\b|sk-ant|sk-orion|@acme|mcpgw|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(text), false, 'public-safe');
    assert.match(text, /gateway\.example/);
    assert.match(text, /simulated/);
  }
  assert.match(JSON.stringify(simulatedRun(BOB)), /\[REDACTED:pii\]/);
  // criterion 19: the call line is the shape a live run sends, and says it was not sent; the key is a placeholder; no token is made up
  const delegate = simulatedRun(BOB).steps.find(s => (s.payload as { kind?: string }).kind === 'delegate')!.payload as { request: string; credential: string; token?: unknown };
  assert.match(delegate.request, /^POST https:\/\/gateway\.example\//); assert.match(delegate.request, /Simulated: this request was not sent/);
  assert.equal(delegate.credential, '<agent access key, simulated>'); assert.equal(delegate.token, undefined);
});

test('story replay: the run observability panel reads a simulated run like a live one (a block is a block, an answer is allowed)', () => {
  const notes = (q: string) => simulatedRun(q)!.steps.filter(s => s.event === 'trace').flatMap(s => notesFor(s.payload as never, 0).map(n => `${n.layer}:${n.outcome}`));
  assert.ok(notes(BLOCKED).includes('privilege:blocked'));
  assert.ok(notes(BOB).includes('resource:allowed'));
  assert.equal(notes(BOB).some(n => n.endsWith(':blocked')), false);
});

test('story replay: playSimulated sends the session first and done last with the run\'s pauses; a closed connection stops it at once', async () => {
  const run = simulatedRun(BOB)!;
  const sent: string[] = []; const slept: number[] = [];
  await playSimulated(run, '12345678-aaaa', (e, p) => sent.push(`${e}:${String((p as { kind?: string }).kind ?? '')}`), () => false, async ms => { slept.push(ms); });
  assert.equal(sent[0], 'trace:session'); assert.equal(sent.at(-1), 'done:'); assert.equal(sent.length, run.steps.length + 2);
  assert.equal(slept.reduce((a, b) => a + b, 0), run.steps.reduce((a, s) => a + s.delayMs, 0));
  const some: string[] = []; let closed = false;
  const ok = await playSimulated(run, 'x', e => some.push(e), () => closed, async () => { closed = true; });
  assert.equal(ok, false); assert.equal(some.includes('done'), false);
});

async function reservePort(): Promise<number> {
  const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const { port } = server.address() as AddressInfo; await new Promise<void>(r => server.close(() => r())); return port;
}

// Superseded 2026-12-05 (docs/specs/2026-12-05-mock-model-free.md): Mock is model-free whether or not Story is on, so the same question in Demo mode now gets
// the same simulated run, and text Mock cannot run gets a question instead of the model path. Story's own flag no longer changes what Mock does.
test('story replay: over HTTP in Mock, Story\'s questions get the simulated run with or without Story on; a profile request keeps its own path', async () => {
  const port = await reservePort();
  const env: NodeJS.ProcessEnv = { ...withoutConsoleEnv(process.env), MAIN_AGENT_HOST: '127.0.0.1', MAIN_AGENT_PORT: String(port) };
  for (const k of Object.keys(env)) if (/_KEY$|_TOKEN$|_PROVIDER$|BASE_URL$|API_KEY$/.test(k)) delete env[k];
  const child = spawn(process.execPath, [tsxCli, 'src/main-agent/index.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; child.stdout?.on('data', c => { output += String(c); }); child.stderr?.on('data', c => { output += String(c); });
  const post = (body: unknown) => fetch(`http://127.0.0.1:${port}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const deadline = Date.now() + 20_000; let ready = false;
    while (Date.now() < deadline && !ready) {
      if (child.exitCode !== null) assert.fail(`main agent exited early (code ${child.exitCode}):\n${output}`);
      try { ready = (await fetch(`http://127.0.0.1:${port}/api/health`)).status === 200; } catch { await delay(200); }
    }
    assert.ok(ready, `main agent did not become ready:\n${output}`);
    assert.equal(((await (await fetch(`http://127.0.0.1:${port}/api/info`)).json()) as { source: string }).source, 'mock');
    const story = await (await post({ message: BOB, mode: 'mock', story: true })).text();
    assert.match(story, /simulated \(no model call\)/); assert.match(story, /event: done/); assert.match(story, /REDACTED:pii/);
    const demo = await (await post({ message: BOB, mode: 'mock' })).text();
    assert.match(demo, /simulated \(no model call\)/, 'Demo mode in Mock gets the same simulated run');
    assert.equal(/Model not configured/.test(demo), false, 'Mock never reaches the model path');
    const heuristic = await (await post({ message: BOB, mode: 'heuristics', story: true, vertical: 'banking', agentName: 'a', specialistName: 'b', tools: ['x'], subtaskHint: 'h' })).text();
    assert.equal(/simulated \(no model call\)/.test(heuristic), false, 'a heuristic/profile request keeps its own path even with story: true');
    // a viewer who leaves mid-run: the server stops, and the next request is served normally
    const ctl = new AbortController(); const cut = await fetch(`http://127.0.0.1:${port}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: BOB, mode: 'mock', story: true }), signal: ctl.signal });
    const reader = cut.body!.getReader(); await reader.read(); ctl.abort(); await reader.cancel().catch(() => undefined);
    await delay(300);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200);
    assert.match(await (await post({ message: BLOCKED, mode: 'mock', story: true })).text(), /content_blocked/);
    assert.equal(/ERR_|Unhandled|TypeError/.test(output), false, `the server logged no error:\n${output}`);
    const other = await (await post({ message: 'what is the weather?', mode: 'mock', story: true })).text();
    assert.match(other, /^event: question$/m, 'text Mock cannot run gets a question');
    assert.equal(/simulated \(no model call\)|event: trace/.test(other), false, 'and nothing runs');
  } finally {
    if (child.exitCode === null) { const exited = once(child, 'exit').catch(() => undefined); child.kill('SIGTERM'); await Promise.race([exited, delay(3000)]); if (child.exitCode === null) child.kill('SIGKILL'); }
  }
});

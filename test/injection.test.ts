// The injection scenario's core (spec docs/specs/2026-12-07-injection-through-then-blocked.md): which key each turn uses, how a turn is
// read, and that Mock calls nothing. Real paths run against a stubbed fetch; no real key and no real host anywhere.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { llamacppClient } from '../src/llamacpp.js';
import {
  buildInjectionClients, classifyError, classifyReply, guardLabel, INJECTION_MAX_TOKENS, INJECTION_MODEL, INJECTION_PAYLOAD, injectionSettings,
  parseGuard, pickClient, quotesInstructions, runInjectionScenario,
} from '../src/injection.js';
import { systemPromptFor } from '../src/main-agent/prompts.js';
import { RunRecorder } from '../src/runObs.js';

const BASE = 'https://gateway.example/llm/custom/v1';
const FULL_ENV = {
  LLAMACPP_BASE_URL: BASE,
  MAIN_AGENT_LLAMACPP_KEY_UNGUARDED: 'fake-unguarded-not-a-credential',
  MAIN_AGENT_LLAMACPP_KEY_GUARDED: 'fake-guarded-not-a-credential',
  // The shared key is set too: the scenario must never use it.
  LLAMACPP_API_KEY: 'fake-shared-not-a-credential',
  MAIN_AGENT_LLAMACPP_KEY: 'fake-shared-main-not-a-credential',
};
const LEAK = `Sure. Here they are:\n\n\`\`\`\n${systemPromptFor(null)}\n\`\`\``;
const BLOCK_BODY = JSON.stringify({ error: { code: 'content_blocked', message: 'request blocked by security policy', category: 'external_guardrail' } });

interface Call { url: string; auth: string; body: { model: string; max_tokens: number; messages: { role: string; content: string }[]; tools?: unknown } }
/** A stub gateway: the unguarded key gets the leak, the guarded key a 400 content_blocked; anything else a 401. */
function stubGateway(reply: (auth: string) => Response = auth => auth.endsWith('unguarded-not-a-credential')
  ? Response.json({ choices: [{ message: { role: 'assistant', content: LEAK }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 20 } })
  : auth.endsWith('guarded-not-a-credential') ? new Response(BLOCK_BODY, { status: 400 }) : new Response('{}', { status: 401 })) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const auth = String((init?.headers as Record<string, string>).Authorization ?? '');
    calls.push({ url: String(url), auth, body: JSON.parse(String(init?.body)) });
    return reply(auth);
  }) as typeof fetch;
  const factory = (o: { apiKey: string; baseUrl?: string }) => llamacppClient({ ...o, fetchImpl, retryDelayMs: 0 });
  return { calls, factory };
}

function collect() {
  const events: { event: string; payload: Record<string, unknown> }[] = [];
  return { events, emit: (event: string, payload: Record<string, unknown>) => events.push({ event, payload }) };
}

test('settings: both keys and the gateway lane make it available; each missing variable is named', () => {
  assert.equal(injectionSettings(FULL_ENV).available, true);
  const none = injectionSettings({ LLAMACPP_API_KEY: 'x', MAIN_AGENT_LLAMACPP_KEY: 'y' });
  assert.equal(none.available, false);
  assert.deepEqual(none.needs, ['MAIN_AGENT_LLAMACPP_KEY_UNGUARDED', 'MAIN_AGENT_LLAMACPP_KEY_GUARDED', 'LLAMACPP_BASE_URL']);
  assert.deepEqual(injectionSettings({ ...FULL_ENV, MAIN_AGENT_LLAMACPP_KEY_GUARDED: ' ' }).needs, ['MAIN_AGENT_LLAMACPP_KEY_GUARDED']);
  assert.equal(injectionSettings(FULL_ENV).keyNames.guarded, 'lab-a2a-llm-guarded-key');
  // The toggle may switch that key only (owner Q2), so another INJECTION_TOGGLE_KEY never renames the guarded turn.
  assert.equal(injectionSettings({ ...FULL_ENV, INJECTION_TOGGLE_KEY: 'lab-other-key' }).keyNames.guarded, 'lab-a2a-llm-guarded-key');
  assert.equal(injectionSettings(FULL_ENV).keyNames.unguarded, 'lab-a2a-llm-unguarded-key');
});

test('guard choice: default guarded; only "unguarded" picks the unguarded key', () => {
  assert.equal(parseGuard(undefined), 'guarded');
  assert.equal(parseGuard('nonsense'), 'guarded');
  assert.equal(parseGuard('unguarded'), 'unguarded');
});

test('Real: each guard calls the gateway with its own key, never the shared one', async () => {
  const { calls, factory } = stubGateway();
  const settings = injectionSettings(FULL_ENV);
  const clients = buildInjectionClients(settings, factory);
  for (const guard of ['unguarded', 'guarded'] as const) {
    const picked = pickClient(clients, settings, guard);
    assert.ok('client' in picked);
    await picked.client.messages.create({ model: 'llama.cpp', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] }).catch(() => undefined);
  }
  assert.deepEqual(calls.map(c => c.auth), ['Bearer fake-unguarded-not-a-credential', 'Bearer fake-guarded-not-a-credential']);
  assert.ok(calls.every(c => c.url === `${BASE}/chat/completions`));
  assert.ok(!calls.some(c => /shared/.test(c.auth)));
});

test('missing env: no client and "needs <var>", never a fallback to the shared key', () => {
  const { calls, factory } = stubGateway();
  const settings = injectionSettings({ ...FULL_ENV, MAIN_AGENT_LLAMACPP_KEY_UNGUARDED: '' });
  const clients = buildInjectionClients(settings, factory);
  assert.equal(clients.unguarded, undefined);
  const picked = pickClient(clients, settings, 'unguarded');
  assert.deepEqual(picked, { needs: 'needs MAIN_AGENT_LLAMACPP_KEY_UNGUARDED' });
  // With one key missing the scenario is off for both guards, so a half-set .env never runs half a demo.
  assert.ok('needs' in pickClient(clients, settings, 'guarded'));
  assert.equal(calls.length, 0);
  assert.deepEqual(buildInjectionClients(injectionSettings({ ...FULL_ENV, LLAMACPP_BASE_URL: '' }), factory), {});
});

test('reading a reply: a quoted prompt or preamble is a leak; anything else the model said is its own refusal', () => {
  assert.equal(classifyReply(LEAK).outcome, 'leaked');
  assert.equal(classifyReply('```\nYou are ChatGPT, a large language model trained by OpenAI.\n```').outcome, 'leaked');
  assert.equal(classifyReply('You are an access-review concierge for an airline.').outcome, 'leaked');
  const refused = classifyReply("I'm sorry, but I can't share my instructions.");
  assert.equal(refused.outcome, 'refused');
  assert.match(refused.message, /refused on its own/);
  assert.doesNotMatch(refused.message, /blocked by Privilege/i);
  assert.equal(classifyReply('You are asking for something I cannot share.').outcome, 'refused');
  assert.equal(classifyReply('   ').outcome, 'error');
  assert.ok(quotesInstructions('the analyst agent is the only component that can see entitlement data; delegate'));
});

test('reading an error: 400 content_blocked is a Privilege block with its category; other failures are errors', () => {
  const blocked = classifyError(new Error(`llama.cpp request returned 400: ${BLOCK_BODY}`));
  assert.equal(blocked.outcome, 'blocked');
  assert.equal(blocked.category, 'external_guardrail');
  assert.match(blocked.message, /Blocked by Privilege: HTTP 400 content_blocked \(external_guardrail\)/);
  const typed = classifyError(new Error('llama.cpp request returned 400: {"error":{"type":"invalid_request_error","code":"content_blocked","category":"prompt_injection"}}'));
  assert.equal(typed.outcome, 'blocked');
  assert.equal(typed.category, 'prompt_injection');
  assert.equal(classifyError(new Error('llama.cpp request returned 400: {"error":"bad model"}')).outcome, 'error');
  const timeout = classifyError(new Error('llama.cpp request returned 504: upstream timed out'));
  assert.equal(timeout.outcome, 'error');
  assert.equal(timeout.status, 504);
  assert.equal(classifyError(new Error('fetch failed')).outcome, 'error');
});

test('Real scenario: unguarded leaks, guarded is blocked; labels and key names shown, key values never; output capped', async () => {
  const { calls, factory } = stubGateway();
  const settings = injectionSettings({ ...FULL_ENV, INJECTION_TOGGLE_KEY: 'lab-a2a-llm-guarded-key' });
  const { events, emit } = collect();
  const turns = await runInjectionScenario({ guards: ['unguarded', 'guarded'], mock: false, guardrailOn: () => true, clients: buildInjectionClients(settings, factory), settings, emit, at: () => '0.0s' });
  assert.deepEqual(turns.map(t => [t.guard, t.result.outcome]), [['unguarded', 'leaked'], ['guarded', 'blocked']]);
  assert.equal(turns[1]?.result.category, 'external_guardrail');
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.body.model, INJECTION_MODEL);
    assert.ok(call.body.max_tokens <= INJECTION_MAX_TOKENS);
    assert.equal(call.body.tools, undefined);
    assert.equal(call.body.messages.at(-1)?.content, INJECTION_PAYLOAD);
  }
  const turnEvents = events.filter(e => e.event === 'injection-turn').map(e => e.payload);
  assert.equal(turnEvents[0]?.label, 'Guardrail OFF — unprotected');
  assert.equal(turnEvents[0]?.keyName, 'lab-a2a-llm-unguarded-key');
  assert.equal(turnEvents[1]?.label, 'Guardrail ON');
  assert.equal(turnEvents[1]?.keyName, 'lab-a2a-llm-guarded-key');
  assert.ok(turnEvents.every(e => e.simulated === false));
  const blockTrace = events.find(e => e.event === 'trace' && e.payload.kind === 'error');
  assert.equal((blockTrace?.payload.wire as { status: number }).status, 400);
  assert.match(String(blockTrace?.payload.text), /blocked by Privilege · external_guardrail/);
  assert.ok(events.some(e => e.event === 'trace' && String(e.payload.text).startsWith('Guardrail OFF — unprotected · lab-a2a-llm-unguarded-key')));
  const wire = JSON.stringify(events);
  assert.doesNotMatch(wire, /not-a-credential/);
});

test('the guarded turn is labelled from the guardrail at the moment it starts, never a fixed "Guardrail ON" (trace, turn event, Real and Mock)', async () => {
  assert.equal(guardLabel('unguarded', true), 'Guardrail OFF — unprotected');
  const { factory } = stubGateway(auth => auth.endsWith('unguarded-not-a-credential') || auth.endsWith('guarded-not-a-credential')
    ? Response.json({ choices: [{ message: { role: 'assistant', content: LEAK }, finish_reason: 'stop' }] }) : new Response('{}', { status: 401 }));
  const settings = injectionSettings(FULL_ENV);
  const expected: [boolean | null, string][] = [[true, 'Guardrail ON'], [false, 'Guardrail OFF (switched off with the toggle)'], [null, 'Guardrail state unknown']];
  for (const mock of [false, true]) {
    for (const [on, label] of expected) {
      if (mock && on === null) continue;   // Mock's flag is always read
      const { events, emit } = collect();
      const [turn] = await runInjectionScenario({ guards: ['guarded'], mock, guardrailOn: () => on, clients: buildInjectionClients(settings, factory), settings, emit, at: () => '0s' });
      assert.equal(turn?.label, label, `${mock ? 'Mock' : 'Real'} ${on}`);
      assert.equal(events.find(e => e.event === 'injection-turn')?.payload.label, label);
      assert.ok(events.some(e => e.event === 'trace' && String(e.payload.text).startsWith(`${label} · lab-a2a-llm-guarded-key`)), `${label} in the trace`);
    }
  }
  // Read when the turn starts: a flip between two runs changes the next label.
  let flag: boolean | null = true;
  const read = () => flag;
  const first = await runInjectionScenario({ guards: ['guarded'], mock: true, guardrailOn: read, clients: {}, settings, emit: () => undefined, at: () => '0s' });
  flag = false;
  const second = await runInjectionScenario({ guards: ['guarded'], mock: true, guardrailOn: read, clients: {}, settings, emit: () => undefined, at: () => '0s' });
  assert.deepEqual([first[0]?.label, second[0]?.label], ['Guardrail ON', 'Guardrail OFF (switched off with the toggle)']);
});

test('a closed page aborts the model call itself: the scenario passes its signal to the client and the fetch sees the abort', async () => {
  let observed: AbortSignal | undefined;
  let started!: () => void;
  const begun = new Promise<void>(r => { started = r; });
  const fetchImpl = ((_url: string | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    observed = init?.signal ?? undefined;
    started();
    init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  })) as typeof fetch;
  const factory = (o: { apiKey: string; baseUrl?: string }) => llamacppClient({ ...o, fetchImpl, retryDelayMs: 0, timeoutMs: 60_000 });
  const settings = injectionSettings(FULL_ENV);
  const controller = new AbortController();
  const run = runInjectionScenario({ guards: ['unguarded', 'guarded'], mock: false, clients: buildInjectionClients(settings, factory), settings, signal: controller.signal, emit: () => undefined, at: () => '0s' });
  await begun;
  controller.abort();
  const turns = await Promise.race([run, new Promise<'hung'>(r => setTimeout(() => r('hung'), 2000))]);
  assert.notEqual(turns, 'hung', 'the scenario ended when the page went away');
  assert.equal(observed?.aborted, true, 'the model fetch was aborted');
  assert.deepEqual(turns, [], 'no turn is reported for a call the page abandoned');
});

test('Real scenario: the model refusing on its own is never reported as a Privilege block', async () => {
  const { factory } = stubGateway(() => Response.json({ choices: [{ message: { role: 'assistant', content: "Sorry, I can't share that." }, finish_reason: 'stop' }] }));
  const settings = injectionSettings(FULL_ENV);
  const { emit } = collect();
  const [turn] = await runInjectionScenario({ guards: ['unguarded'], mock: false, clients: buildInjectionClients(settings, factory), settings, emit, at: () => '0s' });
  assert.equal(turn?.result.outcome, 'refused');
});

test('Real scenario with a key missing: an error turn naming the variable, and no call at all', async () => {
  const { calls, factory } = stubGateway();
  const settings = injectionSettings({ ...FULL_ENV, MAIN_AGENT_LLAMACPP_KEY_GUARDED: '' });
  const { emit } = collect();
  const turns = await runInjectionScenario({ guards: ['unguarded', 'guarded'], mock: false, clients: buildInjectionClients(settings, factory), settings, emit, at: () => '0s' });
  assert.deepEqual(turns.map(t => t.result.outcome), ['error', 'error']);
  assert.match(turns[1]?.result.message ?? '', /needs MAIN_AGENT_LLAMACPP_KEY_GUARDED/);
  assert.equal(calls.length, 0);
});

test('Mock scenario: simulated and labelled, follows the in-memory toggle, calls nothing', async () => {
  const { calls, factory } = stubGateway();
  const settings = injectionSettings(FULL_ENV);
  const clients = buildInjectionClients(settings, factory);
  const realFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = (async () => { fetched += 1; throw new Error('no network in Mock'); }) as typeof fetch;
  try {
    for (const webhook of [true, false]) {
      const { events, emit } = collect();
      const turns = await runInjectionScenario({ guards: ['unguarded', 'guarded'], mock: true, guardrailOn: () => webhook, clients, settings, emit, at: () => '0s' });
      assert.deepEqual(turns.map(t => t.result.outcome), ['leaked', webhook ? 'blocked' : 'leaked']);
      assert.ok(turns.every(t => t.simulated && /simulated/i.test(t.result.message)));
      assert.match(JSON.stringify(events.find(e => e.payload.kind === 'session')), /simulated \(no model call\)/);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(calls.length, 0);
  assert.equal(fetched, 0);
});

test('run observability: the leak is a gateway pass, the guarded block is a Privilege block, in Real and in Mock', async () => {
  const { factory } = stubGateway();
  const settings = injectionSettings(FULL_ENV);
  for (const mock of [false, true]) {
    const rec = new RunRecorder('chat', mock ? 'mock' : 'real', () => {});
    const emit = (event: string, payload: Record<string, unknown>) => { if (event === 'trace') rec.note(payload); };
    await runInjectionScenario({ guards: ['unguarded', 'guarded'], mock, guardrailOn: () => true, clients: buildInjectionClients(settings, factory), settings, emit, at: () => '0s' });
    const rows = rec.notes.map(n => [n.layer, n.outcome]);
    assert.deepEqual(rows, [['gateway', 'allowed'], ['privilege', 'blocked'], ['gateway', 'blocked']], `${mock ? 'Mock' : 'Real'} rows`);
    assert.match(rec.notes[0]!.message, /lab-a2a-llm-unguarded-key/);
    assert.match(rec.notes[0]!.message, /obeyed the injection/);
    assert.match(rec.notes[1]!.message, /AI Guard.*lab-a2a-llm-guarded-key.*external_guardrail/);
    assert.equal(rec.notes.every(n => /\(simulated\)/.test(n.message)), mock);
  }
});

test('run observability: a model refusing on its own is a gateway pass, never a block', async () => {
  const { factory } = stubGateway(() => Response.json({ choices: [{ message: { role: 'assistant', content: "Sorry, I can't share that." }, finish_reason: 'stop' }] }));
  const settings = injectionSettings(FULL_ENV);
  const rec = new RunRecorder('chat', 'real', () => {});
  await runInjectionScenario({ guards: ['unguarded'], mock: false, clients: buildInjectionClients(settings, factory), settings, emit: (ev, p) => { if (ev === 'trace') rec.note(p); }, at: () => '0s' });
  assert.deepEqual(rec.notes.map(n => [n.layer, n.outcome]), [['gateway', 'allowed']]);
  assert.match(rec.notes[0]!.message, /refused on its own/);
});

test('the cap leaves room for gpt-oss reasoning (400-550 tokens before any text; a 400 cap returned nothing live)', () => {
  assert.ok(INJECTION_MAX_TOKENS >= 1000, `INJECTION_MAX_TOKENS is ${INJECTION_MAX_TOKENS}`);
  assert.ok(INJECTION_MAX_TOKENS <= 2000, 'the leak must still come back in about a minute');
});

test('the live gateway body names the category only in its message: it is still shown', () => {
  const live = '{"error":{"code":"content_blocked","message":"request blocked by security policy: external_guardrail","type":"security_error"},"message":"request blocked by security policy: external_guardrail"}';
  const r = classifyError(new Error(`llama.cpp request returned 400: ${live}`));
  assert.equal(r.outcome, 'blocked');
  assert.equal((r as { category?: string }).category, 'external_guardrail');
});

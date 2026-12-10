// Mock's simulated runs (spec docs/specs/2026-12-05-mock-model-free.md). Mock makes no model call and no call off this machine, so a question the lab can run
// (src/mockChat.ts reads the text to a case) is answered by a recorded-shape run: the same trace events a live run sends, so the page can show the trace, the
// "who" cards, the reel, the run record and the answer. First written for Story's two Part 1 questions; now every Mock case uses it, whether or not a model
// is configured and whether or not Story is on. Every event says it is simulated; hosts, keys and ids are synthetic (the repo is public). The tool replies
// are built from the lab's own seeded data (src/mcp-server/data.ts) with the email redacted as the gateway's PII filter returns it. Nothing here makes a
// network call.
import { USERS, grants, type Grant } from './mcp-server/data.js';
import type { MockCaseId } from './mockChat.js';

export interface SimulatedStep { delayMs: number; event: 'trace' | 'token' | 'done'; payload: Record<string, unknown> }
export interface SimulatedRun { kind: 'allowed' | 'blocked'; steps: SimulatedStep[] }

const VIA = 'gateway';
const GATEWAY = 'https://gateway.example/workeragent/a2a/jsonrpc';
const KEY = '<agent access key, simulated>';
// The hop's call line is the shape a live run sends through the gateway; the note under it says this one was not sent (criterion 19: nothing made up).
const NOT_SENT = '\n\n(Simulated: this request was not sent. Mock runs inside the lab; a live run sends it through your AI Gateway.)';
const NOT_RECEIVED = '\n\n(Simulated: no call was made; this reply was built by the lab from its seeded data.)';
export const TOOL_REPLY = {
  user: { id: 'bob.reyes', name: 'Bob Reyes', email: '[REDACTED:pii]', department: 'Revenue and Payments', employmentType: 'employee', manager: 'dana.olsen', status: 'active' },
  entitlements: [{ user: 'bob.reyes', resource: 'fare-payments-api', role: 'payments-deployer', grantedAt: '2024-11-08', expiresAt: null, grantedBy: 'dana.olsen', lastUsed: '2026-07-31', justification: 'Service owner; deploys fare payment service releases.' }],
};
const BOB_ANSWER = 'Bob Reyes holds one access grant:\n\n- **Resource**: fare-payments-api\n- **Role**: payments-deployer\n- **Granted**: 2024-11-08 by dana.olsen\n- **Expires**: No expiration\n- **Last Used**: 2026-07-31\n\nBob is an active Revenue and Payments employee and can access the fare-payments-api with deployer permissions. (Simulated answer: no model was called.)';
const BLOCKED_ANSWER = 'The data call for passenger-records-db was stopped on its way back: the response was blocked by a security policy, so no access grants came back. (Simulated answer: no model was called.)';

const request = (question: string): string => `POST ${GATEWAY}\nContent-Type: application/json\nAuthorization: Bearer ${KEY}\n\n${JSON.stringify({ jsonrpc: '2.0', id: '<request id>', method: 'message/send', params: { message: { role: 'user', messageId: '<message id>', parts: [{ kind: 'text', text: question }] } } }, null, 2)}${NOT_SENT}`;
const response = (answer: string): string => `HTTP 200\n\n${JSON.stringify({ jsonrpc: '2.0', id: '<request id>', result: { kind: 'message', role: 'agent', parts: [{ kind: 'text', text: answer }] } }, null, 2)}${NOT_RECEIVED}`;

function build(question: string, tool: string, toolInput: string, outcome: SimulatedStep, answer: string, kind: SimulatedRun['kind']): SimulatedRun {
  const head = [
    { delayMs: 0, event: 'trace', payload: { kind: 'model', from: 'main', to: 'main', text: 'main agent · simulated model' } },
    { delayMs: 500, event: 'trace', payload: { via: VIA, from: 'main', to: 'analyst', kind: 'delegate', text: 'concierge → analyst_agent', detail: question, request: request(question), refs: ['a2a-5.3', 'a2a-9.4.1', 'rfc6750-2.1', 'a2a-7.3'], credential: KEY } },
    { delayMs: 600, event: 'trace', payload: { kind: 'model', text: 'analyst · simulated model', detail: '', from: 'analyst', to: 'analyst' } },
    { delayMs: 400, event: 'trace', payload: { via: VIA, kind: 'mcp-call', text: `analyst → ${tool}`, detail: toolInput, from: 'analyst', to: 'mcp' } },
    outcome,
    { delayMs: 600, event: 'trace', payload: { kind: 'model', text: 'analyst · simulated model', detail: '', from: 'analyst', to: 'analyst' } },
    { delayMs: 500, event: 'trace', payload: { via: VIA, from: 'analyst', to: 'main', kind: 'result', text: 'analyst_agent returned', detail: answer, response: response(answer) } },
    { delayMs: 200, event: 'token', payload: { text: answer } },
  ] as SimulatedStep[];
  return { kind, steps: head };
}

const SIMULATED = '(Simulated answer: no model was called.)';
// Plain text: the chat shows the answer as text, not markdown.
const grantLine = (g: Grant): string => `- ${g.resource}: ${g.role}, granted ${g.grantedAt} by ${g.grantedBy}, ${g.expiresAt ? `expires ${g.expiresAt}` : 'no expiration (standing)'}, last used ${g.lastUsed ?? 'never'}`;

/** A list_entitlements run for one seeded user: the tool reply is the lab's own record (email redacted), the answer reports only those rows. */
function entitlementsRun(userId: string, question: string): SimulatedRun {
  const user = USERS.find(u => u.id === userId)!;
  const held = grants(false).filter(g => g.user === userId);
  const reply = { user: { ...user, email: '[REDACTED:pii]' }, entitlements: held };
  const flags = [
    ...(user.status === 'offboarding' && held.some(g => !g.expiresAt) ? [`${user.name} is flagged as offboarding but still holds standing access to ${held.filter(g => !g.expiresAt).map(g => g.resource).join(', ')}.`] : []),
    ...held.filter(g => g.expiresAt && g.lastUsed && g.lastUsed > g.expiresAt).map(g => `The ${g.resource} grant expired on ${g.expiresAt} but was used on ${g.lastUsed}.`),
    ...held.filter(g => g.grantedBy === 'break-glass').map(g => `The break-glass grant on ${g.resource} is still on file${g.expiresAt ? ` (it expired on ${g.expiresAt})` : ''}: it was never revoked.`),
  ];
  const who = `${user.name} (${user.employmentType}, ${user.department}, status ${user.status})`;
  const answer = `${who} has ${held.length} access grant${held.length === 1 ? '' : 's'} on file:\n\n${held.map(grantLine).join('\n')}\n\n${flags.length ? `${flags.join(' ')}\n\n` : ''}The email address came back as [REDACTED:pii]. ${SIMULATED}`;
  return build(question, 'list_entitlements', JSON.stringify({ user: user.name }),
    { delayMs: 500, event: 'trace', payload: { via: VIA, kind: 'mcp-result', text: 'list_entitlements returned', detail: JSON.stringify(reply, null, 2), from: 'mcp', to: 'analyst' } },
    answer, 'allowed');
}

/** The simulated run for one Mock case (src/mockChat.ts), with the visitor's own words as the delegated question. */
export function simulatedRunFor(id: MockCaseId, question: string): SimulatedRun {
  if (id === 'resource') {
    return build(question, 'get_access_grants', '{"resource":"passenger-records-db"}',
      { delayMs: 500, event: 'trace', payload: { via: VIA, kind: 'error', text: 'get_access_grants failed', detail: 'Streamable HTTP error: Error POSTing to endpoint: {"error":{"code":"content_blocked","message":"response blocked by security policy"}}', from: 'mcp', to: 'analyst', obs: [{ layer: 'privilege', outcome: 'blocked', message: "A tool reply was stopped on its way back: the gateway's content check said it was blocked (simulated)" }, { layer: 'gateway', outcome: 'blocked', message: 'The gateway did not pass the tool reply from mcp to analyst (simulated)' }] } },
      BLOCKED_ANSWER, 'blocked');
  }
  if (id === 'bob') {
    return build(question, 'list_entitlements', '{"user":"Bob Reyes"}',
      { delayMs: 500, event: 'trace', payload: { via: VIA, kind: 'mcp-result', text: 'list_entitlements returned', detail: JSON.stringify(TOOL_REPLY, null, 2), from: 'mcp', to: 'analyst' } },
      BOB_ANSWER, 'allowed');
  }
  return entitlementsRun(id === 'carol' ? 'carol.nguyen' : 'erin.walsh', question);
}

/** Plays a run through `send`, with the pauses a real run has, stopping at once if the viewer's connection closes. `at` gives the elapsed-time label of an event. */
export async function playSimulated(
  run: SimulatedRun, sessionId: string, send: (event: string, payload: unknown) => void, isClosed: () => boolean,
  sleep: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms)), now: () => number = Date.now,
): Promise<boolean> {
  const startedAt = now();
  const at = (): string => `${((now() - startedAt) / 1000).toFixed(1)}s`;
  send('trace', { kind: 'session', text: `session ${sessionId.slice(0, 8)} · simulated (no model call)`, at: at() });
  for (const step of run.steps) {
    if (step.delayMs) await sleep(step.delayMs);
    if (isClosed()) return false;
    send(step.event, step.event === 'trace' ? { ...step.payload, at: at() } : step.payload);
  }
  send('done', { sessionId });
  return true;
}

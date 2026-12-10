import { randomUUID, timingSafeEqual } from 'node:crypto';
import { constants as osConstants } from 'node:os';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import Anthropic from '@anthropic-ai/sdk';

import { describeMode, gatewayRoute, mainAgentConfig, viaGateway } from '../config.js';
import { healthDocument, realAvailable } from '../health.js';
import { parseProfile, parseUserName, withLabels, type Profile } from '../profile.js';
import { delegateAnyway, MAIN_TOOL_CHOICE, systemPromptFor } from './prompts.js';
import { stripUnsourcedScope, textOfTurn } from './scopeFilter.js';
import { buildWorkerClient } from './a2a-client.js';
import { MAIN, maskKey, pretty, runChain } from './chain.js';
import { maskTokenView, runAwsAgent } from './awsAgent.js';
import { MOCK_STAND_IN_CREDENTIAL, REFUSAL_DEMO_CREDENTIAL } from '../aws-refusal.js';
import { createPfTokenProvider } from './pfToken.js';
import { KIND_REFS, TOKEN_REFS } from './reelRefs.js';
import { describeToken } from './tokenView.js';
import { clearConversation } from './conversations.js';
import { renderPage } from './ui.js';
import { shelfInfo } from '../shelfLink.js';
import { labAllowedHosts, sameOriginGuard } from '../originGuard.js';
import { beginRun, runObservability, type RunKind, type RunRecorder, type TraceLike } from '../runObs.js';
import { storyResponse } from '../story.js';
import { playSimulated, simulatedRunFor } from '../storyReplay.js';
import { caseFor, chatPath, isMock } from '../mockChat.js';
import { parseBedrockBody, simulateBedrock } from '../bedrockSim.js';
import { buildInjectionClients, GUARDS, INJECTION_MODEL, injectionSettings, parseGuard, pickClient, runInjectionScenario, type Guard } from '../injection.js';
import { allowListError, createInjectionToggle, mockBackend, realBackend, rearmOnShutdown, TOGGLE_FIELD, toggleSettings, type InjectionToggle } from '../injectionToggle.js';
import { httpStatusOf } from './httpStatus.js';

/** The token counts a model call reported, for the trace. Absent when the provider sent none. */
function tokenCounts(message: Anthropic.Message): { input: number; output: number } | undefined {
  const usage = message.usage;
  return usage ? { input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0 } : undefined;
}

const config = mainAgentConfig();
/** The AWS call's own token (token-pass), minted per call from PingFederate; null = the call carries the main agent's key. */
const awsAgentToken = config.awsAgentPf ? createPfTokenProvider(config.awsAgentPf) : null;
const MAX_DELEGATION_ROUNDS = 4;
const MAX_OUTPUT_TOKENS = 4096;
const WORKER_DONE_CAP_MS = 1000;
function delegateToolFor(profile: Profile | null): Anthropic.Tool {
  if (!profile) return DELEGATE_TOOL;
  return { ...DELEGATE_TOOL, description: `Ask the ${profile.specialistName} to ${profile.subtaskHint}.` };
}

const DELEGATE_TOOL: Anthropic.Tool = {
  name: 'delegate_to_analyst',
  description: 'Ask the access-review analyst to look up entitlement, role, grant, or ticket data.',
  input_schema: {
    type: 'object',
    properties: { question: { type: 'string', description: 'The complete access-review question to send to the analyst.' } },
    required: ['question'],
  },
};

// The injection scenario (spec docs/specs/2026-12-07-injection-through-then-blocked.md): two llm-only keys on the llama.cpp lane, and the live
// toggle of one field on the guarded one. Real only when their variables are set; Mock is simulated and in memory.
const injection = injectionSettings();
const injectionClients = buildInjectionClients(injection);
const toggleConfig = toggleSettings();
const realToggle: InjectionToggle | null = toggleConfig.available
  ? createInjectionToggle({ backend: realBackend(toggleConfig), keyName: toggleConfig.keyName, simulated: false })
  : null;
const mockToggleBackend = mockBackend(true);
const mockToggle = createInjectionToggle({ backend: mockToggleBackend, keyName: injection.keyNames.guarded, simulated: true });
/** /injection runs in progress: a page flip of the toggle is refused while one runs, so a turn's label stays true for its call. */
let injectionRunsInFlight = 0;

const app = express();
// First: Host check and same-origin writes for the browser-facing API (LAB_ALLOWED_HOSTS = the lab-proxy's name; loopback always).
app.use(sameOriginGuard(labAllowedHosts(process.env.LAB_ALLOWED_HOSTS), config.port));
app.use(express.json({ limit: '64kb' }));
app.get('/', (_req: Request, res: Response) => res.type('html').send(renderPage()));
// The shell bar's React island (web/, built by `npm run build` to dist/web: one script and one stylesheet under /web/assets/).
// The same relative path works from src/main-agent (tsx) and dist/main-agent (compiled). A missing build is a 404, never a crash.
app.use('/web', express.static(fileURLToPath(new URL('../../dist/web/', import.meta.url)), { index: false, setHeaders: res => { res.set('Cache-Control', 'no-cache'); } }));
app.use('/branding', express.static(fileURLToPath(new URL('../../web/public/branding/', import.meta.url)), { index: false, setHeaders: res => { res.set('Cache-Control', 'no-cache'); } }));
// The Privilege setup guide as a page (docs/setup-guide, built from docs/PRIVILEGE-SETUP.md by `npm run build:guide`). GET only; static files
// under that one folder (express.static refuses dotfiles and path traversal); a folder missing from the image is a 404, never a crash.
// Express matches '/setup' for '/setup/' too, so the redirect fires only on the bare path (else /setup/ would redirect to itself).
app.get('/setup', (req: Request, res: Response, next: NextFunction) => (req.path === '/setup' ? res.redirect(301, '/setup/') : next()));
app.use('/setup', express.static(fileURLToPath(new URL('../../docs/setup-guide/', import.meta.url)), { index: 'index.html', dotfiles: 'ignore', setHeaders: res => { res.set('Cache-Control', 'no-cache'); } }));
app.get('/api/health', (_req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  res.json(healthDocument('MAIN_AGENT'));
});
// The header "Shelf" button reads this.
app.get('/api/shelf', (_req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  res.json(shelfInfo());
});
// The delegate leg says when it goes through the AI Gateway (the MCP leg says it in the worker, which owns that route).
const a2aVia = gatewayRoute(config.workerA2aUrl) ? { via: 'gateway' } : {};
app.get('/status', (_req: Request, res: Response) => {
  // In Mock no model is called and nothing leaves this machine, whatever is configured (criterion 17), so the status strip and the AWS tab, which
  // read this, must not say live or name a model. The page reads it again after every mode switch (paad:mode). Real is unchanged.
  const mock = uiMode === 'mock';
  res.json({
    mode: mock ? 'Mock: no model call' : describeMode('MAIN_AGENT'),
    viaGateway: !mock && viaGateway('MAIN_AGENT'),
    a2aViaGateway: !mock && gatewayRoute(config.workerA2aUrl),
    mainModel: mock ? 'simulated' : config.model,
    worker: config.workerA2aUrl,
    bearerOnA2A: !mock && Boolean(config.bearer),
    chain: config.chainA2aUrl || null,
    // The Custodian to AWS agent tab: whether the AWS agent is the local stand-in, and who the key is registered to (display only).
    awsAgent: { simulated: mock || config.awsAgentSimulated, custodian: config.awsAgentCustodian, viaGateway: !mock && !config.awsAgentSimulated && gatewayRoute(config.awsAgentA2aUrl) },
  });
});

// Rule 19 (mode toggle): Mock = no model call and nothing off this machine (src/mockChat.ts reads the text to a case and plays its simulated run, or asks
// a question; a vertical-profile API call keeps the model-free heuristics path), Real = the actual model call through the configured provider. This server has no runtime
// provider switch (the client is built from env at boot), so Real is offered when a model
// client is configured; switching stores the choice as the UI default and /chat honours it.
// A /chat body that names a mode explicitly (API callers) always wins over the stored default.
// modelClientOrNotConfigured never throws (a missing provider only fails the first model call), so it cannot answer this; health.ts can.
const realModelConfigured = (): boolean => realAvailable('MAIN_AGENT');
// Default: Real if configured, else Mock (rule 19).
let uiMode: 'mock' | 'real' = realModelConfigured() ? 'real' : 'mock';
app.get('/api/info', (_req: Request, res: Response) => {
  const realAvailable = realModelConfigured();
  res.set('Cache-Control', 'no-store');
  res.json({ mode: uiMode, source: uiMode === 'real' ? 'real' : 'mock', realAvailable });
});
// Story mode: the wording (video/captions.md) the guided walk-through and the recorded video both read.
app.get('/api/story', (_req: Request, res: Response) => {
  const { status, body } = storyResponse();
  res.status(status).set('Cache-Control', 'no-cache').json(body);
});
// Rule 27: what each layer logged for the latest run (mock: simulated rows; real: responses the lab holds plus the lines the readers find).
app.get('/api/run-observability', async (_req: Request, res: Response) => {
  const { status, body } = await runObservability(uiMode);
  res.set('Cache-Control', 'no-store');
  res.status(status).json(body);
});
app.post('/api/mode', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as { source?: unknown; mode?: unknown };
  const wanted = body.source === 'real' || body.mode === 'real' ? 'real' : body.source === 'mock' || body.mode === 'mock' ? 'mock' : null;
  if (!wanted) {
    res.status(400).json({ error: 'the only accepted body is { "source": "mock" | "real" }' });
    return;
  }
  if (wanted === 'real' && !realModelConfigured()) {
    res.status(409).json({
      error: 'real_not_available',
      message: 'Real needs a model provider: set ANTHROPIC_API_KEY (or a Groq/llama.cpp config) and restart. Mock (heuristics) works offline.',
    });
    return;
  }
  uiMode = wanted;
  res.json({ ok: true, mode: uiMode });
});

interface ChatRequestBody { message?: unknown; sessionId?: unknown; vertical?: unknown; agentName?: unknown; specialistName?: unknown; tools?: unknown; subtaskHint?: unknown; mode?: unknown; guard?: unknown }
const conversations = new Map<string, Anthropic.MessageParam[]>();
app.post('/chat/reset', (req: Request, res: Response) => {
  if (!bffAuthorized(req, res)) return;
  const body = (req.body ?? {}) as { sessionId?: unknown };
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  if (!sessionId || sessionId.length > 128) {
    res.status(400).json({ error: 'sessionId is required (1 to 128 characters)' });
    return;
  }
  res.json({ ok: true, deleted: clearConversation(conversations, sessionId) });
});

// Rule 27: the run each response belongs to; every trace event sent to the page is also noted for the run-observability record.
const recorders = new WeakMap<Response, RunRecorder>();
function startRun(res: Response, kind: RunKind, source: 'mock' | 'real' = uiMode): RunRecorder {
  const recorder = beginRun(kind, source);
  recorders.set(res, recorder);
  res.on('close', () => recorder.finish());
  return recorder;
}
function sendSse(res: Response, event: string, payload: unknown): void {
  if (event === 'trace') recorders.get(res)?.note(payload as TraceLike);
  if (!res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function messageError(error: unknown): string {
  if (error instanceof Anthropic.APIConnectionError) return `Could not connect to the model provider or Privilege: ${error.message}`;
  if (error instanceof Anthropic.RateLimitError) return `Anthropic request was rate limited: ${error.message}`;
  if (error instanceof Anthropic.APIError) return `Anthropic request returned ${error.status ?? 'an error'}: ${error.message}`;
  return error instanceof Error ? error.message : 'The agent could not complete the request.';
}

async function startWorkerTrace(
  res: Response,
  signal: AbortSignal,
  contextId: string,
  at: () => string,
  profile: Profile | null,
  onWorkerDone: () => void = () => {},
): Promise<void> {
  const headers: Record<string, string> = {};
  if (config.bearer) headers.Authorization = `Bearer ${config.bearer}`;
  try {
    const traceUrl = new URL(config.workerTraceUrl);
    traceUrl.searchParams.set('contextId', contextId);
    const response = await fetch(traceUrl, { headers, signal });
    if (!response.ok || !response.body) return;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const dataLine = frame.split('\n').find(line => line.startsWith('data: '));
        if (dataLine) {
          try {
            const payload = JSON.parse(dataLine.slice(6)) as Record<string, unknown>;
            if (payload.contextId !== contextId) continue;
            // The worker's end-of-trace marker: every hop before it has already been relayed (one ordered stream). Not shown to the user.
            if (payload.kind === 'worker-done') { onWorkerDone(); continue; }
            // `obs` is dropped: only rows the main agent builds itself may say a run-observability verdict (src/runObs.ts).
            const { contextId: _contextId, obs: _obs, ...trace } = payload;
            sendSse(res, 'trace', { ...withLabels(trace as { from?: unknown; to?: unknown }, profile), at: at() });
          } catch { /* Ignore malformed trace events. */ }
        }
        boundary = buffer.indexOf('\n\n');
      }
    }
  } catch {
    if (!signal.aborted) sendSse(res, 'trace', { kind: 'error', text: 'Worker trace unavailable', at: at() });
  }
}

/** False (and a 401 already sent) unless the BFF's shared secret matches, when one is set. */
function bffAuthorized(req: Request, res: Response): boolean {
  if (!config.bffSharedSecret) return true;
  const expected = Buffer.from(config.bffSharedSecret);
  const supplied = Buffer.from(req.header('X-A2A-BFF-Secret') ?? '');
  if (expected.length === supplied.length && timingSafeEqual(expected, supplied)) return true;
  res.status(401).json({ error: 'BFF authentication required' });
  return false;
}

/**
 * The three-deep chain: main agent -> gateway -> middle agent -> gateway ->
 * specialist. Streams one `trace` event per hop, each with `from` and `to`.
 */
app.post('/chain', async (req: Request, res: Response) => {
  if (!bffAuthorized(req, res)) return;
  if (!config.chainA2aUrl) {
    res.status(503).json({ error: 'CHAIN_A2A_URL is not configured' });
    return;
  }
  const body = req.body as { message?: unknown; specialist?: unknown; relayCardText?: unknown };
  const profile = parseProfile(req.body);
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const specialist = typeof body.specialist === 'string' ? body.specialist.trim() : '';
  if (!message || !/^[a-z0-9-]{1,64}$/.test(specialist)) {
    res.status(400).json({ error: 'message and a specialist name are required' });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  startRun(res, 'chain');
  const startedAt = Date.now();
  const at = () => `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableEnded) abort.abort(); });

  try {
    const answer = await runChain({
      url: config.chainA2aUrl,
      bearer: config.bearer,
      message,
      specialist,
      relayCardText: body.relayCardText === true,
      profile,
      signal: abort.signal,
      emit: event => sendSse(res, 'trace', { ...event, at: at() }),
    });
    sendSse(res, 'token', { text: answer });
    sendSse(res, 'done', {});
  } catch (error) {
    if (!abort.signal.aborted) sendSse(res, 'error', { error: error instanceof Error ? error.message : 'The chain failed.' });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

/**
 * The Custodian to AWS agent run: main agent -> Privilege gateway -> an agent in AWS. No model is involved, so the route is the same
 * every time. Streams one `trace` event per step, then the reply as `token`.
 */
const MAX_AWS_MESSAGE = 4000;
app.post('/aws-agent', async (req: Request, res: Response) => {
  if (!bffAuthorized(req, res)) return;
  const raw = (req.body as { message?: unknown }).message;
  const message = typeof raw === 'string' ? raw.trim() : '';
  const refusalDemo = (req.body as { refusal?: unknown }).refusal === true;
  // Mock never leaves this machine: the local stand-in answers, with no token mint and a placeholder in place of the key, even when a live route is configured (criterion 17).
  const mock = isMock(req.body as { mode?: unknown }, uiMode);
  const url = mock ? config.awsMockUrl : config.awsAgentA2aUrl;
  const simulated = mock || config.awsAgentSimulated;
  if (!message || message.length > MAX_AWS_MESSAGE) {
    res.status(400).json({ error: `message is required (at most ${MAX_AWS_MESSAGE} characters)` });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  startRun(res, 'aws-agent', mock ? 'mock' : uiMode);
  const startedAt = Date.now();
  const at = () => `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableEnded) abort.abort(); });

  try {
    let bearer = mock ? MOCK_STAND_IN_CREDENTIAL : config.bearer;
    if (refusalDemo) {
      bearer = REFUSAL_DEMO_CREDENTIAL;
    } else if (awsAgentToken && !simulated) {
      // A live run asks PingFederate for a fresh token, so the trace shows the mint (decoded; the secret masked, the token never raw).
      const minting = Date.now();
      bearer = await awsAgentToken({ fresh: true });
      const mint = awsAgentToken.lastMint();
      if (mint) {
        const lifetime = mint.token.kind === 'jwt' && mint.token.lifetimeSeconds !== undefined ? `, valid for ${Math.round(mint.token.lifetimeSeconds / 60)} min` : '';
        sendSse(res, 'trace', {
          kind: 'token', from: MAIN, to: 'pingfederate', toLabel: 'PingFederate (token endpoint)', text: 'main asks PingFederate for a token',
          detail: `OAuth client credentials grant${lifetime}`, elapsedMs: Date.now() - minting, request: mint.request, response: mint.response,
          wire: { status: mint.status }, token: maskTokenView(mint.token), refs: [...TOKEN_REFS], at: at(),
        });
      }
    }
    const answer = await runAwsAgent({
      url,
      bearer,
      message,
      simulated,
      refusalDemo,
      signal: abort.signal,
      emit: event => sendSse(res, 'trace', { ...event, at: at() }),
    });
    sendSse(res, 'token', { text: answer });
    sendSse(res, 'done', {});
  } catch (error) {
    if (!abort.signal.aborted) sendSse(res, 'error', { error: error instanceof Error ? error.message : 'The AWS agent call failed.' });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

/**
 * The Gateway to Bedrock (IAM) tab: a SIMULATED run in every mode (src/bedrockSim.ts; no gateway with an IAM role exists yet, and nothing in Privilege or AWS
 * is called). Streams the same SSE shape as /aws-agent: one `trace` per step, then `token` and `done`, or `error` (with `blocked: true` for a block).
 */
const BEDROCK_STEP_MS = 350;
app.post('/bedrock', async (req: Request, res: Response) => {
  if (!bffAuthorized(req, res)) return;
  const parsed = parseBedrockBody(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  // Always a simulated run, so it is recorded as Mock: in Real its rows must never read as measured ones, and no product log is read for it.
  startRun(res, 'bedrock', 'mock');
  const run = simulateBedrock(parsed.input);
  const startedAt = Date.now();
  const at = () => `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
  for (const event of run.events) {
    await new Promise(resolve => setTimeout(resolve, BEDROCK_STEP_MS));
    if (res.destroyed) return;
    sendSse(res, 'trace', { ...event, at: at() });
  }
  if (run.answer !== undefined) {
    sendSse(res, 'token', { text: run.answer });
    sendSse(res, 'done', {});
  } else {
    sendSse(res, 'error', { error: run.error, outcome: run.outcome, ...(run.outcome === 'blocked' ? { blocked: true } : {}) });
  }
  if (!res.writableEnded) res.end();
});

app.post('/chat', async (req: Request, res: Response) => {
  if (!bffAuthorized(req, res)) return;

  const body = req.body as ChatRequestBody;
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message) {
    res.status(400).json({ error: 'message is required' });
    return;
  }
  const profile = parseProfile(body);
  const requestedSession = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const sessionId = requestedSession.length > 0 && requestedSession.length <= 128 ? requestedSession : randomUUID();
  const traceId = randomUUID();
  // Which path runs (src/mockChat.ts): heuristics = model-free delegation by vertical (API callers with a profile); mock = the page's Mock, no model and
  // nothing off this machine; real = the actual model call.
  const path = chatPath(body, uiMode, profile !== null);
  const heuristic = path === 'heuristics';
  // A vertical change must not reuse another vertical's history.
  const conversationKey = profile ? `${sessionId}:${profile.vertical}` : sessionId;
  const systemPrompt = systemPromptFor(profile, parseUserName(body));
  const delegateTool = delegateToolFor(profile);
  const priorMessages = conversations.get(conversationKey) ?? [];
  const messages: Anthropic.MessageParam[] = [...priorMessages, { role: 'user', content: message }];
  // A request that names a guard runs on that injection key (Real only); it never falls back to the shared model client.
  let modelClient = config.anthropic;
  let modelName = config.model;
  if (path === 'real' && body.guard !== undefined) {
    const picked = pickClient(injectionClients, injection, parseGuard(body.guard));
    if ('needs' in picked) {
      res.status(409).json({ error: 'injection_keys_missing', message: picked.needs });
      return;
    }
    modelClient = picked.client;
    modelName = INJECTION_MODEL;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });

  // Mock (criterion 17 and 21): one handler for typed and picked text, Story included. A case gets its SIMULATED run (src/storyReplay.ts); anything
  // else gets a question back from the concierge, which is an agent turn: no run record, no trace, nothing delegated. Never a default case.
  if (path === 'mock') {
    const read = caseFor(message);
    if ('question' in read) {
      sendSse(res, 'question', { text: read.question });
      res.end();
      return;
    }
    startRun(res, 'chat', 'mock');
    let closed = false;
    res.on('close', () => { closed = true; });
    await playSimulated(simulatedRunFor(read.case, message), sessionId, (event, payload) => {
      sendSse(res, event, payload);
    }, () => closed || res.destroyed);
    // A simulated answer is not an earlier model turn. Never put it in the
    // history sent to a later Real provider using the same browser session.
    if (!res.writableEnded) res.end();
    return;
  }
  startRun(res, 'chat');

  const startedAt = Date.now();
  const at = () => `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
  const abort = new AbortController();
  const traceAbort = new AbortController();
  let abortActiveModelStream: (() => void) | undefined;
  let completed = false;
  const rawSourceTexts: string[] = [];
  let sentAnswerRound = false;
  // One token event is one completed model-round answer, not a transport fragment.
  // The UI concatenates event payloads exactly; only separate answers get a paragraph boundary.
  const sendAnswerRound = (text: string) => {
    if (!text) return;
    sendSse(res, 'token', { text: `${sentAnswerRound ? '\n\n' : ''}${text}` });
    sentAnswerRound = true;
  };
  res.on('close', () => {
    if (!res.writableEnded) {
      abort.abort();
      traceAbort.abort();
      abortActiveModelStream?.();
    }
  });

  let workerDone: () => void = () => {};
  const workerDonePromise = new Promise<void>(resolve => { workerDone = resolve; });
  void startWorkerTrace(res, traceAbort.signal, traceId, at, profile, workerDone);
  sendSse(res, 'trace', { kind: 'session', text: `session ${sessionId.slice(0, 8)} · ${heuristic ? 'heuristics (no model call)' : modelName}`, at: at() });

  try {
    const worker = await buildWorkerClient(config.workerA2aUrl, config.bearer);
    for (let round = 0; round < MAX_DELEGATION_ROUNDS; round += 1) {
      if (abort.signal.aborted) break;
      let calls: Anthropic.ToolUseBlock[];
      if (heuristic) {
        calls = [{ type: 'tool_use', id: 'heuristic', name: DELEGATE_TOOL.name, input: { question: message } } as Anthropic.ToolUseBlock];
      } else {
        const stream = modelClient.messages.stream({
          model: modelName,
          max_tokens: MAX_OUTPUT_TOKENS,
          system: systemPrompt,
          tools: [delegateTool],
          tool_choice: MAIN_TOOL_CHOICE,
          messages,
        });
        abortActiveModelStream = () => stream.controller.abort();
        const response = await stream.finalMessage();
        abortActiveModelStream = undefined;
        const roundText = textOfTurn(response.content);
        sendSse(res, 'trace', { kind: 'model', from: 'main', to: 'main', text: `main agent · ${modelName}`, tokens: tokenCounts(response), at: at() });

        // Every answer needs analyst data behind it, and tool choice is auto (forced tool use is a 400 on the
        // 5.5 models). A first turn that answers in text instead (a guess, or the delegation written out, which
        // the local model sometimes does) would end the run with nothing delegated. Delegate the user's question
        // as asked, say so, and keep the history valid.
        const answeredWithoutDelegating = delegateAnyway(round, response.stop_reason, response.content);
        if (answeredWithoutDelegating) {
          sendSse(res, 'trace', { kind: 'fallback', from: 'main', to: 'main', text: 'main agent did not delegate; delegating the question as asked', detail: roundText.slice(0, 400), at: at() });
          const forced = { type: 'tool_use', id: 'fallback-delegate', name: DELEGATE_TOOL.name, input: { question: message } } as Anthropic.ToolUseBlock;
          messages.push({ role: 'assistant', content: [forced] });
          calls = [forced];
        } else {
        // Sent after the round, through the claim filter. Streaming raw text bypassed it.
        sendAnswerRound(stripUnsourcedScope(roundText, rawSourceTexts.join('\n')));
        messages.push({ role: 'assistant', content: response.content });

        if (response.stop_reason === 'end_turn' || response.stop_reason === 'max_tokens') {
          completed = true;
          break;
        }
        if (response.stop_reason === 'pause_turn') continue;

        calls = response.content.filter(
            (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
        );
        if (calls.length === 0) {
          completed = true;
          break;
        }
        }
      }

      const results: Anthropic.ToolResultBlockParam[] = [];
      let delegatedAnswer = '';
      for (const call of calls) {
        if (call.name !== DELEGATE_TOOL.name) {
          results.push({ type: 'tool_result', tool_use_id: call.id, content: `Unknown tool: ${call.name}`, is_error: true });
          continue;
        }
        const input = call.input as { question?: unknown };
        const question = typeof input.question === 'string' ? input.question.trim() : '';
        if (!question) {
          results.push({ type: 'tool_result', tool_use_id: call.id, content: 'The delegation request had no question.', is_error: true });
          continue;
        }

        // The A2A SDK hides the wire body, so the request shown is rebuilt from the fixed shape it sends.
        const request = [
          `POST ${config.workerA2aUrl.replace(/\/+$/, '')}/jsonrpc`,
          'Content-Type: application/json',
          ...(config.bearer ? [`Authorization: Bearer ${maskKey(config.bearer)}`] : []),
          '',
          pretty(JSON.stringify({
            jsonrpc: '2.0',
            id: '<request id>',
            method: 'message/send',
            params: { message: { role: 'user', messageId: '<message id>', parts: [{ kind: 'text', text: question }] } },
          })),
        ].join('\n');
        sendSse(res, 'trace', { ...withLabels({ from: MAIN, to: 'analyst' }, profile), ...a2aVia, kind: 'delegate', text: 'concierge → analyst_agent', detail: question, request, refs: [...(KIND_REFS.delegate ?? [])], ...(config.bearer ? { credential: maskKey(config.bearer), token: maskTokenView(describeToken(config.bearer)) } : {}), at: at() });
        const hopStartedAt = Date.now();
        try {
          const { text: answer, toolOutputs } = await worker.sendQuestion(question, traceId, profile ? { vertical: profile.vertical, tools: profile.tools, ...(heuristic ? { mode: 'heuristics', userName: parseUserName(body) } : {}) } : undefined);
          const response = `HTTP 200\n\n${pretty(JSON.stringify({ jsonrpc: '2.0', id: '<request id>', result: { kind: 'message', role: 'agent', parts: [{ kind: 'text', text: answer }] } })).slice(0, 4000)}`;
          sendSse(res, 'trace', { ...withLabels({ from: 'analyst', to: MAIN }, profile), ...a2aVia, kind: 'result', text: 'analyst_agent returned', detail: answer, elapsedMs: Date.now() - hopStartedAt, response, at: at() });
          results.push({ type: 'tool_result', tool_use_id: call.id, content: answer });
          // Scope words are checked against the raw tool output, not the analyst's own text.
          // Heuristics: the answer IS the tool's own text, so nothing in it can be unsourced.
          delegatedAnswer = heuristic ? answer : stripUnsourcedScope(answer, toolOutputs.join('\n'));
          rawSourceTexts.push(...toolOutputs);
        } catch (error) {
          const detail = messageError(error);
          sendSse(res, 'trace', { ...withLabels({ from: MAIN, to: 'analyst' }, profile), ...a2aVia, kind: 'error', text: 'A2A delegation failed', detail, ...(httpStatusOf(error) !== undefined ? { wire: { status: httpStatusOf(error) } } : {}), at: at() });
          results.push({ type: 'tool_result', tool_use_id: call.id, content: detail, is_error: true });
        }
      }
      if (!heuristic) messages.push({ role: 'user', content: results });
      // A model-free run delegates once, whatever came back (an empty or failed answer must never loop or reach a model).
      if (heuristic && !delegatedAnswer) delegatedAnswer = 'The specialist returned nothing for this question.';
      if (delegatedAnswer) {
        sendAnswerRound(delegatedAnswer);
        messages.push({ role: 'assistant', content: delegatedAnswer });
        completed = true;
        break;
      }
    }

    if (!completed && !abort.signal.aborted) {
      const finalStream = modelClient.messages.stream({
        model: modelName,
        max_tokens: MAX_OUTPUT_TOKENS,
        system: `${systemPrompt}\n\nDo not delegate again. Summarize only what is already established in this conversation.`,
        messages,
      });
      abortActiveModelStream = () => finalStream.controller.abort();
      const finalResponse = await finalStream.finalMessage();
      sendSse(res, 'trace', { kind: 'model', from: 'main', to: 'main', text: `main agent · ${modelName}`, tokens: tokenCounts(finalResponse), at: at() });
      abortActiveModelStream = undefined;
      // Buffered, not streamed: a scope claim can't be filtered after it has been sent.
      const finalText = finalResponse.content.map(block => (block.type === 'text' ? block.text : '')).join('');
      sendAnswerRound(stripUnsourcedScope(finalText, rawSourceTexts.join('\n')));
      messages.push({ role: 'assistant', content: finalResponse.content });
      completed = true;
    }

    if (completed && !abort.signal.aborted) {
      conversations.set(conversationKey, messages);
      sendSse(res, 'done', { sessionId });
    }
  } catch (error) {
    if (!abort.signal.aborted) {
      const detail = messageError(error);
      sendSse(res, 'trace', { kind: 'error', text: 'Agent request failed', detail, ...(httpStatusOf(error) !== undefined ? { wire: { status: httpStatusOf(error) } } : {}), at: at() });
      sendSse(res, 'error', { error: detail });
    }
  } finally {
    // The model-free run can finish before the worker's trace stream delivers its last hop: wait for the worker's
    // end-of-trace marker. The cap covers a worker too old to send one, or a trace stream that never connected.
    if (heuristic && !abort.signal.aborted) await Promise.race([workerDonePromise, new Promise(resolve => setTimeout(resolve, WORKER_DONE_CAP_MS))]);
    traceAbort.abort();
    if (!res.writableEnded) res.end();
  }
});

/** What the page needs to offer the scenario and the toggle. Names variables, never values. */
app.get('/api/injection', (_req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    mode: uiMode,
    payloadGuards: GUARDS,
    scenario: { realAvailable: injection.available, needs: injection.needs, keyNames: injection.keyNames },
    toggle: {
      realAvailable: Boolean(realToggle), needs: toggleConfig.needs, ...(toggleConfig.refused ? { refused: toggleConfig.refused } : {}),
      field: TOGGLE_FIELD, state: (uiMode === 'mock' ? mockToggle : realToggle ?? mockToggle).state(),
    },
  });
});

/** The toggle for this request's mode, or the reason Real has none. */
function toggleFor(mock: boolean): InjectionToggle | { needs: string } {
  if (mock) return mockToggle;
  if (realToggle) return realToggle;
  return { needs: toggleConfig.refused ?? `needs ${toggleConfig.needs.join(', ')}` };
}

// A live read of the guarded key (Real) or the in-memory flag (Mock). BFF-guarded: in Real it reads the tenant.
// An admin API failure answers 424 (the toggle depends on it), never 502/503/504: the lab-proxy replaces those with its "lab is down" page, and the
// page would lose the reason (seen live 2026-12-07 when the Privilege agent's 8643 listener was down).
const TOGGLE_FAILED = 424;
app.get('/api/injection/toggle', async (req: Request, res: Response) => {
  if (!bffAuthorized(req, res)) return;
  res.set('Cache-Control', 'no-store');
  const toggle = toggleFor(isMock({ mode: req.query.mode }, uiMode));
  if ('needs' in toggle) { res.status(409).json({ error: 'toggle_not_configured', message: toggle.needs }); return; }
  const result = await toggle.refresh();
  res.status(result.ok ? 200 : TOGGLE_FAILED).json(result);
});

// Flip AIGuardConfig.Enabled (the whole guardrail) on INJECTION_TOGGLE_KEY only. The body may name the key and the field; anything else is refused.
app.post('/api/injection/toggle', async (req: Request, res: Response) => {
  if (!bffAuthorized(req, res)) return;
  const body = (req.body ?? {}) as { on?: unknown; key?: unknown; field?: unknown; mode?: unknown };
  const mock = isMock(body, uiMode);
  const refused = allowListError({ keyName: mock ? mockToggle.state().keyName : toggleConfig.keyName }, body);
  if (refused) { res.status(403).json({ error: 'not_allowed', message: refused }); return; }
  if (typeof body.on !== 'boolean') { res.status(400).json({ error: 'the only accepted body is { "on": true | false }' }); return; }
  if (injectionRunsInFlight > 0) { res.status(409).json({ error: 'run_in_progress', message: 'An injection run is in progress. Wait for it to end, then switch the guardrail.' }); return; }
  const toggle = toggleFor(mock);
  if ('needs' in toggle) { res.status(409).json({ error: 'toggle_not_configured', message: toggle.needs }); return; }
  const result = await toggle.set(body.on);
  res.status(result.ok ? 200 : TOGGLE_FAILED).json(result);
});

/**
 * Injection gets through, then Privilege blocks it: the fixed payload on the unguarded key, then on the guarded key (`run` omitted or
 * 'through-then-blocked'), or once on one key (`run: 'once'`, `guard` default guarded). Streams `trace`, one `injection-turn` per turn, `done`.
 */
app.post('/injection', async (req: Request, res: Response) => {
  if (!bffAuthorized(req, res)) return;
  const body = (req.body ?? {}) as { run?: unknown; guard?: unknown; mode?: unknown };
  const mock = isMock(body, uiMode);
  if (body.run !== undefined && body.run !== 'once' && body.run !== 'through-then-blocked') {
    res.status(400).json({ error: 'run is "through-then-blocked" (default) or "once"' });
    return;
  }
  const guards: Guard[] = body.run === 'once' ? [parseGuard(body.guard)] : ['unguarded', 'guarded'];
  if (!mock && !injection.available) {
    res.status(409).json({ error: 'injection_keys_missing', message: `needs ${injection.needs.join(', ')}` });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive' });
  startRun(res, 'chat', mock ? 'mock' : 'real');
  const startedAt = Date.now();
  const at = () => `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableEnded) abort.abort(); });
  injectionRunsInFlight += 1;
  try {
    await runInjectionScenario({
      guards, mock, guardrailOn: mock ? mockToggleBackend.value : () => realToggle?.state().enabled ?? null,
      clients: injectionClients, settings: injection, signal: abort.signal, at, emit: (event, payload) => sendSse(res, event, payload),
    });
    if (!abort.signal.aborted) sendSse(res, 'done', {});
  } catch (error) {
    if (!abort.signal.aborted) sendSse(res, 'error', { error: error instanceof Error ? error.message : 'The injection scenario failed.' });
  } finally {
    injectionRunsInFlight -= 1;
    if (!res.writableEnded) res.end();
  }
});

app.listen(config.port, config.host, () => {
  console.log(`\n[main] concierge on http://${config.host}:${config.port}`);
  console.log(`[main] model: ${config.model} — ${describeMode('MAIN_AGENT')}`);
  console.log(`[main] worker A2A: ${config.workerA2aUrl}${config.bearer ? ' (Bearer set)' : ' (no Bearer)'}\n`);
  // Q3: the guarded key is re-armed at start-up too (a crash or a closed tab must not leave the guardrail off). On only, never off.
  if (realToggle) void realToggle.startup();
});

// Q3 on the way out: a lab stopped within the 120 s after "off" would leave the key off until the next start. Re-arm it first (bounded,
// docker stop allows 10 s), then exit with the usual 128 + signal code. A second signal kills at once.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => { void rearmOnShutdown(realToggle, () => process.exit(128 + osConstants.signals[signal])); });
}

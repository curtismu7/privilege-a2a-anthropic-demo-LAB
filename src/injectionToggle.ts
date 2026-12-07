// The live guardrail toggle (spec docs/specs/2026-12-07-injection-through-then-blocked.md, design (B); owner decisions Q2 and Q3).
// It flips ONE field, AIGuardConfig.Enabled (the whole AI Guard on that key), on ONE key, INJECTION_TOGGLE_KEY, through the Privilege admin API on the
// server side (the browser never gets admin access). Every flip is GET-modify-PUT of the whole object, then a re-read: the read-back
// is the state shown. Flips are serialized. Turning it off arms a 120 s re-arm; the server also re-arms at start-up. Failures are
// reported, never retried in a loop; when a failed write cannot be read back (it may have landed), the re-arm is armed anyway. Mock is the same object over an in-memory flag: no network.
// Why not Detectors.webhook alone (measured live 2026-12-07): with only the webhook off, the request passes and the model leaks, but the
// gateway's built-in detector then blocks the RESPONSE (content_blocked, malicious_content), so the viewer never sees the leak.
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

export const TOGGLE_FIELD = 'AIGuardConfig.Enabled';
export const REARM_MS = 120_000;
/** The console can take 10-25 s to answer a key read or write (measured live 2026-12-07: a 10 s limit cut off a write that landed). */
export const ADMIN_TIMEOUT_MS = 45_000;
/** The one key this server may write (owner decision Q2: "that key only"). Any other INJECTION_TOGGLE_KEY is refused, the shared llama.cpp key included. */
export const TOGGLE_KEY = 'lab-a2a-llm-guarded-key';
/** How long the shutdown re-arm may take: docker stop allows 10 s before it kills the process. */
export const SHUTDOWN_REARM_MS = 8_000;

type Env = Record<string, string | undefined>;
const read = (env: Env, name: string): string => env[name]?.trim() || '';

export interface ToggleSettings {
  available: boolean;
  needs: string[];
  /** Why a configured key name is refused (anything but TOGGLE_KEY). */
  refused?: string;
  adminUrl: string;
  tenantId: string;
  keyName: string;
  /** Optional TLS server name and Host header, for reaching the console through another address (from Docker). */
  servername: string;
  hostHeader: string;
}

export function toggleSettings(env: Env = process.env): ToggleSettings {
  const adminUrl = read(env, 'PRIVILEGE_ADMIN_URL').replace(/\/+$/, '');
  const tenantId = read(env, 'PRIVILEGE_TENANT_ID');
  const keyName = read(env, 'INJECTION_TOGGLE_KEY');
  const needs = [['PRIVILEGE_ADMIN_URL', adminUrl], ['PRIVILEGE_TENANT_ID', tenantId], ['INJECTION_TOGGLE_KEY', keyName]].filter(([, v]) => !v).map(([k]) => k as string);
  let refused: string | undefined;
  if (keyName && keyName !== TOGGLE_KEY) refused = `INJECTION_TOGGLE_KEY must be ${TOGGLE_KEY}, the only key this lab may switch, not ${JSON.stringify(keyName.slice(0, 64))}`;
  else if (adminUrl && !/^https?:\/\//.test(adminUrl)) refused = 'PRIVILEGE_ADMIN_URL must be an http(s) URL';
  else if (tenantId && !/^[A-Za-z0-9-]{1,64}$/.test(tenantId)) refused = 'PRIVILEGE_TENANT_ID has unexpected characters';
  return {
    available: needs.length === 0 && !refused,
    needs,
    ...(refused ? { refused } : {}),
    adminUrl,
    tenantId,
    keyName,
    servername: read(env, 'PRIVILEGE_ADMIN_SERVERNAME'),
    hostHeader: read(env, 'PRIVILEGE_ADMIN_HOST_HEADER'),
  };
}

/** The allow-list check on a browser request: it may name the key and the field, and both must be exactly the configured ones. */
export function allowListError(settings: Pick<ToggleSettings, 'keyName'>, body: { key?: unknown; field?: unknown }): string | null {
  if (body.key !== undefined && body.key !== settings.keyName) return 'this server toggles one key only';
  if (body.field !== undefined && body.field !== TOGGLE_FIELD) return `this server toggles ${TOGGLE_FIELD} only`;
  return null;
}

export interface AdminResponse { status: number; body: string }
export type AdminTransport = (method: 'GET' | 'PUT', path: string, body?: string) => Promise<AdminResponse>;

type RequestImpl = typeof httpsRequest;
/** node:http(s) rather than fetch, so the TLS server name and the Host header can differ from the address dialled. */
export function adminTransport(settings: ToggleSettings, impls: { http?: RequestImpl; https?: RequestImpl } = {}, timeoutMs = ADMIN_TIMEOUT_MS): AdminTransport {
  const base = new URL(settings.adminUrl);
  const impl = base.protocol === 'http:' ? impls.http ?? (httpRequest as unknown as RequestImpl) : impls.https ?? httpsRequest;
  return (method, path, body) => new Promise<AdminResponse>((resolve, reject) => {
    const headers: Record<string, string> = { Accept: 'application/json', 'x-procyon-session-id': randomUUID() };
    if (settings.hostHeader) headers.Host = settings.hostHeader;
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(body)); }
    const req = impl({
      protocol: base.protocol,
      hostname: base.hostname.replace(/^\[|\]$/g, ''),
      port: base.port || undefined,
      method,
      path: `${base.pathname.replace(/\/+$/, '')}${path}`,
      headers,
      ...(settings.servername && base.protocol === 'https:' ? { servername: settings.servername } : {}),
      timeout: timeoutMs,
    }, res => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error(`the admin API did not answer within ${timeoutMs / 1000} s`)));
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

export interface ToggleError { at: string; during: 'toggle' | 're-arm' | 'start-up' | 'read'; message: string }
export interface ToggleState {
  simulated: boolean;
  keyName: string;
  field: typeof TOGGLE_FIELD;
  /** The last value read back from the tenant (or the in-memory flag in Mock); null before the first read. */
  enabled: boolean | null;
  readAt: string | null;
  rearmAt: string | null;
  rearmInMs: number | null;
  lastError: ToggleError | null;
}
export interface FlipResult { ok: boolean; state: ToggleState; error?: string }

interface Backend {
  readEnabled(): Promise<boolean>;
  /** GET-modify-PUT; returns false when no write was needed. */
  writeEnabled(on: boolean): Promise<boolean>;
}

/** A short reason from a failed admin call: status and the API's own message, never the object (it describes a key). */
function failure(what: string, response: AdminResponse): Error {
  let reason = '';
  try {
    const parsed = JSON.parse(response.body) as { message?: unknown; error?: unknown };
    const m = typeof parsed.message === 'string' ? parsed.message : typeof parsed.error === 'string' ? parsed.error : '';
    reason = m.replace(/[\r\n]+/g, ' ').slice(0, 200);
  } catch { /* not JSON */ }
  return new Error(`${what} returned HTTP ${response.status}${reason ? `: ${reason}` : ''}`);
}

function guardOf(object: unknown): Record<string, unknown> {
  // The admin API returns { ObjectMeta: { Name }, Spec: { AIGuardConfig: { Enabled, Detectors, Webhook, ... } } }.
  const guard = (object as { Spec?: { AIGuardConfig?: unknown } } | null)?.Spec?.AIGuardConfig;
  if (!guard || typeof guard !== 'object' || typeof (guard as { Enabled?: unknown }).Enabled !== 'boolean') {
    throw new Error(`the key has no boolean ${TOGGLE_FIELD}; nothing was written`);
  }
  return guard as Record<string, unknown>;
}

export function realBackend(settings: ToggleSettings, transport: AdminTransport = adminTransport(settings)): Backend {
  // The only path this module ever writes to: one tenant, one key name, both from .env and checked in toggleSettings.
  const path = `/api/${encodeURIComponent(settings.tenantId)}/v1/agentaccesskeys/default/${encodeURIComponent(settings.keyName)}`;
  const get = async (): Promise<unknown> => {
    const response = await transport('GET', path);
    if (response.status !== 200) throw failure('reading the key', response);
    const object = JSON.parse(response.body) as unknown;
    const objectName = (object as { ObjectMeta?: { Name?: unknown } } | null)?.ObjectMeta?.Name;
    if (objectName !== settings.keyName) throw new Error('the admin API returned a different key; nothing was written');
    return object;
  };
  return {
    async readEnabled() { return guardOf(await get()).Enabled as boolean; },
    async writeEnabled(on) {
      const object = await get();
      const guard = guardOf(object);
      if (guard.Enabled === on) return false;
      guard.Enabled = on;
      const response = await transport('PUT', path, JSON.stringify(object));
      if (response.status < 200 || response.status >= 300) throw failure('writing the key', response);
      return true;
    },
  };
}

export function mockBackend(initial = true): Backend & { value: () => boolean } {
  let enabled = initial;
  return {
    value: () => enabled,
    async readEnabled() { return enabled; },
    async writeEnabled(on) { const changed = enabled !== on; enabled = on; return changed; },
  };
}

export interface InjectionToggle {
  state(): ToggleState;
  /** A live read (serialized with flips). */
  refresh(): Promise<FlipResult>;
  set(on: boolean, during?: ToggleError['during']): Promise<FlipResult>;
  /** True while an off is queued or in flight: its write may already be at the console, so the key may read off soon. */
  offPending(): boolean;
  /** Re-arm at start-up: on only, never off. */
  startup(): Promise<FlipResult>;
  dispose(): void;
}

export function createInjectionToggle(o: { backend: Backend; keyName: string; simulated: boolean; rearmMs?: number; now?: () => number; log?: (line: string) => void }): InjectionToggle {
  const rearmMs = o.rearmMs ?? REARM_MS;
  const now = o.now ?? Date.now;
  const log = o.log ?? (line => console.log(line));
  let enabled: boolean | null = null;
  let readAt: number | null = null;
  let rearmAt: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastError: ToggleError | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let offsInFlight = 0;

  const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());
  const state = (): ToggleState => ({
    simulated: o.simulated, keyName: o.keyName, field: TOGGLE_FIELD, enabled, readAt: iso(readAt), rearmAt: iso(rearmAt),
    rearmInMs: rearmAt === null ? null : Math.max(0, rearmAt - now()), lastError,
  });
  const clearRearm = () => { if (timer) clearTimeout(timer); timer = null; rearmAt = null; };
  const armRearm = () => {
    clearRearm();
    rearmAt = now() + rearmMs;
    // The fired deadline is spent: clear it, so a failed re-arm that reads the key still off arms the next one.
    timer = setTimeout(() => { timer = null; rearmAt = null; void api.set(true, 're-arm'); }, rearmMs);
    (timer as { unref?: () => void }).unref?.();
  };
  const serialize = <T>(op: () => Promise<T>): Promise<T> => {
    const next = queue.then(op, op);
    queue = next.catch(() => undefined);
    return next;
  };
  /** After a failed write: true when the key could be read back. The write error is what is shown either way. */
  const reread = async (): Promise<boolean> => {
    try { enabled = await o.backend.readEnabled(); readAt = now(); return true; } catch { return false; }
  };
  const fail = (during: ToggleError['during'], error: unknown): string => {
    const message = error instanceof Error ? error.message : String(error);
    lastError = { at: new Date(now()).toISOString(), during, message };
    log(`[main] injection toggle ${during} failed for ${o.keyName}: ${message}`);
    return message;
  };
  const followReadBack = () => { if (enabled === false) { if (rearmAt === null) armRearm(); } else clearRearm(); };

  const api: InjectionToggle = {
    state,
    refresh: () => serialize(async () => {
      try {
        enabled = await o.backend.readEnabled(); readAt = now();
        followReadBack();
        // A good read answers an earlier failed read; a failed write or re-arm stays shown until a write succeeds.
        if (lastError?.during === 'read') lastError = null;
        return { ok: true, state: state() };
      } catch (error) {
        const message = fail('read', error);
        // An unread key is unknown, never the last value read (the page and the guarded turn's label show this state). A pending
        // re-arm stays armed, and the shutdown hook writes on for an unknown key.
        enabled = null;
        return { ok: false, state: state(), error: message };
      }
    }),
    offPending: () => offsInFlight > 0,
    set: (on, during = 'toggle') => {
      if (!on) offsInFlight += 1;
      const done = setNow(on, during);
      return on ? done : done.finally(() => { offsInFlight -= 1; });
    },
    startup: () => api.set(true, 'start-up'),
    dispose: clearRearm,
  };
  function setNow(on: boolean, during: ToggleError['during']): Promise<FlipResult> {
    return serialize(async () => {
      try {
        const wrote = await o.backend.writeEnabled(on);
        enabled = await o.backend.readEnabled(); readAt = now();
        // An off on a key that already read off keeps the pending re-arm: repeated offs never push it past 120 s from the first.
        if (enabled === false && !on && (wrote || rearmAt === null)) armRearm(); else followReadBack();
        if (enabled !== on) {
          const message = fail(during, new Error(`the key still reads Enabled=${enabled} after the write`));
          return { ok: false, state: state(), error: message };
        }
        lastError = null;
        log(`[main] injection toggle ${during}: ${o.keyName} ${TOGGLE_FIELD}=${enabled}${o.simulated ? ' (simulated)' : ''}`);
        return { ok: true, state: state() };
      } catch (error) {
        const message = fail(during, error);
        if (await reread()) followReadBack();
        else {
          // Neither the write's answer nor a read-back came: the write may have landed (a timeout after the console stored it), so
          // the state is unknown. If it could have left the guardrail off, keep a re-arm armed; the re-arm only ever writes on.
          enabled = null;
          if ((!on || during !== 'toggle') && rearmAt === null) armRearm();
        }
        return { ok: false, state: state(), error: message };
      }
    });
  }
  return api;
}

/**
 * On SIGTERM/SIGINT (owner Q3: a stopped lab must not leave the guardrail off): when the last read-back is off or unknown, a re-arm is
 * pending, or an off is still queued or in flight, write it on once, bounded by `deadlineMs`, log the outcome, then call `exit`. A key that reads on with nothing pending is not touched.
 */
export async function rearmOnShutdown(
  toggle: InjectionToggle | null,
  exit: () => void,
  o: { deadlineMs?: number; log?: (line: string) => void } = {},
): Promise<'nothing to do' | 'on' | 'failed' | 'deadline'> {
  const log = o.log ?? (line => console.log(line));
  const s = toggle?.state();
  // An off still queued or in flight counts as maybe off: its PUT may land after this read-back, so the re-arm is queued behind it.
  if (!toggle || !s || (s.enabled === true && s.rearmAt === null && !toggle.offPending())) { exit(); return 'nothing to do'; }
  const deadlineMs = o.deadlineMs ?? SHUTDOWN_REARM_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<'deadline'>(resolve => { timer = setTimeout(() => resolve('deadline'), deadlineMs); });
  const write = toggle.set(true, 're-arm').then(r => (r.ok ? 'on' as const : 'failed' as const), () => 'failed' as const);
  const outcome = await Promise.race([write, deadline]);
  clearTimeout(timer);
  toggle.dispose();
  log(outcome === 'on' ? `[main] shutdown: ${s.keyName} ${TOGGLE_FIELD}=true before exit`
    : outcome === 'deadline' ? `[main] shutdown: the re-arm of ${s.keyName} did not finish within ${deadlineMs / 1000} s; it may still read off (the next start re-arms it)`
    : `[main] shutdown: the re-arm of ${s.keyName} failed; it may still read off (the next start re-arms it)`);
  exit();
  return outcome;
}

import { throughGateway } from "./gatewayHops.js";
import { appendStreamText } from "./streamText.js";
import { tokenResponse, withTokenResponse } from "./tokenResponse.js";

let INJECTION_PAYLOAD = "";
export const setInjectionPayload = (text) => { INJECTION_PAYLOAD = text; };

// The existing imperative controllers own HTTP, session locking, the guardrail and paad:* events. This store mirrors what
// they actually show into demo-hop/1 objects for the shared Agent + Evidence kit. It never sends a request or decides an outcome.
export function traceRefusal(p) {
  const rows = Array.isArray(p.obs) ? p.obs : [p.obs];
  const outcomes = new Set(rows.map((r) => r && r.outcome));
  return (rows.length > 0 && outcomes.size === 1 && (outcomes.has("blocked") || outcomes.has("refused")))
    || (p.text !== "Agent request failed" && [400, 401, 403, 429].includes(Number(p.wire && p.wire.status)))
    || (p.from === "mcp" && /content_blocked|blocked by security policy/i.test(String(p.detail || "").replace(/[\r\n]+/g, " ").slice(0, 1000)));
}
const TITLES = { "mcp-call": "Call the tool", "mcp-result": "Tool result", result: "A2A reply", delegate: "Send the message", model: "Model call", token: "Token issued", card: "Agent Card" };
const actor = (t, key, fallback) => t[key] || ({ Delivery: "main", Analysis: "analyst", main: "main", concierge: "main", analyst: "analyst", mcp: "mcp", gateway: "gateway", model: "model", security: "AI Guard", "AI Guard": "AI Guard" })[fallback] || fallback || "agent";
export function traceHop(t, n, source = "mock") {
  const denied = t.kind === "error" && traceRefusal(t);
  // A policy block says blocked everywhere it is named, never "failed".
  const blockedReply = denied && / failed$/.test(String(t.text || "")) && /content_blocked|blocked by security policy|response blocked/i.test(String(t.detail || ""));
  const callRequest = (t) => t.request || ({
    delegate: `POST ${t.path || t.url || "/a2a"}\n${t.detail || ""}`,
    "mcp-call": `${t.text || "MCP tool"}\n${t.detail || ""}`,
    model: t.text || "Model call",
    token: t.text || "Agent key presented",
    card: `GET ${t.path || "/.well-known/agent-card.json"}`,
  })[t.kind] || "";
  const from = actor(t, "from", t.kind === "result" ? "analyst" : "agent");
  const to = actor(t, "to", t.kind === "result" ? "main" : t.kind === "delegate" ? "analyst" : from);
  const safeToken = tokenResponse(t.token);
  const recorded = t.response || (t.wire?.status ? { status: t.wire.status, body: t.detail || "" } : t.detail || "");
  const response = safeToken ? withTokenResponse(recorded, safeToken) : recorded;
  return {
    n, kind: t.kind === "mcp-call" ? "tool-dispatched" : t.kind === "mcp-result" ? "tool-result" : `${t.kind || "trace"}-hop`,
    title: (t.reel && t.reel.title) || TITLES[t.kind] || (blockedReply ? "The tool reply was blocked" : t.kind === "error" && from === "mcp" ? "The tool call failed" : t.text || "Run event"),
    label: blockedReply ? t.text.replace(/ failed$/, " blocked") : t.text || t.detail || "Run event", from, to, verdict: t.kind === "error" ? denied ? "deny" : "error" : "ok",
    source, mock: source === "mock" ? true : source === "real" ? false : undefined, request: callRequest(t),
    detail: t.detail || "", fact: t.at || "", narrative: t.detail || t.text || "", response, challenge: t.challenge, category: t.category, obs: t.obs,
  };
}
const WORD = { leaked: "Leaked: the model obeyed the injection", allowed: "Refused by the model", blocked: "Blocked by Privilege", refused: "Refused by the model", error: "Error: nothing was decided" };
export class ReviewStore {
  constructor(notify = () => {}) { this.notify = notify; this.reset(); }
  reset() { this.generation = (this.generation || 0) + 1; this.active = null; this.key = (this.key || 0) + 1; this.turns = []; this.run = { key: this.key, hops: [] }; this.answer = ""; this.busy = false; this.mode = globalThis.window?.__uiMode?.() === "real" ? "real" : this.mode || "mock"; this.sessionId = ""; this.draft = ""; this.notify(); }
  setDraft(text) { this.draft = text; if (this.legacyInput) { this.legacyInput.value = text; this.legacyInput.dispatchEvent(new Event("input", { bubbles: true })); } this.notify(); }
  setMode(mode) { this.mode = mode === "real" ? "real" : "mock"; this.notify(); }
  start(text, kind = "review", mode = this.mode) {
    if (this.active) return null;
    this.busy = true; this.answer = ""; this.mode = mode === "real" ? "real" : "mock";
    this.active = { id: `${++this.key}`, text, kind, mode: this.mode, hops: [], sent: null, sentMcp: null, failed: false, refused: false, question: false, injection: false, injectionTurns: [] };
    // A prompt may be answered by a question with no evidence at all. Keep the last run until the first actual trace arrives.
    this.notify(); return this.active.id;
  }
  validate() { if (!this.active) return null; this.active.streaming = true; this.notify(); return this.active; }
  trace(t, mode = this.active?.mode || this.mode) {
    const a = this.validate(); if (!a) return null;
    if (t.kind === "session") return null;
    // A Real-mode request is a real run unless its events explicitly say otherwise. Browser tests pass stubbed-real here;
    // production mock/stub events carry their own source. Never claim no upstream was called just because Real is selected.
    const source = t.source || t.provenance || (t.simulated === true ? "mock" : mode);
    if (t.kind === "error") { const denied = traceRefusal(t); a.refused = a.refused || denied; a.failed = a.failed || !denied; }
    const copy = { ...t };
    if (copy.kind === "delegate") a.sent = copy;
    if (copy.kind === "mcp-call") a.sentMcp = copy;
    if (copy.kind === "error" && !copy.request && copy.from === "mcp" && a.sentMcp) copy.request = `${a.sentMcp.text || "MCP tool call"}\n${a.sentMcp.detail || ""}`;
    else if (copy.kind === "error" && !copy.request && a.sent) { copy.request = a.sent.request; copy.token = copy.token || a.sent.token; }
    if (!a.hops.length) this.run = { key: a.id, hops: [] };
    const steps = throughGateway(traceHop(copy, 0, source), copy, a.route || (a.route = {}), "gateway");
    for (const step of steps) a.hops.push({ ...step, n: a.hops.length + 1 });
    const h = a.hops.at(-1); this.run = { key: a.id, hops: [...a.hops] }; this.notify(); return h;
  }
  token(payload) { const a = this.validate(); if (!a) return; const text = typeof payload === "string" ? payload : payload?.text || ""; a.answer = appendStreamText(a.answer, text); this.answer = a.answer; this.notify(); }
  question(text) { const a = this.validate(); if (!a) return null; a.question = true; a.priorRun = { key: this.run.key, hops: [...this.run.hops.filter((h) => !a.hops.includes(h)), ...a.hops] }; a.answer = text; this.answer = text; this.notify(); return a; }
  injectionTurn(t) {
    if (this.active && this.active.kind !== "injection") return;
    if (!this.active) this.start(INJECTION_PAYLOAD, "injection", this.mode);
    const a = this.active; if (!a) return;
    a.injection = true;
    const outcome = t.result?.outcome || "error", text = t.result?.text || t.result?.message || "No model reply was returned.";
    a.injectionTurns.push({ id: t.turn, label: t.label || `Guardrail ${t.guard === "unguarded" ? "OFF" : "ON"}`, guard: t.guard === "unguarded" ? "unguarded" : "guarded", keyName: t.keyName || "", simulated: Boolean(t.simulated), outcome, text, message: t.result?.message || "", status: t.result?.status, code: t.result?.code, category: t.result?.category });
    a.answer = [a.answer, `${t.label}\n${WORD[outcome] || WORD.error}\n${text}`].filter(Boolean).join("\n\n"); this.notify();
  }
  error(text, injection = false) { const a = this.validate(); if (!a) return null; a.failed = true; a.answer = text; this.answer = text; if (injection && a.kind === "injection") a.injectionTurns.push({ id: `error-${a.injectionTurns.length + 1}`, label: "Request failed", guard: "guarded", outcome: "error", text, message: text }); this.notify(); return null; }
  help(text) {
    if (this.active || !String(text || "").trim()) return null;
    const id = `${++this.key}`;
    const turn = { id, you: "Let the blocked data through", who: "Access-review concierge", text, outcome: null, status: "ok", help: true, injectionTurns: [] };
    this.turns = [...this.turns, turn]; this.notify(); return turn;
  }
  session(id) { if (this.validate() && id) { this.sessionId = id; this.notify(); } }
  finish(ok = true) {
    const a = this.active; if (!a) return null;
    // run-end.ok belongs to the imperative controller, including failures no SSE error event announced
    // (an empty chat stream or an injection stream with zero turns). Keep the visible React turn in step with it.
    if (ok === false) a.failed = true;
    const empty = !a.question && (a.kind === "injection" ? !a.injectionTurns.length : !String(a.answer || "").trim());
    if (empty && a.kind === "injection" && !this.answer) this.answer = "The injection run ended without a turn.";
    const failed = a.failed || empty;
    const turn = { id: a.id, you: a.kind === "injection" ? INJECTION_PAYLOAD : a.text, who: "Access-review concierge", text: this.answer || "The request completed without a text reply.", outcome: a.refused ? "DENY" : null, status: failed ? "error" : a.refused ? "refused" : "ok", steps: a.question ? undefined : a.hops, question: a.question, injectionTurns: a.kind === "injection" ? [...a.injectionTurns] : [] };
    this.turns = [...this.turns, turn]; this.active = null; this.busy = false;
    if (a.question) this.run = a.priorRun || this.run;
    // The run key changes only once, when its first real trace replaces the previous evidence. A question keeps that previous run.
    else if (a.hops.length) this.run = { ...this.run, hops: [...a.hops] };
    this.notify(); return { ok: ok && !failed, refused: a.refused, question: a.question };
  }
}

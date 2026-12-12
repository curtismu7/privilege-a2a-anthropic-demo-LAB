import { traceRefusal } from "./reviewAdapter.js";
import { throughGateway } from "./gatewayHops.js";
import { appendStreamText } from "./streamText.js";
import { tokenResponse, withTokenResponse } from "./tokenResponse.js";

// Presentation-only mirrors of the existing AWS and Bedrock controllers. They never fetch, choose settings or decide an outcome.
export const AWS_CAST = [
  { id: "custodian", label: "Custodian" }, { id: "main", label: "Main agent" },
  { id: "gateway", label: "AI Gateway" }, { id: "aws", label: "AWS agent" },
];
export const BEDROCK_CAST = [
  { id: "main", label: "Main agent" }, { id: "gateway", label: "AI Gateway" },
  { id: "sts", label: "AWS STS" }, { id: "guard", label: "Bedrock guardrail" }, { id: "bedrock", label: "Bedrock model" },
];
const AWS_ACTORS = { custodian: "custodian", main: "main", gateway: "Gateway", aws: "AWS agent", "aws-agent": "AWS agent", model: "AWS agent" };
const BEDROCK_ACTORS = { main: "main", gateway: "Gateway", sts: "AWS STS", guardrail: "AI Guard", bedrock: "model" };

export function awsHop(t, n, mode) {
  const refused = t.kind === "error" && [400, 401, 403, 429].includes(Number(t.wire?.status));
  const from = AWS_ACTORS[t.from] || (t.kind === "result" ? "aws" : t.kind === "error" ? "gateway" : "main");
  const to = AWS_ACTORS[t.to] || (t.kind === "result" || t.kind === "error" ? "main" : t.kind === "token" ? "main" : t.kind === "card" || t.kind === "delegate" ? "aws" : from);
  const detail = typeof t.detail === "string" ? t.detail : t.detail ? JSON.stringify(t.detail) : "";
  let response = t.response || detail || "";
  const safeToken = tokenResponse(t.token);
  // Preserve the Agent Card (or any other recorded response) beside the separately redacted credential.
  if (safeToken) {
    if (response && typeof response !== "object") {
      const status = typeof response === "string" && !t.wire?.status ? Number(/^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(response)?.[1]) || undefined : undefined;
      response = { ...withTokenResponse(response, safeToken), ...(status ? { status } : {}) };
    } else response = withTokenResponse(response, safeToken);
  }
  if (t.challenge?.raw) response = { challenge: t.challenge, detail: response };
  if (t.card) response = { card: t.card, detail: response };
  if (t.wire?.status) response = { status: t.wire.status, errorCode: t.wire.errorCode, body: response };
  return {
    n, kind: t.kind === "delegate" ? "delegate-hop" : t.kind === "result" ? "result-hop" : t.kind === "card" ? "card-hop" : `${t.kind || "trace"}-hop`,
    title: t.reel?.title || t.text || "Run event", label: t.text || detail || "Run event", from, to,
    verdict: t.kind === "error" ? refused ? "deny" : "error" : "ok",
    source: mode === "stubbed-real" ? "stubbed-real" : t.simulated || mode !== "real" ? "mock" : "real",
    mock: mode === "real" && !t.simulated ? undefined : true, request: t.request || (t.kind === "card" ? `GET ${t.path || "/.well-known/agent-card.json"}` : t.kind === "delegate" ? `POST ${t.path || t.url || "/a2a"}\n${detail}` : ""),
    response, detail, fact: t.at || "", narrative: detail || t.text || "", challenge: t.challenge, obs: t.obs,
    reel: t.reel, simulated: Boolean(t.simulated),
  };
}

export function bedrockHop(t, n) {
  const label = t.reel?.title || t.text || `Bedrock ${t.step || "run"}`;
  const terminal = t.step === "refused" || t.step === "blocked";
  const refused = t.step === "refused" || t.step === "blocked" || t.obs?.outcome === "refused" || t.obs?.outcome === "blocked";
  const failed = t.obs?.outcome === "error";
  const response = t.wire?.status ? { status: t.wire.status, body: t.response || t.detail || "" } : t.response || t.detail || "";
  return {
    n, kind: t.step === "model" ? "model-hop" : t.step === "guard" ? "tool-result" : `${t.step || "bedrock"}-hop`, title: label, label: t.text || label,
    from: BEDROCK_ACTORS[t.from] || "main", to: BEDROCK_ACTORS[t.to] || "Gateway", verdict: refused ? "deny" : failed ? "error" : "ok",
    source: "bedrock-simulated", mock: true, simulated: true, request: t.request || label, response, detail: t.detail || "", fact: t.at || "", narrative: t.detail || t.text || "", obs: t.obs, terminal,
  };
}

export class TabRunStore {
  constructor(tab, notify = () => {}) { this.tab = tab; this.notify = notify; this.reset(); }
  reset() { this.active = null; this.key = (this.key || 0) + 1; this.turns = []; this.run = { key: this.key, hops: [] }; this.answer = ""; this.busy = false; this.mode = window.__uiMode?.() === "real" ? "real" : this.mode || "mock"; this.draft = ""; this.notify(); }
  setMode(mode) { this.mode = mode === "real" ? "real" : "mock"; this.notify(); }
  setDraft(text) { this.draft = text; const input = document.getElementById(`${this.tab}-input`); if (input) input.value = text; this.notify(); }
  start(text, scenario = null) {
    if (this.active) return null;
    this.busy = true; this.answer = ""; this.mode = window.__uiMode?.() === "real" ? "real" : "mock";
    this.active = { id: `${++this.key}`, text, scenario, hops: [], failed: false, refused: false, mode: this.mode };
    this.notify(); return this.active.id;
  }
  trace(t, provenance) {
    const a = this.active; if (!a) return null;
    const h = this.tab === "aws" ? awsHop(t, a.hops.length + 1, provenance || a.mode) : bedrockHop(t, a.hops.length + 1);
    if (h.verdict === "deny") a.refused = true;
    if (this.tab === "aws" && t.kind === "error" && !traceRefusal(t)) a.failed = true;
    if (!a.hops.length) this.run = { key: a.id, hops: [] };
    const steps = this.tab === "aws" ? throughGateway(h, t, a.route || (a.route = {}), "Gateway") : [h];
    for (const step of steps) a.hops.push({ ...step, n: a.hops.length + 1 });
    this.run = { key: a.id, hops: [...a.hops] }; this.notify(); return a.hops.at(-1);
  }
  token(text) { const a = this.active; if (!a) return; a.answer = appendStreamText(a.answer, text); this.answer = a.answer; this.notify(); }
  error(text, outcome = "error") {
    const a = this.active; if (!a) return;
    a.answer = String(text || "The request failed."); this.answer = a.answer;
    a.failed = !["blocked", "refused"].includes(outcome); a.refused = a.refused || !a.failed;
    this.notify();
  }
  finish(ok = true) {
    const a = this.active; if (!a) return null;
    if (!this.answer) { a.failed = true; this.answer = a.answer = "The run ended without an answer."; }
    if (ok === false) a.failed = true;
    this.turns.push({ id: a.id, you: a.text, who: this.tab === "aws" ? "AWS agent" : "Gateway to Bedrock", text: this.answer, outcome: a.refused ? "DENY" : null, status: a.failed ? "error" : a.refused ? "refused" : "ok", steps: [...a.hops] });
    this.active = null; this.busy = false;
    if (a.hops.length) this.run = { key: a.id, hops: [...a.hops] };
    this.notify(); return { ok: !a.failed, refused: a.refused };
  }
}

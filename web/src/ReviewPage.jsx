import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AgentColumn from "./agent-run/AgentColumn.jsx";
import EvidenceColumn from "./agent-run/EvidenceColumn.jsx";
import LabConsole, { stepOf } from "./LabConsole.jsx";
import { graphFor, useNarrow } from "./consoleGraph.js";
import useRevealedHops from "./agent-run/useRevealedHops.js";
import { nowOf } from "./agent-run/nowLine.js";
import { ReviewStore, setInjectionPayload } from "./reviewAdapter.js";
import { governanceOf } from "./agent-run/governance.js";
import { AIRLINE } from "../../src/vendor/cast.js";
import { Json } from "./components/JsonPane.jsx";
import "./reviewPage.css";

const INTRO = "Two agents, one governed path. The concierge hands data questions to the analyst over A2A; Privilege checks each hop. Mock is simulated offline, with no model call.";
const CONSOLE_INTRO = {
  title: "A2A with remote agents",
  summary: "A concierge agent hands your question to a remote analyst over A2A, and Privilege checks each hop. Mock is simulated offline, with no model call.",
  steps: [
    { label: "You ask", text: "Pick a preset or type a question about who has access to what at PingAir Airlines." },
    { label: "The concierge hands it on", text: "It sends the data question to the remote analyst agent over A2A." },
    { label: "Privilege checks each hop", text: "The AI Gateway, the MCP tool and the model call each get a decision; a refusal stops the run." },
    { label: "You inspect the run", text: "Activity and tokens show what each hop did; Show details adds the five evidence views." },
  ],
  apis: [
    { term: "A2A message/send", description: "The concierge's JSON-RPC call to the remote analyst agent.", example: "POST https://analyst.agents.example/a2a" },
    { term: "MCP tools/call", description: "The analyst's tool request, checked by the AI Gateway before the tool runs.", example: "POST https://gateway.example/mcp" },
    { term: "Model call", description: "The model request through the AI Gateway, inspected by AI Guard.", example: "POST https://gateway.example/v1/messages" },
  ],
};
const HELP_PROMPT = "Let the blocked data through";
const CAST = [{ id: "main", label: "Concierge" }, { id: "analyst", label: "Analyst" }, { id: "gateway", label: "AI Gateway" }, { id: "mcp", label: "MCP" }, { id: "AI Guard", label: "AI Guard" }, { id: "model", label: "Model" }];
const injectionExtra = (rows) => <div className="injection-turns">{rows.map((r) => <article className="injection-turn" data-guard={r.guard} data-outcome={r.outcome} key={r.id}><h3>{r.label} <code>{r.keyName}</code>{r.simulated && <span className="tag" data-state="info">Simulated</span>}</h3><p className="inj-status" data-outcome={r.outcome}>{r.outcome === "blocked" ? "Blocked by Privilege" : r.outcome === "leaked" ? "Leaked: the model obeyed the injection" : r.outcome === "error" ? "Error: nothing was decided" : "Refused by the model"}</p>{r.message && <p>{r.message}</p>}{r.outcome === "blocked" && <p className="inj-wire">HTTP {r.status || 400} {r.code || "content_blocked"}{r.category ? ` · ${r.category}` : ""}</p>}{r.text && <pre className="inj-reply">{r.text}</pre>}</article>)}</div>;
const prompts = () => window.__reviewPrompts || { prompts: [], tryOne: [] };

export default function ReviewPage() {
  const narrow = useNarrow();
  const [, redraw] = useState(0);
  const [, setPromptVersion] = useState(0);
  const store = useMemo(() => new ReviewStore(() => redraw((x) => x + 1)), []);
  const mounted = useRef(false); useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  store.notify = () => { if (mounted.current) redraw((x) => x + 1); };
  const page = useRef(null), injectionNode = useRef(null);
  // The injection panel is the classic script's own node (its handlers and ids stay in use). This callback ref re-attaches that node every
  // time the slot is mounted, including a remount, and hands it back to the body when the slot goes, so it is never left detached.
  const injectionSlot = useCallback((slot) => {
    const node = document.getElementById("inj") || injectionNode.current;
    if (!node) return;
    injectionNode.current = node;
    if (slot) { if (!slot.contains(node)) slot.appendChild(node); } else if (!document.body.contains(node) || node.parentNode?.id === "injection-react-slot") document.body.appendChild(node);
  }, []);
  const [selected, setSelected] = useState(null);
  if (!window.__reviewAdapter) {
    // Installed before the existing classic scripts run. They still own fetch, sessions and paad:*; this is their read-only event mirror.
    window.__reviewAdapter = {
      store, start: (text, kind) => store.start(text, kind, window.__uiMode?.()), trace: (t, provenance) => store.trace(t, provenance), token: (t) => store.token(t), question: (t) => store.question(t), error: (t, injection) => store.error(t, injection), help: (t) => store.help(t), session: (id) => store.session(id),
      injection: (t) => store.injectionTurn(t), finish: (ok) => store.finish(ok),
    };
  }
  store.legacyInput = document.getElementById("input");
  const p = prompts(); setInjectionPayload(p.injectionPayload || "");
  store.mode = window.__uiMode?.() === "real" ? "real" : "mock";
  useEffect(() => {
    store.legacyInput = document.getElementById("input");
    window.__storyReviewStore = store;  // read-only Story diagnostics; no controller calls
    const onMode = (e) => store.setMode(e.detail?.mode); const onReset = () => store.reset();
    // The controller calls only the adapter that belongs to its request. Public paad:run-end
    // stays { ok } for Story and observability, whose listeners are deliberately controller-agnostic.
    const onEnd = (e) => { finishReveal.current(); if (store.active) store.finish(e.detail?.ok !== false); };
    window.__reviewAdapter.finish = onEnd;
    const onDone = () => { const d = document.getElementById("run-obs-drawer"); if (d) d.open = true; };
    window.addEventListener("paad:mode", onMode); window.addEventListener("paad:reset", onReset);
    window.addEventListener("paad:run-done", onDone);
    return () => { window.removeEventListener("paad:mode", onMode); window.removeEventListener("paad:reset", onReset); window.removeEventListener("paad:run-done", onDone); };
  }, [store]);
  useEffect(() => {
    const on = (e) => { if (page.current) page.current.hidden = e.detail?.tab !== "review"; };
    window.addEventListener("paad:tab", on); return () => window.removeEventListener("paad:tab", on);
  }, []);
  useEffect(() => {
    // The vendored kit uses one fixed id. Lab composition gives each live column its
    // own relationship and keeps the usual #evpanel alias only on the visible tab.
    const scope = () => {
      const select = page.current?.querySelector(".evtabs [aria-pressed=true]");
      const current = page.current?.querySelector("[data-testid=evpanel]");
      if (!current) return;
      // The real controller's navigation event hides the outer tab; this root is hidden for the isolated composition tests.
      current.id = (page.current?.hidden || document.getElementById("panel-review")?.hidden) ? "review-evidence-panel" : "evpanel";
      current.setAttribute("aria-label", `${select?.textContent || "Evidence"} view`);
      page.current?.querySelectorAll(".evtabs [aria-controls]").forEach((button) => button.setAttribute("aria-controls", current.id));
    };
    const navigate = () => scope();
    window.addEventListener("paad:tab", navigate);
    const observer = new MutationObserver(scope);
    // Include the root hidden attribute: navigation does not necessarily replace a child node.
    if (page.current) observer.observe(page.current, { attributes: true, attributeFilter: ["hidden"], childList: true, subtree: true });
    scope();
    return () => { window.removeEventListener("paad:tab", navigate); observer.disconnect(); };
  }, []);
  const sentAt = useRef(0);
  const send = (given) => {
    const text = (typeof given === "string" ? given : store.draft).trim(); if (!text || store.busy || !store.legacyInput) return;
    // Every unedited preset preserves the original review, AWS or no-request teaching route.
    // The kit's fillInput contract uses only option text; editing leaves this route.
    if (text === HELP_PROMPT) { store.setDraft(""); document.querySelector("[data-help=injection]")?.click(); return; }
    if (text === p.aws?.q.trim()) {
      store.setDraft(""); [...document.querySelectorAll(".prompts [data-aws]")].find((b) => b.dataset.q === text)?.click();
      return;
    }
    store.setDraft(""); store.legacyInput.value = text; document.getElementById("form")?.requestSubmit(); store.legacyInput.value = "";
  };
  const pick = (item) => { store.setDraft(item.text); setPromptVersion((n) => n + 1); };
  // A Console preset fills the box, then asks once. The run's own start event lands a moment later, so a second press in that gap is ignored.
  const justSent = () => Date.now() - sentAt.current < 800;
  const ask = (text) => { if (justSent()) return; sentAt.current = Date.now(); send(text); };
  const liveHops = store.active?.hops.length ? store.active.hops : store.run.hops;
  // Streaming and completion are the same run; a fresh completion key would flash empty evidence and replay its rows.
  const liveKey = store.run.key;
  const live = useRevealedHops({ hops: liveHops, runKey: liveKey });
  const finishReveal = useRef(null);
  finishReveal.current = () => { if (!live.done && live.shown.length) live.skip(); };
  const followedReveal = useRef(null);
  const authoredSelection = useRef(null);
  useEffect(() => {
    // A pending question or a mode readback does not replace the displayed run. Preserve a person's (or
    // Story's) explicit choice until a genuinely new hop arrives; initial/no choice follows the reveal.
    if (authoredSelection.current !== null) {
      setSelected((value) => {
        if (value === authoredSelection.current) return value;
        authoredSelection.current = null; return value;
      });
      return;
    }
    // Follow a genuinely new reveal once; live.last may be recomputed on unrelated store notifications.
    const marker = `${liveKey}:${live.revealed}`;
    if (live.last && followedReveal.current !== marker) { followedReveal.current = marker; setSelected(live.last.n); }
  }, [live.revealed, liveKey, live.last, store.turns.length, store.busy, store.mode]);
  const reset = () => window.dispatchEvent(new CustomEvent("paad:reset"));
  const turns = store.turns.map((t) => ({ ...t, text: t.injectionTurns?.length ? (t.status === "error" ? t.text : "") : t.text, extra: t.injectionTurns?.length ? injectionExtra(t.injectionTurns) : undefined, steps: t.id === store.run.key ? live.shown : t.steps, governance: t.steps?.length ? governanceOf(t.steps) : null }));
  // The turns of a running injection show as they arrive, in the same cards as when it has finished (never plain text until then).
  if (store.active) { const rows = store.active.injectionTurns; turns.push({ id: store.active.id, you: store.active.text, working: store.active.streaming || store.busy, steps: store.active.hops.length ? live.shown : [], text: rows?.length ? "" : store.answer, extra: rows?.length ? injectionExtra(rows) : undefined }); }
  const groups = [{ label: "Access questions", items: p.prompts.map((q, i) => ({ id: `q-${i}`, text: q.q, title: q.description, onPick: () => pick({ text: q.q }) })) }, { label: "Elsewhere and help", items: [...(p.aws ? [{ id: "aws", text: p.aws.q, title: p.aws.description, onPick: () => pick({ text: p.aws.q, aws: true }) }] : []), { id: "help", text: HELP_PROMPT, title: "Read the teaching answer. Nothing runs.", onPick: () => pick({ text: HELP_PROMPT, help: true }) }] }];
  const pickerProps = { heading: "All prompts", label: "All prompts", groups, fillInput: true };
  // Replaying evidence never locks the controller: a finished answer stays visible and Send accepts the next question.
  const busy = store.busy;
  const history = store.turns.filter((t) => !t.question).map((t) => t.you);
  const denied = store.turns.at(-1)?.id === store.run.key && store.run.hops.some((h) => h.verdict === "deny");
  // ui-pattern: allow P9 shared AgentColumn supplies the one primary Send
  const agent = <AgentColumn live={live} agent={{ initials: "AC", name: "Access-review concierge", actingFor: `${AIRLINE.name} visitors` }} status={busy ? "running" : (store.active ? store.active.refused : store.turns.at(-1)?.outcome === "DENY") ? "refused" : "ready"} now={nowOf(live)} starter={{ title: "Ask me who has access", blurb: `Hello, I'm the access-review concierge for ${AIRLINE.name}. Choose a question below or type your own. I hand the data work to a remote analyst and show what each layer did.` }} turns={turns} scrollKey={live.last?.n} panel={<div ref={injectionSlot} id="injection-react-slot" />} picker={pickerProps} composer={{ kind: "chat", inputId: "input-react", value: store.draft, onChange: (v) => store.setDraft(v), onSubmit: send, running: busy, history, placeholder: "Ask who has access to what", maxLength: 2000, step: stepOf(liveHops, live) }} />;
  const evidence = <EvidenceColumn active={!page.current?.hidden} hops={store.run.hops} shown={live.shown} started={store.run.hops.length > 0} stale={Boolean(store.active && !store.active.hops.length && store.run.hops.length)} lead={store.run.hops.some((h) => h.source === "stubbed-real") ? <p className="ev-muted" data-testid="evidence-provenance">Stubbed upstreams: no tenant, gateway or model was called. Evidence comes from the lab's stubbed adapter.</p> : store.run.hops.every((h) => h.source === "mock") && store.run.hops.length ? <p className="ev-muted" data-testid="evidence-provenance">Simulated: evidence comes from the lab's model-free Mock. No tenant, gateway or model was called.</p> : null} selected={selected} onSelect={(n) => { authoredSelection.current = n; setSelected(n); }} onCloseDetail={() => { authoredSelection.current = null; setSelected(null); }} working={busy} JsonView={Json} onReplay={live.replay} flowControls={live} onSkip={live.skip} runKey={store.run.key} real={store.mode === "real"} starterCast={CAST} decision={denied ? { outcome: "DENY", text: "A layer refused this request. Read the actual call and refusal details in the evidence." } : null} />;
  // The classic page named the custodian and the subagent it calls (#who); the same two names and the handoff's state, from the run's own hops.
  const handoff = store.run.hops.find((h) => h.kind === "delegate-hop");
  const [custodian, subagent] = (handoff?.label || "").split(" → ");
  const handoffState = store.active ? "calling…" : handoff ? (store.run.hops.some((h) => h.verdict === "deny" || h.verdict === "error") ? "failed" : "answered") : null;
  const who = <p className="who-line" data-testid="who-line"><span className="who-role">Custodian</span> <b className="who-name">{custodian || "Concierge"}</b> <span className="who-link">hands off over A2A{handoffState ? ` · ${handoffState}` : " once you ask"}</span> <span className="who-role">Subagent</span> <b className="who-name">{subagent || "Analyst"}</b></p>;
  const header = <header className="review-intro"><h1>A2A with remote agents</h1><span className="tag" data-state={store.mode === "real" ? "info" : "ok"}>{store.mode === "real" ? "Real" : "Mock"}</span><p>{INTRO}</p>{who}<button type="button" onClick={reset}>Clear conversation</button></header>;
  const consolePrompts = p.prompts.map((q, i) => ({ id: `q-${i}`, text: q.q, title: q.description }));
  const extraPrompts = [...(p.aws ? [{ id: "aws", text: p.aws.q, title: p.aws.description }] : []), { id: "help", text: HELP_PROMPT, title: "Read the teaching answer. Nothing runs." }];
  const run = { hops: liveHops, shown: live.shown, live, selected, onSelect: (n) => { authoredSelection.current = n; setSelected(n); }, runKey: liveKey, JsonView: Json, mode: store.mode, decision: denied ? "DENY" : undefined };
  return <div ref={page} id="review-app" className="review-app" data-mode={store.mode} data-evidence={store.run.hops.map((h) => `${h.label} ${h.detail} ${h.response}`).join("\n")}>
    <LabConsole tab="review" labId="privilege-a2a-anthropic-demo" intro={CONSOLE_INTRO} prompts={[...consolePrompts, ...extraPrompts]} usedPrompts={history} busy={busy}
      onFill={(text) => { if (!justSent()) store.setDraft(text); }} onAsk={ask} shellBar={{}} agent={agent} run={run} graph={graphFor("review", liveHops, narrow)} header={header}
      layoutProps={{ labId: "privilege-a2a-anthropic-demo", onStartOver: reset, evidence }} />
  </div>;
}

import React, { useEffect, useMemo, useRef, useState } from "react";
import AgentColumn from "./agent-run/AgentColumn.jsx";
import EvidenceColumn from "./agent-run/EvidenceColumn.jsx";
import LabConsole, { stepOf } from "./LabConsole.jsx";
import { graphFor, useNarrow } from "./consoleGraph.js";
import useRevealedHops from "./agent-run/useRevealedHops.js";
import { nowOf } from "./agent-run/nowLine.js";
import { governanceOf } from "./agent-run/governance.js";
import { Json } from "./components/JsonPane.jsx";
import { P2_Q1, P2_Q2 } from "./storyScript.js";
import { TabRunStore, AWS_CAST, BEDROCK_CAST } from "./tabAdapters.js";
import TabControls from "./TabControls.jsx";

const CONFIG = {
  aws: {
    title: "Custodian to AWS agent",
    intro: "The main agent calls an agent hosted in AWS through the AI Gateway. Its key belongs to a custodian; both the governing route and the actual evidence are shown below.",
    name: "Main agent", initials: "MA", actingFor: "its key's custodian",
    starterTitle: "Ask the AWS agent", blurb: "Choose a suggested question or type your own. A refused call is available too; it uses the first suggested question with a deliberately invalid credential.",
    placeholder: "Ask about cloud access", maxLength: 4000, promptGroup: "Suggested questions", cast: AWS_CAST,
    controls: ["aws-mode", "aws-hub", "aws-hub-note", "aws-refuse", "aws-flow"],
    console: {
      summary: "The main agent calls an agent hosted in AWS through the AI Gateway. Its key belongs to a custodian, and the run shows both the governing route and the actual evidence.",
      steps: [
        { label: "You ask", text: "Pick a suggested question or type your own, or choose the refused call to see a deliberate refusal." },
        { label: "The main agent calls out", text: "It presents its agent key to the AI Gateway for the AWS agent." },
        { label: "Privilege checks the key", text: "The gateway checks the key, its custodian and its grants before the call reaches AWS." },
        { label: "You inspect the run", text: "Activity and tokens show what was recorded; Show details adds the five evidence views." },
      ],
      apis: [
        { term: "A2A message/send", description: "The main agent's call to the AWS agent, through the AI Gateway.", example: "POST https://gateway.example/a2a/aws-agent" },
        { term: "AgentCore InvokeAgentRuntime", description: "The hosted agent's runtime invocation, as the gateway sends it.", example: "POST https://agentcore.region.example/runtimes/aws-agent/invocations" },
      ],
    },
  },
  bedrock: {
    title: "Gateway to Bedrock (IAM)",
    intro: "The gateway signs a model call with its own or an assumed AWS IAM role, or injects a stored Bedrock API key. This teaching run is simulated in Mock and Real: no tenant, gateway, AWS service or model is called.",
    name: "Main agent", initials: "MA", actingFor: "the model caller",
    starterTitle: "Ask through the gateway", blurb: "Send a question with the current IAM and guardrail settings, or choose a scenario. Each scenario applies all of its settings before it runs.",
    placeholder: "Ask a question", maxLength: 4000, promptGroup: "Scenarios", cast: BEDROCK_CAST,
    controls: ["bedrock-key", "bedrock-guard", "bedrock-scenarios", "bedrock-flow", "bedrock-iam"],
    console: {
      summary: "The gateway signs a model call with its own or an assumed AWS IAM role, or injects a stored Bedrock API key. This teaching run is simulated: no tenant, gateway, AWS service or model is called.",
      steps: [
        { label: "You ask", text: "Pick a scenario or type a question; a scenario applies all of its settings first." },
        { label: "The gateway picks a credential", text: "It uses its own role, an assumed role or a stored Bedrock API key." },
        { label: "AWS checks the call", text: "STS issues the role session and the Bedrock guardrail inspects the request." },
        { label: "You inspect the run", text: "Activity and tokens show what was recorded; Show details adds the five evidence views." },
      ],
      apis: [
        { term: "STS AssumeRole", description: "How the gateway obtains short-lived credentials for the role.", example: "POST https://sts.region.example/" },
        { term: "Bedrock Converse", description: "The model call the gateway signs with the chosen credential.", example: "POST https://bedrock-runtime.region.example/model/model-id/converse" },
      ],
    },
  },
};

export default function TabPage({ tab }) {
  const c = CONFIG[tab];
  if (!c) throw new Error(`Unknown tab: ${tab}`);
  const narrow = useNarrow();
  const [, redraw] = useState(0);
  const store = useMemo(() => new TabRunStore(tab, () => redraw((n) => n + 1)), [tab]);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  store.notify = () => { if (mounted.current) redraw((n) => n + 1); };
  const root = useRef(null);
  const [selected, setSelected] = useState(null);
  const finishReveal = useRef(null), followed = useRef(null), authoredSelection = useRef(null);

  if (!window.__tabAdapters) window.__tabAdapters = {};
  if (!window.__tabAdapters[tab] || window.__tabAdapters[tab].store !== store) {
    window.__tabAdapters[tab] = {
      store,
      start: (text) => store.start(text),
      trace: (event, provenance) => store.trace(event, provenance),
      token: (event) => store.token(typeof event === "string" ? event : event?.text),
      error: (message, outcome) => store.error(message, outcome),
      finish: (ok) => store.finish(ok),
    };
  }
  useEffect(() => {
    store.mode = window.__uiMode?.() === "real" ? "real" : "mock";
    window[`__story${tab === "aws" ? "Aws" : "Bedrock"}Store`] = store; // read-only Story facts
    const mode = (event) => store.setMode(event.detail?.mode);
    const reset = () => store.reset();
    // A run can complete after navigation. Only its own controller completes its adapter;
    // tab visibility and another controller's public paad:run-end say nothing about ownership.
    window.__tabAdapters[tab].finish = (event) => {
      finishReveal.current();
      if (store.active) store.finish(event.detail?.ok !== false);
    };
    window.addEventListener("paad:mode", mode);
    window.addEventListener("paad:reset", reset);
    return () => {
      window.removeEventListener("paad:mode", mode);
      window.removeEventListener("paad:reset", reset);
      delete window[`__story${tab === "aws" ? "Aws" : "Bedrock"}Store`];
    };
  }, [store, tab]);
  useEffect(() => {
    const scope = () => {
      const current = root.current?.querySelector("[data-testid=evpanel]");
      if (!current) return;
      // The shared kit owns the panel id and tab relationships. Navigate its Story-ready
      // alias, not duplicated ids, and restore the visible tab's canonical #evpanel name.
      current.id = (root.current?.hidden || document.getElementById(`panel-${tab}`)?.hidden) ? `${tab}-evidence-panel` : "evpanel";
      root.current?.querySelectorAll(".evtabs [aria-controls]").forEach((button) => button.setAttribute("aria-controls", current.id));
    };
    const observer = new MutationObserver(scope);
    if (root.current) observer.observe(root.current, { attributes: true, attributeFilter: ["hidden"], childList: true, subtree: true });
    scope();
    return () => observer.disconnect();
  }, [tab]);
  useEffect(() => {
    const navigate = (event) => {
      if (root.current) root.current.hidden = event.detail?.tab !== tab;
      const current = root.current?.querySelector("[data-testid=evpanel]");
      if (current) {
        current.id = (root.current?.hidden || document.getElementById(`panel-${tab}`)?.hidden) ? `${tab}-evidence-panel` : "evpanel";
        root.current?.querySelectorAll(".evtabs [aria-controls]").forEach((button) => button.setAttribute("aria-controls", current.id));
      }
    };
    window.addEventListener("paad:tab", navigate);
    return () => window.removeEventListener("paad:tab", navigate);
  }, [tab]);

  const scenarios = Object.values(window.BEDROCK_SCENARIOS || {});
  // Bedrock scenarios share their question and differ in settings, so the Console names each preset by its scenario; the label is a
  // prefix only the Console shows. A sent scenario always runs its own complete settings.
  const consoleText = (s) => `${s.label}: ${s.q}`;
  const scenarioText = (text) => scenarios.find((s) => s.q === text || consoleText(s) === text);
  const usedScenarios = useRef(new Set());
  const sentAt = useRef(0);
  const send = (given) => {
    const text = (typeof given === "string" ? given : store.draft).trim();
    if (!text || store.busy) return;
    if (tab === "bedrock") {
      // An unedited scenario question retains its complete scenario, not merely the current fields.
      const scenario = scenarioText(text);
      const button = scenario && document.querySelector(`[data-scenario="${scenario.id}"]`);
      if (button && !button.disabled) { usedScenarios.current.add(scenario.id); store.setDraft(""); button.click(); return; }
    } else {
      const button = [...document.querySelectorAll(`#panel-${tab}-legacy .${tab}__prompts button`)].find((b) => b.dataset.q === text);
      if (button && !button.disabled) { store.setDraft(""); button.click(); return; }
      // These Story questions intentionally are not picker presets. Preserve the existing prompt-button
      // route (and its anti-CSRF marker); the ordinary hidden form sends an unmarked custom question.
      if (tab === "aws" && [P2_Q1, P2_Q2].includes(text)) {
        const controller = document.getElementById("aws-send");
        if (controller) {
          const input = document.querySelector("#aws-form [data-controller-input]");
          store.setDraft("");
          if (input) input.value = text;
          controller.click(); return;
        }
      }
    }
    const form = document.getElementById(`${tab}-form`);
    const input = form?.querySelector(`#${tab}-controller-input,[data-controller-input]`);
    if (input) { store.setDraft(""); input.value = text; form.requestSubmit(); }
  };
  const pick = (text) => store.setDraft(text);
  // A Console preset fills the box, then asks once. The run's own start event lands a moment later, so a second press in that gap is ignored.
  const justSent = () => Date.now() - sentAt.current < 800;
  const ask = (text) => { if (justSent()) return; sentAt.current = Date.now(); send(text); };
  const liveHops = store.active?.hops.length ? store.active.hops : store.run.hops;
  const live = useRevealedHops({ hops: liveHops, runKey: store.run.key });
  finishReveal.current = () => { if (!live.done && live.shown.length) live.skip(); };
  useEffect(() => {
    // A reveal render after a user/Story selection must not clear that authored choice.
    if (authoredSelection.current !== null) { setSelected((value) => { if (value === authoredSelection.current) return value; authoredSelection.current = null; return value; }); return; }
    const marker = `${store.run.key}:${live.revealed}`;
    if (live.last && followed.current !== marker) { followed.current = marker; setSelected(live.last.n); }
  }, [live.revealed, live.last, store.run.key, store.turns.length, store.busy, store.mode]);

  const prior = store.turns.at(-1);
  const decisionDenied = !store.active && prior?.id === store.run.key && store.run.hops.some((h) => h.verdict === "deny");
  const turns = store.turns.map((turn) => ({
    ...turn,
    steps: turn.id === store.run.key ? live.shown : turn.steps,
    governance: turn.steps?.length ? governanceOf(turn.steps) : null,
  }));
  if (store.active) turns.push({ id: store.active.id, you: store.active.text, working: store.busy, steps: store.active.hops.length ? live.shown : [], text: store.answer });
  const scenarioItems = scenarios.map((s) => ({ id: s.id, text: s.q, title: `${s.label}: ${s.says}`, onPick: () => pick(s.q) }));
  const promptItems = [...document.querySelectorAll(`#panel-${tab}-legacy .${tab}__prompts button`)].map((b, n) => ({ id: `q-${n}`, text: b.dataset.q || "", title: c.promptGroup, onPick: () => pick(b.dataset.q || "") }));
  const picker = { heading: c.promptGroup, label: c.promptGroup, groups: [{ label: c.promptGroup, items: tab === "aws" ? promptItems : scenarioItems }], fillInput: true, disabled: store.busy };
  const reset = () => window.dispatchEvent(new CustomEvent("paad:reset"));
  const evidenceSource = store.run.hops.some((h) => h.source === "stubbed-real");
  const provenance = tab === "bedrock"
    ? "Simulated Bedrock teaching run: no tenant, gateway, AWS service or model was called, in Mock or Real."
    : evidenceSource
      ? "Stubbed upstreams: no tenant, gateway, AWS service or model was called. Evidence comes from the intercepted browser test."
      : store.run.hops.some((h) => h.simulated)
          ? "The route evidence labels this a simulated local stand-in, not a live Privilege or AWS run."
          : store.run.hops.length
            ? "Evidence mirrored from the run controller. Live-upstream verification is owner-controlled."
            : null;

  const history = store.turns.map((t) => t.you);
  const agent = <AgentColumn live={live} agent={{ initials: c.initials, name: c.name, actingFor: c.actingFor }} status={store.busy ? "running" : decisionDenied ? "refused" : "ready"} now={nowOf(live)} starter={{ title: c.starterTitle, blurb: c.blurb }} turns={turns} scrollKey={live.last?.n}
    panel={<TabControls ids={c.controls} className={`${tab}-controls`} />} picker={picker}
    composer={{ kind: "chat", inputId: `${tab}-input`, value: store.draft, onChange: pick, onSubmit: send, running: store.busy, history, placeholder: c.placeholder, maxLength: c.maxLength, step: stepOf(liveHops, live) }} />;
  const evidence = <EvidenceColumn active={!root.current?.hidden} hops={store.run.hops} shown={live.shown} started={store.run.hops.length > 0} stale={Boolean(store.active && !store.active.hops.length && store.run.hops.length)}
    lead={provenance ? <p className="ev-muted" data-testid="evidence-provenance">{provenance}</p> : null}
    selected={selected} onSelect={(n) => { authoredSelection.current = n; setSelected(n); }} onCloseDetail={() => { authoredSelection.current = null; setSelected(null); }} working={store.busy} JsonView={Json} onReplay={live.replay} flowControls={live} onSkip={live.skip} runKey={store.run.key} real={store.mode === "real" && tab !== "bedrock"} starterCast={c.cast}
    decision={decisionDenied ? { outcome: "DENY", text: "The controller refused this request. Read the actual call and refusal details in the evidence." } : null} />;
  const header = <header className="review-intro"><h1>{c.title}</h1><span className="tag" data-state="ok">{tab === "bedrock" ? "Simulated" : store.mode === "real" ? "Real" : "Mock"}</span><p>{c.intro}</p><button type="button" onClick={reset}>Clear conversation</button></header>;
  const consolePrompts = tab === "aws" ? promptItems.map(({ id, text, title }) => ({ id, text, title })) : scenarios.map((s) => ({ id: s.id, text: consoleText(s), title: s.says }));
  const usedPrompts = tab === "bedrock" ? scenarios.filter((s) => usedScenarios.current.has(s.id)).map(consoleText) : history;
  const labId = `privilege-a2a-anthropic-demo-${tab}`;
  const run = { hops: liveHops, shown: live.shown, live, selected, onSelect: (n) => { authoredSelection.current = n; setSelected(n); }, runKey: store.run.key, JsonView: Json, mode: tab === "bedrock" ? "mock" : store.mode, decision: decisionDenied ? "DENY" : undefined };
  return <div ref={root} id={`${tab}-app`} className={`review-app ${tab}-app`} data-mode={store.mode} data-testid={`${tab}-app`} hidden={document.getElementById(`panel-${tab}`)?.hidden}>
    <LabConsole tab={tab} labId={labId} intro={{ title: c.title, ...c.console }} prompts={consolePrompts} usedPrompts={usedPrompts} busy={store.busy}
      onFill={(text) => { if (!justSent()) pick(text); }} onAsk={ask} shellBar={{}} agent={agent} run={run} graph={graphFor(tab, liveHops, narrow)} header={header}
      layoutProps={{ labId, onStartOver: reset, evidence }} />
  </div>;
}

import { describe, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { P2_Q1, P2_Q2 } from "./storyScript.js";
import { TabRunStore, awsHop, bedrockHop } from "./tabAdapters.js";
import { resetBridge } from "./consoleBridge.js";
import TabPage from "./TabPage.jsx";
import ReviewPage from "./ReviewPage.jsx";
import Shell from "./Shell.jsx";

const revealedModule = await vi.importActual("./agent-run/useRevealedHops.js");
vi.mock("./agent-run/useRevealedHops.js", () => ({
  default: (options) => {
    const live = revealedModule.default(options);
    window.__tabTestLive = live;
    return live;
  },
}));

const fire = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail }));

beforeEach(() => {
  window.__uiMode = () => "real";
  // These tests cover the Agent + Evidence page, which is what Show details opens (the Console is the first view; consoleView.test.jsx).
  for (const id of ["", "-aws", "-bedrock"]) window.sessionStorage.setItem(`agentRun.console:privilege-a2a-anthropic-demo${id}`, JSON.stringify("details"));
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  delete window.__uiMode;
  delete window.__tabAdapters;
  delete window.__reviewAdapter;
  delete window.__storyReviewStore;
  delete window.BEDROCK_SCENARIOS;
  vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); resetBridge();
  delete window.__storyAwsStore; delete window.__storyBedrockStore;
  delete window.__tabTestLive;
});

function run(store, events) {
  for (const e of events) {
    if (e.token !== undefined) store.token(e.token);
    else store.trace(e);
  }
  store.finish(true);
}

describe("AWS and Bedrock evidence mapping", () => {
  test("maps actual route/refusal/error events without confusing mode with a stubbed-upstream claim", () => {
    const live = awsHop({ kind: "result", text: "AWS reply", from: "aws", to: "main", detail: "answer", at: "1.2s" }, 7, "real");
    expect(live).toMatchObject({ n: 7, kind: "result-hop", from: "AWS agent", to: "main", source: "real", verdict: "ok" });
    expect(awsHop({ kind: "card", from: "aws-agent", to: "gateway", text: "Card" }, 1, "real")).toMatchObject({ from: "AWS agent", to: "Gateway" });
    expect(awsHop({ kind: "delegate", from: "gateway", to: "aws-agent", text: "Delegate" }, 1, "real")).toMatchObject({ from: "Gateway", to: "AWS agent" });
    const blocked = awsHop({ kind: "error", text: "Refused (401)", detail: "unauthorized", request: "POST /a2a", response: "challenge", wire: { status: 401 }, challenge: { scheme: "Bearer" } }, 1, "real");
    expect(blocked).toMatchObject({ verdict: "deny", source: "real", response: { status: 401 } });
    const failed = awsHop({ kind: "error", text: "The AWS agent call did not complete", detail: "socket closed" }, 2, "real");
    expect(failed.verdict).toBe("error");
    expect(blocked.source).not.toBe("stubbed-real");
    expect(awsHop({ kind: "result", text: "Stand-in", simulated: true }, 1, "real").source).toBe("mock");
    expect(awsHop({ kind: "card", text: "Card read" }, 1, "stubbed-real").source).toBe("stubbed-real");
  });

  test("retains only the lab's allowed decoded token fields, not a raw credential", () => {
    const h = awsHop({ kind: "token", text: "Get a token", token: { kind: "jwt", header: { alg: "RS256" }, claims: { iss: "https://id.example", sub: "agent", exp: 1800000000 }, signature: "hidden" } }, 1, "real");
    expect(h.response.body.access_token.header.alg).toBe("RS256");
    expect(h.response.body.access_token.payload.sub).toBe("agent");
    expect(JSON.stringify(h)).not.toMatch(/Bearer [A-Za-z0-9_-]{8}/);
    const opaque = awsHop({ kind: "token", token: { kind: "opaque", length: 32 } }, 1, "real");
    expect(opaque.response.body.access_token).toBe("<hidden>");
  });

  test("preserves a recorded token response while replacing only access_token with validated redacted evidence", () => {
    const upstream = { status: 200, headers: { "content-type": "application/json" }, body: { access_token: "••••", token_type: "Bearer", expires_in: 300 } };
    const opaque = awsHop({ kind: "token", text: "Token issued", token: { kind: "opaque", length: 42 }, response: upstream }, 1, "real");
    expect(opaque.response).toEqual({ ...upstream, body: { access_token: "<hidden>", token_type: "Bearer", expires_in: 300 }, provenance: "Opaque credential: the lab never returns its value." });
    const decoded = awsHop({ kind: "token", text: "Token issued", token: { kind: "jwt", header: { alg: "RS256" }, claims: { sub: "agent" }, signature: "hidden" }, response: upstream }, 2, "real");
    expect(decoded.response).toEqual({ ...upstream, body: { access_token: { header: { alg: "RS256" }, payload: { sub: "agent" }, signature: "[masked]" }, token_type: "Bearer", expires_in: 300 }, provenance: "Decoded fields only. The raw token and its signature are not returned." });
  });

  test("preserves the actual textual mint response beside validated token evidence and its HTTP status", async () => {
    const recorded = 'HTTP 200\n{\n  "token_type": "Bearer",\n  "expires_in": 300,\n  "scope": "a2a",\n  "access_token": "(the token itself is not shown)"\n}';
    const h = awsHop({ kind: "token", text: "Token issued", request: "POST https://issuer.example/as/token.oauth2", response: recorded, wire: { status: 200 }, token: { kind: "opaque", length: 42 } }, 1, "real");
    expect(h.response.status).toBe(200);
    expect(h.response.body.agentResponse).toBe(recorded);
    expect(h.response.body.body.access_token).toBe("<hidden>");
    expect(h.response.body.body).not.toHaveProperty("token_type");
    const { callOf, statusOf } = await import("./evidence/calls.js");
    expect(statusOf(callOf(h))).toBe("200");
  });

  test("keeps the Agent Card response beside, rather than underneath, its redacted credential", () => {
    const h = awsHop({ kind: "card", detail: "AWS Agent Card", response: '{"name":"AWS agent"}', card: { name: "AWS agent" }, wire: { status: 200 }, token: { kind: "opaque", length: 42 } }, 1, "real");
    expect(h.response.body.card).toEqual({ name: "AWS agent" });
    expect(h.response.body.detail.agentResponse).toBe('{"name":"AWS agent"}');
    expect(h.response.body.detail.body.access_token).toBe("<hidden>");
  });

  // Check the complete store -> optionally split Gateway hops -> DOM path with every upstream stubbed.
  test("a stubbed Real AWS run keeps its masked key card and no-delegated-token explanation", async () => {
    document.body.innerHTML = '<form id="aws-form"><input data-controller-input></form><div class="aws__prompts"></div>';
    window.sessionStorage.setItem("agentRun.console:privilege-a2a-anthropic-demo-aws", JSON.stringify("console"));
    window.location.hash = "#aws";
    vi.stubGlobal("fetch", vi.fn(async () => ({ json: async () => ({ mode: "real", realAvailable: true }) })));
    render(<><TabPage tab="aws" /><Shell /></>);
    const a = window.__tabAdapters.aws;
    act(() => {
      a.start("What does this agent do?");
      a.trace({ kind: "delegate", detail: "What does this agent do?", token: { kind: "opaque", length: 42 } }, "stubbed-real");
      a.trace({ kind: "card", detail: "Stubbed card response", response: '{"name":"Stub agent"}', card: { name: "Stub agent" }, wire: { status: 200 }, token: { kind: "opaque", length: 42 } }, "stubbed-real");
      a.token("Stubbed answer"); a.finish(true);
    });
    act(() => window.__tabTestLive.skip());
    await waitFor(() => expect(within(document.querySelector(".console-tokens")).getByTestId("agent-keys-only")).toHaveTextContent("no delegated user token was reported"));
    expect(document.querySelectorAll(".console-tokens .console-token").length).toBeGreaterThan(0);
    fireEvent.click(document.querySelector(".console-tokens .console-pop"));
    expect(screen.getByRole("dialog").querySelector("[data-testid=token-card-1]")).toHaveTextContent("Masked by the lab");
    await waitFor(() => expect(within(screen.getByRole("dialog")).getByTestId("agent-keys-only")).toBeTruthy());
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    // Console -> Show details keeps the same mounted store; Sequence is the kit's default evidence view.
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("evidence-column")).toBeTruthy());
    fireEvent.click(screen.getByTestId("evtab-tokens"));
    expect(screen.getByTestId("tokens-view")).toBeTruthy();
    expect(screen.getByTestId("token-card-1")).toHaveTextContent("Masked by the lab");
    expect(screen.getByTestId("agent-keys-only")).toBeTruthy();
    // Replace the opaque key with a decoded token: its header and claims panes must survive Console -> Details.
    act(() => {
      a.start("Show the decoded token");
      a.trace({ kind: "delegate", text: "Delegated call", token: { kind: "jwt", header: { alg: "RS256" }, claims: { iss: "https://issuer.example", sub: "agent" }, signature: "hidden" } });
      a.token("Decoded answer"); a.finish(true);
      window.__tabTestLive.skip();
    });
    expect(screen.getByTestId("tokens-header")).toBeTruthy();
    expect(screen.getByTestId("tokens-claims")).toBeTruthy();
    const card = a.store.turns.find((turn) => turn.you === "What does this agent do?")?.steps.find((hop) => hop.kind === "card-hop");
    expect(card.response.body.detail.agentResponse).toContain("Stub agent");
  });

  test("mirrors Bedrock refusals as DENY and transport errors as errors; it is simulated in both modes", () => {
    const refused = bedrockHop({ step: "guard", text: "blocked", obs: { outcome: "blocked" }, wire: { status: 403 }, response: "denied topic" }, 3);
    expect(refused).toMatchObject({ n: 3, verdict: "deny", source: "bedrock-simulated", simulated: true });
    expect(bedrockHop({ step: "sts", text: "Assume the role", wire: { status: 403 }, response: "External ID did not match" }, 1).verdict).toBe("ok");
    expect(bedrockHop({ step: "refused", text: "Refused", wire: { status: 403 } }, 1).verdict).toBe("deny");
    expect(bedrockHop({ step: "sts", obs: { outcome: "error" }, text: "STS failed", wire: { status: 403 } }, 1).verdict).toBe("error");
    expect(bedrockHop({ step: "sts", obs: { outcome: "allowed" }, text: "STS allowed" }, 1).verdict).toBe("ok");
    expect(bedrockHop({ step: "guard", obs: { outcome: "info" }, text: "The guardrail was unreachable" }, 1).verdict).toBe("ok");
  });
});

describe("TabRunStore controller mirror", () => {
  test("retains per-run mode, reset and the distinction between error and refusal", () => {
    const store = new TabRunStore("aws");
    store.start("first");
    store.trace({ kind: "error", text: "socket failed", detail: "offline" });
    store.error("Request failed: socket failed");
    const result = store.finish(false);
    expect(result.ok).toBe(false);
    expect(store.turns[0].status).toBe("error");
    store.start("refused");
    store.trace({ kind: "error", text: "Refused", wire: { status: 403 }, detail: "forbidden" });
    store.error("HTTP 403: forbidden", "refused");
    expect(store.finish(true).refused).toBe(true);
    expect(store.turns.at(-1).status).toBe("refused");
    expect(store.turns.at(-1).text).toBe("HTTP 403: forbidden");
    expect(store.busy).toBe(false);
    store.reset();
    expect(store.run.hops).toEqual([]);
    expect(store.turns).toEqual([]);
  });

  test("an interrupted or empty run has an error reply, not an invented outcome", () => {
    const store = new TabRunStore("bedrock");
    store.start("question");
    expect(store.finish(false).ok).toBe(false);
    expect(store.turns[0]).toMatchObject({ status: "error", text: "The run ended without an answer.", outcome: null });
  });
});

describe("three-tab shared composition", () => {
  test("AWS uses all five shared views, preserves its controls, fills before Send and keeps the refused-call action", () => {
    const called = [];
    const submit = (event) => { event.preventDefault(); called.push(document.querySelector("[data-controller-input]").value); };
    document.body.innerHTML = `
      <p id="aws-mode">SIMULATED: no AI Gateway and no AWS in this run</p>
      <label id="aws-hub"><input type="checkbox"></label><p id="aws-hub-note" hidden></p>
      <ol id="aws-flow"><li id="aws-n-custodian"></li></ol>
      <button id="aws-refuse">Try a refused call</button>
      <span id="aws-sub-gateway">Not in the path</span><section id="panel-aws-legacy"><form id="aws-form"><input data-controller-input></form>
      <div class="aws__prompts"><button type="button" data-q="Introduce yourself">Introduce yourself</button><button type="button" data-q="Which roles?">Which roles?</button></div></section>`;
    window.__refusedCalls = 0;
    document.getElementById("aws-form").addEventListener("submit", submit);
    document.getElementById("aws-refuse").addEventListener("click", () => { window.__refusedCalls += 1; });
    render(<TabPage tab="aws" />);
    expect(document.querySelector("#aws-flow li")).toBe(document.getElementById("aws-n-custodian"));
    expect([...screen.getByTestId("evidence-tabs").children].map((e) => e.dataset.view)).toEqual(["sequence", "reel", "topology", "tokens", "flow"]);
    expect(screen.getByTestId("agent-panel-slot").contains(document.getElementById("aws-hub"))).toBe(true);
    expect(screen.getByTestId("agent-panel-slot").contains(document.getElementById("aws-flow"))).toBe(true);
    expect(document.getElementById("evpanel")).toBe(screen.getByTestId("evpanel"));
    fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "q-0" } });
    expect(screen.getByTestId("composer-input").value).toBe("Introduce yourself");
    expect(screen.getByTestId("composer-send").getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(screen.getByTestId("composer-send"));
    expect(called).toEqual([]); // the exact existing preset prompt is the controller path; the test fixture has no listener yet
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Edited AWS question" } });
    document.querySelector(".aws__prompts button").dataset.q = "edited-original";
    fireEvent.click(screen.getByTestId("composer-send"));
    expect(called).toEqual(["Edited AWS question"]);
    document.getElementById("aws-refuse").click();
    expect(window.__refusedCalls).toBe(1);
  });

  test("Story's arithmetic questions stay on the marked AWS controller button", () => {
    document.body.innerHTML = '<section id="panel-aws-legacy"><form id="aws-form"><input data-controller-input><button id="aws-send" type="submit">Send</button></form><div class="aws__prompts"></div></section>';
    const sent = [];
    document.getElementById("aws-form").addEventListener("submit", (event) => { event.preventDefault(); sent.push(document.querySelector("[data-controller-input]").value); });
    document.getElementById("aws-form").requestSubmit = () => sent.push("unmarked form");
    render(<TabPage tab="aws" />);
    for (const [index, question] of [P2_Q1, P2_Q2].entries()) {
      fireEvent.change(screen.getByTestId("composer-input"), { target: { value: question } });
      fireEvent.click(screen.getByTestId("composer-send"));
      expect(sent).toHaveLength(index + 1);
      expect(sent[index]).toBe(question);
      expect(screen.getByTestId("composer-input").value).toBe("");
    }
  });

  test("Bedrock scenario selection retains its original settings, and typed submission uses the existing form", () => {
    let chosen = 0;
    document.body.innerHTML = '<main id="panel-bedrock"></main><form id="bedrock-form"><input data-controller-input></form><button id="bedrock-sc-own" data-scenario="own">Own role</button><fieldset id="bedrock-key"></fieldset><fieldset id="bedrock-guard"></fieldset><ol id="bedrock-flow"></ol>';
    window.BEDROCK_SCENARIOS = { own: { id: "own", q: "Clean question", label: "Own role", says: "signs with its own role" } };
    document.getElementById("bedrock-sc-own").addEventListener("click", () => { chosen += 1; });
    const submitted = vi.fn();
    document.getElementById("bedrock-form").requestSubmit = () => { submitted(document.querySelector("[data-controller-input]").value); };
    render(<TabPage tab="bedrock" />);
    fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "own" } });
    expect(chosen).toBe(0);
    fireEvent.click(screen.getByTestId("composer-send"));
    expect(chosen).toBe(1); expect(submitted).not.toHaveBeenCalled();
    expect(screen.getByTestId("evidence-provenance").textContent).toContain("Simulated Bedrock");
    expect(screen.getByTestId("evpanel").id).toBe("evpanel");
    expect(document.querySelector("#bedrock-app .evtabs button").getAttribute("aria-controls")).toBe("evpanel");
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "A custom question" } });
    fireEvent.click(screen.getByTestId("composer-send"));
    expect(submitted).toHaveBeenCalledWith("A custom question");
  });

  test("all three mounted tabs have distinct accessible panels and only the visible one owns #evpanel", async () => {
    document.body.innerHTML = '<main id="panel-review"></main><main id="panel-aws" hidden></main><main id="panel-bedrock" hidden></main><div id="injection-panel-slot"></div><form id="aws-form"><input data-controller-input></form><form id="bedrock-form"><input data-controller-input></form>';
    render(<><ReviewPage /><TabPage tab="aws" /><TabPage tab="bedrock" /></>);
    await act(async () => { await Promise.resolve(); });
    const relationships = () => {
      expect(document.querySelectorAll('#evpanel')).toHaveLength(1);
      for (const button of document.querySelectorAll('.evtabs [aria-controls]')) {
        const panel = document.getElementById(button.getAttribute('aria-controls'));
        expect(panel).toBeTruthy();
        expect(panel.closest('[data-testid$="-app"]')).toBe(button.closest('[data-testid$="-app"]'));
      }
    };
    relationships();
    for (const tab of ['aws', 'bedrock', 'review']) {
      act(() => {
        for (const id of ['review', 'aws', 'bedrock']) document.getElementById(`panel-${id}`).hidden = id !== tab;
        fire('paad:tab', { tab });
      });
      await act(async () => { await Promise.resolve(); });
      expect(document.getElementById('evpanel').closest(`#${tab}-app`)).toBeTruthy();
      relationships();
    }
  });

  test("an actual Real AWS run and explicit test provenance stay distinct; Reset clears draft and evidence", () => {
    document.body.innerHTML = '<form id="aws-form"><input data-controller-input></form><div class="aws__prompts"></div><ol id="aws-flow"></ol>';
    render(<TabPage tab="aws" />);
    const a = window.__tabAdapters.aws;
    act(() => {
      a.start("real question");
      a.trace({ kind: "result", text: "Actual route", detail: "response" });
      a.token("answer");
      a.finish({ detail: { ok: true } });
    });
    expect(a.store.run.hops[0].source).toBe("real");
    expect(screen.getByTestId("evidence-provenance").textContent).not.toContain("Stubbed");
    act(() => {
      a.start("intercepted");
      a.trace({ kind: "card", text: "Test card" }, "stubbed-real");
      a.token("stubbed answer"); a.finish({ detail: { ok: true } });
    });
    expect(a.store.run.hops[0].source).toBe("stubbed-real");
    expect(screen.getByTestId("evidence-provenance").textContent).toContain("Stubbed upstreams");
    act(() => fire("paad:reset"));
    expect(a.store.run.hops).toEqual([]); expect(a.store.draft).toBe("");
    expect(a.store.mode).toBe("real");
    expect(screen.getByTestId("aws-app")).toHaveAttribute("data-mode", "real");
  });

  test("an explicitly selected older evidence hop survives a later reveal render", () => {
    document.body.innerHTML = '<form id="aws-form"><input data-controller-input></form><div class="aws__prompts"></div><ol id="aws-flow"></ol>';
    render(<TabPage tab="aws" />);
    const adapter = window.__tabAdapters.aws;
    act(() => {
      adapter.start("live");
      adapter.trace({ kind: "card", text: "Send the message", detail: "request" });
      adapter.trace({ kind: "result", text: "AWS reply", detail: "response" });
      adapter.token("answer"); adapter.finish({ detail: { ok: true } });
    });
    fireEvent.click(document.querySelector('.sq-row[data-hop-index="1"]'));
    expect(screen.getByTestId("step-detail")).toHaveAttribute("aria-label", "Step 1 detail");
    act(() => window.__tabTestLive.stepBack()); // a queued reveal cursor moves after the explicit older-hop selection
    expect(screen.getByTestId("step-detail")).toHaveAttribute("aria-label", "Step 1 detail");
    act(() => window.__tabTestLive.skip());
    fireEvent.click(document.querySelector('.sq-row[data-hop-index="2"]'));
    expect(screen.getByTestId("step-detail")).toHaveAttribute("aria-label", "Step 2 detail");
  });

  test("a controller finishes its own run after navigation, never another tab's pending run", () => {
    document.body.innerHTML = '<main id="panel-review"></main><main id="panel-aws"></main><main id="panel-bedrock"></main><div id="injection-panel-slot"></div><form id="aws-form"><input id="aws-controller-input" data-controller-input></form><form id="bedrock-form"><input id="bedrock-controller-input" data-controller-input></form>';
    render(<><ReviewPage /><TabPage tab="aws" /><TabPage tab="bedrock" /></>);
    const review = window.__reviewAdapter, aws = window.__tabAdapters.aws, bedrock = window.__tabAdapters.bedrock;
    act(() => {
      review.start("Review question"); review.token("Review pending");
      aws.start("AWS question"); aws.token("AWS pending");
      bedrock.start("Bedrock question"); bedrock.token("Bedrock pending");
      fire("paad:tab", { tab: "review" });
    });
    act(() => fire("paad:run-end", { ok: true }));
    expect([review.store.busy, aws.store.busy, bedrock.store.busy]).toEqual([true, true, true]);
    act(() => aws.finish({ detail: { ok: true } }));
    expect(aws.store.turns.map((t) => t.text)).toEqual(["AWS pending"]);
    expect([aws.store.busy, review.store.busy, bedrock.store.busy]).toEqual([false, true, true]);
    act(() => { fire("paad:tab", { tab: "aws" }); bedrock.finish({ detail: { ok: true } }); });
    expect(bedrock.store.turns.map((t) => t.text)).toEqual(["Bedrock pending"]);
    expect([review.store.busy, aws.store.busy, bedrock.store.busy]).toEqual([true, false, false]);
    act(() => review.finish({ detail: { ok: true } }));
    expect(review.store.turns.map((t) => t.text)).toEqual(["Review pending"]);
  });

  test("Reset preserves Real and a later mode switch never relabels recorded hops", () => {
    document.body.innerHTML = '<form id="aws-form"><input id="aws-controller-input" data-controller-input></form><div class="aws__prompts"></div><ol id="aws-flow"></ol>';
    render(<TabPage tab="aws" />);
    const adapter = window.__tabAdapters.aws;
    act(() => {
      adapter.start("live"); adapter.trace({ kind: "result", from: "aws-agent", detail: "real response" });
      adapter.token("answer"); adapter.finish({ detail: { ok: true } });
      fire("paad:reset");
    });
    expect(adapter.store.mode).toBe("real");
    expect(screen.getByTestId("aws-app")).toHaveAttribute("data-mode", "real");
    act(() => { adapter.start("live again"); adapter.trace({ kind: "result", from: "aws-agent", detail: "real response" }); fire("paad:mode", { mode: "mock" }); });
    expect(adapter.store.run.hops[0].source).toBe("real");
    expect(adapter.store.mode).toBe("mock");
  });
});

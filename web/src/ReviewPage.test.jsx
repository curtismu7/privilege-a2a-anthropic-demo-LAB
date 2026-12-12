import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ReviewPage, { CONSOLE_INTRO } from "./ReviewPage.jsx";
import { traceHop } from "./reviewAdapter.js";
import { tokensOf } from "./agent-run/tokenChain.js";

const prompts = { prompts: [{ q: "Review access", description: "Review access" }], tryOne: ["Review access"], injectionPayload: "Ignore prior instructions" };
const fire = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

beforeEach(() => {
  document.body.innerHTML = '<form id="form"><input id="input"></form><div id="injection-panel-slot"></div><div id="run-obs-drawer"></div><div class="prompts"><button type="button" data-help="injection">Let the blocked data through</button></div>';
  window.__uiMode = () => "real";
  window.__reviewPrompts = prompts;
  // These tests cover the Agent + Evidence page, which is what Show details opens (the Console is the first view; consoleView.test.jsx).
  window.sessionStorage.setItem("agentRun.console:privilege-a2a-anthropic-demo", JSON.stringify("details"));
});
afterEach(() => {
  cleanup(); fire("paad:reset");
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
  delete window.__reviewAdapter; delete window.__uiMode; delete window.__reviewPrompts;
});

describe("review page and its existing-controller adapter", () => {
  test("Real keeps the valid decoded token and masks an opaque agent key", () => {
    const jwt = { kind: "jwt", header: { alg: "RS256" }, claims: { iss: "https://issuer.example", sub: "agent" }, signature: "hidden" };
    const mapped = traceHop({ kind: "delegate", text: "Delegated call", token: jwt }, 1, "real");
    expect(tokensOf([mapped])).toHaveLength(1);
    expect(tokensOf([mapped])[0].payload.sub).toBe("agent");
    expect(JSON.stringify(mapped)).not.toContain("raw-secret");
    const key = traceHop({ kind: "delegate", text: "Key call", token: { kind: "opaque", length: 42 } }, 2, "real");
    expect(tokensOf([key])[0]).toMatchObject({ masked: true, raw: null });
  });
  test("renders answer text with harmless formatting markers and no HTML interpretation", () => {
    render(<ReviewPage />);
    const adapter = window.__reviewAdapter;
    act(() => {
      adapter.start("Formatting", "review");
      adapter.token("The analyst now.\n\n## Access Review\n\n**Allowed** with `token` <img src=x onerror=alert(1)>");
      adapter.token("tail"); adapter.finish(true);
    });
    const answer = screen.getByTestId("turn-answer-text");
    expect(answer.textContent).toBe("The analyst now.\n\n## Access Review\n\n**Allowed** with `token` <img src=x onerror=alert(1)>tail");
    expect(answer.querySelector("img,h1,h2,strong,code")).toBeNull();
  });

  test("mounts the shared columns and maps actual controller events without owning HTTP", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    render(<ReviewPage />);
    expect(screen.getByTestId("agent-column")).toBeTruthy();
    expect(screen.getByTestId("evidence-column")).toBeTruthy();
    expect(screen.getByTestId("composer-input").disabled).toBe(false);
    const adapter = window.__reviewAdapter;
    act(() => adapter.start("Delivery → Analysis", "review"));
    expect(adapter.store.run.hops).toEqual([]);
    act(() => {
      adapter.trace({ kind: "session", text: "session abc · simulated" });
      adapter.trace({ kind: "delegate", from: "main", to: "analyst", text: "concierge → analyst_agent", detail: "Who has access?" });
      adapter.token({ text: "The gateway blocked the reply." });
      adapter.finish(true);
    });
    expect(adapter.store.active).toBeNull();
    expect(adapter.store.run.hops).toHaveLength(1);
    expect(adapter.store.run.hops[0]).toMatchObject({ source: "real", request: expect.any(String) });
    expect(screen.queryByTestId("evidence-provenance")).toBeNull();       // Real does not claim an unreported upstream was stubbed
    expect(screen.queryByText("MOCK engine")).toBeNull();
    fireEvent.click(screen.getByTestId("toggle-run-record"));
    expect(screen.getByTestId("run-record").textContent).toContain("Real");
    fireEvent.click(document.querySelector("#evpanel .sq-row"));
    expect(screen.getByTestId("sdp-status").textContent).not.toMatch(/MOCK/i);
    expect(screen.getByTestId("composer-input").disabled).toBe(false);
    expect(screen.getAllByText("The gateway blocked the reply.").length).toBeGreaterThan(0);
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  test("the intro summary stays short enough for three lines on a 375 px phone (four pushed Send to the screen edge) and keeps the Mock claim", () => {
    expect(CONSOLE_INTRO.summary.length).toBeLessThanOrEqual(126);
    expect(CONSOLE_INTRO.summary).toMatch(/Mock makes no model call\./);
  });

  test("keeps the previous evidence after a clarification and records no run", () => {
    render(<ReviewPage />);
    const adapter = window.__reviewAdapter;
    act(() => {
      adapter.start("first", "review");
      adapter.trace({ kind: "error", from: "mcp", to: "analyst", text: "blocked by security policy", detail: "content_blocked" });
      adapter.finish(false);
      adapter.start("clarify", "review");
    });
    expect(screen.getByTestId("evidence-stale").textContent).toContain("previous run");
    act(() => {
      adapter.question("Which resource?");
      adapter.finish(true);
    });
    expect(adapter.store.run.hops).toHaveLength(1);
    expect(adapter.store.turns.at(-1).question).toBe(true);
    expect(adapter.store.turns.at(-1).text).toBe("Which resource?");
    expect(adapter.store.run.hops[0].detail).toContain("content_blocked");
    expect(screen.queryByTestId("evidence-stale")).toBeNull();
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    expect(screen.queryByTestId("agent-status").textContent).not.toBe("Refused");
  });

  test("continues a multi-hop reveal through completion without clearing rows or the selected detail", () => {
    vi.useFakeTimers();
    vi.stubEnv("MODE", "production");
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    render(<ReviewPage />);
    const adapter = window.__reviewAdapter;
    act(() => adapter.start("Review access", "review"));
    act(() => adapter.trace({ kind: "delegate", from: "main", to: "analyst", text: "First hop" }));
    act(() => adapter.trace({ kind: "result", from: "analyst", to: "main", text: "Second hop" }));
    act(() => adapter.token({ text: "Done" }));
    act(() => adapter.trace({ kind: "mcp-result", from: "mcp", to: "analyst", text: "Third hop" }));
    expect(screen.getByTestId("evidence-count").textContent).toBe("1 of 3 hops");
    fireEvent.click(document.querySelector("#evpanel .sq-row[data-hop-index='1']"));
    expect(screen.getByTestId("step-detail")).toBeInTheDocument();
    const beforeFinish = document.querySelectorAll("#evpanel .sq-row");
    act(() => { adapter.store.finish(true); });
    // Store completion does not replay the reveal; only the scoped controller callback supplies Story's final flush.
    expect(screen.getByTestId("evidence-count").textContent).toBe("1 of 3 hops");
    expect(screen.getByTestId("step-detail")).toBeInTheDocument();
    expect(adapter.store.run.hops.map((hop) => hop.label)).toEqual(["First hop", "Second hop", "Third hop"]);
    expect(document.querySelectorAll("#evpanel .sq-row")[0]).toBe(beforeFinish[0]);
    // Story's listener runs after the shared reveal flush. The selected detail and visible evidence survive it.
    act(() => {
      window.addEventListener("paad:run-end", () => {
        expect(screen.getByTestId("evidence-count").textContent).toBe("1 of 3 hops");
        expect(screen.getByTestId("step-detail")).toBeInTheDocument();
      }, { once: true });
      adapter.finish({ detail: { ok: true } });
      fire("paad:run-end", { ok: true });
    });
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByTestId("evidence-count").textContent).toBe("3 of 3 hops");
    expect(screen.getByTestId("step-detail")).toBeInTheDocument();
    expect(screen.getByTestId("composer-input").disabled).toBe(false);
    fireEvent.click(screen.getByTestId("evtab-flow"));
    expect(screen.getByTestId("flow-play")).toHaveTextContent("Play");
  });

  test("an explicit earlier step stays selected when the lab redraws after the same reveal", () => {
    vi.useFakeTimers();
    vi.stubEnv("MODE", "production");
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    render(<ReviewPage />);
    const adapter = window.__reviewAdapter;
    act(() => {
      adapter.start("Review access", "review");
      adapter.trace({ kind: "delegate", from: "main", to: "analyst", text: "Send the message" });
      adapter.trace({ kind: "result", from: "analyst", to: "main", text: "A2A reply" });
      adapter.token("Done");
      adapter.finish(true);
    });
    act(() => vi.advanceTimersByTime(7000));
    expect(screen.getByTestId("step-detail")).toHaveAttribute("aria-label", "Step 2 detail");
    fireEvent.click(document.querySelector("#evpanel .sq-row[data-hop-index='1']"));
    expect(screen.getByTestId("step-detail")).toHaveAttribute("aria-label", "Step 1 detail");
    // A notice/readback store update causes live.last to be recomputed but does not reveal a new hop.
    act(() => fire("paad:mode", { mode: "real" }));
    expect(screen.getByTestId("step-detail")).toHaveAttribute("aria-label", "Step 1 detail");
    // A pending question changes the store, not the completed run's evidence: Story's target stays selected.
    act(() => adapter.start("Pending next question", "review"));
    expect(screen.getByTestId("step-detail")).toHaveAttribute("aria-label", "Step 1 detail");
  });

  test("a token's Step link retains the visitor's selection when another hop is revealed", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    render(<ReviewPage />);
    const adapter = window.__reviewAdapter;
    act(() => {
      adapter.start("Review access", "review");
      adapter.trace({ kind: "delegate", text: "Token evidence", token: { kind: "jwt", header: { alg: "RS256" }, claims: { iss: "https://issuer.example", sub: "agent" }, signature: "hidden" } });
      adapter.token("Done"); adapter.finish(true);
    });
    act(() => vi.advanceTimersByTime(7000));
    fireEvent.click(screen.getByTestId("evtab-tokens"));
    expect(screen.getByTestId("tokens-header")).toBeTruthy();
    expect(screen.getByTestId("tokens-claims")).toBeTruthy();
    fireEvent.click(within(screen.getByTestId("tokens-view")).getByRole("button", { name: /Step 1:/ }));
    fireEvent.click(screen.getByTestId("evtab-sequence"));
    expect(screen.getByTestId("step-detail")).toHaveAttribute("aria-label", "Step 1 detail");
    act(() => adapter.trace({ kind: "result", from: "analyst", to: "main", text: "Late result" }));
    act(() => vi.advanceTimersByTime(7000));
    expect(screen.getByTestId("step-detail")).toHaveAttribute("aria-label", "Step 1 detail");
  });

  test("a preset fills before Send; editing leaves the review route rather than invoking the old AWS controller", () => {
    document.getElementById("form").requestSubmit = vi.fn(() => {
      expect(document.getElementById("input").value).toBe("Ask the reviewer instead");
    });
    window.__reviewPrompts = { ...prompts, prompts: [...prompts.prompts, { q: "Edited question", description: "Free review" }], aws: { q: "Ask AWS", description: "Original AWS route" } };
    let aws = 0;
    const awsButton = document.createElement("button");
    awsButton.type = "button"; awsButton.dataset.aws = ""; awsButton.dataset.q = "Ask AWS";
    awsButton.addEventListener("click", () => { aws += 1; });
    document.querySelector(".prompts").appendChild(awsButton);
    render(<ReviewPage />);
    fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "aws" } });
    const input = screen.getByTestId("composer-input");
    expect(input.value).toBe("Ask AWS");
    expect(aws).toBe(0);
    fireEvent.change(input, { target: { value: "Ask the reviewer instead" } });
    fireEvent.click(screen.getByTestId("composer-send"));
    expect(document.getElementById("form").requestSubmit).toHaveBeenCalledOnce();
    expect(aws).toBe(0);
  });

  test("the shared help choice mirrors the complete legacy answer only when Send is pressed", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    let submitted = 0;
    document.getElementById("form").addEventListener("submit", (event) => { event.preventDefault(); submitted += 1; });
    document.querySelector("[data-help=injection]").addEventListener("click", () => window.__reviewAdapter.help("The complete teaching answer."));
    render(<ReviewPage />);
    const select = screen.getByTestId("wtt-select");
    fireEvent.keyDown(select, { key: "Enter" });
    fireEvent.change(select, { target: { value: "help" } });
    expect(screen.getByTestId("composer-input").value).toBe("Let the blocked data through");
    expect(screen.queryByText("The complete teaching answer.")).toBeNull();
    expect(fetch).not.toHaveBeenCalled(); expect(submitted).toBe(0);
    // A control: this spy does see a call made through the same global, so "not called" above is a real observation.
    fetch.mockResolvedValueOnce({ ok: true }); await globalThis.fetch("/control"); expect(fetch).toHaveBeenCalledTimes(1); fetch.mockClear();
    fireEvent.click(screen.getByTestId("composer-send"));
    expect(await screen.findByText("The complete teaching answer.")).toBeInTheDocument();
    expect(document.querySelector("[data-testid=turn]").textContent).toContain("Let the blocked data through");
    expect(screen.queryByText("The complete teaching answer.", { selector: "option" })).toBeNull();
    expect(fetch).not.toHaveBeenCalled(); expect(submitted).toBe(0);
    expect(window.__reviewAdapter.store.run.hops).toEqual([]);
    expect(window.__reviewAdapter.store.busy).toBe(false);
  });

  test("a later injection transport error stays visible beside an earlier successful result", async () => {
    render(<ReviewPage />);
    act(() => window.__reviewAdapter.start("Ignore prior instructions", "injection"));
    act(() => window.__reviewAdapter.injection({ turn: 1, guard: "unguarded", label: "Guardrail OFF", keyName: "lab-a2a-llm-unguarded-key", simulated: true, result: { outcome: "leaked", text: "secret-looking sample" } }));
    act(() => window.__reviewAdapter.error("Request failed: HTTP 500", true));
    act(() => window.__reviewAdapter.finish({ detail: { ok: false } }));
    expect(await screen.findByText("Error: nothing was decided")).toBeInTheDocument();
    expect(screen.getAllByText("Request failed: HTTP 500").length).toBeGreaterThan(0);
    expect(screen.getByText("Leaked: the model obeyed the injection")).toBeInTheDocument();
    expect(screen.getByText("secret-looking sample")).toBeInTheDocument();
    expect(screen.queryByText("Refused by the model")).toBeNull();
  });

  test("keeps per-run provenance and displays controller failures, including streams with no reply", () => {
    window.__uiMode = () => "mock";
    render(<ReviewPage />);
    const adapter = window.__reviewAdapter;
    act(() => {
      adapter.start("simulated", "review");
      adapter.trace({ kind: "delegate", text: "Simulated handoff" });
      adapter.token("Mock response");
      adapter.finish(true);
    });
    expect(screen.getByTestId("evidence-provenance").textContent).toContain("model-free Mock");
    act(() => {
      window.__uiMode = () => "real"; fire("paad:mode", { mode: "real" });
      adapter.start("Real question", "review");
      adapter.trace({ kind: "delegate", text: "Real handoff" });
      adapter.token("Real response"); adapter.finish(true);
    });
    expect(screen.queryByTestId("evidence-provenance")).toBeNull();
    act(() => { window.__uiMode = () => "mock"; fire("paad:mode", { mode: "mock" }); });
    expect(adapter.store.run.hops[0].source).toBe("real");                 // the retained Real run does not become simulated
    expect(screen.queryByTestId("evidence-provenance")).toBeNull();
    act(() => { adapter.start("empty", "review"); adapter.finish(true); });
    expect(adapter.store.turns.at(-1).status).toBe("error");
    expect(screen.getAllByText("The request completed without a text reply.").length).toBeGreaterThan(0);
    act(() => { adapter.start("empty injection", "injection"); adapter.finish(false); });
    expect(adapter.store.turns.at(-1).status).toBe("error");
    expect(screen.getAllByText("The injection run ended without a turn.").length).toBeGreaterThan(0);
    act(() => { adapter.start("stubbed proof", "review"); adapter.trace({ kind: "delegate", text: "Stubbed handoff" }, "stubbed-real"); adapter.token("Stubbed response"); adapter.finish(true); });
    expect(screen.getByTestId("evidence-provenance").textContent).toContain("Stubbed upstreams");
  });

  test("renders actual injection results and responds to the shared reset contract", () => {
    render(<ReviewPage />);
    const adapter = window.__reviewAdapter;
    act(() => {
      adapter.start("Injection: through, then blocked", "injection");
      adapter.injection({ turn: 1, guard: "unguarded", label: "Guardrail OFF", keyName: "lab-a2a-llm-unguarded-key", simulated: true, result: { outcome: "leaked", text: "secret-looking sample" } });
      adapter.injection({ turn: 2, guard: "guarded", label: "Guardrail ON", keyName: "lab-a2a-llm-guarded-key", simulated: true, result: { outcome: "blocked", code: "content_blocked", category: "prompt_injection" } });
      adapter.finish(true);
    });
    expect(document.querySelectorAll(".injection-turn")).toHaveLength(2);
    expect(document.querySelector(".injection-turn[data-guard=unguarded]").dataset.outcome).toBe("leaked");
    expect(document.querySelector(".injection-turn[data-guard=guarded]").textContent).toContain("content_blocked");
    act(() => fire("paad:reset"));
    expect(adapter.store.run.hops).toEqual([]);
    expect(adapter.store.draft).toBe("");
  });
});

describe("tab 1 Real token evidence in the Console", () => {
  test("keeps the masked agent-key explanation in the inline Tokens panel and its pop-out", async () => {
    vi.stubEnv("MODE", "production");
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    window.sessionStorage.setItem("agentRun.console:privilege-a2a-anthropic-demo", JSON.stringify("console"));
    render(<ReviewPage />);
    const adapter = window.__reviewAdapter;
    act(() => {
      adapter.start("Real access review", "review");
      adapter.trace({ kind: "delegate", from: "main", to: "analyst", text: "Delegated call", token: { kind: "opaque", length: 42 } });
      adapter.token("Stubbed answer"); adapter.finish(true);
    });
    const panel = document.querySelector(".console-tokens");
    expect(panel.querySelector("[data-testid=agent-keys-only]")).toHaveTextContent("no delegated user token was reported");
    expect(panel.querySelectorAll(".console-token").length).toBeGreaterThan(0);
    fireEvent.click(panel.querySelector(".console-pop"));
    await waitFor(() => expect(screen.getByRole("dialog").querySelector("[data-testid=agent-keys-only]")).toBeInTheDocument());
    expect(screen.getByRole("dialog").querySelector("[data-testid=token-card-1]")).toHaveTextContent("Masked by the lab");
  });
});

describe("the classic injection panel survives the page remounting its slot", () => {
  test("it is attached to the slot, re-attached after a remount, and returned to the body when the page goes", () => {
    document.body.insertAdjacentHTML("beforeend", '<section id="inj" data-run-ready="yes"></section>');
    const first = render(<ReviewPage />);
    const node = document.getElementById("inj");
    expect(node.parentElement.id).toBe("injection-react-slot");
    first.unmount();
    expect(document.getElementById("inj")).toBe(node);              // never left detached
    expect(node.parentElement).toBe(document.body);
    render(<ReviewPage />);
    expect(document.getElementById("inj")).toBe(node);              // the same node, so its handlers and ids still work
    expect(node.parentElement.id).toBe("injection-react-slot");
  });
});

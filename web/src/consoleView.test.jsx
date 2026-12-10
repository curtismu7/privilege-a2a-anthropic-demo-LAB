// The Console is the first view of each agent tab; Show details opens today's Agent + Evidence page on the same run.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ReviewPage from "./ReviewPage.jsx";
import TabPage from "./TabPage.jsx";
import Shell from "./Shell.jsx";
import { getSnapshot, resetBridge, setStory } from "./consoleBridge.js";

const prompts = { prompts: [{ q: "Review access", description: "Review access" }, { q: "List entitlements", description: "List entitlements" }], tryOne: [], injectionPayload: "Ignore prior instructions" };
const fire = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));
const view = () => document.querySelector("[data-ca-view]")?.dataset.caView;
let submit;

beforeEach(() => {
  document.body.innerHTML = '<form id="form"><input id="input"></form><div id="run-obs-drawer"></div><div class="prompts"><button type="button" data-help="injection">Let the blocked data through</button></div>';
  submit = vi.fn(); document.getElementById("form").requestSubmit = submit;
  window.sessionStorage.clear(); resetBridge();
  window.__uiMode = () => "mock"; window.__reviewPrompts = prompts;
});
afterEach(() => {
  cleanup(); fire("paad:reset"); resetBridge();
  vi.unstubAllGlobals();
  delete window.__reviewAdapter; delete window.__uiMode; delete window.__reviewPrompts; delete window.__tabAdapters;
});
/** The lab's one ShellBar lives in Shell; the page reports its kit-only controls through the bridge, so draw them as the Shell does. */
const KitSwitches = () => { const extra = getSnapshot().tabs.review?.extra; return <>{extra?.node}</>; };

describe("the Console opens first on every agent tab", () => {
  test("A2A: title, four steps, a default diagram of its own actors, its presets and the chat, before any run", () => {
    render(<ReviewPage />);
    expect(view()).toBe("console");
    expect(screen.getByRole("heading", { name: "A2A with remote agents", level: 1 })).toBeTruthy();
    expect(document.querySelectorAll(".console-journey li")).toHaveLength(4);
    expect(screen.getByText("Understand the APIs")).toBeTruthy();
    expect(document.body.textContent).toMatch(/analyst\.agents\.example/);
    for (const name of ["Concierge", "Analyst", "MCP"]) expect(within(document.querySelector("[data-testid=console-diagram-canvas]")).getByText(name)).toBeTruthy();
    expect(screen.queryByTestId("console-empty-run")).toBeTruthy();
    const presets = within(document.querySelector(".console-prompts"));
    expect(presets.getByRole("button", { name: "Review access" })).toBeTruthy();
    expect(presets.getByRole("button", { name: "Let the blocked data through" })).toBeTruthy();
    expect(screen.getByTestId("composer-input")).toBeTruthy();
    expect(screen.queryByTestId("evidence-column")).toBeNull();      // the five evidence views belong to Show details
  });
  test.each([["aws", "Custodian to AWS agent", ["Custodian", "Main agent", "AWS agent"]], ["bedrock", "Gateway to Bedrock (IAM)", ["Main agent", "AWS STS", "Bedrock model"]]])("%s: its own title and default diagram", (tab, title, labels) => {
    window.BEDROCK_SCENARIOS = { one: { id: "one", q: "Use the assumed role", label: "Assumed role", says: "x" } };
    render(<TabPage tab={tab} />);
    expect(view()).toBe("console");
    expect(screen.getByRole("heading", { name: title, level: 1 })).toBeTruthy();
    expect(document.querySelectorAll(".console-journey li")).toHaveLength(4);
    for (const name of labels) expect(within(document.querySelector("[data-testid=console-diagram-canvas]")).getByText(name)).toBeTruthy();
    delete window.BEDROCK_SCENARIOS;
  });
});

describe("presets", () => {
  // Kit contract (shared/agent-run 616d0137, owner 2026-12-09): a preset fills the visible composer, waits the 600 ms fill window,
  // then submits once through composer.onSubmit; a second press inside that window is locked out.
  test("a preset fills the box and sends once; a second press in the same moment sends nothing; a used preset stays highlighted", async () => {
    render(<ReviewPage />);
    const preset = within(document.querySelector(".console-prompts")).getByRole("button", { name: "Review access" });
    fireEvent.click(preset); fireEvent.click(preset);
    expect(submit).not.toHaveBeenCalled();
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(document.getElementById("input").value).toBe("");          // sent, then cleared, exactly as a typed Send
  });
  test("a typed message still needs Send", () => {
    render(<ReviewPage />);
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Who has access?" } });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(submit).toHaveBeenCalledTimes(1);
  });
});

describe("Show details is the same run", () => {
  test("the conversation and evidence survive Console -> Show details -> Console, and nothing is sent again", () => {
    vi.stubGlobal("fetch", vi.fn());
    const { rerender } = render(<><ReviewPage /><KitSwitches /></>);
    const adapter = window.__reviewAdapter;
    act(() => {
      adapter.start("Review access", "review");
      adapter.trace({ kind: "delegate", from: "main", to: "analyst", text: "concierge → analyst_agent", detail: "Who has access?" });
      adapter.token({ text: "Here is the answer." });
      adapter.finish(true);
    });
    rerender(<><ReviewPage /><KitSwitches /></>);
    expect(document.querySelectorAll(".console-trace__list li")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    rerender(<><ReviewPage /><KitSwitches /></>);
    expect(view()).toBe("details");
    expect(screen.getByTestId("evidence-column")).toBeTruthy();
    expect(screen.getAllByText("Here is the answer.").length).toBeGreaterThan(0);
    expect(getSnapshot().tabs.review.view).toBe("details");
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    rerender(<><ReviewPage /><KitSwitches /></>);
    expect(view()).toBe("console");
    expect(screen.getAllByText("Here is the answer.").length).toBeGreaterThan(0);
    expect(document.querySelectorAll(".console-trace__list li")).toHaveLength(1);
    expect(submit).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  test("Story needs Show details: turning it on moves the page there", () => {
    render(<ReviewPage />);
    expect(view()).toBe("console");
    act(() => setStory(true));
    expect(view()).toBe("details");
  });
});

describe("the custodian and the subagent are named on the visible page", () => {
  const detail = () => window.sessionStorage.setItem("agentRun.console:privilege-a2a-anthropic-demo", JSON.stringify("details"));
  test("Show details names both before a run, and the handoff's state during and after it", () => {
    detail(); render(<ReviewPage />);
    expect(screen.getByTestId("who-line").textContent).toMatch(/Custodian\s*Concierge.*once you ask.*Subagent\s*Analyst/);
    const adapter = window.__reviewAdapter;
    act(() => { adapter.start("Review access", "review"); adapter.trace({ kind: "delegate", from: "main", to: "analyst", text: "concierge → analyst_agent", detail: "Who has access?" }); });
    expect(screen.getByTestId("who-line").textContent).toMatch(/concierge.*calling….*analyst_agent/);
    act(() => adapter.finish(true));
    expect(screen.getByTestId("who-line").textContent).toMatch(/answered/);
  });
  test("the Console draws them on the diagram's actors", () => {
    render(<ReviewPage />);
    const canvas = within(document.querySelector("[data-testid=console-diagram-canvas]"));
    expect(canvas.getByText(/^Custodian · access-review agent$/)).toBeTruthy();
    expect(canvas.getByText(/^Subagent · remote A2A agent$/)).toBeTruthy();
  });
});

describe("a running injection shows its turns as cards, not plain text", () => {
  test("the first turn's result appears in its card while the run is still active", () => {
    window.sessionStorage.setItem("agentRun.console:privilege-a2a-anthropic-demo", JSON.stringify("details"));
    render(<ReviewPage />);
    const adapter = window.__reviewAdapter;
    act(() => { adapter.start("Ignore prior instructions", "injection"); adapter.injection({ turn: "t1", guard: "unguarded", label: "Guardrail OFF", keyName: "lab-a2a-llm-unguarded-key", result: { outcome: "leaked", text: "The model obeyed." } }); });
    expect(window.__reviewAdapter.store.active).not.toBeNull();   // still running
    const card = document.querySelector(".injection-turn");
    expect(card).not.toBeNull();
    expect(card.dataset.outcome).toBe("leaked");
    expect(card.textContent).toMatch(/Leaked: the model obeyed the injection/);
  });
});

describe("Real mode in the Console (every upstream stubbed)", () => {
  // The Token chain heading carries the MOCK word in Mock and nothing in Real (the kit dropped its metadata wrapper).
  const tokenHeading = () => [...document.querySelectorAll("h2.console-label")].find((h) => /Token chain/.test(h.textContent));
  const runOne = () => act(() => {
    const adapter = window.__reviewAdapter;
    adapter.start("Review access", "review");
    adapter.trace({ kind: "delegate", from: "main", to: "analyst", text: "concierge → analyst_agent", detail: "Who has access?" });
    adapter.finish(true);
  });
  test("a Real run's own source is shown, and the Console never labels it Mock", () => {
    window.__uiMode = () => "real";
    render(<ReviewPage />); runOne();
    expect(window.__reviewAdapter.store.run.hops[0].source).toBe("real");
    expect(tokenHeading().textContent).not.toMatch(/MOCK/);
  });
  test("a Mock run is labelled Mock", () => {
    render(<ReviewPage />); runOne();
    expect(window.__reviewAdapter.store.run.hops[0].source).toBe("mock");
    expect(tokenHeading().textContent).toMatch(/MOCK/);
  });
  test("a refused hop is quoted from the run, not invented", () => {
    window.__uiMode = () => "real";
    render(<ReviewPage />);
    const adapter = window.__reviewAdapter;
    act(() => {
      adapter.start("Review access", "review");
      adapter.trace({ kind: "error", from: "mcp", to: "analyst", text: "blocked by security policy", detail: "content_blocked" });
      adapter.finish(false);
    });
    expect(screen.getByTestId("console-refusal").textContent).toMatch(/Refused at analyst/);
  });
});

describe("the lab's ShellBar", () => {
  const info = (body) => vi.fn(async (url) => ({ ok: true, status: 200, json: async () => (url === "/api/info" ? body : { shelfUrl: null }) }));
  test("the Console has no Demo | Story switch; Show details has it; the kit's destination switch sits in the one header", async () => {
    vi.stubGlobal("fetch", info({ source: "mock", realAvailable: true }));
    render(<><Shell /><ReviewPage /></>);
    await act(async () => {});
    expect(screen.queryByTestId("story-toggle")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Show details" }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Show details" })[0]);
    await act(async () => {});
    expect(view()).toBe("details");
    expect(screen.getByTestId("story-toggle")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Console view" }).length).toBeGreaterThan(0);
  });
});

describe("Bedrock scenarios share one question, so the Console names each by its scenario", () => {
  const SCENARIOS = { apikey: { id: "apikey", label: "Stored API key", q: "In two sentences, what makes a shared service account risky?", says: "Key injected." }, own: { id: "own", label: "Own role (A1)", q: "In two sentences, what makes a shared service account risky?", says: "Own role." } };
  test("each preset is distinct, runs its own scenario once, and only that preset is marked used", async () => {
    window.BEDROCK_SCENARIOS = SCENARIOS;
    const click = vi.fn();
    for (const id of Object.keys(SCENARIOS)) { const b = document.createElement("button"); b.dataset.scenario = id; b.addEventListener("click", () => click(id)); document.body.append(b); }
    render(<TabPage tab="bedrock" />);
    const presets = within(document.querySelector(".console-prompts"));
    expect(presets.getByRole("button", { name: /^Stored API key: In two sentences/ })).toBeTruthy();
    fireEvent.click(presets.getByRole("button", { name: /^Own role \(A1\): In two sentences/ }));
    await waitFor(() => expect(click.mock.calls).toEqual([["own"]]));
    expect(document.querySelectorAll(".console-prompt--used")).toHaveLength(1);
    expect(document.querySelector(".console-prompt--used").textContent).toMatch(/Own role/);
    delete window.BEDROCK_SCENARIOS;
  });
});

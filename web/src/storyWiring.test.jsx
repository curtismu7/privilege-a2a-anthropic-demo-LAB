// The lab's Story glue: the host (run events, prompts, tabs), the script turned into engine steps, the pop-out hooks and the live fact lines.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createHost, buildSteps, firstSentence, NOT_YET } from "./storyWiring.js";
import { createStory } from "./story/engine.js";
import ReviewPage from "./ReviewPage.jsx";
import SequenceView from "./evidence/SequenceView.jsx";
import StepDetailPanel from "./evidence/StepDetailPanel.jsx";
import { STEPS, STORY_ONLY, P1_Q1 } from "./storyScript.js";
import { parseCaptions } from "../../server/src/story/captions.js";

import { existsSync } from "node:fs";
// vitest runs from web/ (npm test -w web) or the repo root; the wording file is the lab's own video/captions.md
const captionsFile = ["../video/captions.md", "video/captions.md"].find((f) => existsSync(f));
const captions = parseCaptions(readFileSync(captionsFile, "utf8"));
const fire = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

beforeEach(() => { document.body.innerHTML = ""; });
afterEach(() => { cleanup(); vi.useRealTimers(); delete window.Reel; delete window.__storyReviewStore; delete window.__storyAwsStore; delete window.__storyBedrockStore; });

describe("firstSentence", () => {
  test("cuts at the first full stop, takes the first line, and never cuts mid-word", () => {
    expect(firstSentence("Bob can reach three systems. The rest is detail.")).toBe("Bob can reach three systems.");
    expect(firstSentence("one\ntwo")).toBe("one");
    expect(firstSentence("word ".repeat(60), 20)).toBe("word word word word...");
    expect(firstSentence(null)).toBe("");
  });
});

describe("host: runs", () => {
  test("waitForRun resolves when a run ends after the mark; a run that ended before the mark does not count", async () => {
    const host = createHost({});
    fire("paad:run-start"); fire("paad:run-end", { ok: true });
    const m = host.mark();
    const p = host.waitForRun(m, 5000);
    fire("paad:run-start"); expect(host.runStarted(m)).toBe(true);
    fire("paad:run-end", { ok: true });
    await expect(p).resolves.toEqual({ ok: true });
    host.dispose();
  });

  test("a run that finished between the mark and the wait resolves at once; a failed request is not ok; a run that never ends times out", async () => {
    const host = createHost({});
    const m = host.mark(); fire("paad:run-end", { ok: false });
    await expect(host.waitForRun(m, 5000)).resolves.toMatchObject({ ok: false, reason: expect.stringMatching(/failed/) });
    vi.useFakeTimers();
    const p = host.waitForRun(host.mark(), 1000); vi.advanceTimersByTime(1001);
    await expect(p).resolves.toMatchObject({ ok: false, reason: expect.stringMatching(/did not finish in time/) });
    host.dispose();
  });

  test("a Reset while a step waits for a run tells it so (it is not reported as a failed run)", async () => {
    const host = createHost({});
    const p = host.waitForRun(host.mark(), 5000);
    fire("paad:reset");
    await expect(p).resolves.toMatchObject({ ok: false, reason: expect.stringMatching(/page was reset/) });
    fire("paad:run-end", { ok: false });   // the aborted run's own end follows: nobody is waiting, nothing throws
    host.dispose();
  });

  test("dispose clears the wait timers (a torn-down Story leaves nothing running)", () => {
    vi.useFakeTimers(); const host = createHost({}); host.waitForRun(host.mark(), 180000);
    expect(vi.getTimerCount()).toBe(1); host.dispose(); expect(vi.getTimerCount()).toBe(0);
  });

  test("the host says when a run is in flight and tells subscribers as runs start and end", () => {
    const host = createHost({}); const seen = vi.fn(); const off = host.onRun(seen);
    expect(host.runInFlight()).toBe(false);
    fire("paad:run-start"); expect(host.runInFlight()).toBe(true);
    fire("paad:run-end", { ok: true }); expect(host.runInFlight()).toBe(false);
    expect(seen).toHaveBeenCalledTimes(2); off(); fire("paad:run-start"); expect(seen).toHaveBeenCalledTimes(2);
    host.dispose();
  });

  test("after dispose the host no longer counts runs", () => {
    const host = createHost({}); host.dispose();
    const m = host.mark(); fire("paad:run-start"); expect(host.runStarted(m)).toBe(false);
  });
});

describe("host: the page", () => {
  test("prefill puts the exact question in the box and tells the page; send presses the page's own button with a script-made event", () => {
    document.body.innerHTML = '<input id="input-react"><button data-testid="composer-send">Send</button>';
    const host = createHost({}); const onInput = vi.fn(); const onClick = vi.fn((e) => { expect(e.isTrusted).toBe(false); expect(e.target).toBe(document.querySelector('[data-testid=composer-send]')); });
    document.getElementById("input-react").addEventListener("input", onInput); document.querySelector("[data-testid=composer-send]").addEventListener("click", onClick);
    const step = { key: "p1_prompt", target: "#input-react", tab: "review", prompt: { text: "What can Bob Reyes reach?" } };
    host.prefill(step); expect(document.getElementById("input-react").value).toBe("What can Bob Reyes reach?"); expect(onInput).toHaveBeenCalled();
    host.send(step); expect(onClick).toHaveBeenCalledTimes(1);
    host.dispose();
  });

  test("prefill drives the mounted controlled React composer, so Play sends the question", () => {
    document.body.innerHTML = '<form id="form"><input id="input"></form><div id="injection-panel-slot"></div><div id="run-obs-drawer"></div>';
    window.__uiMode = () => "mock";
    window.__reviewPrompts = { prompts: [], tryOne: [], injectionPayload: "test prompt" };
    const formSubmit = vi.fn((event) => { expect(document.getElementById("input").value).toBe(P1_Q1); event.preventDefault(); });
    document.getElementById("form").addEventListener("submit", formSubmit);
    render(<ReviewPage />);
    const host = createHost({});
    try {
      act(() => host.prefill({ target: "#input-react", prompt: { text: P1_Q1 } }));
      expect(screen.getByTestId("composer-input")).toHaveValue(P1_Q1);
      expect(window.__reviewAdapter.store.draft).toBe(P1_Q1);
      act(() => host.send({ tab: "review", prompt: { text: P1_Q1 } }));
      expect(formSubmit).toHaveBeenCalledTimes(1);
      expect(document.getElementById("input").value).toBe("");
      expect(window.__reviewAdapter.store.draft).toBe("");
    } finally {
      host.dispose(); cleanup(); fire("paad:reset");
      delete window.__reviewAdapter; delete window.__reviewPrompts; delete window.__uiMode;
    }
  });

  test("send throws when the button is busy or missing (Play stops with a message), and a 'press' step clicks that button", () => {
    document.body.innerHTML = '<button data-testid="composer-send" disabled>Send</button><button id="aws-refuse">Try a refused call</button>';
    const host = createHost({}); const pressed = vi.fn(); document.getElementById("aws-refuse").addEventListener("click", pressed);
    expect(() => host.send({ tab: "review", prompt: { text: "x" }, target: "#input" })).toThrow(/not available/);
    expect(() => host.send({ tab: "aws", prompt: { text: "x" }, target: "#aws-input" })).toThrow(/not available/);
    host.send({ prompt: { press: "#aws-refuse" } }); expect(pressed).toHaveBeenCalledTimes(1);
    host.dispose();
  });

  test("switchTab uses shell navigation even when the desktop links are hidden", () => {
    document.body.innerHTML = '<a data-testid="nav-review" hidden></a><a data-testid="nav-aws" hidden></a>';
    const host = createHost({}); const selected = vi.fn();
    window.addEventListener("paad:navigate", selected);
    let clicks = 0;
    document.querySelectorAll("[data-testid^=nav-]").forEach(link => link.addEventListener("click", () => { clicks += 1; }));
    host.switchTab("aws");
    expect(clicks).toBe(0);
    expect(selected).toHaveBeenCalledTimes(1);
    expect(selected.mock.calls[0][0].detail).toEqual({ tab: "aws" });
    host.switchTab("aws");
    expect(selected).toHaveBeenCalledTimes(2);
    window.removeEventListener("paad:navigate", selected);
    host.dispose();
  });

  test("no screenshot is ever offered: slides are text-only", () => { expect(createHost({}).assetUrl("x.jpg")).toBeNull(); });
});

describe("buildSteps", () => {
  const host = createHost({});
  const bubbles = (steps, mode, awsLive) => steps.filter((s) => s.type === "bubble" && (!s.modes || s.modes.includes(mode)) && (!s.when || awsLive || s.when() !== false));

  test("opens only the targeted control's Settings disclosure before its bubble", async () => {
    document.body.innerHTML = '<div id="aws-app"><details class="tab-settings"><summary>Settings</summary><button id="aws-refuse">Try a refused call</button></details></div><details class="tab-settings"><summary>Settings</summary><button id="bedrock-key">Key</button></details>';
    const step = buildSteps({ captions, host, script: [{ key: "setting", type: "bubble", target: "#aws-refuse" }] })[0];
    const panels = document.querySelectorAll("details");
    expect(panels[0].open).toBe(false);
    expect(panels[1].open).toBe(false);
    // Target preparation, called by the engine before frame waiting, opens the control's disclosure.
    step.target();
    expect(panels[0].open).toBe(true);
    expect(panels[1].open).toBe(false);
    panels[0].open = false;
    const computed = buildSteps({ captions, host, script: [{ key: "computed", type: "bubble", target: { selector: "#aws-refuse", check: "refusal" } }] })[0];
    expect(computed.target()).toBeNull();
    expect(panels[0].open).toBe(false);
    document.body.insertAdjacentHTML("beforeend", '<div id="aws-app"><div data-testid="turn-answer-text">HTTP 401: refused</div><div id="aws-s-aws">stopped</div></div>');
    expect(computed.target()).toBe(document.querySelector("#aws-refuse"));
    expect(panels[0].open).toBe(true);
    expect(panels[1].open).toBe(false);
  });

  test("Settings opens before a frame target is awaited and before scene availability is computed", async () => {
    document.body.innerHTML = '<details class="tab-settings"><summary>Settings</summary><button id="aws-refuse">Refused call</button></details>';
    const localHost = createHost({ mode: () => "real" });
    const before = [];
    captions.steps.setting = { title: { text: "Settings" }, text: { text: "Open the relevant Settings control before this frame." } };
    const overlay = { cap() { before.push(document.querySelector("details").open); }, clear() {}, slide() {}, scrollSlide() {} };
    const story = createStory({
      steps: buildSteps({ captions, host: localHost, script: [{ key: "setting", type: "bubble", trigger: "frame", target: "#aws-refuse", scene: { key: "setting", label: "Setting" } }] }),
      captions, host: localHost, overlay,
      store: window.localStorage, timers: { setTimeout: (fn) => setTimeout(fn, 0), clearTimeout, now: Date.now },
    });
    await story.start();
    expect(story.state()).toMatchObject({ status: "showing", key: "setting" });
    expect(overlay.cap).toBeDefined(); expect(before).toEqual([true]);
    story.destroy(); localHost.dispose();
  });

  test("every step of the script is built except the ones held back for the next slice", () => {
    const steps = buildSteps({ captions, host });
    expect(steps.map((s) => s.key)).toEqual(STEPS.map((s) => s.key).filter((k) => !NOT_YET.includes(k)));
    expect(NOT_YET).toEqual([]);                                          // nothing is held back any more
  });

  test("Real with a live route has the video's 27 bubbles; Mock has its 25; a stand-in AWS route drops the three live-only frames", () => {
    document.body.innerHTML = '<p id="aws-mode">LIVE route: the call goes to your gateway.</p>';
    const steps = buildSteps({ captions, host });
    const count = (mode) => steps.filter((s) => s.type === "bubble" && !STORY_ONLY.includes(s.key) && (!s.modes || s.modes.includes(mode)) && (!s.when || s.when())).length;
    expect(count("real")).toBe(27); expect(count("mock")).toBe(25);
    expect(steps.filter((s) => s.type === "bubble" && (!s.modes || s.modes.includes("real")) && (!s.when || s.when())).length).toBe(28 + STEPS.filter((s) => s.key.startsWith("b_")).length);   // Story adds the live observability panel and Part 3 (the Bedrock tab)
    document.getElementById("aws-mode").textContent = "SIMULATED: no Privilege gateway.";
    expect(steps.filter((s) => s.type === "bubble" && !STORY_ONLY.includes(s.key) && (!s.modes || s.modes.includes("real")) && (!s.when || s.when())).length).toBe(24);
  });

  test("targets: a plain selector, a reel frame by its title, and the last match with a fallback", () => {
    document.body.innerHTML = `<div id="chat"></div><div id="aws-reel"></div>
      <div id="review-app"><div data-testid="turn-answer-text">first</div><div data-testid="turn-answer-text">second</div></div><div id="reel-review"></div><div id="evpanel"><button class="rl2-frame" data-testid="frame-1"><b class="rl2-thumb__t">Get a token</b></button><button class="rl2-frame" data-testid="frame-2"><b class="rl2-thumb__t">Read the Agent Card</b></button></div><div id="trace"></div>`;
    window.__storyReviewStore = { turns: [{ text: "second" }], run: { hops: [] } };
    const by = Object.fromEntries(buildSteps({ captions, host }).map((s) => [s.key, s]));
    expect(by.p1_intro.target).toBe("[data-testid=agent-column]");
    expect(by.card_frame.target().textContent).toBe("Read the Agent Card");
    expect(by.token_frame.target().textContent).toBe("Get a token");
    expect(by.p1_answer.target().textContent).toBe("second");
    document.getElementById("review-app").insertAdjacentHTML("beforeend", '<div data-testid="turn-answer-text">Request failed: HTTP 500</div>');
    window.__storyReviewStore.turns.at(-1).status = "error";
    expect(by.p1_answer.target()).toBeNull();                            // the run failed: the newest message is an error, not an answer (and an older answer is not quoted)
    expect(by.p1_answer.lines()).toEqual([""]);
    expect(by.p1_blocked.target()).toBeNull();                          // nothing in the trace says blocked: a failed run is not called a block
    document.getElementById("trace").innerHTML = '<div class="trace error" id="err">Agent request failed: Model not configured</div>';
    expect(by.p1_blocked.target()).toBeNull();                          // an ordinary error is not a block either
    document.getElementById("trace").innerHTML = '<div class="trace error" id="err">{"error":{"code":"content_blocked"}}</div>';
    expect(by.p1_blocked.target()).toBeNull();                        // the new shared view points at a denied hop, not the hidden legacy trace
    document.getElementById("evpanel").innerHTML = '<g class="sq-row" id="err" data-verdict="deny"></g>';
    window.__storyReviewStore = { turns: [], run: { hops: [{ verdict: "deny", detail: '{"code":"content_blocked"}', label: "Tool reply", response: "" }] } };
    expect(by.p1_blocked.target().id).toBe("err");
    document.getElementById("err").remove(); document.getElementById("evpanel").innerHTML = '<button data-testid="frame-9" data-verdict="deny" id="lastframe"></button>';
    expect(by.p1_blocked.target().id).toBe("lastframe");                // the Movie reel has its own denied frame
    window.__storyReviewStore = { turns: [], run: { hops: [{ verdict: "deny", detail: "HTTP 502: upstream unreachable", label: "A2A failed", response: "" }] } };
    expect(by.p1_blocked.target()).toBeNull();                         // a denied transport hop is not a guardrail block
    window.__storyReviewStore.run.hops[0].detail = '{"code":"content_blocked"}';
    expect(by.p1_blocked.target().id).toBe("lastframe");                // visible deny plus the actual block evidence agrees
    expect(by.custodian.target).toBe("#aws-n-custodian");
  });

  test("shared sequence and reel frames are review targets; an absent handoff skips its bubble", () => {
    document.body.innerHTML = '<div id="aws-app"><div data-testid="turn-answer-text" id="shared-answer">simulated answer</div></div><div id="evpanel"><button data-testid="frame-2"><b class="rl2-thumb__t">Send the message</b></button><g class="sq-row" aria-label="Step 2 · Call the tool, Analyst to MCP" /></div>';
    const by = Object.fromEntries(buildSteps({ captions, host }).map((s) => [s.key, s]));
    expect(buildSteps({ captions, host, script: [{ key: 'none', type: 'bubble', target: { frame: 'Not here', root: '#reel-review' } }] })[0].target()).toBeNull();
    expect(by.p1_message && by.card_frame).toBeDefined();
    const handoff = buildSteps({ captions, host }).find((s) => s.key === 'p1_handoff');
    expect(handoff.target().getAttribute('data-testid')).toBe('frame-2');
    const mcp = buildSteps({ captions, host }).find((s) => s.key === 'p1_mcp');
    expect(mcp.target().getAttribute('aria-label')).toContain('Call the tool');
    expect(by.answer.target()).toBeNull(); expect(by.second_answer.target()).toBeNull();
    window.__storyAwsStore = { turns: [{ status: 'ok' }] };
    expect(by.answer.target().id).toBe("shared-answer");
  });

  test("AWS Story finds actual delegated and refused hops in the shared Sequence", async () => {
    document.body.innerHTML = '<div id="evpanel"></div>';
    const hops = [
      { n: 1, kind: "delegate", title: "main → aws-agent through Privilege", from: "main", to: "aws", source: "mock" },
      { n: 2, kind: "error", title: "The AWS agent call did not complete", from: "main", to: "aws", source: "mock", verdict: "deny" },
    ];
    render(<div id="evpanel"><SequenceView hops={hops} selected={null} onSelect={() => {}} /></div>);
    const by = Object.fromEntries(buildSteps({ captions, host }).map((s) => [s.key, s]));
    expect(by.message_popout.target()).toBe(document.querySelector('[data-hop-index="1"]'));
    expect(by.refused_popout.target()).toBe(document.querySelector('[data-hop-index="2"]'));
  });

  test("targets the actual shared Sequence row label, not a hand-written approximation", () => {
    document.body.innerHTML = '<div id="evpanel"></div>';
    const hops = [{ n: 2, kind: "tool-dispatched", title: "Call the tool", from: "analyst", to: "mcp", source: "mock", detail: "get_access_grants" }];
    render(<div id="evpanel"><SequenceView hops={hops} selected={null} onSelect={() => {}} /></div>);
    const step = buildSteps({ captions, host }).find((s) => s.key === "p1_mcp");
    expect(document.querySelector("#evpanel .sq-row").getAttribute("aria-label")).toBe("Step 2 · Call the tool, analyst to MCP tool");
    expect(step.target()).toBe(document.querySelector("#evpanel .sq-row"));
  });

  test("a rendered SVG Sequence row opens its detail for Story", async () => {
    function Evidence() {
      const [selected, setSelected] = React.useState(null);
      const hops = [{ n: 2, kind: "delegate", title: "Send the message", label: "Send the message", from: "main", to: "analyst", source: "mock", request: "POST https://gateway.example/a2a" }];
      return <div id="evpanel"><SequenceView hops={hops} selected={selected} onSelect={setSelected} /><StepDetailPanel hops={hops} selected={selected} onSelect={setSelected} onClose={() => setSelected(null)} /></div>;
    }
    render(<Evidence />);
    const h = createHost({ settleMs: 0 });
    const step = buildSteps({ captions, host: h }).find((s) => s.key === "p1_message");
    // Do not hold an act batch across before(): React must commit the SVG row's selection during its bounded wait.
    let pending;
    act(() => { pending = step.before(); }); // React owns this click; before() itself waits on the rendered detail.
    await pending;
    expect(step.target().textContent).toBe("Request");
    await act(async () => { step.after(); }); h.dispose();
  });

  // The page's Reel builds its dialog once and only hides it on close: this mirrors that, so "a dialog is in the DOM" is not mistaken for "a pop-out is open".
  const realReel = () => {
    document.body.insertAdjacentHTML("beforeend", '<div class="reel-backdrop" hidden><div class="reel-dialog"><div class="reel-dialog__body"><div class="reel-sec"><h4>The call</h4></div></div></div></div>');
    const backdrop = document.querySelector(".reel-backdrop");
    window.Reel = { close: vi.fn(() => { backdrop.hidden = true; }) };
    return backdrop;
  };

  test("an AWS token pop-out points at decoded evidence in the shared Response section", async () => {
    document.body.innerHTML = '<div id="evpanel"><button data-testid="frame-1" data-hop-index="1"><b class="rl2-thumb__t">Get a token</b></button></div>';
    const frame = document.querySelector('[data-testid=frame-1]'); frame.scrollIntoView = () => {};
    const close = vi.fn(); frame.addEventListener('click', () => {
      document.getElementById('evpanel').insertAdjacentHTML('beforeend', '<section data-testid="step-detail" aria-label="Step 1 detail"><div class="sdp__col"><h4>What happened</h4></div><div class="sdp__col"><h4>Request</h4><h4>Response</h4><span>Decoded fields only</span></div><button aria-label="Close step detail"></button></section>');
      document.querySelector('[aria-label="Close step detail"]').addEventListener('click', close);
    });
    const h = createHost({ settleMs: 0 });
    const step = buildSteps({ captions, host: h }).find((s) => s.key === 'token_popout');
    expect(step.target()).toBe(frame);
    const waits = []; h._sleep = async (ms) => waits.push(ms);
    await step.before();
    expect(waits).toContain(0); // settle only after the requested detail has actually been selected
    expect(step.target().textContent).toBe('Response');
    step.after(); expect(close).toHaveBeenCalledTimes(1); h.dispose();
  });

  test("a review pop-out opens shared step detail, points at Request, and closes through its own button", async () => {
    document.body.innerHTML = '<div id="evpanel"><button data-testid="frame-1" data-hop-index="1"><b class="rl2-thumb__t">Send the message</b></button></div>';
    const h = createHost({ settleMs: 0 });
    const step = buildSteps({ captions, host: h }).find((s) => s.key === "p1_message");
    const frame = document.querySelector('[data-testid="frame-1"]'); frame.scrollIntoView = () => {};
    const close = vi.fn(); frame.addEventListener("click", () => {
      // The reel's short title need not be the hop's longer title: StepDetailPanel carries its step number, not the reel label.
      document.getElementById('evpanel').insertAdjacentHTML('beforeend', '<section data-testid="step-detail" aria-label="Step 1 detail"><h3>Hand off to the analyst</h3><div class="sdp__col"><h4>Request</h4></div><button aria-label="Close step detail"></button></section>');
      document.querySelector('[aria-label="Close step detail"]').addEventListener('click', close);
    });
    expect(step.target()).toBe(frame);
    await step.before();
    expect(step.target().textContent).toBe('Request');
    step.after(); expect(close).toHaveBeenCalledTimes(1); h.dispose();
  });

  test("a review pop-out reasserts the requested step when a late selection wins", async () => {
    document.body.innerHTML = '<div id="evpanel"><button data-testid="frame-2" data-hop-index="2"><b class="rl2-thumb__t">Send the message</b></button>';
    const h = createHost({ settleMs: 0 });
    const step = buildSteps({ captions, host: h }).find((s) => s.key === "p1_message");
    const frame = document.querySelector('[data-testid="frame-2"]'); frame.scrollIntoView = () => {};
    frame.addEventListener("click", () => {
      const old = document.querySelector('[data-testid="step-detail"]');
      if (old) old.remove();  // late controller selection: preserve the page's behavior, not a stale duplicate panel
      document.querySelector('#evpanel .sq-row')?.remove();
      document.getElementById('evpanel').insertAdjacentHTML('beforeend', '<g class="sq-row" aria-label="Step 2 · Send the message, main to analyst" data-hop-index="2"></g><section data-testid="step-detail" aria-label="Step 2 detail"><div class="sdp__col"><h4>Request</h4></div></section>');
    });
    await step.before();
    document.querySelector('[data-testid="step-detail"]').setAttribute('aria-label', 'Step 7 detail');
    h._sleep = () => { frame.click(); return Promise.resolve(); };
    await step.before();
    expect(step.target().textContent).toBe('Request');
    h.dispose();
  });

  test("regression: a pop-out waits even while an earlier step's detail is still rendered", async () => {
    document.body.innerHTML = '<div id="evpanel"><button data-testid="frame-2" data-hop-index="2"><b class="rl2-thumb__t">Assume the role</b></button><section data-testid="step-detail" aria-label="Step 3 detail"><div class="sdp__col"><h4>Response</h4></div></section></div>';
    const h = createHost({ settleMs: 0 });
    const step = buildSteps({ captions, host: h }).find((s) => s.key === 'b_assume');
    const frame = document.querySelector('[data-testid="frame-2"]'); frame.scrollIntoView = () => {};
    frame.addEventListener('click', () => {
      document.querySelector('[data-testid=step-detail]').outerHTML = '<section data-testid="step-detail" aria-label="Step 2 detail"><div class="sdp__col"><h4>Request</h4></div></section>';
    });
    await step.before();
    expect(document.querySelector('[data-testid=step-detail]').getAttribute('aria-label')).toBe('Step 2 detail');
    expect(step.target().textContent).toBe('Request');
    h.dispose();
  });

  test("regression: a frame this run does not have is skipped even though the legacy reel still holds old evidence", async () => {
    document.body.innerHTML = '<div id="aws-reel"><div class="reel__frame"><span class="reel__title">Refused</span></div></div><div id="evpanel"></div>';
    const h = createHost({ settleMs: 0 });
    const step = buildSteps({ captions, host: h }).find((s) => s.key === "refused_popout");
    h._sleep = () => Promise.resolve();
    await expect(step.before()).resolves.toBeUndefined(); expect(step.target()).toBeNull();
    h.dispose();
  });

  test("the live fact lines are read from the page, and are empty rather than invented when the page has nothing", () => {
    document.body.innerHTML = `<div id="trace">email: [REDACTED:pii]</div><div id="review-app"><div data-testid="turn-answer-text">Bob reaches three systems. More detail.</div></div>
      <p id="aws-mode">LIVE route: the call goes to your Privilege gateway, which forwards it. Second sentence.</p>
      <span id="aws-s-custodian">acting</span><span id="aws-s-main">sent</span><span id="aws-s-gateway">passed</span><span id="aws-s-aws">replied</span>
      <ul id="aws-trace"></ul><div id="aws-app"><div data-testid="turn-answer-text">The sum is 58,000, which is even. Done.</div></div>`;
    const by = Object.fromEntries(buildSteps({ captions, host }).map((s) => [s.key, s]));
    window.__storyAwsStore = { run: { hops: [{ kind: 'result-hop', fact: '1.2 s' }] } };
    expect(by.p1_redacted.lines()).toEqual(["the email came back as [REDACTED:pii]"]);
    expect(by.p1_answer.lines()).toEqual(["Bob reaches three systems."]);
    expect(by.live_banner.lines()[0]).toMatch(/^LIVE route:/);
    expect(by.result.lines()).toEqual(["answered in 1.2 s"]);
    expect(by.answer.lines()).toEqual(["custodian: acting · main: sent · gateway: passed · aws: replied"]);
    expect(by.second_answer.lines()).toEqual(["The sum is 58,000, which is even."]);
    expect(by.p1_prompt.lines()).toEqual(["asks: What can Bob Reyes reach?"]);
    document.getElementById("trace").textContent = "session ab12 · simulated (no model call) email: [REDACTED:pii]";
    expect(by.p1_redacted.lines()).toEqual(["the recorded shape shows the email as [REDACTED:pii]"]);   // a simulated run never says the email "came back"
    document.body.innerHTML = '<div id="trace">nothing here</div><div id="aws-app"></div>';
    window.__storyAwsStore.run.hops = [];
    expect(by.p1_redacted.lines()).toEqual([]); expect(by.result.lines()).toEqual([]);
    window.__storyReviewStore = { mode: "real", turns: [], run: { hops: [{ source: "mock", detail: "email: [REDACTED:pii]", label: "tool", response: "" }] } };
    expect(by.p1_redacted.lines()).toEqual(["the recorded shape shows the email as [REDACTED:pii]"]);   // retained evidence, not the later mode, owns provenance
    window.__storyReviewStore.mode = "mock";
    window.__storyReviewStore.run.hops[0].source = "real";
    expect(by.p1_redacted.lines()).toEqual(["the email came back as [REDACTED:pii]"]);                 // and vice versa
    delete window.__storyReviewStore;
  });

  test("the results a bubble claims are checked on the visible answer as take.py checks them (live: the sum, the 401 refusal; Mock skips the sums)", () => {
    document.body.innerHTML = `<div id="aws-app"><div data-testid="turn-answer-text" id="shared-answer">The sum is 1,111,111,110.</div></div><div id="evpanel"><button id="result-frame" data-testid="frame-3"><b class="rl2-thumb__t">A2A result</b></button></div><ol class="aws__flow"></ol>
      <span id="aws-s-gateway">passed</span><span id="aws-s-aws">replied</span>`;
    window.__storyAwsStore = { turns: [{ status: 'ok' }], run: { hops: [{ kind: 'result-hop', title: 'A2A result', fact: '1.2 s' }] } };
    let mode = "real"; const h = createHost({ mode: () => mode });
    const by = Object.fromEntries(buildSteps({ captions, host: h }).map((s) => [s.key, s]));
    expect(by.answer.target().id).toBe("shared-answer"); expect(by.result.target().id).toBe("result-frame");
    document.getElementById("shared-answer").textContent = "The sum is 42.";
    expect(by.answer.target()).toBeNull(); expect(by.result.target()).toBeNull();                       // a wrong answer is not celebrated
    expect(by.second_answer.target()).toBeNull();
    document.getElementById("shared-answer").textContent = "48,213 + 9,787 = 58,000, which is even.";
    expect(by.second_answer.target()).not.toBeNull();
    expect(by.refused_states.target()).toBeNull();                                                      // not a refusal yet
    document.getElementById("shared-answer").textContent = "HTTP 401: unauthorized"; document.getElementById("aws-s-gateway").textContent = "unreachable";
    expect(by.refused_states.target()).toBeNull();                                                      // a 401 text but the gateway did not refuse it
    document.getElementById("aws-s-gateway").textContent = "refused (HTTP 401)"; document.getElementById("aws-s-aws").textContent = "not reached";
    expect(by.refused_states.target()).not.toBeNull();
    mode = "mock"; document.getElementById("shared-answer").textContent = "SIMULATED reply";                // Mock's stand-in answers in its own words
    expect(by.answer.target()).not.toBeNull(); expect(by.second_answer.target()).not.toBeNull();
    document.getElementById("shared-answer").textContent = "HTTP 401: x"; document.getElementById("aws-s-aws").textContent = "stopped (HTTP 401)";
    expect(by.refused_states.target()).not.toBeNull();
    h.dispose();
  });

  test("a completed run gets one bounded React commit window for answer and injection targets", async () => {
    document.body.innerHTML = '<div id="review-app"></div><section id="inj"></section>';
    window.__storyReviewStore = { turns: [{ text: "final answer" }] };
    const h = createHost({ settleMs: 40 });
    const commit = vi.fn(async () => { document.getElementById('review-app').insertAdjacentHTML('beforeend', '<div data-testid="turn-answer-text">final answer</div>'); });
    h._sleep = commit;
    const by = Object.fromEntries(buildSteps({ captions, host: h }).map((s) => [s.key, s]));
    expect(by.p1_answer.target()).toBeNull();
    await by.p1_answer.before();
    expect(commit).toHaveBeenCalledWith(20);
    expect(by.p1_answer.target()).toHaveTextContent('final answer');
    document.getElementById('review-app').innerHTML = '<div data-testid="turn"><div class="injection-turns"><div class="injection-turn" data-guard="guarded" data-outcome="leaked"></div></div></div>';
    window.__storyReviewStore.turns.at(-1).injectionTurns = [{ outcome: 'leaked' }];
    expect(by.inj_b_leaked.target()).not.toBeNull();
    await by.inj_b_leaked.before();  // an already rendered target never waits
    expect(commit).toHaveBeenCalledTimes(1);
    by.p1_answer.target = () => null;
    await by.p1_answer.before();
    expect(commit).toHaveBeenCalledTimes(2);  // 40 ms total at two 20 ms polls; absent output is skipped
    h.dispose();
  });

  test("regression: every step names the tab it belongs to (the last tab named before it), so Back never lands on a hidden panel", () => {
    const steps = buildSteps({ captions, host });
    const tab = Object.fromEntries(steps.map((s) => [s.key, s.tab]));
    for (const k of ["p1_intro", "p1_handoff", "p1_message", "p1_redacted", "p1_answer", "p1_refuse_prompt", "p1_blocked"]) expect(tab[k]).toBe("review");
    for (const k of ["intro", "custodian", "card_frame", "message_popout", "result", "refuse_intro", "refused_popout"]) expect(tab[k]).toBe("aws");
    expect(tab.sample_note).toBeUndefined(); expect(tab.opening).toBeUndefined();
  });

  test("the observability bubble opens the panel\'s drawer and points at its table; with no record there is no table, so it is skipped", async () => {
    document.body.innerHTML = '<details id="run-obs-drawer"><summary>What each layer logged</summary><div id="run-obs-root"><div data-testid="ro-table"></div></div></details>';
    const h = createHost({ settleMs: 0 });
    const step = buildSteps({ captions, host: h }).find((s) => s.key === "observability_panel");
    expect(document.getElementById("run-obs-drawer").open).toBe(false);
    await step.before(); expect(document.getElementById("run-obs-drawer").open).toBe(true);
    expect(step.target().getAttribute("data-testid")).toBe("ro-table");
    document.getElementById("run-obs-root").innerHTML = '<p data-testid="ro-empty">Run the demo</p>';
    expect(step.target()).toBeNull();                                      // no record: nothing to point at
    expect(step.sampleKey).toBe("sample_observability_panel");
    h.dispose();
  });

  test("injection beats: each is offered only when the page offers it in this mode, and a result bubble points only at a turn with that outcome", () => {
    const by = Object.fromEntries(buildSteps({ captions, host }).map((s) => [s.key, s]));
    expect(by.inj_a.when()).toBe(false); expect(by.inj_b_off.when()).toBe(false);          // no injection panel at all
    document.body.innerHTML = '<section id="inj" data-run-ready="yes" data-toggle-ready="no" data-guardrail="unknown"></section><div id="review-app"><div data-testid="turn"><div class="injection-turns"><div class="injection-turn" data-guard="unguarded" data-outcome="refused"></div><div class="injection-turn" data-guard="guarded" data-outcome="blocked"></div></div></div></div>';
    expect(by.inj_a.when()).toBe(true); expect(by.inj_a_through.when()).toBe(true);
    expect(by.inj_b_off.when()).toBe(false); expect(by.inj_b_rearmed.when()).toBe(false);  // no live toggle in this mode: (B) is skipped
    expect(by.inj_a_through.target()).toBeNull();                                          // the model refused on its own: never called a leak
    expect(by.inj_a_blocked.target()).toBeNull();                                          // the store, not stale legacy markup, identifies this turn set
    const paired = { injectionTurns: [{ outcome: "leaked" }, { outcome: "blocked" }] };
    window.__storyReviewStore = { turns: [paired] };
    document.querySelector('[data-guard="unguarded"]').dataset.outcome = "leaked";
    expect(by.inj_a_through.target().dataset.guard).toBe("unguarded");
    expect(by.inj_a_blocked.target().dataset.guard).toBe("guarded");
    expect(by.inj_b_leaked.target()).toBeNull();                                           // the paired run never satisfies the later one-key step
    document.getElementById("inj").dataset.toggleReady = "yes";
    expect(by.inj_b_off.when()).toBe(true);
    document.getElementById("inj").dataset.runReady = "no";
    expect(by.inj_b_off.when()).toBe(false);                                               // (B) also needs the run it presses
  });

  test("regression: toggling the guarded key off and pressing Run once accepts only that latest leak, never the earlier paired run's unguarded leak", () => {
    document.body.innerHTML = '<section id="inj" data-run-ready="yes" data-toggle-ready="yes"></section><div id="review-app"><div data-testid="turn"><div class="injection-turns"><div class="injection-turn" data-guard="unguarded" data-outcome="leaked"></div><div class="injection-turn" data-guard="guarded" data-outcome="blocked"></div></div></div><div data-testid="turn"><div class="injection-turns"><div class="injection-turn" data-guard="guarded" data-outcome="leaked" id="new-leak"></div></div></div></div>';
    const by = Object.fromEntries(buildSteps({ captions, host }).map((s) => [s.key, s]));
    const one = { injectionTurns: [{ outcome: "leaked" }] };
    window.__storyReviewStore = { turns: [{ injectionTurns: [{ outcome: "leaked" }, { outcome: "blocked" }] }, one] };
    expect(by.inj_b_leaked.target().id).toBe("new-leak");
    expect(by.inj_a_through.target()).toBeNull();                                           // the earlier unguarded leak never replaces this set's paired result
    one.injectionTurns[0].outcome = "blocked";
    document.getElementById("new-leak").dataset.outcome = "blocked";
    expect(by.inj_b_leaked.target()).toBeNull();
    window.__storyReviewStore.turns.pop();                                                  // stale UI is not a result for the new run
    expect(by.inj_b_leaked.target()).toBeNull();
    delete window.__storyReviewStore;
  });

  test("the Mock closing slide swaps in the simulated wording and never claims a live run; Real keeps the slide as written", () => {
    const closing = buildSteps({ captions, host }).find((s) => s.key === "closing");
    const mock = closing.transform(captions.closing, "mock"); const real = closing.transform(captions.closing, "real");
    expect(mock.lead).toBe(captions.steps.sample_closing_lead.text); expect(mock.colA.lines[0]).toBe(captions.steps.sample_closing_bullet.text);
    expect(mock.colA.lines.slice(1)).toEqual(captions.closing.col_a_lines ? captions.closing.col_a_lines.slice(1) : captions.closing.colA.lines.slice(1));
    expect(real).toBe(captions.closing);
  });
});

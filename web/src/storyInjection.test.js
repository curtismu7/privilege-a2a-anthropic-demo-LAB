// Story's injection beats on the real page: the served chat and injection scripts in a DOM, the lab's own Story wiring (createHost, buildSteps), the vendored
// engine, and a fetch that answers with the server's own Mock code (runInjectionScenario, the in-memory toggle). Play for me runs both beats with zero holds
// and presses the page's own buttons; every bubble must point at what the page shows at that moment. Nothing reaches a network.
// Node environment with a JSDOM of our own: ui.ts reads its vendored files with readFileSync(new URL(..., import.meta.url)), which jsdom's URL breaks.
// @vitest-environment node
import { afterEach, describe, expect, test, vi } from "vitest";
import { JSDOM } from "jsdom";
import { existsSync, readFileSync } from "node:fs";
import { renderPage } from "../../src/main-agent/ui.ts";
import { INJECTION_SCRIPT } from "../../src/main-agent/injectionUi.ts";
import { injectionSettings, runInjectionScenario } from "../../src/injection.ts";
import { createInjectionToggle, mockBackend } from "../../src/injectionToggle.ts";
import { createHost, buildSteps } from "./storyWiring.js";
import { STEPS } from "./storyScript.js";
import { createStory } from "./story/engine.js";
import { ReviewStore, setInjectionPayload } from "./reviewAdapter.js";
import { INJECTION_PAYLOAD } from "../../src/injection.ts";
import { parseCaptions } from "../../server/src/story/captions.js";

const captions = parseCaptions(readFileSync(["../video/captions.md", "video/captions.md"].find((f) => existsSync(f)), "utf8"));
const page = renderPage();
const MAIN = page.slice(page.indexOf('<div id="legacy-review"'), page.indexOf('<section id="panel-aws"'));
const CHAT_SCRIPT = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes("const messages=document.getElementById('messages')"));
const INJ_KEYS = STEPS.filter((s) => s.key.startsWith("inj_")).map((s) => s.key);
const flush = () => new Promise((r) => setTimeout(r, 0));
const json = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const sse = (events) => { const enc = new TextEncoder(); const frames = events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`); let i = 0; return { getReader: () => ({ read: async () => (i < frames.length ? { done: false, value: enc.encode(frames[i++]) } : { done: true }) }) }; };

let win; let toggle; let host; let story;
afterEach(() => { story?.destroy(); host?.dispose(); toggle?.dispose(); win?.close(); story = host = toggle = win = undefined; });

/** The page in `mode`, with the lab's Mock server code behind fetch; `realInfo` answers /api/injection for a Real lab instead. */
function load(mode, realInfo) {
  const backend = mockBackend(true);
  toggle = createInjectionToggle({ backend, keyName: "lab-a2a-llm-guarded-key", simulated: true, log: () => {} });
  const calls = [];
  const dom = new JSDOM(`<!doctype html><body><div class="status-strip"><span class="banner">SIMULATED</span><span id="mode"></span><span id="model"></span><span id="worker"></span></div>${MAIN}<details id="run-obs-drawer"></details></body>`, { runScripts: "outside-only", url: "http://localhost/" });
  win = dom.window;
  win.fetch = vi.fn(async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push([init.method || "GET", url, body]);
    if (url === "/status") return json(200, { viaGateway: false, mode: "offline", mainModel: "m", bearerOnA2A: false });
    if (url === "/api/injection") return json(200, realInfo || { mode, scenario: { realAvailable: true, needs: [], keyNames: { unguarded: "lab-a2a-llm-unguarded-key", guarded: "lab-a2a-llm-guarded-key" } }, toggle: { realAvailable: true, needs: [], state: toggle.state() } });
    if (url.startsWith("/api/injection/toggle")) return json(200, init.method === "POST" ? await toggle.set(body.on) : await toggle.refresh());
    if (url === "/injection") {
      const events = [];
      await runInjectionScenario({ guards: body.run === "once" ? ["guarded"] : ["unguarded", "guarded"], mock: true, guardrailOn: backend.value, clients: {}, settings: injectionSettings({}), at: () => "0.0s", emit: (e, p) => events.push([e, p]) });
      return { ok: true, status: 200, body: sse([...events, ["done", {}]]) };
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  win.TextDecoder = TextDecoder; win.jsonPaneIfJson = () => {};
  setInjectionPayload(INJECTION_PAYLOAD);
  const store = new ReviewStore(); win.__storyReviewStore = store;
  win.__reviewAdapter = { start: (text, kind) => store.start(text, kind, mode), trace: (t) => store.trace(t, mode), token: (t) => store.token(t), question: (t) => store.question(t), error: (t) => store.error(t), session: (id) => store.session(id), injection: (t) => store.injectionTurn(t), finish: (event) => store.finish(event.detail?.ok !== false) };
  win.addEventListener('paad:run-end', (e) => { if (store.active) store.finish(e.detail?.ok !== false); });
  // The React ReviewStore mirrors each visible injection turn in this Node-only fixture; ReviewPage renders the same data.
  const draw = () => {
    let root = win.document.getElementById('review-app'); if (!root) { root = win.document.createElement('div'); root.id = 'review-app'; win.document.body.appendChild(root); }
    root.textContent = '';
    const activeRuns = store.active?.kind === 'injection' ? [store.active] : [];
    for (const turn of [...store.turns, ...activeRuns]) {
      const row = win.document.createElement('div'); row.dataset.testid = 'turn'; root.appendChild(row);
      const list = win.document.createElement('div'); list.className = 'injection-turns'; row.appendChild(list);
      for (const r of turn.injectionTurns || []) {
        const el = win.document.createElement('article'); el.className = 'injection-turn'; el.dataset.guard = r.guard; el.dataset.outcome = r.outcome;
        const h = win.document.createElement('h3'); h.className = 'inj-label'; h.textContent = r.label; el.appendChild(h); list.appendChild(el);
      }
    }
  };
  const oldNotify = store.notify; store.notify = () => { oldNotify(); draw(); }; draw();
  win.eval(CHAT_SCRIPT);
  win.dispatchEvent(new win.CustomEvent("paad:mode", { detail: { mode } }));
  win.eval(INJECTION_SCRIPT);
  return { calls, backend, doc: win.document };
}

/** Play the injection beats with zero holds; record each bubble's key and the element it points at. */
async function play(doc, mode) {
  const shown = [];
  host = createHost({ win, doc, mode: () => mode, settleMs: 0 });
  for (let k = 0; k < 20 && doc.getElementById('inj').dataset.runReady === 'no'; k += 1) await flush();
  const steps = buildSteps({ captions, host, doc, win }).filter((s) => INJ_KEYS.includes(s.key));
  const overlay = { cap: (c) => shown.push([story.state().key, c.target(), c.title]), slide() {}, clear() {}, scrollSlide() {} };
  story = createStory({ steps, captions, overlay, host, timers: { setTimeout: (f) => setTimeout(f, 0), clearTimeout: (id) => clearTimeout(id), now: () => Date.now() } });
  await story.start(); story.play();
  for (let k = 0; k < 400 && story.state().status !== "done"; k += 1) await flush();
  return shown;
}

describe("Story: the two injection beats", () => {
  test("Mock, Play for me: (A) runs both turns and points at the leak, then the block; (B) turns the guardrail off, runs once (it leaks), turns it back on", async () => {
    const { calls, backend, doc } = load("mock");
    for (let k = 0; k < 20; k += 1) await flush();
    const shown = await play(doc, "mock");
    expect(story.state().status).toBe("done");
    expect(shown.map(([k]) => k)).toEqual(INJ_KEYS);
    const at = Object.fromEntries(shown.map(([k, el, title]) => [k, { el, title }]));
    expect(at.inj_a.el.id).toBe("inj-run");
    expect(win.__storyReviewStore.turns[0].injectionTurns.map((r) => r.outcome)).toEqual(["leaked", "blocked"]);
    expect(at.inj_a_through.el.dataset).toMatchObject({ guard: "unguarded", outcome: "leaked" });
    expect(at.inj_a_through.title).toBe(captions.steps.sample_inj_a_through.title);   // the simulated run says so
    expect(at.inj_a_blocked.el.dataset).toMatchObject({ guard: "guarded", outcome: "blocked" });
    expect(at.inj_b_off.el.id).toBe("inj-toggle-btn");
    expect(at.inj_b_run.el.id).toBe("inj-once");
    expect(at.inj_b_leaked.el.dataset).toMatchObject({ guard: "guarded", outcome: "leaked" });
    expect(at.inj_b_leaked.el.querySelector(".inj-label").textContent).toBe("Guardrail OFF (switched off with the toggle)");
    expect(at.inj_b_on.el.id).toBe("inj-toggle-btn");
    expect(at.inj_b_rearmed.el.id).toBe("inj-state");
    expect(at.inj_b_rearmed.el.dataset.state).toBe("on");
    // What Play pressed, in order: the scenario, the toggle off, the single run, the toggle on.
    expect(calls.filter(([m]) => m === "POST").map(([, u, b]) => `${u} ${JSON.stringify(b)}`)).toEqual([
      '/injection {"mode":"mock"}',
      '/api/injection/toggle {"on":false,"mode":"mock"}',
      '/injection {"run":"once","guard":"guarded","mode":"mock"}',
      '/api/injection/toggle {"on":true,"mode":"mock"}',
    ]);
    expect(backend.value()).toBe(true);   // the story leaves the guardrail on
    expect(story.state().warnings).toEqual([]);
  });

  test("Real without the two keys or the admin settings: both beats are skipped, nothing is pressed and nothing is sent", async () => {
    const { calls, doc } = load("real", { mode: "real", scenario: { realAvailable: false, needs: ["MAIN_AGENT_LLAMACPP_KEY_UNGUARDED"], keyNames: { unguarded: "u", guarded: "g" } }, toggle: { realAvailable: false, needs: ["PRIVILEGE_ADMIN_URL"], state: null } });
    for (let k = 0; k < 20; k += 1) await flush();
    expect(doc.getElementById('inj').dataset.runReady).toBe('no');
    const shown = await play(doc, "real");
    expect(shown).toEqual([]);
    expect(calls.filter(([m]) => m === "POST")).toEqual([]);
  });

  test("a guardrail already off when (B) starts: the 'turn it off' press is skipped, so Story never turns it ON by mistake there", async () => {
    const { calls, doc } = load("mock");
    await toggle.set(false);
    for (let k = 0; k < 20; k += 1) await flush();
    win.dispatchEvent(new win.CustomEvent("paad:mode", { detail: { mode: "mock" } }));   // the page reads the key again
    for (let k = 0; k < 20; k += 1) await flush();
    expect(doc.getElementById("inj").dataset.guardrail).toBe("off");
    host = createHost({ win, doc, mode: () => "mock", settleMs: 0 });
    const off = buildSteps({ captions, host, doc, win }).find((s) => s.key === "inj_b_off");
    expect(doc.querySelector(off.target)).toBeNull();
    expect(calls.filter(([m, u]) => m === "POST" && u.startsWith("/api/injection/toggle"))).toEqual([]);
  });
});

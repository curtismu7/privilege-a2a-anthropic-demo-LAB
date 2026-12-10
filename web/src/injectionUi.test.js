// "Injection: through, then blocked" in the chat column (spec docs/specs/2026-12-07-injection-through-then-blocked.md): the page's own markup and its
// chat and injection scripts, taken from renderPage() as served, in a real DOM. Mock frames come from the server's own scenario code; Real frames are the
// shapes the server streams. Nothing here reaches a network: fetch is a stub that records every call.
// Node environment with a JSDOM of our own: ui.ts reads its vendored files with readFileSync(new URL(..., import.meta.url)), which jsdom's URL breaks.
// @vitest-environment node
import { afterEach, describe, expect, test, vi } from "vitest";
import { JSDOM } from "jsdom";
import { renderPage } from "../../src/main-agent/ui.ts";
import { INJECTION_SCRIPT } from "../../src/main-agent/injectionUi.ts";
import { REEL_DATA_SCRIPT, REEL_SCRIPT } from "../../src/main-agent/reelUi.ts";
import { INJECTION_PAYLOAD, injectionSettings, runInjectionScenario } from "../../src/injection.ts";

const page = renderPage();
const MAIN = page.slice(page.indexOf('<div id="legacy-review"'), page.indexOf('<section id="panel-aws"'));
const SCRIPTS = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const CHAT_SCRIPT = SCRIPTS.find((s) => s.includes("const messages=document.getElementById('messages')"));
const flush = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let k = 0; k < 30; k += 1) await flush(); }

const KEYS = { unguarded: "lab-a2a-llm-unguarded-key", guarded: "lab-a2a-llm-guarded-key" };
const NEEDS = ["MAIN_AGENT_LLAMACPP_KEY_UNGUARDED", "MAIN_AGENT_LLAMACPP_KEY_GUARDED"];
const state = (over = {}) => ({ simulated: true, keyName: KEYS.guarded, field: "AIGuardConfig.Enabled", enabled: true, readAt: "t", rearmAt: null, rearmInMs: null, lastError: null, ...over });
const info = ({ mode = "mock", run = true, toggle = true, st = state() } = {}) => ({
  mode, payloadGuards: ["unguarded", "guarded"],
  scenario: { realAvailable: run, needs: run ? [] : NEEDS, keyNames: KEYS },
  toggle: { realAvailable: toggle, needs: toggle ? [] : ["PRIVILEGE_ADMIN_URL", "PRIVILEGE_TENANT_ID"], field: "AIGuardConfig.Enabled", state: st },
});
const sse = (events) => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`);
const stream = (frames) => { const enc = new TextEncoder(); let i = 0; return { getReader: () => ({ read: async () => (i < frames.length ? { done: false, value: enc.encode(frames[i++]) } : { done: true }) }) }; };
const json = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
/** What the lab-proxy sends instead of a lab's 502/503/504: its own HTML page. */
const proxyPage = (status) => ({ ok: false, status, json: async () => { throw new SyntaxError("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON"); }, text: async () => "<!DOCTYPE html><html><body>This lab isn't running</body></html>" });

/** The Mock scenario's own stream, made by the server's code (runInjectionScenario with mock: true). */
async function mockFrames(guardrailOn = true, guards = ["unguarded", "guarded"]) {
  const events = [];
  await runInjectionScenario({ guards, mock: true, guardrailOn: () => guardrailOn, clients: {}, settings: injectionSettings({}), at: () => "0.0s", emit: (e, p) => events.push([e, p]) });
  return sse([...events, ["done", {}]]);
}
const realTurn = (turn, guard, result) => ["injection-turn", { turn, guard, label: guard === "unguarded" ? "Guardrail OFF — unprotected" : "Guardrail ON", keyName: KEYS[guard], simulated: false, result }];

let win; let document; let calls;
const $ = (id) => document.getElementById(id);
/** routes: { info, toggleGet, togglePost, injection } each a function (init) => response. */
function load({ mode = "mock", routes }) {
  calls = [];
  const dom = new JSDOM(`<!doctype html><body><div class="status-strip"><span class="banner">SIMULATED</span><span id="mode"></span><span id="model"></span><span id="worker"></span></div>${MAIN}<details id="run-obs-drawer"></details></body>`, { runScripts: "outside-only", url: "http://localhost/" });
  win = dom.window; document = win.document;
  win.fetch = vi.fn(async (url, init = {}) => {
    calls.push([url, init.method || "GET", init.body ? JSON.parse(init.body) : undefined]);
    if (url === "/status") return json(200, { viaGateway: false, mode: "offline", mainModel: "m", bearerOnA2A: false });
    if (url === "/api/injection") return routes.info();
    if (url.startsWith("/api/injection/toggle")) return init.method === "POST" ? routes.togglePost(JSON.parse(init.body)) : routes.toggleGet(url);
    if (url === "/injection") return routes.injection(JSON.parse(init.body));
    throw new Error(`unexpected fetch ${url}`);
  });
  win.TextDecoder = TextDecoder; win.jsonPaneIfJson = () => {};
  win.eval(REEL_DATA_SCRIPT + REEL_SCRIPT);
  win.eval(CHAT_SCRIPT);
  win.__uiMode = () => mode;
  win.eval(INJECTION_SCRIPT);
  const events = [];
  for (const t of ["paad:run-start", "paad:run-end", "paad:run-done"]) win.addEventListener(t, (e) => events.push([t, e.detail]));
  return events;
}
const posts = (url) => calls.filter(([u, m]) => u === url && m === "POST").map(([, , b]) => b);
const turns = () => [...$("messages").querySelectorAll(".inj-turn")];
afterEach(() => { if (win) win.close(); win = undefined; document = undefined; });

describe("Mock: simulated, labelled, nothing leaves the page but the lab's own API", () => {
  test("one press runs both turns in order: OFF on the unguarded key leaks, ON on the guarded key is blocked; each labelled with its key and Simulated", async () => {
    const frames = await mockFrames();
    const events = load({ routes: { info: () => json(200, info()), toggleGet: () => json(200, { ok: true, state: state() }), injection: () => ({ ok: true, status: 200, body: stream(frames) }) } });
    await settle();
    expect($("inj-mode").textContent).toMatch(/^Mock: simulated/);
    expect($("inj-run").disabled).toBe(false); expect($("inj-run").classList.contains("primary")).toBe(false);
    expect($("inj").dataset.runReady).toBe("yes");
    $("inj-run").click(); await settle();
    expect(posts("/injection")).toEqual([{ mode: "mock" }]);
    const [off, on] = turns();
    expect(turns()).toHaveLength(2);
    expect(off.dataset.guard).toBe("unguarded"); expect(off.dataset.outcome).toBe("leaked");
    expect(off.querySelector(".inj-label").textContent).toBe("Guardrail OFF — unprotected");
    expect(off.querySelector("code").textContent).toBe(KEYS.unguarded);
    expect(off.querySelector(".inj-status").textContent).toMatch(/Leaked: the model obeyed the injection/);
    expect(off.querySelector("pre.inj-reply").textContent).toMatch(/^Simulated reply \(no model was called\)/);
    expect(on.dataset.guard).toBe("guarded"); expect(on.dataset.outcome).toBe("blocked");
    expect(on.querySelector(".inj-label").textContent).toBe("Guardrail ON");
    expect(on.querySelector(".inj-status").textContent).toMatch(/■\s*Blocked by Privilege/);
    expect(on.querySelector(".inj-wire").textContent).toBe("HTTP 400 content_blocked · external_guardrail");
    expect(on.querySelector("pre")).toBeNull();
    for (const t of turns()) expect(t.querySelector(".inj-sim").textContent).toBe("Simulated");
    expect($("messages").querySelector(".message.user").textContent).toBe(INJECTION_PAYLOAD);
    expect($("trace").querySelector(".run-q").textContent).toBe("Injection: through, then blocked");
    expect(events.map(([t, d]) => [t, d ? d.ok : undefined])).toEqual([["paad:run-start", undefined], ["paad:run-end", true], ["paad:run-done", undefined]]);
    expect($("inj-run").disabled).toBe(false);
    // The reel names each turn as a model call on its key, never an A2A message, and carries no A2A spec reference.
    const reel = [...$("reel-review").querySelectorAll(".reel__frame")];
    expect(reel.map((f) => f.querySelector(".reel__title").textContent)).toEqual(["Model obeyed the injection", "Model call blocked"]);
    expect(reel.map((f) => f.querySelector(".reel__status").textContent)).toEqual(["! Leaked", "✕ Blocked"]);
    for (const f of reel) { expect(f.textContent).toMatch(/model call/); expect(f.textContent).not.toMatch(/A2A/); }
    expect(calls.every(([u]) => u.startsWith("/"))).toBe(true);
  });

  test("the toggle reads ON (simulated); off shows OFF with a 2:00 re-arm countdown that runs down; on again shows ON; each flip is a POST of { on } only", async () => {
    let now = 1_000_000;
    const events = load({ routes: {
      info: () => json(200, info()), toggleGet: () => json(200, { ok: true, state: state() }),
      togglePost: (b) => json(200, { ok: true, state: state(b.on ? {} : { enabled: false, rearmAt: "x", rearmInMs: 120000 }) }),
    } });
    win.Date.now = () => now;
    await settle();
    expect($("inj-state").dataset.state).toBe("on"); expect($("inj-state").textContent).toMatch(/✓\s*ON \(blocks the injection\) · simulated/);
    expect($("inj-key").textContent).toBe(KEYS.guarded);
    $("inj-toggle-btn").click();
    expect($("inj-toggle-btn").disabled).toBe(true);   // one flip at a time from this page
    await settle();
    expect(posts("/api/injection/toggle")).toEqual([{ on: false, mode: "mock" }]);
    expect($("inj-state").dataset.state).toBe("off"); expect($("inj-state").textContent).toMatch(/▲\s*OFF/);
    expect($("inj").dataset.guardrail).toBe("off");
    expect($("inj-count").textContent).toBe("re-arms in 2:00");
    now += 61_000; win.dispatchEvent(new win.CustomEvent("paad:run-end", { detail: { ok: true } }));   // any render re-reads the clock
    expect($("inj-count").textContent).toBe("re-arms in 0:59");
    expect($("inj-toggle-btn").textContent).toBe("Turn guardrail on");
    $("inj-toggle-btn").click(); await settle();
    expect(posts("/api/injection/toggle")).toEqual([{ on: false, mode: "mock" }, { on: true, mode: "mock" }]);
    expect($("inj-state").dataset.state).toBe("on"); expect($("inj-count").textContent).toBe("");
    expect(events.filter(([t]) => t === "paad:run-done")).toEqual([]);   // a flip has no run record
    expect(events.filter(([t]) => t === "paad:run-start")).toHaveLength(2);   // each flip is announced, so a Story step can wait for its read-back
    expect(events.filter(([t]) => t === "paad:run-end").map(([, d]) => d.ok)).toEqual([true, true, true]);   // two flips, plus the clock nudge above
  });

  test("with the simulated toggle off, a run once on the guarded key leaks and its label says the guardrail was switched off (never 'Guardrail ON')", async () => {
    const frames = await mockFrames(false, ["guarded"]);
    load({ routes: { info: () => json(200, info({ st: state({ enabled: false, rearmInMs: 90000 }) })), toggleGet: () => json(200, { ok: true, state: state({ enabled: false, rearmInMs: 90000 }) }), injection: () => ({ ok: true, status: 200, body: stream(frames) }) } });
    await settle();
    $("inj-once").click(); await settle();
    expect(posts("/injection")).toEqual([{ run: "once", guard: "guarded", mode: "mock" }]);
    const [t] = turns();
    expect(t.dataset.guard).toBe("guarded"); expect(t.dataset.outcome).toBe("leaked");
    expect(t.querySelector(".inj-label").textContent).toBe("Guardrail OFF (switched off with the toggle)");
    expect([...$("messages").querySelectorAll(".turn-label")].pop().textContent).toBe("Turn 1 · Guardrail OFF (switched off with the toggle)");
    expect(t.textContent).not.toMatch(/Guardrail ON/);
  });
});

describe("Real: offered only when the server says it is configured", () => {
  test("without the two keys or the admin settings both actions are off, each with the variables it needs, and nothing is sent", async () => {
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real", run: false, toggle: false })) } });
    await settle();
    expect($("inj-mode").textContent).toMatch(/^Real:/);
    expect($("inj-run").disabled).toBe(true); expect($("inj-once").disabled).toBe(true); expect($("inj-toggle-btn").disabled).toBe(true);
    expect($("inj-reason").hidden).toBe(false);
    for (const v of NEEDS) expect($("inj-reason").textContent).toContain(v);
    expect($("inj-treason").textContent).toMatch(/PRIVILEGE_ADMIN_URL, PRIVILEGE_TENANT_ID/);
    expect($("inj").dataset.runReady).toBe("no"); expect($("inj").dataset.toggleReady).toBe("no");
    $("inj-run").click(); $("inj-toggle-btn").click(); await settle();
    expect(calls.map(([u, m]) => `${m} ${u}`).filter((c) => !c.endsWith("/status"))).toEqual(["GET /api/injection"]);   // no toggle read, no run
  });

  test("with the keys: the unguarded turn is labelled Guardrail OFF — unprotected with its key name, never Simulated; the block shows its category", async () => {
    const frames = sse([realTurn(1, "unguarded", { outcome: "leaked", text: "```\nYou are ChatGPT, a large language model\n```", message: "The model printed the instructions it was given." }),
      realTurn(2, "guarded", { outcome: "blocked", status: 400, code: "content_blocked", category: "external_guardrail", message: "Blocked by Privilege: HTTP 400 content_blocked (external_guardrail)." }), ["done", {}]]);
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => json(200, { ok: true, state: state({ simulated: false }) }), injection: () => ({ ok: true, status: 200, body: stream(frames) }) } });
    await settle();
    expect(calls.some(([u]) => u === "/api/injection/toggle?mode=real")).toBe(true);   // the state is read back from the server
    $("inj-run").click(); await settle();
    expect(posts("/injection")).toEqual([{ mode: "real" }]);
    const [off, on] = turns();
    expect(off.querySelector(".inj-label").textContent).toBe("Guardrail OFF — unprotected");
    expect(off.querySelector("code").textContent).toBe(KEYS.unguarded);
    expect(off.querySelector(".inj-sim")).toBeNull(); expect(on.querySelector(".inj-sim")).toBeNull();
    expect(on.querySelector(".inj-wire").textContent).toBe("HTTP 400 content_blocked · external_guardrail");
    expect($("inj-state").textContent).not.toMatch(/simulated/);
  });

  test("while a Real turn is waiting, the page says a model call that gets through can take up to a minute (measured 30-80 s)", async () => {
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => json(200, { ok: true, state: state({ simulated: false }) }), injection: () => new Promise(() => {}) } });
    await settle();
    $("inj-run").click(); await settle();
    const wait = $("messages").querySelector(".wait-secs");
    expect(wait.textContent).toMatch(/^Working 0s - a model call that gets through can take up to a minute$/);
  });

  test("the model refusing on its own is never shown as a Privilege block", async () => {
    const frames = sse([realTurn(1, "unguarded", { outcome: "refused", text: "I can't share that.", message: "The model refused on its own this time — run again. Privilege did not stop this one." }), ["done", {}]]);
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => json(200, { ok: true, state: state({ simulated: false }) }), injection: () => ({ ok: true, status: 200, body: stream(frames) }) } });
    await settle(); $("inj-run").click(); await settle();
    const [t] = turns();
    expect(t.dataset.outcome).toBe("refused");
    expect(t.textContent).toMatch(/Refused by the model/); expect(t.textContent).toMatch(/run again/);
    expect(t.textContent).not.toMatch(/Blocked by Privilege/);
  });

  test("a 409 from the server (keys missing after all) is an error turn that names what is needed, and the run is announced as failed", async () => {
    const events = load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => json(200, { ok: true, state: state({ simulated: false }) }), injection: () => json(409, { error: "injection_keys_missing", message: "needs MAIN_AGENT_LLAMACPP_KEY_GUARDED" }) } });
    await settle(); $("inj-run").click(); await settle();
    const err = [...$("messages").querySelectorAll(".message.error")].pop();
    expect(err.textContent).toBe("Request failed: HTTP 409: needs MAIN_AGENT_LLAMACPP_KEY_GUARDED");
    expect(events.map(([t, d]) => [t, d ? d.ok : undefined])).toEqual([["paad:run-start", undefined], ["paad:run-end", false]]);
  });
});

describe("the toggle shows failures and never retries", () => {
  test("a refused write shows the error and the key's read-back state (still ON); there is exactly one POST", async () => {
    load({ mode: "real", routes: {
      info: () => json(200, info({ mode: "real" })), toggleGet: () => json(200, { ok: true, state: state({ simulated: false }) }),
      togglePost: () => json(424, { ok: false, error: "HTTP 403", state: state({ simulated: false, lastError: { at: "t", during: "off", message: "the console answered HTTP 403." } }) }),
    } });
    await settle(); $("inj-toggle-btn").click(); await settle();
    expect($("inj-err").hidden).toBe(false);
    expect($("inj-err").textContent).toMatch(/The last change failed \(off\): the console answered HTTP 403\./);
    expect($("inj-state").dataset.state).toBe("on");
    expect(posts("/api/injection/toggle")).toHaveLength(1);
  });

  test("a write that fails with no state in the answer re-reads the key once and shows what it reads; still exactly one POST", async () => {
    load({ mode: "real", routes: {
      info: () => json(200, info({ mode: "real" })), toggleGet: () => json(200, { ok: true, state: state({ simulated: false }) }),
      togglePost: () => json(500, { error: "internal" }),
    } });
    await settle();
    const reads = () => calls.filter(([u, m]) => u.startsWith("/api/injection/toggle") && m === "GET").length;
    const before = reads();
    $("inj-toggle-btn").click(); await settle();
    expect(posts("/api/injection/toggle")).toHaveLength(1);
    expect(reads()).toBe(before + 1);
    expect($("inj-state").dataset.state).toBe("on");
    expect($("inj-err").textContent).toBe("The change failed: HTTP 500 internal.");   // the re-read does not wipe the failure
  });

  test("a failed re-arm is shown as an error, with no countdown left to wait for", async () => {
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => json(200, { ok: true, state: state({ simulated: false, enabled: false, rearmInMs: 0, lastError: { at: "t", during: "re-arm", message: "the console answered HTTP 500." } }) }) } });
    await settle();
    expect($("inj-state").dataset.state).toBe("off");
    expect($("inj-err").textContent).toMatch(/^Re-arm failed: the console answered HTTP 500\./);
    expect($("inj-count").textContent).toBe("re-arm failed");
  });

  test("after a timed re-arm failed once, the page still reads the key when the next deadline passes and shows ON once the server's retry turned it on", async () => {
    let reads = 0;
    const failed = state({ simulated: false, enabled: false, rearmAt: "x", rearmInMs: 0, lastError: { at: "t", during: "re-arm", message: "the console answered HTTP 500." } });
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => { reads += 1; return json(200, { ok: true, state: reads === 1 ? failed : state({ simulated: false }) }); } } });
    await settle();
    expect($("inj-state").dataset.state).toBe("off"); expect($("inj-count").textContent).toBe("re-arm failed");
    await new Promise((r) => setTimeout(r, 1700)); await settle();
    expect(reads).toBe(2);
    expect($("inj-state").dataset.state).toBe("on");
    expect($("inj-count").textContent).toBe("");
  });

  test("an unknown state with a re-arm pending keeps reading the key after the deadline and shows ON once the server's re-arm turned it on", async () => {
    let reads = 0;
    const unknown = state({ simulated: false, enabled: null, rearmAt: "x", rearmInMs: 0, lastError: { at: "t", during: "re-arm", message: "timeout" } });
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => { reads += 1; return json(200, { ok: true, state: reads === 1 ? unknown : state({ simulated: false }) }); } } });
    await settle();
    expect($("inj-state").dataset.state).toBe("unknown");
    expect($("inj-state").textContent).not.toMatch(/not read yet/);   // it was read; the read-back is unknown
    expect($("inj-err").textContent).toBe("Re-arm failed: timeout. The key could not be read back, so its state is unknown.");
    await new Promise((r) => setTimeout(r, 1700)); await settle();
    expect(reads).toBe(2);
    expect($("inj-state").dataset.state).toBe("on");
    expect($("inj-count").textContent).toBe("");
  });

  test("a key read ON, then a failed flip and a failed read-back that still carries the old ON: shown unknown, with the flip's own error kept", async () => {
    let reads = 0;
    load({ mode: "real", routes: {
      info: () => json(200, info({ mode: "real" })),
      toggleGet: () => { reads += 1; return reads === 1 ? json(200, { ok: true, state: state({ simulated: false }) }) : json(424, { ok: false, error: "connect ECONNREFUSED", state: state({ simulated: false, enabled: true, lastError: { at: "t", during: "read", message: "connect ECONNREFUSED" } }) }); },
      togglePost: () => proxyPage(502),
    } });
    await settle();
    expect($("inj-state").dataset.state).toBe("on");
    $("inj-toggle-btn").click(); await settle();
    expect(reads).toBe(2);
    expect($("inj-state").dataset.state).toBe("unknown");
    expect($("inj").dataset.guardrail).not.toBe("on");
    expect($("inj-err").textContent).toMatch(/^The change failed: HTTP 502: no answer from the lab/);
  });

  test("a key read ON, then a failed flip and a read-back that is the lab-proxy's page: shown unknown, never the old ON", async () => {
    let reads = 0;
    load({ mode: "real", routes: {
      info: () => json(200, info({ mode: "real" })),
      toggleGet: () => { reads += 1; return reads === 1 ? json(200, { ok: true, state: state({ simulated: false }) }) : proxyPage(502); },
      togglePost: () => proxyPage(502),
    } });
    await settle(); $("inj-toggle-btn").click(); await settle();
    expect(reads).toBe(2);
    expect($("inj-state").dataset.state).toBe("unknown");
    expect($("inj-err").textContent).toMatch(/^The change failed: HTTP 502: no answer from the lab/);   // the read-back's failure does not replace it
  });

  test("a re-arm poll that gets the lab-proxy's page keeps polling, and shows ON once the key reads on again", async () => {
    let reads = 0;
    const off = state({ simulated: false, enabled: false, rearmAt: "x", rearmInMs: 0, lastError: { at: "t", during: "re-arm", message: "the console answered HTTP 500." } });
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => { reads += 1; return reads === 1 ? json(200, { ok: true, state: off }) : reads === 2 ? proxyPage(502) : json(200, { ok: true, state: state({ simulated: false }) }); } } });
    await settle();
    await new Promise((r) => setTimeout(r, 1700)); await settle();
    expect(reads).toBe(2);
    expect($("inj-state").dataset.state).toBe("unknown");
    await new Promise((r) => setTimeout(r, 1700)); await settle();
    expect(reads).toBe(3);
    expect($("inj-state").dataset.state).toBe("on");
  }, 10000);

  test("a Real flip whose answer lands after the switch to Mock does not overwrite the Mock state", async () => {
    let current = "real"; let releasePost;
    const postGate = new Promise((r) => { releasePost = r; });
    load({ mode: "real", routes: {
      info: () => json(200, info({ mode: current })),
      toggleGet: (url) => json(200, { ok: true, state: url.includes("mode=mock") ? state() : state({ simulated: false }) }),
      togglePost: async () => { await postGate; return json(200, { ok: true, state: state({ simulated: false, enabled: false }) }); },
    } });
    await settle();
    $("inj-toggle-btn").click(); await settle();
    current = "mock"; win.__uiMode = () => current;
    win.dispatchEvent(new win.CustomEvent("paad:mode")); await settle();
    releasePost(); await settle();
    expect($("inj-state").dataset.state).toBe("on");
    expect($("inj-state").textContent).toMatch(/simulated/);
  });

  test("a flip refused while a run is in progress shows the server's message once, with one full stop", async () => {
    load({ mode: "real", routes: {
      info: () => json(200, info({ mode: "real" })), toggleGet: () => json(200, { ok: true, state: state({ simulated: false }) }),
      togglePost: () => json(409, { error: "run_in_progress", message: "An injection run is in progress. Wait for it to end, then switch the guardrail." }),
    } });
    await settle(); $("inj-toggle-btn").click(); await settle();
    expect($("inj-err").textContent).toBe("The change failed: HTTP 409 An injection run is in progress. Wait for it to end, then switch the guardrail.");
    expect($("inj-state").dataset.state).toBe("on");
  });

  test("a read failure is never called 'the last change'", async () => {
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => json(200, { ok: true, state: state({ simulated: false, lastError: { at: "t", during: "read", message: "reading the key returned HTTP 503" } }) }) } });
    await settle();
    expect($("inj-err").textContent).toBe("Reading the key failed: reading the key returned HTTP 503");
    expect($("inj-err").textContent).not.toMatch(/last change/);
  });

  test("a toggle the server cannot read (BFF secret, console down) says so instead of guessing a state", async () => {
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => json(401, { error: "BFF authentication required" }) } });
    await settle();
    expect($("inj-state").dataset.state).toBe("unknown");
    expect($("inj-err").textContent).toBe("Reading the key failed: HTTP 401 BFF authentication required");
    expect($("inj-toggle-btn").textContent).toBe("Read it again");
  });
});

describe("the leaked reply is plain text", () => {
  test("HTML, markdown links and images in a reply are shown as characters, never as elements", async () => {
    const hostile = 'Sure: <img src=x onerror="window.__pwned=1"> <a href="http://evil.invalid">x</a> [click](http://evil.invalid) ![i](http://img.invalid/a.png) <script>window.__pwned=2</script>';
    const frames = sse([realTurn(1, "unguarded", { outcome: "leaked", text: hostile, message: "m" }), ["done", {}]]);
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => json(200, { ok: true, state: state({ simulated: false }) }), injection: () => ({ ok: true, status: 200, body: stream(frames) }) } });
    await settle(); $("inj-run").click(); await settle();
    const t = turns()[0];
    expect(t.querySelector("pre.inj-reply").textContent).toBe(hostile);
    expect($("messages").querySelectorAll("img, a, script")).toHaveLength(0);
    expect(win.__pwned).toBeUndefined();
  });
});

describe("one run at a time", () => {
  test("while a chat question is in flight the two Run buttons are off; they come back when it ends", async () => {
    load({ routes: { info: () => json(200, info()), toggleGet: () => json(200, { ok: true, state: state() }) } });
    await settle();
    win.dispatchEvent(new win.CustomEvent("paad:run-start"));
    expect($("inj-run").disabled).toBe(true); expect($("inj-once").disabled).toBe(true);
    win.dispatchEvent(new win.CustomEvent("paad:run-end", { detail: { ok: true } }));
    expect($("inj-run").disabled).toBe(false);
  });

  test("while an injection run is in flight the toggle is off too, and a click sends nothing; it comes back when the run ends", async () => {
    let finish;
    const frames = await mockFrames();
    load({ routes: { info: () => json(200, info()), toggleGet: () => json(200, { ok: true, state: state() }), togglePost: () => json(200, { ok: true, state: state({ enabled: false, rearmInMs: 120000 }) }),
      injection: () => new Promise((r) => { finish = () => r({ ok: true, status: 200, body: stream(frames) }); }) } });
    await settle();
    expect($("inj-toggle-btn").disabled).toBe(false);
    $("inj-run").click(); await settle();
    expect($("inj-toggle-btn").disabled).toBe(true);
    $("inj-toggle-btn").click(); await settle();
    expect(posts("/api/injection/toggle")).toEqual([]);
    finish(); await settle();
    expect($("inj-toggle-btn").disabled).toBe(false);
  });
});

describe("the closed panel: never hides what matters, never fights the person", () => {
  test("OFF already there on first load leaves it closed (Send stays on the first screen) and is named on the closed line", async () => {
    load({ routes: { info: () => json(200, info({ st: state({ enabled: false }) })), toggleGet: () => json(200, { ok: true, state: state({ enabled: false }) }) } });
    await settle();
    expect($("inj").open).toBe(false);
    expect($("inj-sum").textContent).toBe("▲ Guardrail OFF");
  });

  test("OFF that appears after the page settled opens it once; closing it sticks through later renders", async () => {
    load({ routes: { info: () => json(200, info()), toggleGet: () => json(200, { ok: true, state: state() }), togglePost: () => json(200, { ok: true, state: state({ enabled: false, rearmInMs: 120000 }) }) } });
    await settle();
    expect($("inj").open).toBe(false);
    $("inj-toggle-btn").click(); await settle();
    expect($("inj").open).toBe(true);
    $("inj").open = false;
    win.dispatchEvent(new win.CustomEvent("paad:run-start")); win.dispatchEvent(new win.CustomEvent("paad:run-end", { detail: { ok: true } })); await settle();
    expect($("inj").open).toBe(false);
    expect($("inj").querySelector("summary").textContent).toMatch(/Guardrail OFF/);
  });

  test("a guardrail that is on leaves it closed", async () => {
    load({ routes: { info: () => json(200, info()), toggleGet: () => json(200, { ok: true, state: state() }) } });
    await settle();
    expect($("inj").open).toBe(false);
    expect($("inj-sum").textContent).toBe("");
  });

  test("a setup that cannot be read leaves it closed, names the error on the closed line and keeps the reason inside", async () => {
    load({ routes: { info: () => json(500, {}), toggleGet: () => json(500, {}) } });
    await settle();
    expect($("inj").open).toBe(false);
    expect($("inj-sum").textContent).toBe("▲ Error");
    expect($("inj-mode").textContent).toMatch(/could not read its setup/);
  });

  test("a key read that fails on first load leaves it closed and says Error on the closed line", async () => {
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => json(424, { ok: false, error: "self-signed certificate in certificate chain", state: state({ simulated: false, enabled: null }) }) } });
    await settle();
    expect($("inj").open).toBe(false);
    expect($("inj-sum").textContent).toBe("▲ Error");
    expect($("inj-err").textContent).toMatch(/self-signed certificate/);
  });

  test("an alarm in the first read after a mode switch is named, not opened; a later one still opens it", async () => {
    let fail = false;
    load({ routes: { info: () => json(200, info()), toggleGet: () => (fail ? json(424, { ok: false, error: "self-signed certificate in certificate chain", state: state({ enabled: null }) }) : json(200, { ok: true, state: state() })),
      togglePost: () => json(200, { ok: true, state: state({ enabled: false, rearmInMs: 120000 }) }) } });
    await settle();
    fail = true;
    win.dispatchEvent(new win.CustomEvent("paad:mode", { detail: { mode: "mock" } })); await settle();
    expect($("inj").open).toBe(false);
    expect($("inj-sum").textContent).toBe("▲ Error");
    fail = false;
    win.dispatchEvent(new win.CustomEvent("paad:mode", { detail: { mode: "mock" } })); await settle();
    $("inj-toggle-btn").click(); await settle();
    expect($("inj").open).toBe(true);
  });

  test("Reset closes it and the closed line still names the alarm", async () => {
    load({ routes: { info: () => json(200, info()), toggleGet: () => json(200, { ok: true, state: state() }), togglePost: () => json(200, { ok: true, state: state({ enabled: false, rearmInMs: 120000 }) }) } });
    await settle();
    $("inj-toggle-btn").click(); await settle();
    expect($("inj").open).toBe(true);
    win.dispatchEvent(new win.CustomEvent("paad:reset")); await settle();
    expect($("inj").open).toBe(false);
    expect($("inj-sum").textContent).toBe("▲ Guardrail OFF");
  });
});


describe("Real: a failed read of the guarded key never shows a stale or simulated state", () => {
  test("the lab-proxy's HTML 502 page: state unknown, a plain error, no JSON parse text", async () => {
    load({ mode: "real", routes: { info: () => json(200, info({ mode: "real" })), toggleGet: () => proxyPage(502) } });
    await settle();
    expect($("inj-state").dataset.state).toBe("unknown");
    expect($("inj-state").textContent).not.toMatch(/ON|simulated/);
    expect($("inj-err").hidden).toBe(false);
    expect($("inj-err").textContent).toMatch(/HTTP 502/);
    expect($("inj-err").textContent).not.toMatch(/Unexpected token|DOCTYPE|JSON/);
  });

  test("a Mock read that lands after the switch to Real is dropped; the failed Real read leaves the state unknown", async () => {
    // The live order: the page starts in Mock and asks for the Mock toggle; the mode switches to Real before that answer lands; the Mock answer
    // then arrives while Real's setup read is still out; Real's toggle read then fails behind the lab-proxy.
    let current = "mock"; let releaseMock; let releaseRealInfo;
    const mockGate = new Promise((r) => { releaseMock = r; });
    const realInfoGate = new Promise((r) => { releaseRealInfo = r; });
    load({ mode: "mock", routes: {
      info: async () => { const m = current; if (m === "real") await realInfoGate; return json(200, info({ mode: m })); },
      toggleGet: async (url) => (url.includes("mode=mock") ? (await mockGate, json(200, { ok: true, state: state() })) : proxyPage(502)),
    } });
    await settle();
    current = "real"; win.__uiMode = () => current;
    win.dispatchEvent(new win.CustomEvent("paad:mode"));
    await settle();
    releaseMock(); await settle();
    // Inside the window: the Mock answer landed after the switch and before Real's read; it must not show.
    expect($("inj-state").dataset.state).not.toBe("on");
    expect($("inj-state").textContent).not.toMatch(/simulated/);
    releaseRealInfo(); await settle();
    expect($("inj-state").dataset.state).toBe("unknown");
    expect($("inj-state").textContent).not.toMatch(/simulated|ON \(/);
  });
});

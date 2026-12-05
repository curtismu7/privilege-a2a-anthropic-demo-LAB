// The A2A with remote agents tab is a chat (final UI standard §1 criterion 21; spec docs/specs/2026-12-05-chat-agent-driver.md): the concierge greets the
// visitor before the first turn and again after Reset, and the prompts are in view (Try one chips and the All prompts cards), each sending at once through
// the page's one send path, submit(). The page's own markup and chat script are taken from renderPage() as served and run in a real DOM.
// Node environment with a JSDOM of our own: ui.ts reads its vendored files with readFileSync(new URL(..., import.meta.url)), which jsdom's URL breaks.
// @vitest-environment node
import { afterEach, describe, expect, test, vi } from "vitest";
import { JSDOM } from "jsdom";
import { INJECTION_HELP_TEXT, renderPage } from "../../src/main-agent/ui.ts";
import { AWS_INTRO } from "../../src/main-agent/awsTab.ts";

const page = renderPage();
const MAIN = page.slice(page.indexOf('<main id="panel-review"'), page.indexOf("</main>") + "</main>".length);
const CHAT_SCRIPT = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes("const messages=document.getElementById('messages')"));
let win; let document;
const $ = (id) => document.getElementById(id);
const flush = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let k = 0; k < 20; k += 1) await flush(); }

/** fetch: /status answers JSON; /chat and /aws-agent answer a one-token SSE stream, held open until release() when hold is set. */
function stubFetch({ hold = false } = {}) {
  let release;
  const gate = hold ? new Promise((r) => { release = r; }) : Promise.resolve();
  const fn = vi.fn(async (url, init) => {
    if (url === "/status") return { ok: true, json: async () => ({ viaGateway: false, mode: "offline", mainModel: "m", bearerOnA2A: false }) };
    const frames = ["event: token\ndata: {\"text\":\"an answer\"}\n\n", "event: done\ndata: {\"sessionId\":\"s1\"}\n\n"];
    const enc = new TextEncoder();
    let i = 0;
    return { ok: true, status: 200, body: { getReader: () => ({ read: async () => {
      if (i === 1) await Promise.race([gate, new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))))]);
      return i < frames.length ? { done: false, value: enc.encode(frames[i++]) } : { done: true };
    } }) } };
  });
  pendingFetch = fn;
  return { fn, release: () => release && release(), sent: () => fn.mock.calls.filter(([u]) => u !== "/status").map(([u, init]) => [u, JSON.parse(init.body).message]) };
}

let pendingFetch = null;
function load() {
  const dom = new JSDOM(`<!doctype html><body><div class="status-strip"><span class="banner"></span><span id="mode"></span><span id="model"></span><span id="worker"></span></div>${MAIN}<details id="run-obs-drawer"></details></body>`, { runScripts: "outside-only", url: "http://localhost/" });
  win = dom.window; document = win.document;
  win.fetch = pendingFetch; win.TextDecoder = TextDecoder; win.jsonPaneIfJson = () => {};
  win.eval(CHAT_SCRIPT);
}
const reset = () => win.dispatchEvent(new win.Event("paad:reset"));

const greeting = () => $("messages").querySelector(".message.agent.greeting");
const chips = () => [...$("try-one").querySelectorAll("button")];
const cards = () => [...$("prompts").querySelectorAll("button")];

afterEach(() => { if (win) { reset(); win.close(); } win = undefined; document = undefined; pendingFetch = null; });

describe("the concierge greets the visitor", () => {
  test("before the first turn the chat holds one greeting from the access-review concierge, and it is not a turn", async () => {
    const f = stubFetch(); load(); await settle();
    const g = greeting();
    expect(g).not.toBeNull();
    expect($("messages").children).toHaveLength(1);
    const text = g.textContent;
    expect(text).toMatch(/access-review concierge/);
    expect(text).toMatch(/AirGuard Airlines/);
    expect(text).toMatch(/fictional/);
    expect(text).toMatch(/analyst agent/);
    expect(text).toMatch(/A2A/);
    expect(text).toMatch(/Privilege/);
    expect($("messages").querySelector(".turn-label")).toBeNull();
    expect(f.sent()).toEqual([]);
  });

  test("Reset (the paad:reset event) clears a finished run and brings the greeting back, alone", async () => {
    stubFetch(); load(); await settle();
    chips()[0].click(); await settle();
    expect($("messages").querySelector(".turn-label")).not.toBeNull();
    reset();
    expect($("messages").children).toHaveLength(1);
    expect(greeting()).not.toBeNull();
    expect($("trace").children).toHaveLength(0);
  });

  test("Reset in the middle of a run aborts it, brings the greeting back and unlocks the prompts", async () => {
    stubFetch({ hold: true }); load(); await settle();
    cards()[0].click(); await settle();
    expect(chips().every((b) => b.disabled)).toBe(true);
    reset(); await settle();
    expect($("messages").children).toHaveLength(1);
    expect(greeting()).not.toBeNull();
    expect([...chips(), ...cards()].every((b) => !b.disabled)).toBe(true);
  });
});

describe("the prompts are in view and send at once", () => {
  test("no toggle: the All prompts cards and the Try one chips are shown on load", () => {
    stubFetch(); load();
    expect($("prompt-toggle")).toBeNull();
    expect($("prompts").hidden).toBe(false);
    expect($("try-one").hidden).toBe(false);
    expect(cards()).toHaveLength(5);
    expect(chips().map((b) => b.dataset.q)).toEqual(cards().slice(0, 3).map((b) => b.dataset.q));
    for (const b of chips()) expect(b.textContent).toBe(b.dataset.q);
  });

  test("a Try one chip sends its question through submit to /chat, as the visitor's turn", async () => {
    const f = stubFetch(); load();
    const q = chips()[1].dataset.q;
    chips()[1].click(); await settle();
    expect(f.sent()).toEqual([["/chat", q]]);
    expect($("messages").querySelector(".message.user").textContent).toBe(q);
    expect($("prompts").hidden).toBe(false);
  });

  test("an All prompts card sends its question (never the Proves text) to /chat; the AWS card sends to /aws-agent", async () => {
    const f = stubFetch(); load();
    cards()[2].click(); await settle();
    cards()[3].click(); await settle();
    expect(f.sent()).toEqual([["/chat", cards()[2].dataset.q], ["/aws-agent", AWS_INTRO.q]]);
  });

  test("the How-to card shows the help as an agent message and sends nothing", async () => {
    const f = stubFetch(); load();
    cards()[4].click(); await settle();
    expect(f.sent()).toEqual([]);
    const last = [...$("messages").querySelectorAll(".message.agent")].pop();
    expect(last.textContent).toBe(INJECTION_HELP_TEXT);
  });

  test("while a run is in flight every chip and card is off, and a second pick sends nothing; they come back when it ends", async () => {
    const f = stubFetch({ hold: true }); load();
    chips()[0].click(); await settle();
    expect([...chips(), ...cards(), $("send")].every((b) => b.disabled)).toBe(true);
    chips()[1].click(); cards()[3].click(); await settle();
    expect(f.sent()).toHaveLength(1);
    f.release(); await settle();
    expect([...chips(), ...cards(), $("send")].every((b) => !b.disabled)).toBe(true);
  });

  test("typed text goes through the same submit path", async () => {
    const f = stubFetch(); load();
    $("input").value = "  who can see the crew roster?  ";
    $("form").dispatchEvent(new win.Event("submit", { cancelable: true })); await settle();
    expect(f.sent()).toEqual([["/chat", "who can see the crew roster?"]]);
  });
});

// The shell bar island: the shared TopMenu wired to the lab's server (rule 19 mode switch, theme, text size, shelf, Reset).
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Shell, { FONT_KEY, REAL_HINT, SETUP_URL, THEME_KEY } from "./Shell.jsx";
import { JSDOM } from "jsdom";

// Node can expose a half-working global localStorage that shadows jsdom's; a plain in-memory one keeps the tests honest.
const store = new Map();
const memoryStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear() };

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

/** A fake server: info = what GET /api/info says; modeAnswer(body) = what POST /api/mode answers. */
function serve({ info = { source: "mock", realAvailable: true }, shelf = { shelfUrl: null }, modeAnswer = (b) => json(200, { ok: true, mode: b.source }) } = {}) {
  const calls = [];
  globalThis.fetch = vi.fn(async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined });
    if (url === "/api/info") return json(200, info);
    if (url === "/api/shelf") return json(200, shelf);
    if (url === "/api/mode") return modeAnswer(JSON.parse(init.body));
    return json(404, {});
  });
  return calls;
}

const modeEvents = [];
const onMode = (e) => modeEvents.push(e.detail.mode);

beforeEach(() => {
  store.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  Object.defineProperty(window, "localStorage", { configurable: true, value: memoryStorage });
  delete document.documentElement.dataset.theme;
  document.documentElement.style.removeProperty("--fs");
  modeEvents.length = 0;
  window.addEventListener("paad:mode", onMode);
});
afterEach(() => { cleanup(); window.sessionStorage.clear(); window.removeEventListener("paad:mode", onMode); });

describe("mode, mode modal and shared View controls", () => {
  it("shows the server's current mode and tells the page script", async () => {
    serve({ info: { source: "real", mode: "real", realAvailable: true } });
    render(<Shell />);
    await waitFor(() => expect(screen.getByTestId("mode-real").getAttribute("aria-pressed")).toBe("true"));
    expect(modeEvents).toEqual(["real"]);
    expect(screen.getByTestId("mode-seg")).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId("setup-link")).toBeNull());
  });

  it("does not misreport Real as unavailable when the initial mode read fails", async () => {
    globalThis.fetch = vi.fn(async (url) => {
      if (url === "/api/info") throw new Error("temporary read failure");
      return json(404, {});
    });
    render(<Shell />);
    await screen.findByTestId("shell-bar");
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith("/api/info", expect.anything()));
    expect(screen.getByTestId("mode-real").getAttribute("aria-disabled")).not.toBe("true");
    expect(screen.getByTestId("mode-real").title).not.toBe(REAL_HINT);
    expect(modeEvents).toEqual([]);
  });

  it("switches both ways through POST /api/mode with exactly {source}", async () => {
    const calls = serve({ info: { source: "real", realAvailable: true } });
    render(<Shell />);
    await screen.findByTestId("mode-modal");
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await waitFor(() => expect(screen.getByTestId("mode-real").getAttribute("aria-pressed")).toBe("true"));
    fireEvent.click(screen.getByTestId("mode-mock"));
    await screen.findByTestId("mode-modal");
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await waitFor(() => expect(screen.getByTestId("mode-mock").getAttribute("aria-pressed")).toBe("true"));
    fireEvent.click(screen.getByTestId("mode-real"));
    await waitFor(() => expect(screen.getByTestId("mode-real").getAttribute("aria-pressed")).toBe("true"));
    expect(calls.filter((c) => c.url === "/api/mode")).toEqual([
      { url: "/api/mode", method: "POST", body: { source: "mock" } },
      { url: "/api/mode", method: "POST", body: { source: "real" } },
    ]);
    expect(modeEvents).toEqual(["real", "mock", "real"]);
  });

  it("the persistent header mode switches through the same server flow with the phone menu open", async () => {
    const calls = serve();
    render(<Shell />);
    await waitFor(() => expect(modeEvents).toEqual(["mock"]));
    await screen.findByTestId("mode-modal");
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    fireEvent.click(screen.getByTestId("menu-button"));
    expect(screen.getByTestId("sheet-mode-real")).toBeTruthy();
    fireEvent.click(screen.getByTestId("sheet-mode-real"));
    await waitFor(() => expect(modeEvents).toEqual(["mock", "real"]));
    expect(screen.getByTestId("mode-real").getAttribute("aria-pressed")).toBe("true");
    expect(calls.filter((c) => c.url === "/api/mode")).toEqual([{ url: "/api/mode", method: "POST", body: { source: "real" } }]);
  });

  it("locks Real while it is unavailable, keeps the setup guide in its hint and mode pop-up, and closes with Escape", async () => {
    serve({ info: { source: "mock", realAvailable: false } });
    render(<Shell />);
    const real = screen.getByTestId("mode-real");
    await waitFor(() => expect(real.getAttribute("aria-disabled")).toBe("true"));
    expect(real.title).toBe(REAL_HINT);
    expect(real.querySelector("a")).toBeNull();
    const lockedHint = real.title;
    expect(lockedHint).toContain("How to set up Real: /setup/");
    expect(screen.queryByTestId("setup-link")).toBeNull();
    expect(screen.queryByTestId("sheet-setup-link")).toBeNull();
    const dialog = await screen.findByTestId("mode-modal");
    expect(dialog.textContent).toContain("nothing leaves this machine");
    expect(lockedHint).toContain("/setup/");
    const setup = within(dialog).getByTestId("setup-guide-link");
    expect(setup.getAttribute("href")).toBe(SETUP_URL);
    expect(setup.textContent).toContain("How to set up Real");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("mode-modal")).toBeNull();
    expect(screen.queryByTestId("setup-link")).toBeNull();
    expect(screen.queryByTestId("sheet-setup-link")).toBeNull();
    expect(screen.queryByTestId("setup-guide-link")).toBeNull();
  });

  it("cycles keyboard focus through the mode setup link and Got it without reaching background controls", async () => {
    serve(); render(<Shell />);
    await screen.findByTestId("mode-modal");
    const setup = screen.getByTestId("setup-guide-link");
    const ok = screen.getByTestId("mode-modal-ok");
    expect(document.activeElement).toBe(ok);
    expect(fireEvent.keyDown(ok, { key: "Tab", shiftKey: true })).toBe(true);
    setup.focus(); // jsdom has no native forward-Tab movement; Chromium covers it below.
    expect(document.activeElement).toBe(setup);
    expect(fireEvent.keyDown(setup, { key: "Tab", shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(ok);
    expect(fireEvent.keyDown(ok, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(setup);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("mode-modal")).toBeNull();
    expect(document.activeElement).not.toBe(setup);
  });

  it("keeps a return link announced before hydration, and renders no link without one", async () => {
    serve();
    const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../src/main-agent/ui.ts"), "utf8");
    const target = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../src/vendor/return-link/returnTargets.js"), "utf8").replace(/^export /gm, "");
    const script = source.match(/const RETURN_LINK_SCRIPT = `([\s\S]*?)`;\n\nconst SHARED_UI_CSS/)?.[1]
      .replace("${RETURN_LINK_SOURCE}", target).replace("${RETURN_LINK_APP}", "privilege-a2a-anthropic-demo");
    expect(script).toBeTruthy();
    const holder = new JSDOM('<div id="shell-bar-root"></div>', { url: 'http://127.0.0.1:7891/privilege-a2a/?from=customer-agent&uc=UC47', runScripts: 'outside-only' });
    holder.window.eval(script);
    const retained = new holder.window.CustomEvent("paad:return-link-read");
    holder.window.dispatchEvent(retained);
    expect(retained.returnTo.label).toBe("Customer Agent LAB");
    const hold = (event) => { event.returnTo = retained.returnTo; };
    window.addEventListener("paad:return-link-read", hold);
    try {
      render(<Shell />);
      expect((await screen.findByTestId("return-link")).getAttribute("href")).toBe(retained.returnTo.href);
    } finally { window.removeEventListener("paad:return-link-read", hold); holder.window.close(); }
    cleanup();
    render(<Shell />);
    await screen.findByTestId("shell-bar");
    expect(screen.queryByTestId("return-link")).toBeNull();
  });

  it("keeps the old mode on 409 or a dead server and shows why", async () => {
    serve({ info: { source: "mock", realAvailable: true }, modeAnswer: () => json(409, { error: "real_not_available", message: "Real needs a model provider. Mock works offline." }) });
    render(<Shell />);
    await waitFor(() => expect(modeEvents).toEqual(["mock"]));
    fireEvent.click(screen.getByTestId("mode-real"));
    const note = await screen.findByTestId("mode-note");
    expect(note.textContent).toBe("Real needs a model provider. Mock works offline. How to set up Real.");
    expect(within(note).getByTestId("setup-guide-link").getAttribute("href")).toBe(SETUP_URL);
    expect(screen.getByTestId("mode-mock").getAttribute("aria-pressed")).toBe("true");
    expect(modeEvents).toEqual(["mock"]);
    await waitFor(() => expect(screen.getByTestId("mode-real").getAttribute("aria-disabled")).toBe("true"));
    cleanup();
    serve({ modeAnswer: () => json(409, {}) }); render(<Shell />);
    await waitFor(() => expect(modeEvents).toEqual(["mock"]));
    fireEvent.click(screen.getByTestId("mode-real"));
    const fallbackNote = await screen.findByTestId("mode-note");
    expect(fallbackNote.textContent).toBe(`${REAL_HINT} How to set up Real.`);
    const guide = within(fallbackNote).getByTestId("setup-guide-link");
    expect(guide.getAttribute("href")).toBe(SETUP_URL);
    expect(guide.textContent).toBe("How to set up Real");
    cleanup();
    serve({ info: { source: "real", realAvailable: true }, modeAnswer: () => json(502, "<html>Bad gateway</html>") });
    render(<Shell />);
    await waitFor(() => expect(modeEvents).toEqual(["mock", "mock", "real"]));
    fireEvent.click(screen.getByTestId("mode-mock"));
    expect((await screen.findByTestId("mode-note")).textContent).toBe("The mode was not changed (HTTP 502).");
    expect(screen.getByTestId("mode-real").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("mode-real").getAttribute("aria-disabled")).not.toBe("true");
    expect(modeEvents).toEqual(["mock", "mock", "real"]);
    cleanup();
    serve({ modeAnswer: () => { throw new Error("connection refused"); } }); render(<Shell />);
    fireEvent.click(screen.getByTestId("mode-real"));
    expect((await screen.findByTestId("mode-note")).textContent).toMatch(/Could not switch mode: connection refused/);
    expect(screen.getByTestId("mode-mock").getAttribute("aria-pressed")).toBe("true");
  });

  it("describes direct-provider Real setups without falsely saying every call uses a gateway", async () => {
    serve({ info: { source: "real", realAvailable: true } });
    render(<Shell />);
    const dialog = await screen.findByTestId("mode-modal");
    expect(dialog.textContent).not.toMatch(/owner's|every|always/i);
    expect(dialog.textContent).toMatch(/configured provider|configured AI Gateway/);
    expect(within(dialog).getByTestId("setup-guide-link").textContent).toMatch(/set up Real/i);
  });

  it("does not claim local A2A hops are gateway-routed in a direct-provider setup", async () => {
    serve({ info: { source: "real", realAvailable: true } });
    render(<Shell />);
    const dialog = await screen.findByTestId("mode-modal");
    expect(dialog.textContent).toMatch(/A2A hops use their configured routes, either local [/]a2a or through the AI Gateway/);
  });

  it("ignores an unknown hash instead of selecting Review over another visible panel", async () => {
    window.history.replaceState(null, "", "/#aws"); serve(); render(<Shell />);
    await waitFor(() => expect(screen.getByTestId("nav-aws").getAttribute("aria-current")).toBe("page"));
    window.history.replaceState(null, "", "/#not-a-panel");
    fireEvent(window, new HashChangeEvent("hashchange"));
    await waitFor(() => expect(screen.getByTestId("nav-aws").getAttribute("aria-current")).toBe("page"));
    expect(screen.getByTestId("nav-review").getAttribute("aria-current")).toBeNull();
  });

  it("owns a one-row ShellBar, four nav destinations and the only theme/text controls in the View menu", async () => {
    store.set(THEME_KEY, "dark"); store.set(FONT_KEY, "L"); serve(); render(<Shell />);
    expect(screen.getByTestId("shell-bar").className).toContain("shell-bar--std");
    for (const id of ["review", "aws", "bedrock", "about"]) expect(screen.getByTestId(`nav-${id}`)).toBeTruthy();
    fireEvent.click(screen.getByTestId("view-menu"));
    expect(screen.getByTestId("view-theme-dark").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("view-font-L").getAttribute("aria-pressed")).toBe("true");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.getPropertyValue("--fs")).toBe("18px");
    fireEvent.click(screen.getByTestId("view-theme-light"));
    fireEvent.click(screen.getByTestId("view-font-S"));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.getPropertyValue("--fs")).toBe("14px");
    expect(store.get(THEME_KEY)).toBe("light"); expect(store.get(FONT_KEY)).toBe("S");
    fireEvent.click(screen.getByTestId("view-theme-auto")); fireEvent.click(screen.getByTestId("view-font-M"));
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue("--fs")).toBe("16px");
    expect(screen.queryByTestId("theme-select")).toBeNull(); expect(screen.queryByTestId("font-select")).toBeNull();
  });

  it("falls back to Auto and M when stored values are junk", () => {
    store.set(THEME_KEY, "neon"); store.set(FONT_KEY, "XL"); serve(); render(<Shell />);
    fireEvent.click(screen.getByTestId("view-menu"));
    expect(screen.getByTestId("view-theme-auto").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("view-font-M").getAttribute("aria-pressed")).toBe("true");
  });

  it("coordinates panels with paad:navigate and paad:tab without using old tab ids", async () => {
    serve(); render(<Shell />);
    const seen = vi.fn(); window.addEventListener("paad:navigate", seen);
    fireEvent.click(screen.getByTestId("nav-about"));
    await waitFor(() => expect(screen.getByTestId("nav-about").getAttribute("aria-current")).toBe("page"));
    expect(seen.mock.calls[0][0].detail).toEqual({ tab: "about" });
    window.removeEventListener("paad:navigate", seen);
    const back = new Event("paad:tab"); back.detail = { tab: "review" }; window.dispatchEvent(back);
    await waitFor(() => expect(screen.getByTestId("nav-review").getAttribute("aria-current")).toBe("page"));
  });
});

describe("shelf, Reset and the controls this lab does not have", () => {
  it("renders the Shelf link only when /api/shelf has a URL", async () => {
    serve({ shelf: { shelfUrl: "https://shelf.example:8443" } });
    render(<Shell />);
    const link = await screen.findByTestId("shelf-link");
    expect(link.getAttribute("href")).toBe("https://shelf.example:8443");
    cleanup();
    serve({ shelf: { shelfUrl: null } });
    render(<Shell />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith("/api/shelf", expect.anything()));
    expect(screen.queryByTestId("shelf-link")).toBeNull();
  });

  it("Reset sends paad:reset to the page script", () => {
    serve();
    const seen = vi.fn();
    window.addEventListener("paad:reset", seen);
    render(<Shell />);
    fireEvent.click(screen.getByTestId("reset"));
    window.removeEventListener("paad:reset", seen);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("has no Version, Present, Talk track, Vertical or Sign in control; Help opens About", async () => {
    serve();
    render(<Shell />);
    for (const id of ["version", "presenter", "talk-track-toggle", "vertical-select", "sign-in"]) expect(screen.queryByTestId(id)).toBeNull();
    fireEvent.click(screen.getByTestId("help-menu"));
    fireEvent.click(screen.getByTestId("help-link"));
    await waitFor(() => expect(screen.getByTestId("nav-about").getAttribute("aria-current")).toBe("page"));
  });
});

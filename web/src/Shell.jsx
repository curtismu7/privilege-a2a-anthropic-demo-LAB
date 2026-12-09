import React, { lazy, Suspense, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import ShellBar from "./top-menu/ShellBar.jsx";
import { applyFontSize } from "./top-menu/TopMenu.jsx";
import { storyKey, useStoryView } from "./story/StoryToggle.jsx";
import ModeModal from "./mode-modal/ModeModal.jsx";
import { getSnapshot, setStory, subscribe } from "./consoleBridge.js";

const StoryRoot = lazy(() => import("./StoryRoot.jsx"));
export const STORY_PREFIX = "a2a";

export class StoryBoundary extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="story-bar" role="alert" data-testid="story-error"><span className="story-msg">Story could not load. Reload the page and try again.</span><button type="button" onClick={this.props.onExit}>Exit</button></div>;
  }
}

export const THEME_KEY = "paad.theme";
export const FONT_KEY = "pa2a.font";
export const SETUP_URL = "/setup/";
export const REAL_HINT = "Real needs a model provider: set ANTHROPIC_API_KEY (or a Groq/llama.cpp config) and restart. Mock works offline. How to set up Real: /setup/.";
export const MODE_LINES = {
  mock: "Simulated on this machine: the agents, A2A handoff, MCP hop, AWS and Bedrock calls. No model call and nothing leaves this machine.",
  real: "REAL: model calls use the configured provider. Routed calls use your configured AI Gateway; direct-provider configurations do not. A2A hops use their configured routes, either local /a2a or through the AI Gateway. Injection uses the configured AI Gateway route and injection keys.",
};
const withSetupGuide = (line) => <>{line} <a href={SETUP_URL} data-testid="setup-guide-link">How to set up Real</a>.</>;
const MODAL_LINES = { mock: withSetupGuide(MODE_LINES.mock), real: withSetupGuide(MODE_LINES.real) };
const FONT_STEPS = ["S", "M", "L"];
const THEMES = ["auto", "light", "dark"];
const NAV = [
  { id: "review", label: "A2A with remote agents" },
  { id: "aws", label: "Custodian to AWS agent" },
  { id: "bedrock", label: "Gateway to Bedrock (IAM)" },
  { id: "about", label: "About this demo" },
];
const readStore = (key) => { try { return window.localStorage.getItem(key); } catch { return null; } };
const writeStore = (key, value) => { try { window.localStorage.setItem(key, value); } catch { /* storage is optional */ } };
const announceMode = (mode) => window.dispatchEvent(new CustomEvent("paad:mode", { detail: { mode } }));
// The classic return-link script runs before this module hydrates. Keep its
// announced target for the first render instead of losing a one-shot event.
const initialReturn = () => {
  const pending = new window.CustomEvent("paad:return-link-read");
  window.dispatchEvent(pending);
  return pending.returnTo || null;
};
const applyTheme = (theme) => {
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
};

export default function Shell() {
  const [mode, setMode] = useState("mock");
  const [realAvailable, setRealAvailable] = useState(null);
  const [shelfUrl, setShelfUrl] = useState(null);
  const [theme, setTheme] = useState(() => (THEMES.includes(readStore(THEME_KEY)) ? readStore(THEME_KEY) : "auto"));
  const [fontStep, setFontStep] = useState(() => (FONT_STEPS.includes(readStore(FONT_KEY)) ? readStore(FONT_KEY) : "M"));
  const [modeNote, setModeNote] = useState(null);
  const [modeKnown, setModeKnown] = useState(false);
  const [currentTab, setCurrentTab] = useState(() => ["aws", "bedrock", "about"].includes(window.location.hash.slice(1)) ? window.location.hash.slice(1) : "review");
  const [returnTo, setReturnTo] = useState(initialReturn);
  const storyView = useStoryView(STORY_PREFIX);
  const storyOn = storyView[0] === "story";
  // The page of the visible tab reports Console or Show details, and its kit-only header controls (externalHeader). The About tab has neither.
  const kit = useSyncExternalStore(subscribe, getSnapshot).tabs[currentTab];
  const inConsole = kit?.view === "console";

  useEffect(() => {
    let live = true;
    fetch("/api/info", { headers: { Accept: "application/json" } }).then((r) => r.json()).then((info) => {
      if (!live) return;
      const current = (info.source || info.mode) === "real" ? "real" : "mock";
      setMode(current); setRealAvailable(info.realAvailable !== false); announceMode(current); setModeKnown(true);
    }).catch(() => { if (live) setModeKnown(true); /* An unknown read cannot prove that Real is unavailable or announce a false Mock mode. */ });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let live = true;
    fetch("/api/shelf", { credentials: "omit", headers: { Accept: "application/json" } }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (live && d?.shelfUrl) setShelfUrl(d.shelfUrl); }).catch(() => {});
    const tab = (e) => { if (["review", "aws", "bedrock", "about"].includes(e.detail?.tab)) setCurrentTab(e.detail.tab); };
    const hash = () => { const tab = window.location.hash.slice(1); if (["aws", "bedrock", "about"].includes(tab)) setCurrentTab(tab); };
    const returned = (e) => setReturnTo(e.detail || null);
    window.addEventListener("paad:tab", tab); window.addEventListener("hashchange", hash); window.addEventListener("paad:return-link", returned);
    return () => { live = false; window.removeEventListener("paad:tab", tab); window.removeEventListener("hashchange", hash); window.removeEventListener("paad:return-link", returned); };
  }, []);
  useEffect(() => { applyTheme(theme); }, [theme]);
  useEffect(() => { applyFontSize(fontStep); }, [fontStep]);

  const changeMode = useCallback(async (next) => {
    try {
      const res = await fetch("/api/mode", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: next }) });
      const body = await res.json().catch(() => ({}));
      if (res.ok) { const current = body.mode === "real" ? "real" : "mock"; setModeNote(null); setMode(current); announceMode(current); return; }
      if (res.status === 409) setRealAvailable(false);
      const message = body.message || body.error || (res.status === 409 ? REAL_HINT : `The mode was not changed (HTTP ${res.status}).`);
      setModeNote({ message, setup: res.status === 409 });
      window.dispatchEvent(new CustomEvent("paad:mode-error", { detail: { message, setupUrl: res.status === 409 ? SETUP_URL : undefined } }));
    } catch (error) {
      const message = `Could not switch mode: ${error.message}`;
      setModeNote({ message, setup: false });
      window.dispatchEvent(new CustomEvent("paad:mode-error", { detail: { message } }));
    }
  }, []);
  const selectTab = useCallback((tab) => {
    setCurrentTab(tab);
    window.dispatchEvent(new CustomEvent("paad:navigate", { detail: { tab } }));
  }, []);
  useEffect(() => { setStory(storyOn); }, [storyOn]);
  const leaveStory = useCallback(() => {
    writeStore(storyKey(STORY_PREFIX), "demo");
    try { const u = new URL(window.location.href); if (u.searchParams.has("story")) { u.searchParams.delete("story"); window.history.replaceState(null, "", u); } } catch { /* no address to tidy */ }
    storyView[1]("demo");
  }, [storyView[1]]);

  // Story points at the Show details page. Moving to the Console ends it, as the Console has no Demo | Story switch.
  useEffect(() => { if (storyOn && inConsole) leaveStory(); }, [storyOn, inConsole, leaveStory]);

  return <>
    <ShellBar
      brand={{ mark: "A2A", name: "Privilege A2A", href: "#review" }}
      nav={{ items: NAV, current: currentTab, onSelect: selectTab }}
      mode={{ value: mode, onChange: changeMode, realAvailable, realHint: REAL_HINT, realHintAlways: realAvailable === false }}
      demoStory={inConsole ? undefined : { value: storyView[0], onChange: storyView[1] }}
      extra={kit?.extra}
      onReset={() => window.dispatchEvent(new CustomEvent("paad:reset"))}
      help={{ onClick: () => selectTab("about") }}
      theme={{ value: theme, onChange: (next) => { setTheme(next); writeStore(THEME_KEY, next); } }}
      fontSize={{ value: fontStep, onChange: (next) => { setFontStep(next); writeStore(FONT_KEY, next); } }}
      shelfUrl={shelfUrl || undefined}
      returnTo={returnTo || undefined}
    />
    {modeNote && <span className="shell-note" data-testid="mode-note" role="alert">{modeNote.setup ? withSetupGuide(modeNote.message) : modeNote.message}</span>}
    <ModeModal mode={modeKnown ? mode : null} storageKey="a2a-anthropic-mode" lines={MODAL_LINES} suppress={storyOn} />
    {storyOn ? <StoryBoundary onExit={leaveStory}><Suspense fallback={null}><StoryRoot mode={mode} ready={modeKnown} onExit={leaveStory} prefix={STORY_PREFIX} /></Suspense></StoryBoundary> : null}
  </>;
}

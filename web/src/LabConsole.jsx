import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import ConsoleViews, { nextConsoleStep } from "./agent-run/ConsoleViews.jsx";
import { consoleViewKey } from "./agent-run/ConsoleViews.jsx";
import { forgetTab, getSnapshot, publishView, subscribe } from "./consoleBridge.js";
import { AgentKeyNote } from "./TokenEvidence.jsx";
import "./labTokenComposition.css";

export { nextConsoleStep };
// The Step control on the composer: it only reveals one more entry of the run the lab already recorded.
export const stepOf = (hops, live) => ({
  disabled: !nextConsoleStep({ hops, live }),
  onStep: () => live.stepForward?.(),
  title: "Reveal one entry from the current run; sends nothing",
});

// One ConsoleViews per tab. The lab's persistent ShellBar stays in Shell (externalHeader); the page keeps its own mounted agent, so a
// switch between Console and Show details never re-runs or loses the conversation. Story needs Show details: while it is on, the
// view is Details (the remount below reads that choice once, so a visitor can still move afterwards).
export default function LabConsole({ tab, labId, intro, prompts, usedPrompts, busy, shellBar, agent, run, graph, layoutProps, header, rootRef }) {
  const { story } = useSyncExternalStore(subscribe, getSnapshot);
  if (story) { try { window.sessionStorage.setItem(consoleViewKey(labId), JSON.stringify("details")); } catch { /* this page only */ } }
  const onViewChange = useCallback((view, extra) => publishView(tab, view, extra), [tab]);
  useEffect(() => () => forgetTab(tab), [tab]);
  const details = useMemo(() => (slot) => <>{header}{slot}</>, [header]);
  return <><ConsoleViews key={story ? "story" : "free"} externalHeader onViewChange={onViewChange} labId={labId} intro={intro} prompts={prompts} usedPrompts={usedPrompts} busy={busy}
    shellBar={shellBar} agent={agent} run={run} graph={graph} layoutProps={layoutProps} details={details} /><LabTokenComposition rootRef={rootRef} run={run} /></>;
}

function LabTokenComposition({ rootRef, run }) {
  const [targets, setTargets] = useState([]);
  const targetsRef = useRef([]);
  // React portals let the lab compose a line into its kit panel and token popup without editing either vendored component
  // or mounting a second token view. The kit retains every card, selection, count, popup and focus-trap behavior.
  useEffect(() => {
    let observer;
    const sync = () => {
      const app = rootRef.current;
      if (!app) return;
      // Console's reveal-open effect commits the dialog after the parent's layout effect. Observe that DOM change directly
      // rather than relying on a parent redraw (the token selection is owned entirely inside the kit).
      const panel = app.querySelector(".ca-view[data-ca-view=console] .console-tokens .console-panel-body");
      const modal = app.querySelector(".console-modal:has([data-testid=tokens-view]) .console-modal__body");
      const next = [panel, modal].filter(Boolean);
      if (next.length !== targetsRef.current.length || next.some((node, i) => node !== targetsRef.current[i])) {
        targetsRef.current = next;
        setTargets(next);
      }
    };
    if (rootRef.current) {
      observer = new MutationObserver(sync);
      observer.observe(rootRef.current, { childList: true, subtree: true });
      sync();
    }
    return () => observer?.disconnect();
  }, [rootRef]);
  if (run?.mode !== "real" || !run?.shown?.length) return null;
  return <>{targets.map((target) => createPortal(<AgentKeyNote shown={run.shown} mode={run.mode} />, target, target.className))}</>;
}

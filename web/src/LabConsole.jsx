import React, { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import ConsoleViews, { nextConsoleStep } from "./agent-run/ConsoleViews.jsx";
import { consoleViewKey } from "./agent-run/ConsoleViews.jsx";
import { forgetTab, getSnapshot, publishView, subscribe } from "./consoleBridge.js";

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
export default function LabConsole({ tab, labId, intro, prompts, usedPrompts, busy, onFill, onAsk, shellBar, agent, run, graph, layoutProps, header }) {
  const { story } = useSyncExternalStore(subscribe, getSnapshot);
  if (story) { try { window.sessionStorage.setItem(consoleViewKey(labId), JSON.stringify("details")); } catch { /* this page only */ } }
  const onViewChange = useCallback((view, extra) => publishView(tab, view, extra), [tab]);
  useEffect(() => () => forgetTab(tab), [tab]);
  const details = useMemo(() => (slot) => <>{header}{slot}</>, [header]);
  return <ConsoleViews key={story ? "story" : "free"} externalHeader onViewChange={onViewChange} labId={labId} intro={intro} prompts={prompts} usedPrompts={usedPrompts} busy={busy}
    onFill={onFill} onAsk={onAsk} shellBar={shellBar} agent={agent} run={run} graph={graph} layoutProps={layoutProps} details={details} />;
}

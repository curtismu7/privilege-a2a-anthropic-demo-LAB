import React from "react";
import { createRoot } from "react-dom/client";
import "./top-menu/top-menu.css";
import "./components/JsonPane.css";
import "./shell.css";
import "./story/story.css";
import "./chat-agent/ping-spinner.css";
import "./agent-run/agent-run.css";
import "./agent-run/consumer.css";
import "./actors.js";
import Shell from "./Shell.jsx";
import RunObs from "./RunObs.jsx";
import ReviewPage from "./ReviewPage.jsx";
import TabPage from "./TabPage.jsx";

// The classic controllers keep the chat, injection and Story contract. Only their presentation is replaced, and the old
// tab coordinator still owns the four server panels. The review-root wrapper only marks that panel while React mounts it.
const root = document.getElementById("review-root");
if (root) createRoot(root).render(<ReviewPage />);
for (const tab of ["aws", "bedrock"]) {
  const target = document.getElementById(`${tab}-root`);
  if (target) createRoot(target).render(<TabPage tab={tab} />);
}
const inj = document.getElementById("inj");
// Park the classic injection panel on the body, out of the markup React replaces; ReviewPage re-attaches it to its own slot.
if (inj) document.body.appendChild(inj);

// ShellBar draws the whole bar, including the server panels' navigation; the page owns the rendered content.
createRoot(document.getElementById("shell-bar-root")).render(<Shell />);
// Rule 27: the run-observability panel under the Run (the page script announces runs with paad:run-done).
const obsRoot = document.getElementById("run-obs-root");
if (obsRoot) createRoot(obsRoot).render(<RunObs />);

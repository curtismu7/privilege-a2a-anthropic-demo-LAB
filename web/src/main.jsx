import React from "react";
import { createRoot } from "react-dom/client";
import "./top-menu/top-menu.css";
import "./components/JsonPane.css";
import "./shell.css";
import "./story/story.css";
import "./chat-agent/ping-spinner.css";
import Shell from "./Shell.jsx";
import RunObs from "./RunObs.jsx";

// ShellBar draws the whole bar, including the server panels' navigation; the page owns the rendered content.
createRoot(document.getElementById("shell-bar-root")).render(<Shell />);
// Rule 27: the run-observability panel under the Run (the page script announces runs with paad:run-done).
const obsRoot = document.getElementById("run-obs-root");
if (obsRoot) createRoot(obsRoot).render(<RunObs />);

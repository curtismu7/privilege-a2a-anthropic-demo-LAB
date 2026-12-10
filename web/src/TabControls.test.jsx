import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import TabControls from "./TabControls.jsx";

beforeEach(() => { document.body.innerHTML = '<div id="aws-settings"><label>Route <select id="aws-mode"></select></label></div><div id="bedrock-sc-own"><button>Own role</button></div>'; });
afterEach(() => { cleanup(); document.body.innerHTML = ""; });

describe("collapsed tab settings", () => {
  it("keeps the legal control mounted, closed by default, and returns it on unmount", () => {
    const control = document.getElementById("aws-mode");
    const home = control.parentElement.parentElement;
    const { unmount } = render(<TabControls ids={["aws-settings"]} />);
    expect(screen.getByTestId("tab-settings").open).toBe(false);
    expect(screen.getByTestId("tab-controls")).toContainElement(control);
    expect(control).not.toBeVisible();
    fireEvent.click(screen.getByText("Settings"));
    expect(screen.getByTestId("tab-settings").open).toBe(true);
    expect(control).toBeVisible();
    unmount();
    expect(home).toContainElement(control);
  });
});

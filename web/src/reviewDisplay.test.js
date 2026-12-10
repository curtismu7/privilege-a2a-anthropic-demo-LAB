import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Browser checks establish the resulting geometry; these assertions prevent the typing and sizing hooks from being lost.
describe("readable chat and usable controls CSS", () => {
  const css = readFileSync(join(process.cwd(), "src/reviewPage.css"), "utf8");
  it("preserves plain-text reply whitespace without introducing HTML or Markdown rendering", () => {
    expect(css).toMatch(/\[data-testid="turn-answer-text"\][^{]*\{ white-space: pre-wrap; \}/);
    expect(css).not.toContain("marked");
  });
  it("bounds only the open Injection panel and keeps its buttons in a scroll area", () => {
    expect(css).toContain(".agentcol__panel:has(#inj[open]) { max-height: min(12rem, 25dvh); overflow-y: auto; }");
    expect(css).toContain("#inj[open] { flex: none; min-height: 0; }");
  });
  it("keeps all four teaching explanations readable on a short phone instead of removing them", () => {
    expect(css).not.toContain(".console-journey { display: none; }");
    expect(css).toContain(".review-app .console-journey {");
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Browser checks establish the resulting geometry; these assertions prevent the typing and sizing hooks from being lost.
describe("readable chat and usable controls CSS", () => {
  const css = readFileSync(join(process.cwd(), "src/reviewPage.css"), "utf8");
  it("preserves plain-text reply whitespace without introducing HTML rendering", () => {
    expect(css).toMatch(/\[data-testid="turn-answer-text"\][^{]*\{ white-space: pre-wrap; \}/);
  });
  it("bounds only the open Injection panel and keeps its buttons in a scroll area", () => {
    expect(css).toContain(".agentcol__panel:has(#inj[open]) { max-height: min(12rem, 25dvh); overflow-y: auto; }");
    expect(css).toContain("#inj[open] { flex: none; min-height: 0; }");
  });
  it("drops the repeated teaching row only on a short phone so Send starts on screen", () => {
    expect(css).toContain("@media (max-width:899px) and (max-height:850px) { .review-app .console-journey { display: none; } }");
  });
});

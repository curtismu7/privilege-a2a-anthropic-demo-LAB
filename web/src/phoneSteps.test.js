import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// At 13px a long step explanation pushes Send off a 375x812 first screen (docs/specs/2026-12-08-console-then-details.md in the kit).
describe("Console step explanations stay short enough for a phone", () => {
  const src = (name) => readFileSync(join(process.cwd(), "src", name), "utf8");
  test.each(["ReviewPage.jsx", "TabPage.jsx"])("%s", (name) => {
    const texts = [...src(name).matchAll(/\{ label: "[^"]+", text: "([^"]+)" \}/g)].map((m) => m[1]);
    expect(texts.length).toBeGreaterThanOrEqual(4);
    expect(texts.filter((t) => t.length > 48)).toEqual([]);
  });
});

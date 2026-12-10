import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// A capped page makes the four Console columns narrower than the owner's reference on a wide screen.
test("the Console view is not held to the page's reading width", () => {
  const css = readFileSync(join(process.cwd(), "src/reviewPage.css"), "utf8");
  expect(css).toContain(".review-app:has(.console-view) { max-width: none; }");
});

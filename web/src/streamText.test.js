import { describe, expect, it } from "vitest";
import { appendStreamText } from "./streamText.js";

describe("safe streamed answer text", () => {
  it("preserves exactly what each event carries, including arbitrary fragment boundaries", () => {
    expect(appendStreamText("head", "ing")).toBe("heading");
    expect(appendStreamText("Access ", "Review")).toBe("Access Review");
    expect(appendStreamText("**draft**", "final\n- one\n- two")).toBe("**draft**final\n- one\n- two");
    expect(appendStreamText("", "first")).toBe("first");
    expect(appendStreamText("keep", "")).toBe("keep");
  });
});

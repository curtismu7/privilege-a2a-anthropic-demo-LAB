import { describe, expect, it } from "vitest";
import { appendStreamText } from "./streamText.js";

describe("safe streamed answer text", () => {
  it("keeps the heading on a new paragraph and never interprets model text as HTML", () => {
    expect(appendStreamText("The analyst now.", "## Access Review")).toBe("The analyst now.\n\n## Access Review");
    expect(appendStreamText("**draft**", "final\n- one\n- two")).toBe("**draft**\n\nfinal\n- one\n- two");
    expect(appendStreamText("", "first")).toBe("first");
    expect(appendStreamText("keep", "")).toBe("keep");
  });
});

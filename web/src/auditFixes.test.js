import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ReviewStore, traceRefusal } from "./reviewAdapter.js";
import { graphFor } from "./consoleGraph.js";

const play = (events) => { const s = new ReviewStore(); s.start("q", "review", "mock"); for (const e of events) s.trace(e); return s.run.hops; };
const blocked = (extra = {}) => [{ kind: "mcp-call", from: "analyst", to: "mcp", text: "analyst → get_access_grants", ...extra },
  { kind: "error", from: "mcp", to: "analyst", text: "get_access_grants failed", detail: "content_blocked: response blocked by security policy", ...extra }];

describe("a policy block says blocked, not failed", () => {
  for (const [name, extra] of [["direct", {}], ["through the gateway", { via: "gateway" }]]) {
    test(name, () => {
      const deny = play(blocked(extra)).at(-1);
      expect(deny.verdict).toBe("deny");
      expect(deny.label).toBe("get_access_grants blocked");
      expect(deny.title).toMatch(/blocked/);
    });
  }
  test("an ordinary failure still says failed", () => {
    expect(play([{ kind: "error", from: "mcp", to: "analyst", text: "get_access_grants failed", detail: "socket closed" }]).at(-1)).toMatchObject({ verdict: "error", label: "get_access_grants failed" });
  });
});

describe("a refusal that arrives with an HTTP status is a refusal", () => {
  test("a 403 on a tool call, and a blocked reply that carries a status", () => {
    const refused = play([{ kind: "mcp-call", from: "analyst", to: "mcp", text: "x", via: "gateway" }, { kind: "error", from: "mcp", to: "analyst", text: "x failed", detail: "Error POSTing to endpoint: forbidden", wire: { status: 403 }, via: "gateway" }]).at(-1);
    expect(refused).toMatchObject({ verdict: "deny", title: "The gateway refused the call", from: "gateway", to: "analyst" });
    expect(traceRefusal({ kind: "error", from: "mcp", text: "x failed", detail: "content_blocked", wire: { status: 502 } })).toBe(true);
  });
});

describe("one way to start over", () => {
  test("no tab draws its own Clear conversation button beside the header's Reset", () => {
    for (const file of ["ReviewPage.jsx", "TabPage.jsx"]) expect(readFileSync(resolve(__dirname, file), "utf8")).not.toContain("Clear conversation");
  });
});

describe("the Bedrock diagram's lines stay inside the picture", () => {
  test("no line has to arc over another box", () => {
    const g = graphFor("bedrock");
    const at = Object.fromEntries(g.nodes.map((n) => [n.id, n]));
    for (const e of g.edges) {
      const a = at[e.source], b = at[e.target];
      if (a.y !== b.y) continue;
      const between = g.nodes.filter((n) => n.y === a.y && n.x > Math.min(a.x, b.x) && n.x < Math.max(a.x, b.x));
      expect(between.map((n) => n.id), `${e.source}>${e.target}`).toEqual([]);
    }
  });
});

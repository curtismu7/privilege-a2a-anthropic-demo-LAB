import { describe, expect, test } from "vitest";
import { DEFAULT_GRAPHS, graphFor } from "./consoleGraph.js";

describe("the default diagram of each tab (no blank diagram before the first run)", () => {
  test("each tab draws its own actors and the path between them, laid out in one row", () => {
    expect(graphFor("review").nodes.map((n) => n.label)).toEqual(["Concierge", "AI Gateway", "Analyst", "MCP"]);
    expect(graphFor("aws").nodes.map((n) => n.label)).toEqual(["Custodian", "Main agent", "AI Gateway", "AWS agent"]);
    expect(graphFor("bedrock").nodes.map((n) => n.label)).toEqual(["Main agent", "AI Gateway", "AWS STS", "Bedrock guardrail", "Bedrock model"]);
    for (const tab of Object.keys(DEFAULT_GRAPHS)) {
      const g = graphFor(tab);
      expect(g.edges.length).toBeGreaterThan(0);
      if (!DEFAULT_GRAPHS[tab].rows) {
        expect(new Set(g.nodes.map((n) => n.y))).toEqual(new Set([0]));
        expect(g.nodes.map((n) => n.x)).toEqual(g.nodes.map((_, i) => i * 300));
      }
      for (const e of g.edges) expect(g.nodes.map((n) => n.id)).toEqual(expect.arrayContaining([e.source, e.target]));
    }
  });
  test("it carries no hop, verdict, token or caption: a default is geometry, not a run", () => {
    for (const tab of Object.keys(DEFAULT_GRAPHS)) {
      const g = graphFor(tab);
      for (const e of g.edges) expect(Object.keys(e).sort()).toEqual(["source", "target"]);
      for (const n of g.nodes) expect(Object.keys(n)).not.toEqual(expect.arrayContaining(["verdict"]));
    }
  });
  test("an actor or route a run really used is added, so no hop is dropped and the layout keeps its boxes", () => {
    const g = graphFor("review", [
      { n: 1, from: "main", to: "analyst", verdict: "ok" }, { n: 2, from: "analyst", to: "main", verdict: "ok" },
      { n: 3, from: "analyst", to: "gateway", verdict: "ok" }, { n: 4, from: "main", to: "main", verdict: "ok" }, { n: 5, from: "main", to: "model", verdict: "skip" },
    ], false, { a2a: false, mcp: false });
    const pairs = g.edges.map((e) => `${e.source}>${e.target}`);
    expect(pairs).toEqual(["main>analyst", "analyst>mcp", "analyst>main", "analyst>gateway"]);
    expect(g.nodes.map((n) => n.id)).toEqual(["main", "analyst", "mcp", "gateway"]);   // a self note and a skipped hop add nothing
    expect(g.nodes.at(-1)).toMatchObject({ label: "gateway", x: 900, y: 0 });
  });
  test("an unknown tab has no graph, so the kit states how to start instead of inventing one", () => {
    expect(graphFor("about")).toBeUndefined();
  });
});

describe("a narrow window", () => {
  test("lays the same actors out in two columns, so a phone can read them", () => {
    const g = graphFor("bedrock", [], true);
    expect(g.nodes.map((n) => [n.x, n.y])).toEqual([[0, 0], [260, 0], [0, 150], [260, 150], [0, 300]]);
  });
});

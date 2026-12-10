import { describe, expect, test } from "vitest";
import { ReviewStore } from "./reviewAdapter.js";
import { TabRunStore } from "./tabAdapters.js";
import { graphFor } from "./consoleGraph.js";

// Criterion 23: on a route that goes through the AI Gateway, no call is drawn straight from an agent to what it calls.
const via = "gateway";
const run = (tool) => [
  { kind: "model", from: "main", to: "main", text: "model" },
  { kind: "delegate", from: "main", to: "analyst", text: "concierge → analyst_agent", detail: "q", via },
  { kind: "model", from: "analyst", to: "analyst", text: "model" },
  { kind: "mcp-call", from: "analyst", to: "mcp", text: "analyst → list_entitlements", detail: "{}", via },
  tool,
  { kind: "result", from: "analyst", to: "main", text: "analyst_agent returned", detail: "a", via },
];
const play = (events) => { const s = new ReviewStore(); s.start("q", "review", "mock"); for (const e of events) s.trace(e); return s.run.hops; };
const arrows = (hops) => hops.filter((h) => h.from !== h.to).map((h) => `${h.from}>${h.to}`);
const direct = new Set(["main>analyst", "analyst>main", "analyst>mcp", "mcp>analyst"]);

describe("the gateway lane on tab 1", () => {
  test("an allowed run goes through the gateway on every leg, both ways", () => {
    const hops = play(run({ kind: "mcp-result", from: "mcp", to: "analyst", text: "returned", detail: "{}", via }));
    expect(arrows(hops)).toEqual(["main>gateway", "gateway>analyst", "analyst>gateway", "gateway>mcp", "mcp>gateway", "gateway>analyst", "analyst>gateway", "gateway>main"]);
    expect(hops.map((h) => h.n)).toEqual(hops.map((_, i) => i + 1));
    expect(hops.every((h) => h.verdict === "ok")).toBe(true);
  });
  test("a blocked tool reply is refused by the gateway, after the tool answered the gateway", () => {
    const hops = play(run({ kind: "error", from: "mcp", to: "analyst", text: "get_access_grants failed", detail: "content_blocked: response blocked by security policy", via }));
    expect(arrows(hops).some((a) => direct.has(a))).toBe(false);
    const deny = hops.find((h) => h.verdict === "deny");
    expect([deny.from, deny.to, deny.title]).toEqual(["gateway", "analyst", "The gateway blocked the reply"]);
    expect(arrows(hops)).toContain("mcp>gateway");
  });
  test("a refused call never claims the tool was reached", () => {
    const hops = play(run({ kind: "error", from: "mcp", to: "analyst", text: "failed", detail: "HTTP 403", wire: { status: 403 }, via }).slice(0, 5));
    expect(arrows(hops)).toEqual(["main>gateway", "gateway>analyst", "analyst>gateway", "gateway>analyst"]);
    expect(hops.at(-1)).toMatchObject({ verdict: "deny", title: "The gateway refused the call" });
  });
  test("a refused delegation goes back to the concierge and never reaches the analyst", () => {
    const hops = play([{ kind: "delegate", from: "main", to: "analyst", text: "d", via }, { kind: "error", from: "main", to: "analyst", text: "A2A delegation failed", detail: "HTTP 401", wire: { status: 401 }, via }]);
    expect(arrows(hops)).toEqual(["main>gateway", "gateway>main"]);
  });
  test("a call that failed with no answer claims only the attempt", () => {
    const hops = play([{ kind: "delegate", from: "main", to: "analyst", text: "d", via }, { kind: "error", from: "main", to: "analyst", text: "A2A delegation failed", detail: "connect ETIMEDOUT", via }]);
    expect(arrows(hops)).toEqual(["main>gateway", "main>gateway"]);
    expect(hops.at(-1).verdict).toBe("error");
  });
  test("a direct route is drawn as it ran", () => {
    const events = run({ kind: "mcp-result", from: "mcp", to: "analyst", text: "returned", detail: "{}" }).map(({ via: _v, ...e }) => e);
    expect(arrows(play(events))).toEqual(["main>analyst", "analyst>mcp", "mcp>analyst", "analyst>main"]);
  });
});

describe("tab 2", () => {
  const awsRun = (extra) => [
    { kind: "delegate", from: "main", to: "aws-agent", text: "main → aws-agent", ...extra },
    { kind: "result", from: "aws-agent", to: "main", text: "aws-agent returned", ...extra },
  ];
  const play2 = (events) => { const s = new TabRunStore("aws"); s.start("q"); for (const e of events) s.trace(e); return s.run.hops; };
  test("a gateway route is drawn through the AI Gateway", () => {
    expect(arrows(play2(awsRun({ via })))).toEqual(["main>Gateway", "Gateway>AWS agent", "AWS agent>Gateway", "Gateway>main"]);
  });
  test("a card read that failed or was skipped never claims it reached the AWS agent", () => {
    expect(arrows(play2([{ kind: "card", from: "main", to: "aws-agent", text: "card", wire: { status: 401 }, via }]))).toEqual(["main>Gateway"]);
    expect(arrows(play2([{ kind: "metadata", from: "main", to: "aws-agent", text: "Sign-in metadata not read", via }]))).toEqual([]);
    expect(arrows(play2([{ kind: "card", from: "main", to: "aws-agent", text: "card", wire: { status: 200 }, via }]))).toEqual(["main>Gateway", "Gateway>AWS agent"]);
  });
  test("sign-in metadata comes from the gateway's own host: it is never drawn on to the AWS agent", () => {
    const hops = play2([{ kind: "delegate", from: "main", to: "aws-agent", text: "d", via }, { kind: "error", from: "main", to: "aws-agent", text: "refused", wire: { status: 401 }, via },
      { kind: "metadata", from: "main", to: "aws-agent", text: "main reads the sign-in metadata", wire: { status: 200 }, via }]);
    expect(arrows(hops)).toEqual(["main>Gateway", "Gateway>main", "main>Gateway", "Gateway>main"]);
  });
  test("a card read with no answer claims only the attempt", () => {
    expect(arrows(play2([{ kind: "card", from: "main", to: "aws-agent", text: "No readable Agent Card", detail: "connect ETIMEDOUT", via }]))).toEqual(["main>Gateway"]);
  });
  test("a simulated run draws no gateway, before or after", () => {
    expect(arrows(play2(awsRun({ simulated: true })))).toEqual(["main>AWS agent", "AWS agent>main"]);
    const g = graphFor("aws", [], false, { aws: false });
    expect(g.edges.map((e) => `${e.source}>${e.target}`)).toEqual(["custodian>main", "main>AWS agent"]);
    expect(g.nodes.map((n) => n.id)).toEqual(["custodian", "main", "AWS agent", "Gateway"]);
    expect(g.nodes.at(-1).sub).toBe("Not in this run's path");
  });
});

describe("the default diagram", () => {
  const pairs = (g) => g.edges.map((e) => `${e.source}>${e.target}`);
  test("tab 1 draws the gateway on the routes that go through it, and only those", () => {
    expect(pairs(graphFor("review"))).toEqual(["main>gateway", "gateway>analyst", "analyst>gateway", "gateway>mcp"]);
    expect(pairs(graphFor("review", [], false, { a2a: true, mcp: false }))).toEqual(["main>gateway", "gateway>analyst", "analyst>mcp"]);
    expect(graphFor("review", [], false, { a2a: false, mcp: false }).nodes.map((n) => n.id)).toEqual(["main", "analyst", "mcp"]);
  });
});

describe("a run corrects the diagram it started from", () => {
  const pairs = (g) => g.edges.map((e) => `${e.source}>${e.target}`);
  const real = { a2a: true, mcp: false, aws: false };   // what Real knows before a run
  test("a tool leg that turns out to go through the gateway drops the direct arrow", () => {
    const hops = play(run({ kind: "mcp-result", from: "mcp", to: "analyst", text: "returned", detail: "{}", via }));
    const drawn = pairs(graphFor("review", hops, false, real));
    expect(drawn).not.toContain("analyst>mcp");
    expect(drawn).not.toContain("mcp>analyst");
    expect(drawn).toContain("gateway>mcp");
  });
  test("legs that turn out to be direct drop the gateway", () => {
    const events = run({ kind: "mcp-result", from: "mcp", to: "analyst", text: "returned", detail: "{}" }).map(({ via: _v, ...e }) => e);
    const g = graphFor("review", play(events), false, { a2a: true, mcp: true });
    expect(g.nodes.map((n) => n.id)).toEqual(["main", "analyst", "mcp"]);
    expect(pairs(g).some((p) => p.includes("gateway"))).toBe(false);
  });
  test("tab 2 follows the run too, in both directions", () => {
    const s = new TabRunStore("aws"); s.start("q"); s.trace({ kind: "delegate", from: "main", to: "aws-agent", text: "d" });
    expect(pairs(graphFor("aws", s.run.hops, false, { aws: true }))).toEqual(["custodian>main", "main>AWS agent"]);
    const t = new TabRunStore("aws"); t.start("q"); t.trace({ kind: "delegate", from: "main", to: "aws-agent", text: "d", via });
    expect(pairs(graphFor("aws", t.run.hops, false, { aws: false }))).toEqual(["custodian>main", "main>Gateway", "Gateway>AWS agent"]);
  });
});

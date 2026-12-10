import { useEffect, useState } from "react";

// The default diagram of each tab (owner 2026-12-08: no blank diagram before the first run). Node ids are the ids the
// run's own hops use, so a run lights these boxes instead of adding new ones. Pure data: it invents no hop, token or verdict.
// A wide window draws one row (the fitted diagram stays short and the boxes large); a narrow one two columns, which a phone can read.
const place = (i, count, narrow) => (narrow ? { x: (i % 2) * 260, y: Math.floor(i / 2) * 150 } : { x: i * (count > 4 ? 240 : 300), y: 0 });
export const DEFAULT_GRAPHS = {
  review: {
    nodes: [
      { id: "main", label: "Concierge", sub: "Custodian · access-review agent" }, { id: "analyst", label: "Analyst", sub: "Subagent · remote A2A agent" },
      { id: "mcp", label: "MCP", sub: "Access data tools" },
    ],
    edges: [["main", "analyst"], ["analyst", "mcp"]],
  },
  aws: {
    nodes: [
      { id: "custodian", label: "Custodian", sub: "Owns the agent key" }, { id: "main", label: "Main agent", sub: "Calls the AWS agent" },
      { id: "Gateway", label: "AI Gateway", sub: "Checks the key and grants" }, { id: "AWS agent", label: "AWS agent", sub: "Hosted in AWS" },
    ],
    edges: [["custodian", "main"], ["main", "Gateway"], ["Gateway", "AWS agent"]],
  },
  bedrock: {
    nodes: [
      { id: "main", label: "Main agent", sub: "Sends the model call" }, { id: "Gateway", label: "AI Gateway", sub: "Signs the AWS call" },
      { id: "AWS STS", label: "AWS STS", sub: "Assumed role" }, { id: "AI Guard", label: "Bedrock guardrail", sub: "Inspects the call" },
      { id: "model", label: "Bedrock model", sub: "Answers" },
    ],
    edges: [["main", "Gateway"], ["Gateway", "AWS STS"], ["Gateway", "AI Guard"], ["Gateway", "model"]],
    // The gateway fans out to three services: drawn under it, so no line arcs over another box and out of the picture.
    rows: [[["main", 150], ["Gateway", 450]], [["AWS STS", 150], ["AI Guard", 450], ["model", 750]]],
  },
};

// The gateway is drawn only on the routes that go through it (`legs`, all true for the simulated design tab 1 and the live aws path).
function routed(tab, base, legs) {
  if (tab === "review") {
    const a2a = legs.a2a !== false, mcp = legs.mcp !== false;
    if (!a2a && !mcp) return base;
    const [main, analyst, tool] = base.nodes;
    return {
      nodes: [main, { id: "gateway", label: "AI Gateway", sub: "Checks each call" }, analyst, tool],
      edges: [...(a2a ? [["main", "gateway"], ["gateway", "analyst"]] : [["main", "analyst"]]), ...(mcp ? [["analyst", "gateway"], ["gateway", "mcp"]] : [["analyst", "mcp"]])],
    };
  }
  if (tab === "aws" && legs.aws === false) {
    const [custodian, main, gateway, aws] = base.nodes;
    return { nodes: [custodian, main, aws, { ...gateway, sub: "Not in this run's path" }], edges: [["custodian", "main"], ["main", "AWS agent"]] };
  }
  return base;
}

// What a run shows about a leg wins over what was expected before it: a box or arrow the run contradicts is not left on the diagram.
function seenLegs(tab, hops) {
  const seen = {};
  for (const h of hops || []) {
    if (!h) continue;
    if (tab === "review") {
      if (h.kind === "delegate-hop") seen.a2a = h.to === "gateway";
      if (h.kind === "tool-dispatched") seen.mcp = h.to === "gateway";
    } else if (tab === "aws" && (h.kind === "delegate-hop" || h.kind === "card-hop")) seen.aws = h.to === "Gateway";
  }
  return seen;
}

// The default boxes and routes, plus any actor or route the run actually used, so a hop is never dropped from the diagram
// and the layout does not jump when the first hop arrives. A supplied graph never carries a hop of its own.
export function graphFor(tab, hops = [], narrow = false, legs = {}) {
  if (!DEFAULT_GRAPHS[tab]) return undefined;
  const base = routed(tab, DEFAULT_GRAPHS[tab], { ...legs, ...seenLegs(tab, hops) });
  // One row, evenly spaced: a supplied x/y always wins, and a single row keeps the fitted diagram short with the boxes large.
  const spot = new Map((base.rows || []).flatMap((row, y) => row.map(([id, x]) => [id, { x, y: y * 130 }])));
  const nodes = base.nodes.map((n, i) => ({ ...n, ...((!narrow && spot.get(n.id)) || place(i, base.nodes.length, narrow)) }));
  const have = new Set(nodes.map((n) => n.id));
  const pairs = new Set(base.edges.map(([a, b]) => `${a}\u0000${b}`));
  const edges = base.edges.map(([source, target]) => ({ source, target }));
  for (const h of hops) {
    if (!h || !h.from || !h.to || h.from === h.to || h.verdict === "skip") continue;
    for (const id of [h.from, h.to]) if (!have.has(id)) { have.add(id); nodes.push({ id, label: String(id), ...place(nodes.length, nodes.length + 1, narrow) }); }
    const key = `${h.from}\u0000${h.to}`;
    if (!pairs.has(key)) { pairs.add(key); edges.push({ source: h.from, target: h.to }); }
  }
  return { nodes, edges };
}

// Which routes go through the AI Gateway, for the diagram before a run. Mock draws tab 1's simulated design and tab 2's local stand-in.
// Real uses the page's own /status read (awsTab.ts publishes it); the MCP route belongs to the worker, so it is drawn through the
// gateway only once a run shows it.
export function useGatewayLegs(mode) {
  const read = () => (typeof window !== "undefined" ? window.__routeStatus : null) || null;
  const [status, setStatus] = useState(read);
  useEffect(() => { const on = () => setStatus(read()); on(); window.addEventListener("paad:status", on); return () => window.removeEventListener("paad:status", on); }, []);
  if (mode !== "real") return { a2a: true, mcp: true, aws: false };
  return { a2a: Boolean(status?.a2aViaGateway), mcp: false, aws: status?.awsAgent?.viaGateway === true };
}

const QUERY = "(max-width: 900px)";
export function useNarrow() {
  const mq = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(QUERY) : null);
  const [narrow, setNarrow] = useState(() => Boolean(mq()?.matches));
  useEffect(() => { const m = mq(); if (!m) return undefined; const on = () => setNarrow(m.matches); on(); m.addEventListener?.("change", on); return () => m.removeEventListener?.("change", on); }, []);
  return narrow;
}

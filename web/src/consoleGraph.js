// The default diagram of each tab (owner 2026-12-08: no blank diagram before the first run). Node ids are the ids the
// run's own hops use, so a run lights these boxes instead of adding new ones. Pure data: it invents no hop, token or verdict.
const SPACING = 300;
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
  },
};

// The default boxes and routes, plus any actor or route the run actually used, so a hop is never dropped from the diagram
// and the layout does not jump when the first hop arrives. A supplied graph never carries a hop of its own.
export function graphFor(tab, hops = []) {
  const base = DEFAULT_GRAPHS[tab];
  if (!base) return undefined;
  // One row, evenly spaced: a supplied x/y always wins, and a single row keeps the fitted diagram short with the boxes large.
  const nodes = base.nodes.map((n, i) => ({ ...n, x: i * SPACING, y: 0 }));
  const have = new Set(nodes.map((n) => n.id));
  const pairs = new Set(base.edges.map(([a, b]) => `${a}\u0000${b}`));
  const edges = base.edges.map(([source, target]) => ({ source, target }));
  for (const h of hops) {
    if (!h || !h.from || !h.to || h.from === h.to || h.verdict === "skip") continue;
    for (const id of [h.from, h.to]) if (!have.has(id)) { have.add(id); nodes.push({ id, label: String(id), x: nodes.length * SPACING, y: 0 }); }
    const key = `${h.from}\u0000${h.to}`;
    if (!pairs.has(key)) { pairs.add(key); edges.push({ source: h.from, target: h.to }); }
  }
  return { nodes, edges };
}

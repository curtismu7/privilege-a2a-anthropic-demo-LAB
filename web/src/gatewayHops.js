// Criterion 23: on a route that goes through the AI Gateway, no call is drawn straight from an agent to what it calls. The server
// marks those legs `via: "gateway"`; this splits each such step into the part to the gateway and the part beyond it. It claims the
// far side only once something shows it was reached: the callee's own event, its reply, or a reply that was blocked.
const BLOCKED_REPLY = /content_blocked|response blocked/i;
const gatewayStep = (h, from, to, title) => ({
  ...h, from, to, title, label: title, kind: "gateway-forward", verdict: "ok", request: "", response: "", detail: "", token: undefined, challenge: undefined, obs: undefined,
  narrative: "The AI Gateway passed this on. The lab does not see the gateway's own request.",
});

export function throughGateway(h, t, state, gateway) {
  const out = [];
  const waiting = state.pending;
  const forward = (from, to, source) => gatewayStep(source, from, to, to === "mcp" ? "Gateway passes the call to the tool" : "Gateway passes it on");
  if (waiting && h.from === waiting.dest && t.kind !== "error") { out.push(forward(gateway, waiting.dest, waiting.step)); state.pending = null; }
  if (t.via !== "gateway") return [...out, h];
  if (t.kind === "delegate" || t.kind === "mcp-call") {
    state.pending = { source: h.from, dest: h.to, step: h };
    return [...out, { ...h, to: gateway }];
  }
  if (t.kind === "result" || t.kind === "mcp-result") {
    return [...out, { ...h, to: gateway }, gatewayStep(h, gateway, h.to, t.kind === "result" ? "Gateway returns the reply" : "Gateway returns the result")];
  }
  if (t.kind === "error") {
    const open = state.pending;
    state.pending = null;
    const fromTool = h.from === "mcp";
    const caller = open?.source ?? (fromTool ? h.to : h.from);
    const callee = open?.dest ?? (fromTool ? h.from : h.to);
    if (BLOCKED_REPLY.test(String(t.detail || ""))) {
      if (open) out.push(forward(gateway, callee, open.step));
      return [...out, gatewayStep(h, callee, gateway, callee === "mcp" ? "The tool answers the gateway" : "The reply reaches the gateway"),
        { ...h, from: gateway, to: caller, title: "The gateway blocked the reply" }];
    }
    // With no answer at all (a connection error), only the attempt is known.
    if (!t.wire?.status && h.verdict !== "deny") return [...out, { ...h, from: caller, to: gateway }];
    return [...out, { ...h, from: gateway, to: caller, title: h.verdict === "deny" ? "The gateway refused the call" : h.title }];
  }
  // A one-event request and answer (an Agent Card or metadata read). One that was never sent is a note; one that failed stops at the gateway.
  if (t.kind === "metadata" && !t.wire && !t.response) return [...out, { ...h, to: h.from }];
  const answered = t.wire?.status ? Number(t.wire.status) < 400 : Boolean(t.response || t.card);
  if (!answered) return [...out, { ...h, to: gateway }];
  // Sign-in metadata is read from an address on the route's own host, so the gateway answers it; nothing shows the callee was reached.
  if (t.kind === "metadata") return [...out, { ...h, to: gateway }, gatewayStep(h, gateway, h.from, "The gateway returns the sign-in metadata")];
  return [...out, { ...h, to: gateway }, forward(gateway, h.to, h)];
}

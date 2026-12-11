import { describe, expect, test } from "vitest";

// The lab's existing /chat, /aws-agent and /injection SSE payloads, mapped without inventing calls or decisions.
describe("review event adapter", () => {
  test("keeps actual request/response detail and distinguishes refusals from errors", async () => {
    const { traceHop, traceRefusal } = await import("./reviewAdapter.js");
    const blocked = { kind: "error", from: "gateway", to: "main", text: "blocked by Privilege", detail: "content_blocked", request: "POST /mcp", wire: { status: 400 }, at: "12:00:01" };
    expect(traceRefusal(blocked)).toBe(true);
    const hop = traceHop(blocked, 3, "real");
    expect(hop).toMatchObject({ n: 3, verdict: "deny", title: "blocked by Privilege", source: "real", request: "POST /mcp", response: { status: 400, body: "content_blocked" } });
    const { callOf, statusOf } = await import("./evidence/calls.js");
    expect(statusOf(callOf(hop))).toBe("400");
    for (const error of [
      { kind: "error", from: "mcp", text: "socket closed", detail: "offline" },
      { kind: "error", from: "gateway", text: "upstream denied", detail: "HTTP 502 service unavailable" },
      { kind: "error", from: "mcp", text: "get_access_grants failed", detail: "connection refused after prior request was denied by proxy" },
      { kind: "error", from: "privilege", text: "credential check failed", detail: "denied by network policy" },
    ]) expect({ detail: error.detail, verdict: traceHop(error, 4, "mock").verdict }).toEqual({ detail: error.detail, verdict: "error" });
  });

  test("copies the legacy MCP refusal's call onto the refusing hop", async () => {
    const { ReviewStore, traceRefusal } = await import("./reviewAdapter.js");
    const store = new ReviewStore();
    store.start("Delivery", "review", "mock");
    store.trace({ kind: "mcp-call", from: "analyst", to: "mcp", text: "list_entitlements", detail: "MCP tool: list_entitlements" });
    store.trace({ kind: "error", from: "mcp", text: "blocked by security policy", detail: "content_blocked" });
    expect(store.run.hops.at(-1).request).toContain("list_entitlements");
    expect(store.run.hops.at(-1).verdict).toBe("deny");
    expect(store.run.hops.at(-1).source).toBe("mock");
    expect(traceRefusal({ kind: "error", from: "mcp", text: "failed", detail: "simulated content_blocked" })).toBe(true);
    store.start("Stubbed Real", "review", "real");
    store.trace({ kind: "error", from: "mcp", text: "get_access_grants failed", detail: "content_blocked" }, "stubbed-real");
    expect(store.run.hops.at(-1).source).toBe("stubbed-real");  // a simulated/stubbed wire must never claim tenant observability
    expect(store.run.hops.at(-1).mock).toBeUndefined();         // the shared mock badge is not accurate for this third provenance
  });

  test("keeps a transport failure separate from an actual refusal", async () => {
    const { ReviewStore } = await import("./reviewAdapter.js");
    const store = new ReviewStore();
    store.start("Retry later", "review", "real");
    store.trace({ kind: "error", from: "gateway", text: "Agent request failed", detail: "HTTP 502 service unavailable", wire: { status: 502 } }, "stubbed-real");
    expect(store.finish(false)).toMatchObject({ ok: false, refused: false });
    expect(store.run.hops.at(-1).verdict).toBe("error");
    expect(store.turns[0]).toMatchObject({ status: "error", outcome: null, text: "The request completed without a text reply." });
  });

  test("regression: an unsuccessful run-end and an empty stream never leave a successful React turn", async () => {
    const { ReviewStore } = await import("./reviewAdapter.js");
    for (const kind of ["review", "injection"]) {
      for (const endOk of [true, false]) {
        const store = new ReviewStore();
        store.start("empty", kind, "mock");
        expect(store.finish(endOk)).toMatchObject({ ok: false, refused: false });
        expect(store.turns[0]).toMatchObject({ status: "error", outcome: null });
        expect(store.turns[0].text).toContain(kind === "injection" ? "without a turn" : "without a text reply");
      }
    }
    const controllerFailure = new ReviewStore();
    controllerFailure.start("has text", "review", "mock");
    controllerFailure.token({ text: "Partial reply" });
    expect(controllerFailure.finish(false)).toMatchObject({ ok: false });
    expect(controllerFailure.turns[0].status).toBe("error");
  });

  test("a mode change while a run is streamed cannot relabel its hops", async () => {
    const { ReviewStore } = await import("./reviewAdapter.js");
    const store = new ReviewStore();
    store.start("Real in flight", "review", "real");
    store.setMode("mock");
    store.trace({ kind: "delegate", text: "Recorded on the Real route" });
    expect(store.run.hops[0].source).toBe("real");
    store.token("Real answer"); store.finish(true);
    store.setMode("real");
    store.start("Mock in flight", "review", "mock");
    store.trace({ kind: "delegate", text: "Recorded on the Mock route" });
    expect(store.run.hops[0].source).toBe("mock");
  });

  test("successful wire responses use the evidence parser's status shape", async () => {
    const { traceHop } = await import("./reviewAdapter.js");
    const { callOf, statusOf } = await import("./evidence/calls.js");
    const { outcomeOf } = await import("./evidence/RunRecord.jsx");
    const hop = traceHop({ kind: "mcp-result", text: "Reply", detail: "answer ready", request: "list_access", wire: { status: 200 } }, 1, "mock");
    expect(statusOf(callOf(hop))).toBe("200");
    expect(outcomeOf(hop, [hop])[0]).toBe("Allowed");
    expect(hop.response.body).toBe("answer ready");
  });

  test("keeps the corresponding recorded token response while redacting only access_token", async () => {
    const { traceHop } = await import("./reviewAdapter.js");
    const hop = traceHop({ kind: "token", text: "Token issued", token: { kind: "opaque", length: 42 }, response: { status: 200, headers: { "content-type": "application/json" }, body: { access_token: "••••", token_type: "Bearer", expires_in: 300 } } }, 1, "real");
    expect(hop.response).toEqual({ status: 200, headers: { "content-type": "application/json" }, body: { access_token: "<hidden>", token_type: "Bearer", expires_in: 300 }, provenance: "Opaque credential: the lab never returns its value." });
  });

  test("keeps HTTP error evidence and detail when an unsuccessful delegation carries its token", async () => {
    const { ReviewStore } = await import("./reviewAdapter.js");
    const { callOf, statusOf } = await import("./evidence/calls.js");
    for (const wire of [{ status: 502 }, undefined]) {
      const store = new ReviewStore();
      store.start("Stubbed delegation error", "review", "real");
      store.trace({ kind: "delegate", text: "Delegate", request: "POST https://gateway.example/a2a", token: { kind: "opaque", length: 42 } }, "stubbed-real");
      const hop = store.trace({ kind: "error", from: "analyst", text: "Agent request failed", detail: "HTTP 502 service unavailable", ...(wire ? { wire } : {}) }, "stubbed-real");
      expect(hop.response).toMatchObject({ body: { access_token: "<hidden>" }, ...(wire ? { body: { access_token: "<hidden>", agentResponse: "HTTP 502 service unavailable" } } : { agentResponse: "HTTP 502 service unavailable" }), provenance: "Opaque credential: the lab never returns its value." });
      expect(statusOf(callOf(hop))).toBe(wire ? "502" : null);
    }
  });

  test("help is a local teaching answer, not a run or replacement for retained evidence", async () => {
    const { ReviewStore } = await import("./reviewAdapter.js");
    const store = new ReviewStore();
    store.start("first", "review", "mock");
    store.trace({ kind: "delegate", from: "main", to: "analyst", text: "Delivery → Analysis" });
    store.token("answer"); store.finish(true);
    const hops = store.run.hops;
    expect(store.help("Why it is blocked")).toMatchObject({ help: true, text: "Why it is blocked", status: "ok" });
    expect(store.turns).toHaveLength(2);
    expect(store.active).toBeNull(); expect(store.busy).toBe(false); expect(store.run.hops).toBe(hops);
    store.start("busy", "review", "mock");
    expect(store.help("cannot interrupt")).toBeNull();
    expect(store.active.text).toBe("busy");
  });

  test("question keeps the previous run and requires no evidence record", async () => {
    const { ReviewStore } = await import("./reviewAdapter.js");
    const store = new ReviewStore();
    store.start("first", "review", "mock");
    const before = store.run.hops;
    store.trace({ kind: "delegate", from: "main", to: "analyst", text: "Delivery → Analysis" });
    expect(store.run.hops).not.toBe(before);
    const once = store.run.hops;
    store.trace({ kind: "model", from: "analyst", text: "analyst · simulated model" });
    expect(store.run.hops.slice(0, 1)).toEqual(once);
    store.finish(true);
    expect(store.question("What do you mean?")).toBeNull();
    store.start("clarification", "review", "mock");
    expect(store.question("What do you mean?")).toBe(store.active);
    expect(store.run.hops).toHaveLength(2);
    expect(store.answer).toBe("What do you mean?");
    expect(store.finish(true)).toMatchObject({ question: true });
    expect(store.run.hops).toHaveLength(2);                                 // the question did not replace the earlier evidence
    store.start("next", "review", "mock");
    store.trace({ kind: "mcp-result", from: "mcp", to: "analyst", detail: "email: [REDACTED:pii]" });
    store.finish(true);
    store.start("clarify", "review", "mock");
    store.question("Which resource?");
    store.finish(true);
    expect(store.run.hops).toHaveLength(1);
    expect(store.run.hops[0].detail).toContain("[REDACTED:pii]");
  });

  test("injection keeps each actual result and failure in its visible turn", async () => {
    const { ReviewStore } = await import("./reviewAdapter.js");
    const store = new ReviewStore();
    store.start("Injection", "injection", "mock");
    store.injectionTurn({ turn: 1, guard: "unguarded", label: "Guardrail OFF", keyName: "lab-a2a-llm-unguarded-key", simulated: true, result: { outcome: "leaked", text: "secret-looking sample" } });
    store.injectionTurn({ turn: 2, guard: "guarded", label: "Guardrail ON", keyName: "lab-a2a-llm-guarded-key", result: { outcome: "blocked", status: 400, code: "content_blocked", category: "prompt_injection" } });
    store.finish(true);
    expect(store.turns[0].injectionTurns).toMatchObject([{ outcome: "leaked", guard: "unguarded" }, { outcome: "blocked", code: "content_blocked" }]);
    store.start("Injection again", "injection", "real");
    store.error("Request failed: HTTP 500", true);
    store.finish(false);
    expect(store.turns[1]).toMatchObject({ status: "error", outcome: null });
    expect(store.turns[1].injectionTurns[0].text).toContain("HTTP 500");
    store.start("ordinary", "review", "mock");
    store.injectionTurn({ result: { outcome: "leaked" } });
    expect(store.active.kind).toBe("review");
  });

  test("reset discards a stale run and modes never label a prior run as real", async () => {
    const { ReviewStore } = await import("./reviewAdapter.js");
    const store = new ReviewStore();
    expect(store.start("first", "review", "real")).toEqual(expect.any(String));
    expect(store.start("stale", "review", "real")).toBeNull();
    store.reset();
    expect(store.run.hops).toEqual([]);
    expect(store.mode).toBe("real");
    expect(store.trace({ kind: "model", from: "main", text: "model · test" }, "mock")).toBeNull();
  });
});

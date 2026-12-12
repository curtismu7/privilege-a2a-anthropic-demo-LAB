import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import TokenEvidence from "./TokenEvidence.jsx";

afterEach(cleanup);
const hop = (response) => [{ n: 1, from: "main", to: "analyst", request: "", response }];

describe("lab-owned token evidence", () => {
  it("explains a stubbed Real run whose only credentials are agent keys, with no zero or refresh promise", () => {
    render(<TokenEvidence hops={hop("")} shown={hop({ body: { access_token: "<hidden>" }, provenance: "Opaque credential: the lab never returns its value." })} mode="real" selected={null} onSelect={() => {}} />);
    expect(screen.getByTestId("agent-keys-only")).toHaveTextContent("opaque agent keys only; no delegated user token was reported");
    expect(screen.getByTestId("token-card-1")).toHaveTextContent("Masked by the lab");
    expect(screen.getByTestId("tokens-mode-decode")).toBeTruthy();
    expect(screen.getByTestId("tokens-mode-encode")).toBeTruthy();
    expect(screen.queryByTestId("tokens-empty")).toBeNull();
    expect(screen.queryByText("0 tokens in this run, in the order they first appeared.")).toBeNull();
  });
  it("retains validated decoded evidence in Real and does not invent delegated metadata", () => {
    render(<TokenEvidence hops={hop("")} shown={hop({ body: { access_token: { header: { alg: "RS256" }, claims: { iss: "https://agent.example", sub: "agent" }, signature: "[masked]" } } })} mode="real" selected={null} onSelect={() => {}} />);
    expect(screen.getByTestId("token-card-1")).toHaveTextContent("agent.example");
    expect(screen.queryByTestId("agent-keys-only")).toBeNull();
    expect(screen.queryByText(/delegated user token/)).toBeNull();
    expect(document.querySelectorAll('[data-testid^="token-card-"]')).toHaveLength(1);
  });
  it("keeps the ordinary Mock empty state and does not claim a pre-run Real run is key-only", () => {
    const { rerender } = render(<TokenEvidence hops={[]} shown={[]} mode="real" selected={null} onSelect={() => {}} />);
    expect(screen.queryByTestId("agent-keys-only")).toBeNull();
    rerender(<TokenEvidence hops={hop("")} shown={hop("upstream error")} mode="real" selected={null} onSelect={() => {}} />);
    expect(screen.queryByTestId("agent-keys-only")).toBeNull();
    expect(screen.getByTestId("tokens-empty")).toHaveTextContent("Run a use case");
    rerender(<TokenEvidence hops={hop("")} shown={hop("")} mode="mock" selected={null} onSelect={() => {}} />);
    expect(screen.getByTestId("tokens-empty")).toHaveTextContent("Run a use case");
    expect(screen.queryByTestId("agent-keys-only")).toBeNull();
  });
});

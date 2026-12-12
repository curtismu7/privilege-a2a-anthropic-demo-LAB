import React from "react";
import TokensView from "./agent-run/TokensView.jsx";
import { tokensOf } from "./agent-run/tokenChain.js";

// Use the server's validated TokenView marker, not a masked token's absence of claims, to identify opaque agent keys.
const opaqueKeyOnly = (hops) => {
  const responses = hops.flatMap((hop) => hop.response && typeof hop.response === "object" ? [hop.response] : []);
  let keys = 0;
  const visit = (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    if (value.provenance === "Opaque credential: the lab never returns its value." && value.body?.access_token === "<hidden>") keys += 1;
    for (const child of Object.values(value)) visit(child);
  };
  responses.forEach(visit);
  return keys > 0;
};

export function AgentKeyNote({ shown, mode }) {
  // A nonempty masked-token list prevents the kit's empty state; it does not by itself establish an opaque-key run.
  const keysOnly = mode === "real" && shown.length > 0 && tokensOf(shown).length > 0 && tokensOf(shown).every((token) => token.masked) && opaqueKeyOnly(shown);
  return keysOnly ? <p className="ev-muted" data-testid="agent-keys-only">This run used opaque agent keys only; no delegated user token was reported.</p> : null;
}

export default function TokenEvidence({ hops = [], shown = [], mode, ...viewProps }) {
  // Keep the kit's masked card, decoder/encoder and step selection; explain only the positively established key-only run.
  return <><TokensView {...viewProps} shown={shown} hops={hops} /><AgentKeyNote shown={shown} mode={mode} /></>;
}

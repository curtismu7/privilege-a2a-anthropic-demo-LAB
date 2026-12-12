// Only the server's decoded TokenView becomes evidence. Opaque keys stay a mask; no raw bearer value or signature is carried.
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
export function tokenResponse(token) {
  if (record(token) && token.kind === "jwt" && record(token.header) && record(token.claims) && token.signature === "hidden" && !("raw" in token)) {
    // One decoded token, in the kit's header + payload pair. The server's `claims` name stays at its TokenView boundary;
    // a separate `claims` sibling would make tokenChain mask the header and drop its formatted pane.
    return { body: { access_token: { header: token.header, payload: token.claims, signature: "[masked]" } }, provenance: "Decoded fields only. The raw token and its signature are not returned." };
  }
  if (record(token) && token.kind === "opaque" && Number.isInteger(token.length) && token.length >= 0) return { body: { access_token: "<hidden>" }, provenance: "Opaque credential: the lab never returns its value." };
  return null;
}

// Redact the credential together with its recorded response, rather than choosing one and discarding the other.
export function withTokenResponse(upstream, safeToken) {
  if (!safeToken) return upstream;
  if (!record(upstream)) return { ...safeToken, ...(upstream ? { agentResponse: upstream } : {}) };
  const body = record(upstream.body) ? { ...upstream.body, ...safeToken.body } : { ...safeToken.body, ...(upstream.body ? { agentResponse: upstream.body } : {}) };
  return { ...upstream, ...safeToken, body };
}

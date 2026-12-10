// Only the server's decoded TokenView becomes evidence. Opaque keys stay a mask; no raw bearer value or signature is carried.
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
export function tokenResponse(token) {
  if (record(token) && token.kind === "jwt" && record(token.header) && record(token.claims) && token.signature === "hidden" && !("raw" in token)) {
    // Do not add `payload`: tokenChain already finds `claims`; `payload` would make the same token a second card.
    return { body: { access_token: { header: token.header, claims: token.claims, signature: "[masked]" } }, provenance: "Decoded fields only. The raw token and its signature are not returned." };
  }
  if (record(token) && token.kind === "opaque" && Number.isInteger(token.length) && token.length >= 0) return { body: { access_token: "<hidden>" }, provenance: "Opaque credential: the lab never returns its value." };
  return null;
}

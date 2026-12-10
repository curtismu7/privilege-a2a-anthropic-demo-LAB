import { describe, expect, it } from "vitest";
import { tokenResponse } from "./tokenResponse.js";

const jwt = { kind: "jwt", header: { alg: "RS256" }, claims: { iss: "https://issuer.example", sub: "agent" }, signature: "hidden" };

describe("validated redacted token evidence", () => {
  it("maps a decoded token without its credential, and masks an opaque agent key", () => {
    expect(tokenResponse(jwt).body.access_token).toEqual({ header: { alg: "RS256" }, payload: jwt.claims, signature: "[masked]" });
    expect(tokenResponse(jwt).body.access_token).not.toHaveProperty("claims");
    expect(tokenResponse({ kind: "opaque", length: 42 }).body.access_token).toBe("<hidden>");
    expect(JSON.stringify(tokenResponse(jwt))).not.toContain("secret");
  });
  it("drops raw or malformed token views instead of putting them in evidence", () => {
    expect(tokenResponse({ kind: "jwt", raw: "raw-secret", signature: "raw-signature" })).toBeNull();
    expect(tokenResponse({ ...jwt, header: "not an object" })).toBeNull();
    expect(tokenResponse({ ...jwt, raw: "raw-secret" })).toBeNull();
    expect(tokenResponse({ ...jwt, signature: "raw-signature" })).toBeNull();
    expect(tokenResponse({ kind: "unknown" })).toBeNull();
    expect(tokenResponse({ kind: "opaque" })).toBeNull();
    expect(tokenResponse(null)).toBeNull();
  });
});

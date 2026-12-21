import assert from "node:assert/strict";
import { test } from "node:test";

import { isOAuthProvider, mapOAuthIdentity, pkceChallenge, safeReturnPath } from "../dist/oauth.js";

test("the three providers are recognised by their short names", () => {
  assert.deepEqual(["google", "apple", "github"].map(isOAuthProvider), [true, true, true]);
  assert.equal(isOAuthProvider("facebook"), false);
  assert.equal(isOAuthProvider("GOOGLE"), false);
});

test("mapOAuthIdentity maps the provider identity, not a query parameter", () => {
  const record = mapOAuthIdentity("github", {
    id: "supabase-user-1",
    email: "Person@Example.com",
    identities: [
      {
        provider: "github",
        id: "1234567",
        identity_data: { email: "person@example.com", full_name: "Person Example", avatar_url: "https://example.com/a.png" },
      },
    ],
  });
  assert.deepEqual(record, {
    userId: "supabase-user-1",
    provider: "github",
    subject: "1234567",
    email: "person@example.com",
    displayName: "Person Example",
    avatarUrl: "https://example.com/a.png",
  });
  assert.equal(mapOAuthIdentity("google", {}), null);
});

test("pkceChallenge is base64url SHA-256 (RFC 7636 vector shape)", async () => {
  const challenge = await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
  assert.equal(challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("safeReturnPath refuses another origin", () => {
  assert.equal(safeReturnPath("/dashboard?welcome=1", "/x"), "/dashboard?welcome=1");
  assert.equal(safeReturnPath("//evil.example", "/x"), "/x");
  assert.equal(safeReturnPath("https://evil.example", "/x"), "/x");
});

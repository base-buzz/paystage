import { describe, expect, it } from "vitest";
import {
  PASS_AUTHENTICATION_TOKEN_MIN_LENGTH,
  authenticatePassToken,
  passTokenEquals,
  presentedPassToken,
} from "../src/pass-auth.js";

/**
 * The per-pass credential rules (#1038), tested apart from the routes:
 *  - the scheme is parsed, not guessed;
 *  - a token for one pass never equals another's;
 *  - a stored value below the 16-character floor is refused even when the caller presents the same value.
 *
 * A timing claim is not asserted here — a unit test cannot measure it reliably. The implementation hashes
 * both sides and XORs every digest byte without an early exit; the check is the construction, not the clock.
 */

const TOKEN = "a".repeat(64);
const OTHER = "b".repeat(64);

describe("presentedPassToken", () => {
  it("accepts ApplePass and Bearer, case-insensitively, and nothing else", () => {
    expect(presentedPassToken(`ApplePass ${TOKEN}`)).toBe(TOKEN);
    expect(presentedPassToken(`applepass ${TOKEN}`)).toBe(TOKEN);
    expect(presentedPassToken(`Bearer ${TOKEN}`)).toBe(TOKEN);
    expect(presentedPassToken("Basic abc")).toBeNull();
    expect(presentedPassToken("ApplePass")).toBeNull();
    expect(presentedPassToken(undefined)).toBeNull();
  });
});

describe("passTokenEquals", () => {
  it("is true only for the exact token", async () => {
    expect(await passTokenEquals(TOKEN, TOKEN)).toBe(true);
    expect(await passTokenEquals(TOKEN, OTHER)).toBe(false);
    expect(await passTokenEquals(TOKEN.slice(0, -1), TOKEN)).toBe(false);
    expect(await passTokenEquals("", TOKEN)).toBe(false);
  });
});

describe("authenticatePassToken", () => {
  it("accepts the stored token through the ApplePass header", async () => {
    expect(await authenticatePassToken(`ApplePass ${TOKEN}`, TOKEN)).toBe(true);
  });

  it("refuses a missing header, a different token and a token of another length", async () => {
    expect(await authenticatePassToken(undefined, TOKEN)).toBe(false);
    expect(await authenticatePassToken(`ApplePass ${OTHER}`, TOKEN)).toBe(false);
    expect(await authenticatePassToken(`ApplePass ${TOKEN.slice(0, 16)}`, TOKEN)).toBe(false);
  });

  it("refuses a stored token shorter than the 16-character floor, even when it matches exactly", async () => {
    const short = "a".repeat(PASS_AUTHENTICATION_TOKEN_MIN_LENGTH - 1);
    expect(await authenticatePassToken(`ApplePass ${short}`, short)).toBe(false);
    const minimum = "a".repeat(PASS_AUTHENTICATION_TOKEN_MIN_LENGTH);
    expect(await authenticatePassToken(`ApplePass ${minimum}`, minimum)).toBe(true);
  });

  it("refuses a null or blank stored token instead of treating it as open", async () => {
    expect(await authenticatePassToken(`ApplePass ${TOKEN}`, null)).toBe(false);
    expect(await authenticatePassToken(`ApplePass ${TOKEN}`, undefined)).toBe(false);
    expect(await authenticatePassToken(`ApplePass ${" ".repeat(32)}`, " ".repeat(32))).toBe(false);
  });
});

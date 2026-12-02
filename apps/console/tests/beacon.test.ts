import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  BEACON_NONCE_PATTERN,
  MAX_BEACON_POINTS,
  beaconNonceKey,
  canonicalBeaconPayload,
  signBeacon,
  utcDay,
  validatePlayerHandle,
  verifyBeacon,
  type BeaconPayload,
} from "@/lib/beacon";

/**
 * The beacon's two jobs that cannot be lost in a refactor: a signed packet for another day or another player does not
 * verify, and a packet already credited cannot be credited again. The second is the traffic fix — a player who can
 * replay a beacon can turn one request into N requests, which is the request-scored design with extra steps.
 */

const SECRET = "test-secret-not-a-real-key";
const NOW = Date.parse("2026-12-02T12:00:00.000Z");
const DAY = utcDay(NOW);

function payload(over: Partial<BeaconPayload> = {}): BeaconPayload {
  return { player: "ada", day: DAY, points: 42, nonce: "nonce-0123456789abcdef", ...over };
}

function signed(over: Partial<BeaconPayload> = {}) {
  const body = payload(over);
  return { ...body, signature: signBeacon(body, SECRET) };
}

describe("beacon signature", () => {
  it("verifies a packet signed with the server secret", () => {
    const result = verifyBeacon(signed(), { secret: SECRET, now: NOW });
    expect(result).toEqual({ ok: true, payload: payload() });
  });

  it("fails closed when the deployment has no secret", () => {
    expect(verifyBeacon(signed(), { secret: null, now: NOW })).toEqual({ ok: false, reason: "not_configured" });
    expect(verifyBeacon(signed(), { secret: "   ", now: NOW })).toEqual({ ok: false, reason: "not_configured" });
  });

  it("rejects a packet whose points were changed after signing", () => {
    const packet = signed();
    const tampered = { ...packet, points: MAX_BEACON_POINTS };
    expect(verifyBeacon(tampered, { secret: SECRET, now: NOW })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a signature made with a different secret", () => {
    const body = payload();
    const packet = { ...body, signature: signBeacon(body, "some-other-secret") };
    expect(verifyBeacon(packet, { secret: SECRET, now: NOW })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("covers every field in the canonical form", () => {
    const a = canonicalBeaconPayload(payload());
    expect(a).toBe("ada\n2026-12-02\n42\nnonce-0123456789abcdef");
    for (const field of ["player", "day", "points", "nonce"]) {
      const changed = payload({ [field]: field === "points" ? 43 : "different" } as Partial<BeaconPayload>);
      expect(canonicalBeaconPayload(changed)).not.toBe(a);
    }
  });
});

describe("beacon freshness", () => {
  it("accepts today's UTC day and rejects yesterday's", () => {
    expect(verifyBeacon(signed(), { secret: SECRET, now: NOW }).ok).toBe(true);
    const yesterday = verifyBeacon(signed({ day: "2026-12-01" }), { secret: SECRET, now: NOW });
    expect(yesterday).toEqual({ ok: false, reason: "stale_day" });
  });

  it("uses the UTC day, not the local one", () => {
    // 00:30 UTC on 2 December is still 1 December in the Americas; the beacon day is 2026-12-02.
    const early = Date.parse("2026-12-02T00:30:00.000Z");
    expect(utcDay(early)).toBe("2026-12-02");
    expect(verifyBeacon(signed({ day: "2026-12-02" }), { secret: SECRET, now: early }).ok).toBe(true);
    expect(verifyBeacon(signed({ day: "2026-12-01" }), { secret: SECRET, now: early }).ok).toBe(false);
  });
});

describe("beacon replay", () => {
  it("rejects a nonce the seen store already holds, even with a valid signature", () => {
    const packet = signed();
    const seen = new Set([beaconNonceKey(packet.player, packet.nonce)]);
    expect(verifyBeacon(packet, { secret: SECRET, now: NOW, seenNonces: seen })).toEqual({
      ok: false,
      reason: "replayed_nonce",
    });
  });

  it("accepts the first sighting of the same nonce and rejects the second", () => {
    const packet = signed();
    const seen = new Set<string>();
    const first = verifyBeacon(packet, { secret: SECRET, now: NOW, seenNonces: seen });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    seen.add(beaconNonceKey(first.payload.player, first.payload.nonce));
    expect(verifyBeacon(packet, { secret: SECRET, now: NOW, seenNonces: seen })).toEqual({
      ok: false,
      reason: "replayed_nonce",
    });
  });

  it("scopes a nonce to its player", () => {
    const seen = new Set([beaconNonceKey("ada", "nonce-0123456789abcdef")]);
    const other = signed({ player: "bob" });
    expect(verifyBeacon(other, { secret: SECRET, now: NOW, seenNonces: seen }).ok).toBe(true);
  });
});

describe("the identifier is a handle, not a tracker", () => {
  it("accepts player-chosen handles", () => {
    for (const handle of ["ada", "x402-pilot", "pump.01", "a_b"]) {
      expect(validatePlayerHandle(handle), handle).toBe(true);
    }
  });

  it("refuses an email, a wallet address and an IP literal", () => {
    for (const bad of [
      "ada@example.com",
      "0x1111111111111111111111111111111111111111",
      "192.168.0.1",
      "::1",
      "  ",
      "a".repeat(33),
    ]) {
      expect(validatePlayerHandle(bad), bad).toBe(false);
    }
  });

  it("rejects a packet whose player is not a handle before it reaches the signature", () => {
    const body = payload({ player: "ada@example.com" });
    const packet = { ...body, signature: signBeacon(body, SECRET) };
    expect(verifyBeacon(packet, { secret: SECRET, now: NOW })).toEqual({ ok: false, reason: "invalid_payload" });
  });

  it("rejects points outside the integer range and a nonce that is too short", () => {
    expect(verifyBeacon(signed({ points: -1 }), { secret: SECRET, now: NOW })).toEqual({
      ok: false,
      reason: "invalid_payload",
    });
    expect(verifyBeacon(signed({ points: MAX_BEACON_POINTS + 1 }), { secret: SECRET, now: NOW })).toEqual({
      ok: false,
      reason: "invalid_payload",
    });
    expect(verifyBeacon(signed({ points: 1.5 }), { secret: SECRET, now: NOW })).toEqual({
      ok: false,
      reason: "invalid_payload",
    });
    const short = "short";
    expect(BEACON_NONCE_PATTERN.test(short)).toBe(false);
    expect(verifyBeacon(signed({ nonce: short }), { secret: SECRET, now: NOW })).toEqual({
      ok: false,
      reason: "invalid_payload",
    });
  });
});

describe("the committed schema carries the replay gate", () => {
  it("has a unique constraint on (player, nonce) and one on (player, day)", () => {
    const sql = readFileSync(new URL("../sql/arena_beacons.sql", import.meta.url), "utf8");
    expect(sql).toMatch(/unique\s*\(player,\s*nonce\)/i);
    expect(sql).toMatch(/unique\s*\(player,\s*day\)/i);
  });
});

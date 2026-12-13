import { describe, expect, it } from "vitest";
import { createMemoryPassRegistrationStore } from "../src/pass-registration-store.js";
import { notifyPassUpdated, pushRegistration, unavailablePassPushClient } from "../src/pass-push.js";

/**
 * The APNs push boundary (#719), kept beside the web-service tests it belongs to.
 *
 * Push is not implemented in this container, and these tests pin the honest failure rather than a green
 * success: the updated tag still moves, so the phone finds the change on its next fetch, but `delivered` is
 * false and the missing credential is named.
 */

const PASS_TYPE = "pass.app.vouchguard";
const SERIAL = "vch_0123456789abcdefghij_KL";
const DEVICE = "device-library-identifier-1";

describe("push is a boundary, not a fabricated success", () => {
  it("returns push_unavailable and moves the updated tag anyway", async () => {
    const store = createMemoryPassRegistrationStore([
      {
        deviceLibraryIdentifier: DEVICE,
        pushToken: "apns-token-1",
        passTypeIdentifier: PASS_TYPE,
        serialNumber: SERIAL,
        updatedTag: "2026-12-05T09:00:00.000Z",
        updatedAt: "2026-12-05T09:00:00.000Z",
      },
    ]);
    const result = await notifyPassUpdated(
      store,
      unavailablePassPushClient("no APNs key in this container"),
      PASS_TYPE,
      SERIAL,
      "2026-12-05T10:00:00.000Z",
    );
    expect(result.registrations).toBe(1);
    expect(result.delivered).toBe(false);
    expect(result.pushes).toEqual([
      { ok: false, deviceToken: "apns-token-1", reason: "push_unavailable", detail: "no APNs key in this container" },
    ]);
    // The tag moved, so the phone finds the change on its next fetch even though nobody pushed it.
    expect((await store.listForPass(PASS_TYPE, SERIAL))[0]?.updatedTag).toBe("2026-12-05T10:00:00.000Z");
  });

  it("pushes one known registration through the same boundary", async () => {
    const result = await pushRegistration(unavailablePassPushClient(), {
      deviceLibraryIdentifier: DEVICE,
      pushToken: "apns-token-1",
      passTypeIdentifier: PASS_TYPE,
      serialNumber: SERIAL,
      updatedTag: "2026-12-05T09:00:00.000Z",
      updatedAt: "2026-12-05T09:00:00.000Z",
    });
    expect(result).toMatchObject({ ok: false, reason: "push_unavailable" });
  });
});

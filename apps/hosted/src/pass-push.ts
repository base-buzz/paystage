/**
 * The APNs push boundary (#719).
 *
 * When a pass's state changes, the server tells APNs to wake Wallet with the device's push token, and
 * Wallet then re-fetches the pass from the web service. That is the only mechanism that makes
 * "remaining today" and `REVOKED` true on a phone without the holder opening the app.
 *
 * **No APNs credential exists in this container.** The vault holds the Pass Type ID certificate used to
 * sign the `.pkpass`, but a Wallet push needs an APNs **authentication key** (`.p8`, `APNS_KEY_ID`) and
 * the Apple **team id**, and the provider API speaks HTTP/2. Neither the key nor an HTTP/2 client is
 * available here, and the Pass Type ID certificate is not a substitute: a certificate-signed PKCS#7 pass
 * is not an APNs provider token.
 *
 * So this file implements the **boundary** and a truthful failure, not a push:
 *
 *  - `PassPushClient` is the named seam a real implementation slots into;
 *  - `unavailablePassPushClient()` returns `{ ok: false, reason: "push_unavailable", ... }` naming the
 *    missing credential;
 *  - `notifyPassUpdated()` performs the store side of an update (move the tag) and reports the push
 *    result per registration. A caller must treat `push_unavailable` as "the phone will not learn yet",
 *    never as success.
 *
 * No fabricated success is provided on purpose: a client that resolves `{ ok: true }` without contacting APNs would
 * turn a missing credential into a green test and a product claim that is false.
 */

import type { PassRegistration, PassRegistrationStore } from "./pass-registration-store.js";

/** What one push needs. `topic` is the pass type identifier; APNs calls it the topic. */
export interface PassPushMessage {
  deviceToken: string;
  topic: string;
  /** Opaque JSON payload; an empty payload means "pass changed, fetch it". */
  payload: Record<string, unknown>;
}

export type PassPushResult =
  | { ok: true; deviceToken: string; apnsId: string | null }
  | { ok: false; deviceToken: string; reason: "push_unavailable" | "push_failed"; detail: string };

/** The seam. A real provider implementation belongs behind this interface, not in the route. */
export interface PassPushClient {
  send(message: PassPushMessage): Promise<PassPushResult>;
}

/**
 * The client this container can honestly provide: it cannot push, and says why.
 *
 * `reason: "push_unavailable"` is stable so a caller can branch on it; `detail` names the missing
 * credential for the person reading the report.
 */
export function unavailablePassPushClient(detail = "No APNs authentication key is provisioned in this deployment; Wallet cannot be woken."): PassPushClient {
  return {
    async send(message: PassPushMessage): Promise<PassPushResult> {
      return { ok: false, deviceToken: message.deviceToken, reason: "push_unavailable", detail };
    },
  };
}

export interface NotifyPassUpdatedResult {
  /** Subscriptions whose tag moved (and whose devices should be pushed). */
  registrations: number;
  pushes: PassPushResult[];
  /** True only when every targeted device was actually pushed. A missing credential makes this false. */
  delivered: boolean;
}

/**
 * Move the pass's updated tag and push every registered device.
 *
 * The tag moves first, so even when APNs is unavailable the next list/fetch a device makes will see the
 * new tag. That is the difference between "nobody told the phone" and "the phone cannot ever find out":
 * the store is updated either way, and the result says the push did not happen.
 */
export async function notifyPassUpdated(
  store: PassRegistrationStore,
  push: PassPushClient,
  passTypeIdentifier: string,
  serialNumber: string,
  updatedTag: string,
  payload: Record<string, unknown> = {},
): Promise<NotifyPassUpdatedResult> {
  await store.markUpdated(passTypeIdentifier, serialNumber, updatedTag);
  const registrations = await store.listForPass(passTypeIdentifier, serialNumber);
  const pushes = await Promise.all(registrations.map((registration) => pushRegistration(push, registration, payload)));
  return {
    registrations: registrations.length,
    pushes,
    delivered: registrations.length > 0 && pushes.every((result) => result.ok),
  };
}

/**
 * Push one known registration. This is the helper a spend/revocation caller uses when it already has the
 * rows; `notifyPassUpdated` above is the fan-out placeholder and deliberately reports no targets.
 */
export async function pushRegistration(
  push: PassPushClient,
  registration: PassRegistration,
  payload: Record<string, unknown> = {},
): Promise<PassPushResult> {
  return push.send({
    deviceToken: registration.pushToken,
    topic: registration.passTypeIdentifier,
    payload,
  });
}

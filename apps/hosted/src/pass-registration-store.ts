/**
 * The PassKit device registration store (#719).
 *
 * Wallet calls the pass web service with a **device library identifier**, the **push token** APNs issued
 * to that device, the pass type and the serial. The server keeps one row per
 * (device, pass type, serial), plus an `updated_tag` it can compare to `passesUpdatedSince` and to the
 * `Last-Modified` header. A registration is not a pass: it is one device saying "tell me when this
 * serial changes".
 *
 * Two rules are load-bearing:
 *
 *  1. **The unique key is the device+pass type+serial triple.** A re-registration is an update of the
 *     push token, not a second row. Apple's contract distinguishes a new registration (201) from an
 *     existing one (200), so `register` reports which happened rather than collapsing the two.
 *  2. **A push token is a device credential, not a log line.** No adapter returns it except to the
 *     caller that sends the APNs push; the route never echoes it and nothing here logs a body.
 *
 * The Supabase adapter uses the REST endpoint directly, matching `mandate-store.ts` and
 * `payee-observation-store.ts` (no `@supabase/supabase-js` in the Worker bundle). The memory adapter
 * exists so the endpoint and the round-trip are tested without a database. Nothing is committed as a
 * JSONL fixture: a push token is exactly the kind of value that must not land in git.
 *
 * DDL: `apps/hosted/sql/pass_registrations.sql`. Apply by hand; this repository forbids tracked
 * migrations under `supabase/migrations/`.
 */

export const PASS_REGISTRATIONS_TABLE = "pass_registrations";

/** One device's subscription to one pass serial. */
export interface PassRegistration {
  deviceLibraryIdentifier: string;
  pushToken: string;
  passTypeIdentifier: string;
  serialNumber: string;
  /**
   * The tag the device sends back as `passesUpdatedSince` and the route turns into `Last-Modified`.
   * ISO 8601 in this implementation; Apple treats it as an opaque string, so its spelling is ours.
   */
  updatedTag: string;
  /** When the tag last moved. Kept beside it so a human can read a row without decoding the tag. */
  updatedAt: string;
}

/** The identity of one registration. */
export interface PassRegistrationKey {
  deviceLibraryIdentifier: string;
  passTypeIdentifier: string;
  serialNumber: string;
}

export type RegisterResult = "created" | "existing";

export interface PassRegistrationStore {
  /** Insert or refresh one device's subscription. A duplicate is "existing", never a second row. */
  register(registration: PassRegistration): Promise<RegisterResult>;
  /** Remove one subscription. `true` when a row was deleted; a repeated delete is a successful no-op. */
  unregister(key: PassRegistrationKey): Promise<boolean>;
  /** One subscription, or null. */
  get(key: PassRegistrationKey): Promise<PassRegistration | null>;
  /** Every subscription for a device and pass type, newest tag first. */
  list(deviceLibraryIdentifier: string, passTypeIdentifier: string): Promise<PassRegistration[]>;
  /** Every device subscribed to one pass serial — the fan-out list for a state-change push. */
  listForPass(passTypeIdentifier: string, serialNumber: string): Promise<PassRegistration[]>;
  /**
   * Move the tag for every device registered to one pass serial. This is the "the pass changed" write:
   * it returns how many subscriptions were touched, which is also how many pushes an update would
   * target.
   */
  markUpdated(passTypeIdentifier: string, serialNumber: string, updatedTag: string): Promise<number>;
}

export interface PassRegistrationStorageEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === "string" && value.length > 0;
}

function headers(key: string): Record<string, string> {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    Accept: "application/json",
  };
}

function keyOf(key: PassRegistrationKey): string {
  return `${key.deviceLibraryIdentifier}\u0000${key.passTypeIdentifier}\u0000${key.serialNumber}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A stored row, shape-checked. A malformed row is an outage, not a registration with empty fields. */
function toRegistration(value: unknown): PassRegistration {
  if (!isRecord(value)) throw new Error("pass registration row is not an object");
  for (const field of [
    "device_library_identifier",
    "push_token",
    "pass_type_identifier",
    "serial_number",
    "updated_tag",
    "updated_at",
  ] as const) {
    if (typeof value[field] !== "string" || value[field] === "") {
      throw new Error(`pass registration row has no ${field}`);
    }
  }
  return {
    deviceLibraryIdentifier: value.device_library_identifier as string,
    pushToken: value.push_token as string,
    passTypeIdentifier: value.pass_type_identifier as string,
    serialNumber: value.serial_number as string,
    updatedTag: value.updated_tag as string,
    updatedAt: value.updated_at as string,
  };
}

const SELECT = "device_library_identifier,push_token,pass_type_identifier,serial_number,updated_tag,updated_at";

function filters(params: Record<string, string>): string {
  const query = new URLSearchParams(params);
  return query.toString();
}

/**
 * A Supabase REST-backed store, or undefined when this deployment has no storage configured.
 * `undefined` is the route's "not configured" state, answered with a named 503 rather than a silent
 * in-memory registration that disappears with the process.
 */
export function supabasePassRegistrationStore(env: PassRegistrationStorageEnv): PassRegistrationStore | undefined {
  const rawUrl = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(rawUrl) || !nonEmpty(key)) return undefined;
  const endpoint = `${rawUrl.replace(/\/+$/, "")}/rest/v1/${PASS_REGISTRATIONS_TABLE}`;

  return {
    async register(registration: PassRegistration): Promise<RegisterResult> {
      const body = {
        device_library_identifier: registration.deviceLibraryIdentifier,
        push_token: registration.pushToken,
        pass_type_identifier: registration.passTypeIdentifier,
        serial_number: registration.serialNumber,
        updated_tag: registration.updatedTag,
        updated_at: registration.updatedAt,
      };
      // Insert first: a 409 means the triple already exists, and then the push token and tag are
      // refreshed with a PATCH. Upserting first would always answer 201 and lose Apple's 200.
      const insert = await fetch(endpoint, {
        method: "POST",
        headers: {
          ...headers(key),
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify(body),
      });
      if (insert.ok) return "created";
      if (insert.status !== 409) throw new Error(`pass registration insert failed (HTTP ${insert.status})`);

      const patch = await fetch(
        `${endpoint}?${filters({
          device_library_identifier: `eq.${registration.deviceLibraryIdentifier}`,
          pass_type_identifier: `eq.${registration.passTypeIdentifier}`,
          serial_number: `eq.${registration.serialNumber}`,
        })}`,
        {
          method: "PATCH",
          headers: {
            ...headers(key),
            "Content-Type": "application/json",
            Prefer: "return=representation",
          },
          body: JSON.stringify({
            push_token: registration.pushToken,
            updated_tag: registration.updatedTag,
            updated_at: registration.updatedAt,
          }),
        },
      );
      if (!patch.ok) throw new Error(`pass registration refresh failed (HTTP ${patch.status})`);
      return "existing";
    },

    async unregister(registrationKey: PassRegistrationKey): Promise<boolean> {
      const res = await fetch(
        `${endpoint}?${filters({
          device_library_identifier: `eq.${registrationKey.deviceLibraryIdentifier}`,
          pass_type_identifier: `eq.${registrationKey.passTypeIdentifier}`,
          serial_number: `eq.${registrationKey.serialNumber}`,
        })}`,
        {
          method: "DELETE",
          headers: { ...headers(key), Prefer: "return=representation" },
        },
      );
      if (!res.ok) throw new Error(`pass registration delete failed (HTTP ${res.status})`);
      const rows = (await res.json()) as unknown;
      return Array.isArray(rows) && rows.length > 0;
    },

    async get(registrationKey: PassRegistrationKey): Promise<PassRegistration | null> {
      const res = await fetch(
        `${endpoint}?${filters({
          select: SELECT,
          device_library_identifier: `eq.${registrationKey.deviceLibraryIdentifier}`,
          pass_type_identifier: `eq.${registrationKey.passTypeIdentifier}`,
          serial_number: `eq.${registrationKey.serialNumber}`,
          limit: "1",
        })}`,
        { headers: { ...headers(key), Prefer: "count=none" } },
      );
      if (!res.ok) throw new Error(`pass registration read failed (HTTP ${res.status})`);
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) throw new Error("pass registration read returned a non-array body");
      return rows.length === 0 ? null : toRegistration(rows[0]);
    },

    async list(deviceLibraryIdentifier: string, passTypeIdentifier: string): Promise<PassRegistration[]> {
      const res = await fetch(
        `${endpoint}?${filters({
          select: SELECT,
          device_library_identifier: `eq.${deviceLibraryIdentifier}`,
          pass_type_identifier: `eq.${passTypeIdentifier}`,
          order: "updated_tag.asc",
        })}`,
        { headers: { ...headers(key), Prefer: "count=none" } },
      );
      if (!res.ok) throw new Error(`pass registration list failed (HTTP ${res.status})`);
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) throw new Error("pass registration list returned a non-array body");
      return rows.map(toRegistration);
    },

    async listForPass(passTypeIdentifier: string, serialNumber: string): Promise<PassRegistration[]> {
      const res = await fetch(
        `${endpoint}?${filters({
          select: SELECT,
          pass_type_identifier: `eq.${passTypeIdentifier}`,
          serial_number: `eq.${serialNumber}`,
          order: "updated_tag.asc",
        })}`,
        { headers: { ...headers(key), Prefer: "count=none" } },
      );
      if (!res.ok) throw new Error(`pass registration fan-out read failed (HTTP ${res.status})`);
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) throw new Error("pass registration fan-out read returned a non-array body");
      return rows.map(toRegistration);
    },

    async markUpdated(passTypeIdentifier: string, serialNumber: string, updatedTag: string): Promise<number> {
      const res = await fetch(
        `${endpoint}?${filters({
          pass_type_identifier: `eq.${passTypeIdentifier}`,
          serial_number: `eq.${serialNumber}`,
        })}`,
        {
          method: "PATCH",
          headers: {
            ...headers(key),
            "Content-Type": "application/json",
            Prefer: "return=representation",
          },
          body: JSON.stringify({ updated_tag: updatedTag, updated_at: new Date().toISOString() }),
        },
      );
      if (!res.ok) throw new Error(`pass registration tag update failed (HTTP ${res.status})`);
      const rows = (await res.json()) as unknown;
      return Array.isArray(rows) ? rows.length : 0;
    },
  };
}

/**
 * In-memory store for tests and local wiring checks. It applies the same key and the same
 * created/existing rule as the Supabase adapter, so a test here exercises the route's real contract.
 */
export function createMemoryPassRegistrationStore(seed: PassRegistration[] = []): PassRegistrationStore {
  const rows = new Map<string, PassRegistration>();
  for (const registration of seed) rows.set(keyOf(registration), { ...registration });

  return {
    async register(registration: PassRegistration): Promise<RegisterResult> {
      const key = keyOf(registration);
      if (rows.has(key)) {
        rows.set(key, { ...registration });
        return "existing";
      }
      rows.set(key, { ...registration });
      return "created";
    },

    async unregister(registrationKey: PassRegistrationKey): Promise<boolean> {
      return rows.delete(keyOf(registrationKey));
    },

    async get(registrationKey: PassRegistrationKey): Promise<PassRegistration | null> {
      return rows.get(keyOf(registrationKey)) ?? null;
    },

    async list(deviceLibraryIdentifier: string, passTypeIdentifier: string): Promise<PassRegistration[]> {
      return [...rows.values()]
        .filter(
          (row) =>
            row.deviceLibraryIdentifier === deviceLibraryIdentifier &&
            row.passTypeIdentifier === passTypeIdentifier,
        )
        .sort((a, b) => a.updatedTag.localeCompare(b.updatedTag));
    },

    async listForPass(passTypeIdentifier: string, serialNumber: string): Promise<PassRegistration[]> {
      return [...rows.values()]
        .filter((row) => row.passTypeIdentifier === passTypeIdentifier && row.serialNumber === serialNumber)
        .sort((a, b) => a.updatedTag.localeCompare(b.updatedTag));
    },

    async markUpdated(passTypeIdentifier: string, serialNumber: string, updatedTag: string): Promise<number> {
      let touched = 0;
      for (const [key, row] of rows) {
        if (row.passTypeIdentifier === passTypeIdentifier && row.serialNumber === serialNumber) {
          rows.set(key, { ...row, updatedTag, updatedAt: new Date().toISOString() });
          touched += 1;
        }
      }
      return touched;
    },
  };
}

/**
 * Where a minted `.pkpass` lives, keyed by the pair Apple's web service asks for (#1069).
 *
 * The pass web service (`routes/pass-web-service.ts`) is already the read half: Wallet fetches
 * `/v1/passes/:passTypeId/:serial` and gets the signed archive. Until this module existed, that route
 * answered 404 `pass_not_stored` because nothing wrote an artifact. The mint writes one row here and
 * the same row is what the fetch serves, so "the issued pass appears by serial" is the same fact on
 * both sides rather than two stores that can disagree.
 *
 * The bytes are base64 text rather than `bytea` on purpose: PostgREST represents `bytea` as an
 * escaped string with backend-specific spelling, and a pass that round-trips through a JSON encoder
 * must be byte-identical — the manifest hashes and the signature depend on it.
 *
 * No holder address is stored. `holder_sha256` is `sha256(<salt>:<lower-cased address>)`, matching
 * the vouchguard dashboard's rule; the address exists only in memory between the request and the
 * mail relay.
 */

export const PASS_ARTIFACTS_TABLE = "pass_artifacts";

export interface PassArtifactRecord {
  passTypeIdentifier: string;
  serialNumber: string;
  /** The issuer key row that minted this pass, for audit. Null for a backfill. */
  issuerKeyId: string | null;
  /** Salted SHA-256 of the holder address; never the address. */
  holderSha256: string;
  /** The signed `.pkpass`, base64-encoded exactly as it was produced. */
  bytesBase64: string;
  contentType: string;
  createdAt: string;
  lastModified: string;
}

export type PutResult = "created" | "existing";

export interface PassArtifactStore {
  /**
   * Insert one artifact. A serial is minted once: `existing` means the row was already there and the
   * caller must not email a second pass. The database's primary key is the arbiter, not a read-then-write
   * check, so two concurrent mints cannot both win.
   */
  put(record: PassArtifactRecord): Promise<PutResult>;
  get(passTypeIdentifier: string, serialNumber: string): Promise<PassArtifactRecord | null>;
  /** Idempotent delete, used when delivery fails so a pass that nobody received is not served. */
  remove(passTypeIdentifier: string, serialNumber: string): Promise<void>;
}

export interface PassArtifactStorageEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === "string" && value.length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toRecord(value: unknown): PassArtifactRecord | null {
  if (!isRecord(value)) return null;
  const strings = {
    passTypeIdentifier: value.pass_type_identifier,
    serialNumber: value.serial_number,
    holderSha256: value.holder_sha256,
    bytesBase64: value.bytes_b64,
    contentType: value.content_type,
    createdAt: value.created_at,
    lastModified: value.last_modified,
  };
  for (const [field, candidate] of Object.entries(strings)) {
    if (typeof candidate !== "string" || candidate === "") return null;
    void field;
  }
  return {
    passTypeIdentifier: strings.passTypeIdentifier as string,
    serialNumber: strings.serialNumber as string,
    issuerKeyId: typeof value.issuer_key_id === "string" ? value.issuer_key_id : null,
    holderSha256: strings.holderSha256 as string,
    bytesBase64: strings.bytesBase64 as string,
    contentType: strings.contentType as string,
    createdAt: strings.createdAt as string,
    lastModified: strings.lastModified as string,
  };
}

const SELECT =
  "pass_type_identifier,serial_number,issuer_key_id,holder_sha256,bytes_b64,content_type,created_at,last_modified";

/** A Supabase REST-backed store, or undefined when this deployment has no storage configured. */
export function supabasePassArtifactStore(env: PassArtifactStorageEnv): PassArtifactStore | undefined {
  const rawUrl = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(rawUrl) || !nonEmpty(key)) return undefined;
  const endpoint = `${rawUrl.replace(/\/+$/, "")}/rest/v1/${PASS_ARTIFACTS_TABLE}`;
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    Accept: "application/json",
  };

  return {
    async put(record: PassArtifactRecord): Promise<PutResult> {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
          // Ignore a duplicate and return the empty representation: the primary key decides the race,
          // and an existing serial is a 409 at the route rather than a silent overwrite.
          Prefer: "resolution=ignore-duplicates,return=representation",
        },
        body: JSON.stringify({
          pass_type_identifier: record.passTypeIdentifier,
          serial_number: record.serialNumber,
          issuer_key_id: record.issuerKeyId,
          holder_sha256: record.holderSha256,
          bytes_b64: record.bytesBase64,
          content_type: record.contentType,
          created_at: record.createdAt,
          last_modified: record.lastModified,
        }),
      });
      if (!response.ok) throw new Error(`pass artifact write failed (HTTP ${response.status})`);
      const rows = (await response.json().catch(() => [])) as unknown;
      return Array.isArray(rows) && rows.length > 0 ? "created" : "existing";
    },

    async get(passTypeIdentifier: string, serialNumber: string): Promise<PassArtifactRecord | null> {
      const query = new URLSearchParams({
        select: SELECT,
        pass_type_identifier: `eq.${passTypeIdentifier}`,
        serial_number: `eq.${serialNumber}`,
        limit: "1",
      });
      const response = await fetch(`${endpoint}?${query.toString()}`, { headers });
      if (!response.ok) throw new Error(`pass artifact read failed (HTTP ${response.status})`);
      const body = (await response.json()) as unknown;
      if (!Array.isArray(body)) throw new Error("pass artifact read returned a non-array");
      return body.length === 0 ? null : toRecord(body[0]);
    },

    async remove(passTypeIdentifier: string, serialNumber: string): Promise<void> {
      const query = new URLSearchParams({
        pass_type_identifier: `eq.${passTypeIdentifier}`,
        serial_number: `eq.${serialNumber}`,
      });
      const response = await fetch(`${endpoint}?${query.toString()}`, {
        method: "DELETE",
        headers: { ...headers, Prefer: "return=minimal" },
      });
      if (!response.ok) throw new Error(`pass artifact delete failed (HTTP ${response.status})`);
    },
  };
}

/** In-memory store for tests and a single-process development run. Never the production default. */
export function memoryPassArtifactStore(): PassArtifactStore {
  const rows = new Map<string, PassArtifactRecord>();
  const keyOf = (passTypeIdentifier: string, serialNumber: string) => `${passTypeIdentifier}\u0000${serialNumber}`;
  return {
    async put(record) {
      const key = keyOf(record.passTypeIdentifier, record.serialNumber);
      if (rows.has(key)) return "existing";
      rows.set(key, { ...record });
      return "created";
    },
    async get(passTypeIdentifier, serialNumber) {
      return rows.get(keyOf(passTypeIdentifier, serialNumber)) ?? null;
    },
    async remove(passTypeIdentifier, serialNumber) {
      rows.delete(keyOf(passTypeIdentifier, serialNumber));
    },
  };
}

/**
 * The versioned store the endpoint reads.
 *
 * The ingestion path writes a new `nz_entity_versions` row per pull; the endpoint reads the newest
 * version for an NZBN and nothing else. That is the shape the plan requires: a record is served from
 * storage, not normalised on the request path, so a buyer never pays while the Worker waits on MBIE.
 *
 * The DDL is deliberately **not** under `supabase/migrations/`: this repository forbids tracked schema
 * there (`scripts/check-migrations-private.mjs`). It lives in `apps/hosted/sql/nz_entity.sql` and is
 * applied by hand. The README section says so in the operator's words: apply it yourself, then set
 * the two Supabase bindings.
 *
 * A record is stored as the normaliser's output, including its `licence` and `freshness`. The store
 * refuses a row that has lost either: serving a record with no source date is the failure this
 * product exists to avoid.
 */

import type { NzEntityRecord } from "./normalise.js";
import type { EntityIngestWriter, VersionedRecord } from "./ingest.js";

export type NzEntityStoreResult =
  | { ok: true; record: NzEntityRecord | null }
  | { ok: false; code: "unavailable" | "corrupt"; detail: string };

export interface NzEntityStore {
  /** Newest stored version for an NZBN, or `{ ok: true, record: null }` when none was ingested. */
  get(nzbn: string): Promise<NzEntityStoreResult>;
}

export interface SupabaseEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

function nonEmpty(value: string | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function looksLikeRecord(value: unknown): value is NzEntityRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const freshness = record.freshness;
  const licence = record.licence;
  return (
    freshness !== null &&
    typeof freshness === "object" &&
    typeof (freshness as Record<string, unknown>).verifiedAt === "string" &&
    licence !== null &&
    typeof licence === "object" &&
    (licence as Record<string, unknown>).derived === true
  );
}

/**
 * A Supabase-backed store, or `null` when the deployment has not been pointed at one.
 *
 * `null` is not "no record": it is "this deployment cannot answer". The route turns it into a named
 * 503, before the payment gate, so an unconfigured deployment never takes money for a record it
 * cannot serve.
 */
export function supabaseNzEntityStore(env: SupabaseEnv | undefined): NzEntityStore | null {
  const url = env?.SUPABASE_URL;
  const key = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(url) || !nonEmpty(key)) return null;

  const base = url.replace(/\/$/, "");
  return {
    async get(nzbn: string): Promise<NzEntityStoreResult> {
      let response: Response;
      try {
        response = await fetch(
          `${base}/rest/v1/nz_entity_versions?nzbn=eq.${encodeURIComponent(nzbn)}&order=version.desc&limit=1&select=record`,
          {
            headers: {
              apikey: key,
              Authorization: `Bearer ${key}`,
              Accept: "application/json",
            },
          },
        );
      } catch (error) {
        return {
          ok: false,
          code: "unavailable",
          detail: `The record store did not answer: ${error instanceof Error ? error.message : String(error)}`,
        };
      }

      if (!response.ok) {
        return { ok: false, code: "unavailable", detail: `The record store answered ${response.status}. No record was read.` };
      }

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return { ok: false, code: "unavailable", detail: "The record store returned a body that was not JSON." };
      }
      if (!Array.isArray(body)) {
        return { ok: false, code: "unavailable", detail: "The record store returned a non-array response; no record was read." };
      }
      if (body.length === 0) return { ok: true, record: null };

      const row = body[0];
      const record = row !== null && typeof row === "object" ? (row as Record<string, unknown>).record : undefined;
      if (!looksLikeRecord(record)) {
        return {
          ok: false,
          code: "corrupt",
          detail:
            "A stored row is not a valid entity record (missing freshness.verifiedAt or licence.derived). It was not served or silently repaired.",
        };
      }
      return { ok: true, record };
    },
  };
}

/**
 * The ingestion writer for the same tables.
 *
 * A pull appends a version row, then a diff row only when a fact changed. The version insert and
 * the diff insert are two REST calls rather than one transaction; a diff failure is returned as an
 * error rather than swallowed, because a version with no diff row is a history gap that looks like
 * "nothing changed". Re-running after a partial failure will hit the `(nzbn, version)` primary key,
 * which is the safe failure: deduplicate the pull, do not overwrite the version.
 *
 * Kept beside the reader so the Worker and the scheduled job cannot drift on table or column names.
 */
export function supabaseNzEntityWriter(env: SupabaseEnv | undefined): EntityIngestWriter | null {
  const url = env?.SUPABASE_URL;
  const key = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(url) || !nonEmpty(key)) return null;

  const base = url.replace(/\/$/, "");
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };

  return {
    async latest(nzbn: string) {
      let response: Response;
      try {
        response = await fetch(
          `${base}/rest/v1/nz_entity_versions?nzbn=eq.${encodeURIComponent(nzbn)}&order=version.desc&limit=1&select=version,record`,
          { headers },
        );
      } catch (error) {
        return { ok: false, detail: `The record store did not answer: ${error instanceof Error ? error.message : String(error)}` };
      }
      if (!response.ok) {
        return { ok: false, detail: `The record store answered ${response.status} while reading the latest version.` };
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return { ok: false, detail: "The record store returned a body that was not JSON." };
      }
      if (!Array.isArray(body)) {
        return { ok: false, detail: "The record store returned a non-array response." };
      }
      if (body.length === 0) {
        const empty: VersionedRecord = { version: 0, record: null };
        return { ok: true, value: empty };
      }
      const row = body[0];
      if (row === null || typeof row !== "object") {
        return { ok: false, detail: "The latest-version row was not an object." };
      }
      const version = (row as Record<string, unknown>).version;
      const record = (row as Record<string, unknown>).record;
      if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) {
        return { ok: false, detail: "The latest-version row has no usable version number." };
      }
      if (!looksLikeRecord(record)) {
        return { ok: false, detail: "The latest stored record is missing freshness.verifiedAt or licence.derived." };
      }
      const value: VersionedRecord = { version, record };
      return { ok: true, value };
    },

    async append(input) {
      let versionResponse: Response;
      try {
        versionResponse = await fetch(`${base}/rest/v1/nz_entity_versions`, {
          method: "POST",
          headers: { ...headers, Prefer: "return=minimal" },
          body: JSON.stringify({
            nzbn: input.nzbn,
            version: input.version,
            source_version: input.sourceVersion,
            verified_at: input.verifiedAt,
            payload_sha256: input.payloadSha256,
            record: input.record,
          }),
        });
      } catch (error) {
        return { ok: false, detail: `The record store did not answer the append: ${error instanceof Error ? error.message : String(error)}` };
      }
      if (!versionResponse.ok) {
        return { ok: false, detail: `The record store answered ${versionResponse.status} while appending a version.` };
      }

      if (input.changedFields.length === 0) return { ok: true };

      let diffResponse: Response;
      try {
        diffResponse = await fetch(`${base}/rest/v1/nz_entity_diff`, {
          method: "POST",
          headers: { ...headers, Prefer: "return=minimal" },
          body: JSON.stringify({
            nzbn: input.nzbn,
            from_version: input.version > 1 ? input.version - 1 : null,
            to_version: input.version,
            source_version: input.sourceVersion,
            changed_fields: input.changedFields,
            diff: input.diff,
          }),
        });
      } catch (error) {
        return { ok: false, detail: `The version was stored but the diff write failed: ${error instanceof Error ? error.message : String(error)}` };
      }
      if (!diffResponse.ok) {
        return { ok: false, detail: `The version was stored but the diff write answered ${diffResponse.status}.` };
      }
      return { ok: true };
    },
  };
}

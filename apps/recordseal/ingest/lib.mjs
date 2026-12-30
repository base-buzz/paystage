// Pure helpers for the Recordseal staged-US ingest.
//
// Reads the three staged slices under /srv/warehouse/datasets/recordseal (NY
// property assessment, Chicago traffic crashes, CourtListener dockets), checks
// their hashes and terms against the staged manifest and licence records, and
// builds the SQL that loads recordseal.source_catalog, source_versions and
// raw_records. No network, no database access in this module.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const HEX64_RE = /^[0-9a-f]{64}$/;

// Source definitions. `version` and `licence_id` match the Recordseal US
// register (lane #2177) and the entity-resolution fixtures (lane #2165).
export const SOURCES = [
  {
    source_id: "ny-property-assessment-rolls",
    source_class: "property",
    jurisdiction: "US-NY",
    version: "ny-property-assessment-rolls@2026-12-30",
    licence_id: "ny-property-assessment-rolls-openny-2026-12-30",
    native_id: (d) => `${d.swis_code ?? ""}-${d.print_key_code ?? ""}`,
  },
  {
    source_id: "chicago-traffic-crashes",
    source_class: "traffic",
    jurisdiction: "US-IL-Chicago",
    version: "chicago-traffic-crashes@2026-12-30",
    licence_id: "chicago-traffic-crashes-cot-2026-12-30",
    native_id: (d) => d.crash_record_id ?? "",
  },
  {
    source_id: "courtlistener-dockets-2026-09-30",
    source_class: "court",
    jurisdiction: "US-federal",
    version: "courtlistener-dockets-2026-09-30@2026-12-30",
    licence_id: "courtlistener-dockets-pdm-2026-12-30",
    native_id: (d) => d.id ?? "",
  },
];

export function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function md5Hex(text) {
  return createHash("md5").update(text).digest("hex");
}

export function parseCsvLine(text) {
  const out = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      out.push(field);
      field = "";
    } else {
      field += ch;
    }
  }
  out.push(field);
  return out;
}

export function readJsonl(path) {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line, i) => {
      try {
        return JSON.parse(line);
      } catch (e) {
        throw new Error(`${path}:${i + 1}: invalid JSON (${e.message})`);
      }
    });
}

export function loadLicences(path) {
  const rows = readJsonl(path);
  const byId = new Map();
  for (const row of rows) {
    if (row.record_type !== "licence_record") {
      throw new Error(`licence row ${row.licence_id ?? "?"}: record_type is not licence_record`);
    }
    if (typeof row.licence_id !== "string" || row.licence_id === "") {
      throw new Error("licence row without licence_id");
    }
    if (typeof row.source_id !== "string" || row.source_id === "") {
      throw new Error(`licence row ${row.licence_id}: missing source_id`);
    }
    if (typeof row.terms_sha256 !== "string" || !HEX64_RE.test(row.terms_sha256)) {
      throw new Error(`licence row ${row.licence_id}: missing or invalid terms_sha256`);
    }
    if (byId.has(row.licence_id)) {
      throw new Error(`duplicate licence_id ${row.licence_id}`);
    }
    byId.set(row.licence_id, row);
  }
  return byId;
}

/**
 * Fail closed unless the licence row exists for this source, is not skipped,
 * permits commercial use and redistribution, and its terms_sha256 matches the
 * saved terms file on disk.
 */
export function validateLicence({ source, licence, termsPath }) {
  if (!licence) throw new Error(`${source.source_id}: no licence record ${source.licence_id}`);
  if (licence.source_id !== source.source_id) {
    throw new Error(
      `${source.source_id}: licence ${licence.licence_id} belongs to ${licence.source_id}`,
    );
  }
  if (licence.status === "skipped" || licence.permits?.commercial_use !== true || licence.permits?.redistribution !== true) {
    throw new Error(
      `${source.source_id}: licence ${licence.licence_id} status=${licence.status} does not permit staging (commercial_use/redistribution)`,
    );
  }
  const termsSha = sha256Hex(readFileSync(termsPath));
  if (termsSha !== licence.terms_sha256) {
    throw new Error(
      `${source.source_id}: saved terms ${termsPath} sha256 ${termsSha} != licence terms_sha256 ${licence.terms_sha256}`,
    );
  }
  return termsSha;
}

export function parseSlice(buffer, source, expectedRows) {
  const lines = buffer.toString("utf8").split("\n");
  if (lines.length === 0) throw new Error(`${source.source_id}: empty slice`);
  const header = parseCsvLine(lines[0].replace(/^\ufeff/, ""));
  if (header.length === 0) throw new Error(`${source.source_id}: empty CSV header`);
  const records = [];
  const seen = new Set();
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    const values = parseCsvLine(line);
    if (values.length !== header.length) {
      throw new Error(
        `${source.source_id}: line ${i} has ${values.length} columns, header has ${header.length}`,
      );
    }
    const payload = Object.fromEntries(header.map((key, idx) => [key, values[idx] ?? ""]));
    const nativeId = source.native_id(payload);
    if (typeof nativeId !== "string" || nativeId === "") {
      throw new Error(`${source.source_id}: line ${i} has an empty native_id`);
    }
    if (seen.has(nativeId)) {
      throw new Error(`${source.source_id}: duplicate native_id ${nativeId} at line ${i}`);
    }
    seen.add(nativeId);
    records.push({
      native_id: nativeId,
      raw_sha256: sha256Hex(Buffer.from(line, "utf8")),
      payload,
    });
  }
  if (expectedRows !== undefined && records.length !== expectedRows) {
    throw new Error(
      `${source.source_id}: parsed ${records.length} rows, manifest says ${expectedRows}`,
    );
  }
  return records;
}

/**
 * Validate the staged manifest, provenance, slice file and licence row for one
 * source and return the exact rows to load plus the version metadata.
 */
export function planSource({ stagedDir, source, manifest, rawManifest, licences }) {
  const entry = manifest.find((m) => m.id === source.source_id);
  if (!entry) throw new Error(`${source.source_id}: absent from manifest.jsonl`);
  if (!entry.slice || !entry.slice.path) {
    throw new Error(`${source.source_id}: manifest has no slice path`);
  }
  const rawEntry = rawManifest.entries.find((e) => e.id === source.source_id);
  if (!rawEntry) throw new Error(`${source.source_id}: absent from provenance/raw-manifest.json`);

  const slicePath = join(stagedDir, entry.slice.path);
  const buffer = readFileSync(slicePath);
  const sliceSha = sha256Hex(buffer);
  if (sliceSha !== entry.slice.sha256) {
    throw new Error(
      `${source.source_id}: slice sha256 ${sliceSha} != manifest ${entry.slice.sha256}`,
    );
  }
  if (sliceSha !== rawEntry.sha256) {
    throw new Error(
      `${source.source_id}: slice sha256 ${sliceSha} != raw-manifest ${rawEntry.sha256}`,
    );
  }
  if (buffer.length !== entry.slice.bytes || buffer.length !== rawEntry.bytes) {
    throw new Error(
      `${source.source_id}: slice bytes ${buffer.length} != manifest ${entry.slice.bytes}/${rawEntry.bytes}`,
    );
  }
  const retrievedAt = rawEntry.retrieval_time_utc;
  if (typeof retrievedAt !== "string" || Number.isNaN(Date.parse(retrievedAt))) {
    throw new Error(`${source.source_id}: missing or invalid retrieval_time_utc`);
  }
  const sourceUrl =
    (Array.isArray(rawEntry.source_urls) && rawEntry.source_urls[0]) ||
    entry.slice_download_url ||
    entry.slice_source_url;
  if (typeof sourceUrl !== "string" || sourceUrl === "") {
    throw new Error(`${source.source_id}: no source URL in manifest/provenance`);
  }

  const licence = licences.get(source.licence_id);
  const termsPath = join(stagedDir, entry.terms_file);
  validateLicence({ source, licence, termsPath });

  const records = parseSlice(buffer, source, entry.slice.rows);
  return {
    source,
    sourceName: entry.name,
    sourceUrl,
    retrievedAt,
    slicePath,
    sliceSha256: sliceSha,
    byteSize: buffer.length,
    licenceId: licence.licence_id,
    termsSha256: licence.terms_sha256,
    records,
  };
}

export function loadPlans({ stagedDir, licencesPath }) {
  const manifest = readJsonl(join(stagedDir, "manifest.jsonl"));
  const rawManifest = JSON.parse(
    readFileSync(join(stagedDir, "provenance", "raw-manifest.json"), "utf8"),
  );
  const licences = loadLicences(licencesPath);
  return SOURCES.map((source) =>
    planSource({ stagedDir, source, manifest, rawManifest, licences }),
  );
}

function lit(value) {
  if (value === null || value === undefined) return "NULL";
  const s = String(value);
  if (s.includes("\u0000")) throw new Error("NUL byte cannot be stored in Postgres text");
  return `'${s.replace(/'/g, "''")}'`;
}

function jsonbLit(value) {
  return `${lit(JSON.stringify(value))}::jsonb`;
}

const CHUNK = 200;

/**
 * Build one idempotent transaction for a source:
 *   - insert source_catalog and source_versions with ON CONFLICT DO NOTHING;
 *   - verify any existing rows match this slice's checksum and licence id;
 *   - insert raw_records with ON CONFLICT (source_version_id, native_id) DO NOTHING;
 *   - verify every existing raw record matches the expected line sha256 and licence id;
 *   - return the number of rows inserted by this run.
 * promoted_at is never set: these are staged slices, not approved for promotion.
 */
export function buildSqlForSource(plan) {
  const { source, sourceName, sourceUrl, retrievedAt, slicePath, sliceSha256, byteSize } = plan;
  const licenceId = plan.licenceId;
  const notes = `Staged slice ${plan.records.length} rows from ${sourceUrl}; not a complete snapshot.`;

  const parts = [];
  parts.push("begin;");
  parts.push(
    `insert into recordseal.source_catalog
  (source_id, source_name, source_class, jurisdiction, source_url, location, update_schedule, licence_record_id, promotion_status, last_seen_at, notes)
values
  (${lit(source.source_id)}, ${lit(sourceName)}, ${lit(source.source_class)}, ${lit(source.jurisdiction)}, ${lit(sourceUrl)}, ${lit(slicePath)}, ${lit("staged slice; upstream schedule unchanged")}, ${lit(licenceId)}, ${lit("staging")}, ${lit(retrievedAt)}::timestamptz, ${lit(notes)})
on conflict (source_id) do nothing;`,
  );
  parts.push(
    `do $$ begin
  if not exists (
    select 1 from recordseal.source_catalog
    where source_id = ${lit(source.source_id)}
      and licence_record_id = ${lit(licenceId)}
      and source_class = ${lit(source.source_class)}
  ) then
    raise exception 'source_catalog row for % conflicts with the expected licence/class', ${lit(source.source_id)};
  end if;
end $$;`,
  );
  parts.push(
    `insert into recordseal.source_versions
  (source_id, version, retrieved_at, source_url, raw_sha256, licence_record_id, storage_location, byte_size, record_count, is_complete_snapshot, status, notes)
values
  (${lit(source.source_id)}, ${lit(source.version)}, ${lit(retrievedAt)}::timestamptz, ${lit(sourceUrl)}, ${lit(sliceSha256)}, ${lit(licenceId)}, ${lit(slicePath)}, ${byteSize}, ${plan.records.length}, false, ${lit("staged")}, ${lit(notes)})
on conflict (source_id, version) do nothing;`,
  );
  parts.push(
    `do $$ begin
  if not exists (
    select 1 from recordseal.source_versions
    where source_id = ${lit(source.source_id)}
      and version = ${lit(source.version)}
      and raw_sha256 = ${lit(sliceSha256)}
      and licence_record_id = ${lit(licenceId)}
  ) then
    raise exception 'source_versions row for % % conflicts with the expected checksum/licence', ${lit(source.source_id)}, ${lit(source.version)};
  end if;
end $$;`,
  );
  parts.push(
    "create temp table _ingest_expected (native_id text primary key, raw_sha256 text not null, payload jsonb not null) on commit drop;",
  );
  for (let i = 0; i < plan.records.length; i += CHUNK) {
    const chunk = plan.records.slice(i, i + CHUNK);
    const values = chunk
      .map(
        (r) =>
          `(${lit(r.native_id)}, ${lit(r.raw_sha256)}, ${jsonbLit(r.payload)})`,
      )
      .join(",\n");
    parts.push(
      `insert into _ingest_expected (native_id, raw_sha256, payload) values\n${values};`,
    );
  }
  parts.push(
    `with ins as (
  insert into recordseal.raw_records
    (source_id, source_version_id, native_id, source_url, retrieved_at, raw_sha256, licence_record_id, content_type, storage_location, payload)
  select ${lit(source.source_id)}, sv.id, e.native_id, ${lit(sourceUrl)}, ${lit(retrievedAt)}::timestamptz, e.raw_sha256, ${lit(licenceId)}, ${lit("text/csv")}, ${lit(slicePath)}, e.payload
  from _ingest_expected e
  join recordseal.source_versions sv
    on sv.source_id = ${lit(source.source_id)} and sv.version = ${lit(source.version)}
  on conflict (source_version_id, native_id) do nothing
  returning 1
)
select 'inserted=' || count(*) from ins;`,
  );
  parts.push(
    `do $$ begin
  if exists (
    select 1
    from recordseal.raw_records rr
    join recordseal.source_versions sv on sv.id = rr.source_version_id
    left join _ingest_expected e on e.native_id = rr.native_id
    where sv.source_id = ${lit(source.source_id)}
      and sv.version = ${lit(source.version)}
      and (
        e.native_id is null
        or e.raw_sha256 <> rr.raw_sha256
        or rr.licence_record_id is distinct from ${lit(licenceId)}
        or rr.raw_sha256 <> e.raw_sha256
      )
  ) then
    raise exception 'existing raw_records for % % do not match the staged slice', ${lit(source.source_id)}, ${lit(source.version)};
  end if;
end $$;`,
  );
  parts.push("commit;");
  return parts.join("\n") + "\n";
}

export function expectedDigest(records) {
  const sorted = [...records].sort((a, b) => (a.native_id < b.native_id ? -1 : a.native_id > b.native_id ? 1 : 0));
  return md5Hex(sorted.map((r) => `${r.native_id}:${r.raw_sha256}`).join(","));
}

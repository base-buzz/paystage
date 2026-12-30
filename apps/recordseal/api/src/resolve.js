/**
 * RecordSeal entity resolution for the local entity graph.
 *
 * Rules (Recordseal plan §1 day 3, §3.1, §5.2):
 *   - exact identifier first: one identifier value maps to at most one entity;
 *   - an identifier seen on conflicting records is never merged — the records stay
 *     separate entities and a candidate edge records the conflict;
 *   - aliases record spelling/filing variants with source, raw record and confidence;
 *   - every edge/candidate names the raw record it came from, and that raw record
 *     names its licence row;
 *   - confidence is a statement about the match, never about source completeness;
 *   - unresolved candidates are returned in a separate `candidates` array, never
 *     mixed into resolved edges or identifiers.
 *
 * This module is plain ES (no Node or Worker APIs) so the Worker, the CLI scripts
 * and the tests can all use it.
 */

export const GRAPH_ANSWER_SCHEMA = "recordseal.graph-answer.v1";

export function normaliseName(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normaliseIdentifier(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

function keyOf(scheme, value, jurisdiction) {
  return `${scheme}|${normaliseIdentifier(value)}|${jurisdiction}`;
}

function ensureRawTraceable(raw, licences) {
  if (!raw || typeof raw !== "object") throw new Error("raw record is missing");
  if (!raw.id) throw new Error("raw record has no id");
  if (!raw.source_id) throw new Error(`raw record ${raw.id} has no source_id`);
  if (typeof raw.raw_sha256 !== "string" || !/^[0-9a-f]{64}$/.test(raw.raw_sha256)) {
    throw new Error(`raw record ${raw.id} has no valid raw_sha256`);
  }
  if (!raw.licence_record_id) throw new Error(`raw record ${raw.id} has no licence_record_id`);
  const licence = licences.get(raw.licence_record_id);
  if (!licence) throw new Error(`raw record ${raw.id} references missing licence row ${raw.licence_record_id}`);
  if (licence.source_id !== raw.source_id) {
    throw new Error(`raw record ${raw.id} licence row ${licence.licence_id} belongs to source ${licence.source_id}, not ${raw.source_id}`);
  }
  if (typeof licence.terms_sha256 !== "string" || !/^[0-9a-f]{64}$/.test(licence.terms_sha256)) {
    throw new Error(`licence row ${licence.licence_id} has no valid terms_sha256`);
  }
  return licence;
}

export function createGraph({ rawRecords = [], licences = [], sources = [] } = {}) {
  const licenceMap = new Map();
  for (const licence of licences) {
    if (!licence?.licence_id) throw new Error("licence row has no licence_id");
    licenceMap.set(licence.licence_id, licence);
  }
  const sourceMap = new Map();
  for (const source of sources) sourceMap.set(source.source_id ?? source.id, source);

  const rawMap = new Map();
  for (const raw of rawRecords) {
    if (rawMap.has(raw.id)) continue;
    ensureRawTraceable(raw, licenceMap);
    rawMap.set(raw.id, raw);
    if (raw.source_class && !sourceMap.has(raw.source_id)) {
      sourceMap.set(raw.source_id, { source_id: raw.source_id, source_class: raw.source_class });
    }
  }

  return {
    rawRecords: rawMap,
    licences: licenceMap,
    sources: sourceMap,
    entities: new Map(),
    identifiers: new Map(), // key -> entity id
    identifierConflicts: new Map(), // key -> { scheme, value, jurisdiction, attempts: [{entityId, rawRecordId}] }
    aliases: new Map(), // key -> alias record
    edges: [],
    candidates: [],
    nameIndex: new Map(), // jurisdiction|normalised_name -> entity id
    nextEntityId: 1,
    nextEdgeId: 1,
    nextAliasId: 1,
  };
}

function addEntity(graph, { jurisdiction, entity_type, canonical_name, normalised_name, status = null }) {
  const id = graph.nextEntityId++;
  const entity = {
    id,
    jurisdiction,
    entity_type,
    canonical_name,
    normalised_name,
    status,
    identifiers: {},
    raw_record_ids: [],
    created_order: id,
  };
  graph.entities.set(id, entity);
  return entity;
}

function getOrCreateEntityByName(graph, { jurisdiction, entity_type, name, status = null }) {
  const norm = normaliseName(name);
  const key = `${jurisdiction}|${entity_type}|${norm}`;
  const existing = graph.nameIndex.get(key);
  if (existing !== undefined) {
    const entity = graph.entities.get(existing);
    if (entity.entity_type === entity_type) return { entity, created: false };
  }
  const entity = addEntity(graph, {
    jurisdiction,
    entity_type,
    canonical_name: name,
    normalised_name: norm,
    status,
  });
  graph.nameIndex.set(key, entity.id);
  return { entity, created: true };
}

/**
 * Register an exact identifier. Returns { ok, entityId, conflict }.
 * A conflict never merges two entities: it is recorded so candidates can be emitted.
 */
function addIdentifier(graph, entityId, scheme, value, jurisdiction, rawRecordId) {
  const clean = normaliseIdentifier(value);
  if (!clean) return { ok: false, skipped: true };
  const key = keyOf(scheme, clean, jurisdiction);
  // An identifier already known to be ambiguous never becomes an exact join.
  let conflict = graph.identifierConflicts.get(key);
  if (!conflict) {
    const existing = graph.identifiers.get(key);
    if (existing === undefined) {
      graph.identifiers.set(key, entityId);
      const entity = graph.entities.get(entityId);
      entity.identifiers[scheme] ??= [];
      if (!entity.identifiers[scheme].includes(clean)) entity.identifiers[scheme].push(clean);
      return { ok: true, entityId };
    }
    if (existing === entityId) return { ok: true, entityId };
    // Conflict: remove the exact mapping and keep both entities separate; the
    // ambiguous identifier is materialised as candidate edges only.
    conflict = { scheme, value: clean, jurisdiction, attempts: [{ entityId: existing, rawRecordId: null }] };
    graph.identifierConflicts.set(key, conflict);
    graph.identifiers.delete(key);
    const existingEntity = graph.entities.get(existing);
    if (existingEntity?.identifiers?.[scheme]) {
      existingEntity.identifiers[scheme] = existingEntity.identifiers[scheme].filter((v) => v !== clean);
    }
  }
  if (!conflict.attempts.some((a) => a.entityId === entityId && a.rawRecordId === rawRecordId)) {
    conflict.attempts.push({ entityId, rawRecordId });
  }
  return { ok: false, conflict, entityId };
}

function addRawEntityLink(graph, entityId, rawRecordId) {
  const entity = graph.entities.get(entityId);
  if (!entity.raw_record_ids.includes(rawRecordId)) entity.raw_record_ids.push(rawRecordId);
}

function addAlias(graph, { entity_id, alias, alias_type, source_id, raw_record_id, confidence }) {
  const normalised_alias = normaliseName(alias);
  if (!normalised_alias) return null;
  const key = `${entity_id}|${normalised_alias}|${alias_type}`;
  if (graph.aliases.has(key)) return graph.aliases.get(key);
  const row = {
    id: graph.nextAliasId++,
    entity_id,
    alias: String(alias).trim(),
    normalised_alias,
    alias_type,
    source_id: source_id ?? null,
    raw_record_id: raw_record_id ?? null,
    confidence,
  };
  graph.aliases.set(key, row);
  return row;
}

function addEdge(graph, { source_entity_id, target_entity_id, edge_type, status = "active", raw_record_id, match_method, match_confidence, coverage_limitation = null, attributes = {}, effective_from = null, effective_to = null }) {
  if (!graph.rawRecords.has(raw_record_id)) {
    throw new Error(`edge ${edge_type} references missing raw record ${raw_record_id}`);
  }
  if (target_entity_id != null && target_entity_id === source_entity_id) return null;
  const duplicate = graph.edges.find(
    (e) =>
      e.source_entity_id === source_entity_id &&
      e.target_entity_id === (target_entity_id ?? null) &&
      e.edge_type === edge_type &&
      e.raw_record_id === raw_record_id,
  );
  if (duplicate) return duplicate;
  const edge = {
    id: graph.nextEdgeId++,
    source_entity_id,
    target_entity_id: target_entity_id ?? null,
    edge_type,
    status,
    effective_from,
    effective_to,
    raw_record_id,
    match_method,
    match_confidence,
    coverage_limitation,
    attributes,
  };
  graph.edges.push(edge);
  return edge;
}

function addCandidate(graph, { source_entity_id, edge_type, raw_record_id, match_method, match_confidence, coverage_limitation = null, attributes = {} }) {
  if (!graph.rawRecords.has(raw_record_id)) {
    throw new Error(`candidate ${edge_type} references missing raw record ${raw_record_id}`);
  }
  const candidate = {
    id: graph.nextEdgeId++,
    source_entity_id,
    target_entity_id: null,
    edge_type,
    status: "candidate",
    effective_from: null,
    effective_to: null,
    raw_record_id,
    match_method,
    match_confidence,
    coverage_limitation,
    attributes,
  };
  graph.candidates.push(candidate);
  return candidate;
}

function pickAddress(payload, prefix = "parcel_address") {
  const number = String(payload[`${prefix}_number`] ?? "").trim();
  const street = String(payload[`${prefix}_street`] ?? payload[`${prefix}_name`] ?? "").trim();
  const suffix = String(payload[`${prefix}_suff`] ?? payload[`${prefix}_suffix`] ?? "").trim();
  const direction = String(payload[`${prefix}_direction`] ?? "").trim();
  const parts = [number, direction, street, suffix].filter(Boolean);
  return parts.join(" ").trim();
}

// ---------------------------------------------------------------------------
// Source adapters for the staged US slices.
// ---------------------------------------------------------------------------

function resolveNyProperty(graph, raw) {
  const p = raw.payload ?? {};
  const swis = normaliseIdentifier(p.swis_code);
  const printKey = normaliseIdentifier(p.print_key_code);
  if (!swis || !printKey) return [];
  const jurisdiction = "US-NY";
  const addressLine = pickAddress(p);
  const label = addressLine || `Parcel ${printKey}`;
  const parcelKey = `US-NY|parcel|${swis}|${printKey}`;
  // Parcel canonical name is the address; the exact key is swis+print key so two
  // parcels at the same address stay distinct entities.
  let parcel = graph.entities.get(graph.nameIndex.get(parcelKey) ?? -1);
  if (!parcel) {
    parcel = addEntity(graph, {
      jurisdiction,
      entity_type: "parcel",
      canonical_name: label,
      normalised_name: normaliseName(label),
      status: "active",
    });
    graph.nameIndex.set(parcelKey, parcel.id);
  }
  addRawEntityLink(graph, parcel.id, raw.id);
  addIdentifier(graph, parcel.id, "ny_swis_print_key", `${swis}-${printKey}`, jurisdiction, raw.id);

  // Address entity (exact normalised address within municipality/county).
  if (addressLine) {
    const place = String(p.municipality_name ?? p.county_name ?? "").trim();
    const addrJurisdiction = place ? `${jurisdiction}-${normaliseName(place).replace(/\s+/g, "-")}` : jurisdiction;
    const addrValue = `${normaliseName(addressLine)}${place ? ` ${normaliseName(place)}` : ""}`;
    const { entity: address } = getOrCreateEntityByName(graph, {
      jurisdiction: addrJurisdiction,
      entity_type: "address",
      name: addressLine,
      status: "active",
    });
    addIdentifier(graph, address.id, "ny_address", addrValue, addrJurisdiction, raw.id);
    addRawEntityLink(graph, address.id, raw.id);
    addEdge(graph, {
      source_entity_id: parcel.id,
      target_entity_id: address.id,
      edge_type: "located_at",
      raw_record_id: raw.id,
      match_method: "exact_address",
      match_confidence: 1,
      attributes: { address: addressLine, municipality: place || null },
    });
  }

  // Owners: name-based resolution within the state, spelling variants become aliases.
  const ownerSlots = [
    { role: "primary", first: p.primary_owner_first_name, mi: p.primary_owner_mi, last: p.primary_owner_last_name, suffix: p.primary_owner_suffix },
    { role: "additional_1", first: p.additional_owner_1_first, mi: p.additional_owner_1_mi, last: p.additional_owner_1_last_name, suffix: p.additional_owner_1_suffix },
    { role: "additional_2", first: p.additional_owner_2_first, mi: p.additional_owner_2_mi, last: p.additional_owner_2_last_name, suffix: p.additional_owner_2_suffix },
    { role: "additional_3", first: p.additional_owner_3_first, mi: p.additional_owner_3_mi, last: p.additional_owner_3_last_name, suffix: p.additional_owner_3_suffix },
  ];
  const seenOwners = new Set();
  for (const slot of ownerSlots) {
    const ownerName = [slot.first, slot.mi, slot.last, slot.suffix]
      .map((v) => String(v ?? "").trim())
      .filter(Boolean)
      .join(" ");
    const normalised = normaliseName(ownerName);
    if (!normalised || seenOwners.has(normalised)) continue;
    seenOwners.add(normalised);
    const { entity: owner, created } = getOrCreateEntityByName(graph, {
      jurisdiction,
      entity_type: "entity",
      name: ownerName,
      status: "active",
    });
    addRawEntityLink(graph, owner.id, raw.id);
    if (!created || owner.canonical_name !== ownerName) {
      addAlias(graph, {
        entity_id: owner.id,
        alias: ownerName,
        alias_type: "filing_variant",
        source_id: raw.source_id,
        raw_record_id: raw.id,
        confidence: 0.95,
      });
    }
    addEdge(graph, {
      source_entity_id: parcel.id,
      target_entity_id: owner.id,
      edge_type: "owned_by",
      raw_record_id: raw.id,
      match_method: "normalised_name",
      match_confidence: 0.95,
      coverage_limitation: "Ownership is the name on the assessment roll; no deed or entity identifier was checked.",
      attributes: { role: slot.role, owner_name: ownerName, normalised_name: normalised },
    });
  }
  return [];
}

function resolveChicagoCrash(graph, raw) {
  const p = raw.payload ?? {};
  const crashId = normaliseIdentifier(p.crash_record_id);
  if (!crashId) return [];
  const jurisdiction = "US-IL-Chicago";
  const addressLine = [p.street_no, p.street_direction, p.street_name]
    .map((v) => String(v ?? "").trim())
    .filter(Boolean)
    .join(" ")
    .trim();
  const label = addressLine ? `Crash at ${addressLine}` : `Crash ${crashId.slice(0, 12)}`;
  const crashKey = `US-IL-Chicago|crash|${crashId}`;
  let crash = graph.entities.get(graph.nameIndex.get(crashKey) ?? -1);
  if (!crash) {
    crash = addEntity(graph, {
      jurisdiction,
      entity_type: "entity",
      canonical_name: label,
      normalised_name: normaliseName(label),
      status: "active",
    });
    graph.nameIndex.set(crashKey, crash.id);
  }
  addRawEntityLink(graph, crash.id, raw.id);
  addIdentifier(graph, crash.id, "chicago_crash_record_id", crashId, jurisdiction, raw.id);
  if (p.idot_control_no) {
    addIdentifier(graph, crash.id, "idot_control_no", p.idot_control_no, "US-IL", raw.id);
  }
  if (addressLine) {
    const addrValue = normaliseName(addressLine);
    const addrEntity = getOrCreateEntityByName(graph, {
      jurisdiction,
      entity_type: "address",
      name: addressLine,
      status: "active",
    }).entity;
    addIdentifier(graph, addrEntity.id, "chicago_address", addrValue, jurisdiction, raw.id);
    addRawEntityLink(graph, addrEntity.id, raw.id);
    addEdge(graph, {
      source_entity_id: crash.id,
      target_entity_id: addrEntity.id,
      edge_type: "occurred_at",
      raw_record_id: raw.id,
      match_method: "exact_address",
      match_confidence: 1,
      attributes: { address: addressLine },
    });
  }
  return [];
}

function resolveCourtListenerDocket(graph, raw) {
  const p = raw.payload ?? {};
  const nativeId = normaliseIdentifier(p.id);
  if (!nativeId) return [];
  const courtId = normaliseIdentifier(p.court_id) || "unknown";
  const jurisdiction = "US";
  const caseName = String(p.case_name || p.case_name_full || `Docket ${p.docket_number || nativeId}`).trim();
  const docketNumberFull = normaliseIdentifier(p.docket_number);
  const docketNumberCore = normaliseIdentifier(p.docket_number_core);
  const docketNumberValue = docketNumberFull ? `${courtId}:${docketNumberFull}` : null;
  // Exact identifier first: two rows for the same court+docket number join the
  // same docket entity even when their CourtListener native ids differ.
  const exactKey = docketNumberValue ? keyOf("courtlistener_docket_number", docketNumberValue, jurisdiction) : null;
  let docket = exactKey ? graph.entities.get(graph.identifiers.get(exactKey) ?? -1) : null;
  if (!docket) {
    const docketKey = `US|entity|courtlistener|${nativeId}`;
    docket = graph.entities.get(graph.nameIndex.get(docketKey) ?? -1);
    if (!docket) {
      docket = addEntity(graph, {
        jurisdiction,
        entity_type: "entity",
        canonical_name: caseName,
        normalised_name: normaliseName(caseName),
        status: "active",
      });
      graph.nameIndex.set(docketKey, docket.id);
    }
  }
  addRawEntityLink(graph, docket.id, raw.id);
  addIdentifier(graph, docket.id, "courtlistener_docket_id", nativeId, jurisdiction, raw.id);
  if (docketNumberValue) {
    // Docket numbers are unique within a court; prefix the court so cross-court
    // numbers stay distinct while the same case's two rows join exactly.
    addIdentifier(graph, docket.id, "courtlistener_docket_number", docketNumberValue, jurisdiction, raw.id);
  }
  if (docketNumberCore) {
    addIdentifier(graph, docket.id, "courtlistener_docket_number_core", `${courtId}:${docketNumberCore}`, jurisdiction, raw.id);
  }
  if (p.pacer_case_id) {
    // PACER case ids are not globally unique (the staged slice has cross-court
    // collisions); a conflict becomes a candidate and is never merged.
    addIdentifier(graph, docket.id, "pacer_case_id", p.pacer_case_id, jurisdiction, raw.id);
  }

  const variantNames = [p.case_name_short, p.case_name_full]
    .map((v) => String(v ?? "").trim())
    .filter((v) => v && normaliseName(v) !== normaliseName(caseName));
  for (const variant of variantNames) {
    addAlias(graph, {
      entity_id: docket.id,
      alias: variant,
      alias_type: "filing_variant",
      source_id: raw.source_id,
      raw_record_id: raw.id,
      confidence: 1,
    });
  }

  if (courtId && courtId !== "unknown") {
    const { entity: court } = getOrCreateEntityByName(graph, {
      jurisdiction: "US",
      entity_type: "entity",
      name: courtId,
      status: "active",
    });
    addIdentifier(graph, court.id, "courtlistener_court", courtId, "US", raw.id);
    addRawEntityLink(graph, court.id, raw.id);
    addEdge(graph, {
      source_entity_id: docket.id,
      target_entity_id: court.id,
      edge_type: "filed_in",
      raw_record_id: raw.id,
      match_method: "exact_identifier",
      match_confidence: 1,
      attributes: { court_id: courtId },
    });
  }
  return [];
}

const ADAPTERS = new Map([
  ["ny-property-assessment-rolls", resolveNyProperty],
  ["chicago-traffic-crashes", resolveChicagoCrash],
  ["courtlistener-dockets-2026-09-30", resolveCourtListenerDocket],
]);

function resolveFxGeneric(graph, raw) {
  const nativeId = normaliseIdentifier(raw.native_id);
  if (!nativeId) return [];
  const label = String(raw.payload?.name ?? raw.payload?.canonical_name ?? nativeId);
  const { entity } = getOrCreateEntityByName(graph, {
    jurisdiction: "unknown",
    entity_type: "entity",
    name: label,
    status: "active",
  });
  addRawEntityLink(graph, entity.id, raw.id);
  addIdentifier(graph, entity.id, "native_id", `${raw.source_id}:${nativeId}`, "unknown", raw.id);
  return [];
}

function materialiseIdentifierConflicts(graph) {
  for (const conflict of graph.identifierConflicts.values()) {
    const entityIds = [...new Set(conflict.attempts.map((a) => a.entityId))];
    for (const attempt of conflict.attempts) {
      const entity = graph.entities.get(attempt.entityId);
      if (!entity) continue;
      // Prefer the raw record that produced the conflicting attempt, else the entity's first raw record.
      const rawRecordId = attempt.rawRecordId ?? entity.raw_record_ids[0];
      if (!rawRecordId) continue;
      addCandidate(graph, {
        source_entity_id: entity.id,
        edge_type: "possible_same_entity",
        raw_record_id: rawRecordId,
        match_method: "ambiguous_identifier",
        match_confidence: 0.5,
        coverage_limitation: "The identifier value appears on conflicting records; the entities were kept separate and this is an unresolved candidate only.",
        attributes: {
          scheme: conflict.scheme,
          value: conflict.value,
          jurisdiction: conflict.jurisdiction,
          candidate_entity_ids: entityIds,
          reason: `${conflict.scheme}=${conflict.value} maps to ${entityIds.length} entities; not merged`,
        },
      });
    }
  }
}

function materialiseNameCandidates(graph) {
  const byName = new Map();
  for (const entity of graph.entities.values()) {
    if (entity.entity_type !== "entity") continue;
    if (!entity.normalised_name) continue;
    // Only normalised-name groups with more than one docket entity are candidates.
    if (!entity.identifiers.courtlistener_docket_id) continue;
    const key = `${entity.jurisdiction}|${normaliseName(entity.canonical_name)}`;
    const list = byName.get(key) ?? [];
    list.push(entity);
    byName.set(key, list);
  }
  for (const [key, entities] of byName) {
    if (entities.length < 2) continue;
    // Entities that share an exact docket number were already merged into one; if
    // they are still distinct entities, the name match is unresolved.
    const candidateIds = entities.map((e) => e.id);
    for (const entity of entities) {
      const rawRecordId = entity.raw_record_ids[0];
      if (!rawRecordId) continue;
      addCandidate(graph, {
        source_entity_id: entity.id,
        edge_type: "possible_same_entity",
        raw_record_id: rawRecordId,
        match_method: "normalised_name",
        match_confidence: 0.6,
        coverage_limitation: "Same normalised case name on different docket records with no shared exact identifier; kept separate as an unresolved candidate.",
        attributes: {
          normalised_name: key.split("|").slice(1).join("|"),
          candidate_entity_ids: candidateIds,
          reason: "same normalised name, no exact identifier in common",
        },
      });
    }
  }
}

/** Build the resolved graph from raw records whose licence rows are known. */
export function buildGraph({ rawRecords = [], licences = [], sources = [] } = {}) {
  const graph = createGraph({ rawRecords, licences, sources });
  const ordered = [...graph.rawRecords.values()];
  for (const raw of ordered) {
    const adapter = ADAPTERS.get(raw.source_id) ?? resolveFxGeneric;
    adapter(graph, raw);
  }
  materialiseIdentifierConflicts(graph);
  materialiseNameCandidates(graph);
  return graph;
}

function rawView(graph, rawRecordId) {
  const raw = graph.rawRecords.get(rawRecordId);
  if (!raw) return { raw_record: null, licence: null };
  const licence = graph.licences.get(raw.licence_record_id) ?? null;
  return {
    raw_record: {
      id: raw.id,
      source_id: raw.source_id,
      source_class: raw.source_class ?? graph.sources.get(raw.source_id)?.source_class ?? null,
      source_version: raw.source_version ?? null,
      native_id: raw.native_id ?? null,
      retrieved_at: raw.retrieved_at ?? null,
      raw_sha256: raw.raw_sha256,
      licence_record_id: raw.licence_record_id,
    },
    licence: licence
      ? {
          licence_id: licence.licence_id,
          source_id: licence.source_id,
          status: licence.status ?? null,
          terms_sha256: licence.terms_sha256,
          permits: licence.permits ?? null,
          attribution_required: licence.attribution_required ?? null,
          attribution_text: licence.attribution_text ?? null,
          flags: licence.flags ?? [],
          verdict: licence.verdict ?? null,
        }
      : null,
  };
}

function edgeView(graph, edge) {
  return {
    ...edge,
    ...rawView(graph, edge.raw_record_id),
  };
}

/** Verify every edge, candidate and alias traces to a raw record and a licence row. */
export function validateGraphTraceability(graph) {
  const problems = [];
  for (const edge of [...graph.edges, ...graph.candidates]) {
    const raw = graph.rawRecords.get(edge.raw_record_id);
    if (!raw) {
      problems.push(`${edge.status === "candidate" ? "candidate" : "edge"} ${edge.id} (${edge.edge_type}): missing raw record ${edge.raw_record_id}`);
      continue;
    }
    if (!raw.licence_record_id || !graph.licences.has(raw.licence_record_id)) {
      problems.push(`${edge.status === "candidate" ? "candidate" : "edge"} ${edge.id}: raw record ${raw.id} has no licence row`);
    }
    if (edge.target_entity_id != null && !graph.entities.has(edge.target_entity_id)) {
      problems.push(`edge ${edge.id}: target entity ${edge.target_entity_id} missing`);
    }
    if (edge.status === "candidate" && edge.target_entity_id !== null) {
      problems.push(`candidate ${edge.id}: must not have a target entity (unresolved candidates stay separate)`);
    }
    if (edge.status === "candidate" && !Array.isArray(edge.attributes?.candidate_entity_ids)) {
      problems.push(`candidate ${edge.id}: missing candidate_entity_ids`);
    }
    if (typeof edge.match_confidence !== "number" || edge.match_confidence < 0 || edge.match_confidence > 1) {
      problems.push(`edge ${edge.id}: match_confidence out of [0,1]`);
    }
    if (!edge.match_method) problems.push(`edge ${edge.id}: missing match_method`);
  }
  for (const alias of graph.aliases.values()) {
    const raw = graph.rawRecords.get(alias.raw_record_id);
    if (!raw) {
      problems.push(`alias ${alias.id}: missing raw record ${alias.raw_record_id}`);
      continue;
    }
    if (!raw.licence_record_id || !graph.licences.has(raw.licence_record_id)) {
      problems.push(`alias ${alias.id}: raw record ${raw.id} has no licence row`);
    }
  }
  // Candidates must never be silently merged into identifiers of another entity.
  for (const candidate of graph.candidates) {
    if (candidate.target_entity_id !== null) problems.push(`candidate ${candidate.id} was merged`);
  }
  return { ok: problems.length === 0, problems };
}

function findEntityForQuery(graph, { entity, id, jurisdiction, scheme }) {
  const wantedId = normaliseIdentifier(id);
  if (!wantedId) return { matches: [] };
  const wantedLower = wantedId.toLowerCase();
  const matches = new Set();
  for (const [key, entityId] of graph.identifiers.entries()) {
    const [identScheme, identValue, identJurisdiction] = key.split("|");
    if (scheme && identScheme !== scheme) continue;
    if (identValue.toLowerCase() !== wantedLower) continue;
    if (jurisdiction && identJurisdiction !== jurisdiction) continue;
    const candidateEntity = graph.entities.get(entityId);
    if (!candidateEntity) continue;
    // `entity` in the query is the answer-contract entity type (parcel/company/entity/address).
    if (entity && candidateEntity.entity_type !== entity) continue;
    matches.add(entityId);
  }
  const matched = [...matches].map((entityId) => graph.entities.get(entityId));
  return { matches: matched };
}

export function answerGraphQuery(graph, query = {}) {
  const { entity, id, jurisdiction = null, scheme = null } = query;
  const checkedSourceIds = [...new Set([...graph.rawRecords.values()].map((r) => r.source_id))].sort();
  const checkedClasses = [...new Set([...graph.rawRecords.values()].map((r) => r.source_class).filter(Boolean))].sort();
  const limitations = [];
  for (const sourceId of checkedSourceIds) {
    const sourceLicence = [...graph.licences.values()].find((l) => l.source_id === sourceId);
    if (sourceLicence?.flags?.length) {
      for (const flag of sourceLicence.flags) limitations.push(`${sourceId}: ${flag}`);
    }
  }
  const coverage = {
    checked_sources: checkedSourceIds,
    unchecked_sources: [],
    checked_classes: checkedClasses,
    limitations,
  };
  const subject = { entity: entity ?? null, id, jurisdiction };
  const base = {
    schema: GRAPH_ANSWER_SCHEMA,
    subject,
    conclusion: null,
    coverage,
  };

  const { matches } = findEntityForQuery(graph, query);
  if (matches.length === 0) {
    return {
      ...base,
      status: checkedSourceIds.length > 0 ? "not-found-in-checked-sources" : "incomplete-coverage",
      entity: null,
      identifiers: [],
      aliases: [],
      edges: [],
      candidates: [],
      facts: [],
    };
  }
  if (matches.length > 1) {
    // Two exact identifier schemes matched the same value: return the candidates
    // separately rather than picking one silently.
    const candidates = matches.map((m) => ({
      entity_id: m.id,
      canonical_name: m.canonical_name,
      entity_type: m.entity_type,
      jurisdiction: m.jurisdiction,
      identifiers: m.identifiers,
    }));
    return {
      ...base,
      status: "incomplete-coverage",
      entity: null,
      identifiers: [],
      aliases: [],
      edges: [],
      candidates,
      facts: [],
      limitations: ["More than one entity matched this identifier; candidates are listed separately."],
    };
  }
  const found = matches[0];
  const identifiers = [];
  for (const [schemeName, values] of Object.entries(found.identifiers)) {
    for (const value of values) identifiers.push({ scheme: schemeName, value, jurisdiction: found.jurisdiction });
  }
  const aliases = [...graph.aliases.values()]
    .filter((a) => a.entity_id === found.id)
    .map((a) => ({ ...a, ...rawView(graph, a.raw_record_id) }));
  const allEdges = [...graph.edges].filter((e) => e.source_entity_id === found.id || e.target_entity_id === found.id);
  const resolvedEdges = allEdges.map((e) => edgeView(graph, e));
  const allCandidates = graph.candidates.filter((c) => {
    if (c.source_entity_id === found.id) return true;
    const ids = c.attributes?.candidate_entity_ids;
    return Array.isArray(ids) && ids.includes(found.id);
  });
  const candidates = allCandidates.map((c) => edgeView(graph, c));
  const facts = [
    { name: "entity_type", value: found.entity_type, source: "graph" },
    { name: "jurisdiction", value: found.jurisdiction, source: "graph" },
    { name: "canonical_name", value: found.canonical_name, source: "graph" },
  ];
  for (const ident of identifiers) {
    facts.push({ name: ident.scheme, value: ident.value, source: "graph", jurisdiction: ident.jurisdiction });
  }
  return {
    ...base,
    status: "found",
    entity: {
      id: found.id,
      entity_type: found.entity_type,
      jurisdiction: found.jurisdiction,
      canonical_name: found.canonical_name,
      normalised_name: found.normalised_name,
      status: found.status,
    },
    identifiers,
    aliases,
    edges: resolvedEdges,
    candidates,
    facts,
  };
}

export function graphSummary(graph) {
  return {
    entities: graph.entities.size,
    identifiers: graph.identifiers.size,
    aliases: graph.aliases.size,
    edges: graph.edges.length,
    candidates: graph.candidates.length,
    raw_records: graph.rawRecords.size,
    licence_rows: graph.licences.size,
    sources: [...new Set([...graph.rawRecords.values()].map((r) => r.source_id))].sort(),
  };
}

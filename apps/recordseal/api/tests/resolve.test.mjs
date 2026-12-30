import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  answerGraphQuery,
  buildGraph,
  createGraph,
  graphSummary,
  normaliseName,
  validateGraphTraceability,
} from "../src/resolve.js";

const FIXTURE = new URL("./fixtures/resolve/", import.meta.url);

function readJsonl(name) {
  return readFileSync(new URL(name, FIXTURE), "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line));
}

function fixtureGraph() {
  return buildGraph({
    rawRecords: readJsonl("raw-records.jsonl"),
    licences: readJsonl("licences.jsonl"),
  });
}

test("the staged-sample fixture builds a traceable graph with separate candidates", () => {
  const graph = fixtureGraph();
  const summary = graphSummary(graph);
  assert.equal(summary.sources.length, 3);
  assert.deepEqual(summary.sources, [
    "chicago-traffic-crashes",
    "courtlistener-dockets-2026-09-30",
    "ny-property-assessment-rolls",
  ]);
  assert.ok(summary.entities > 0);
  assert.ok(summary.edges > 0);
  assert.ok(summary.candidates > 0, "the staged fixture contains unresolved identifier/name candidates");
  assert.equal(validateGraphTraceability(graph).ok, true);
  assert.deepEqual(validateGraphTraceability(graph).problems, []);
});

test("every resolved edge and candidate names a raw record and a licence row", () => {
  const graph = fixtureGraph();
  for (const edge of [...graph.edges, ...graph.candidates]) {
    const raw = graph.rawRecords.get(edge.raw_record_id);
    assert.ok(raw, `edge ${edge.id} must reference a raw record`);
    assert.match(raw.raw_sha256, /^[0-9a-f]{64}$/);
    assert.ok(raw.licence_record_id, `raw record ${raw.id} must name its licence row`);
    const licence = graph.licences.get(raw.licence_record_id);
    assert.ok(licence, `licence row ${raw.licence_record_id} must exist`);
    assert.equal(licence.source_id, raw.source_id);
    assert.match(licence.terms_sha256, /^[0-9a-f]{64}$/);
    assert.ok(edge.match_method, "every edge names its match method");
    assert.equal(typeof edge.match_confidence, "number");
    assert.ok(edge.match_confidence >= 0 && edge.match_confidence <= 1);
  }
  for (const alias of graph.aliases.values()) {
    assert.ok(graph.rawRecords.has(alias.raw_record_id));
    assert.ok(graph.licences.has(graph.rawRecords.get(alias.raw_record_id).licence_record_id));
  }
});

test("exact identifier joins: same parcel, shared address, same court docket", () => {
  const graph = fixtureGraph();

  // NY parcel resolved by swis+print key with located_at and owned_by edges.
  const parcel = answerGraphQuery(graph, { entity: "parcel", id: "010100-41.00-2-25" });
  assert.equal(parcel.status, "found");
  assert.equal(parcel.entity.entity_type, "parcel");
  assert.equal(parcel.entity.canonical_name, "14 Columbia Circle Dr");
  assert.ok(parcel.edges.some((e) => e.edge_type === "located_at" && e.match_method === "exact_address" && e.match_confidence === 1));
  assert.ok(parcel.edges.some((e) => e.edge_type === "owned_by" && e.match_method === "normalised_name"));
  assert.equal(parcel.conclusion, null);

  // Two parcels at 45 Rapp Rd share one exact address entity.
  const address = answerGraphQuery(graph, { entity: "address", id: "45 rapp rd albany" });
  assert.equal(address.status, "found");
  assert.equal(address.edges.filter((e) => e.edge_type === "located_at").length, 2);

  // Two Chicago crashes at 3 W TERMINAL ST share one exact address entity.
  const chicagoAddress = answerGraphQuery(graph, { entity: "address", id: "3 w terminal st" });
  assert.equal(chicagoAddress.status, "found");
  assert.equal(chicagoAddress.edges.filter((e) => e.edge_type === "occurred_at").length, 2);

  // Two CourtListener rows for the same court+docket number join one docket entity.
  const docket = answerGraphQuery(graph, { entity: "entity", id: "azd:2:17-cr-00285" });
  assert.equal(docket.status, "found");
  assert.equal(docket.entity.canonical_name, "United States v. Morgan");
  assert.deepEqual(
    docket.identifiers.find((i) => i.scheme === "courtlistener_docket_id").value !== undefined,
    true,
  );
  const docketIds = docket.identifiers.filter((i) => i.scheme === "courtlistener_docket_id").map((i) => i.value).sort();
  assert.deepEqual(docketIds, ["5645847", "58024820"]);
  assert.ok(docket.edges.some((e) => e.edge_type === "filed_in" && e.match_method === "exact_identifier"));
});

test("aliases carry source, raw record and confidence; owner spelling variants merge", () => {
  const graph = fixtureGraph();
  const cthoffman = [...graph.entities.values()].find((e) => normaliseName(e.canonical_name) === "cthoffman l p");
  assert.ok(cthoffman, "the three CTHoffman owner spellings resolve to one entity");
  const aliases = [...graph.aliases.values()].filter((a) => a.entity_id === cthoffman.id);
  assert.ok(aliases.length >= 1, "the spelling variant is kept as an alias");
  for (const alias of aliases) {
    assert.equal(alias.alias_type, "filing_variant");
    assert.equal(typeof alias.confidence, "number");
    assert.ok(graph.rawRecords.has(alias.raw_record_id));
    assert.deepEqual(validateGraphTraceability(graph), { ok: true, problems: [] });
  }
  // Three parcels owned by that owner entity.
  const owned = graph.edges.filter((e) => e.target_entity_id === cthoffman.id && e.edge_type === "owned_by");
  assert.equal(owned.length, 3);
});

test("unresolved candidates stay separate and never merge entities or identifiers", () => {
  const graph = fixtureGraph();
  // pacer_case_id=1023896 appears on two different courts/cases: not an exact join.
  assert.equal(graph.identifiers.has("pacer_case_id|1023896|US"), false);
  assert.ok(graph.identifierConflicts.has("pacer_case_id|1023896|US"));
  const pacerCandidates = graph.candidates.filter(
    (c) => c.match_method === "ambiguous_identifier" && c.attributes?.value === "1023896",
  );
  assert.equal(pacerCandidates.length, 2);
  const pacerEntities = new Set(pacerCandidates.map((c) => c.source_entity_id));
  assert.equal(pacerEntities.size, 2, "both conflicting docket entities remain separate");
  for (const candidate of pacerCandidates) {
    assert.equal(candidate.status, "candidate");
    assert.equal(candidate.target_entity_id, null);
    assert.equal(candidate.attributes.candidate_entity_ids.length, 2);
  }

  // Same normalised case name on different dockets (Green) stays an unresolved candidate.
  const nameCandidates = graph.candidates.filter((c) => c.match_method === "normalised_name");
  assert.ok(nameCandidates.length >= 2);
  for (const candidate of nameCandidates) {
    assert.equal(candidate.status, "candidate");
    assert.equal(candidate.target_entity_id, null);
    assert.ok(candidate.attributes.candidate_entity_ids.length >= 2);
  }

  // In a query answer, candidates are a separate array from resolved edges.
  const answer = answerGraphQuery(graph, { entity: "entity", id: "azd:2:17-cr-00285" });
  assert.equal(answer.status, "found");
  assert.ok(Array.isArray(answer.edges));
  assert.ok(Array.isArray(answer.candidates));
  assert.ok(answer.candidates.length >= 1);
  for (const candidate of answer.candidates) {
    assert.equal(candidate.status, "candidate");
    assert.equal(candidate.target_entity_id, null);
    assert.ok(candidate.raw_record);
    assert.ok(candidate.licence);
  }
  for (const edge of answer.edges) {
    assert.notEqual(edge.status, "candidate");
    assert.ok(edge.raw_record);
    assert.ok(edge.licence);
  }
});

test("a missing or mismatched licence row blocks graph construction", () => {
  const raw = readJsonl("raw-records.jsonl");
  const licences = readJsonl("licences.jsonl");
  assert.throws(
    () => buildGraph({ rawRecords: raw, licences: licences.slice(1) }),
    /missing licence row/,
  );
  const wrong = licences.map((l) => ({ ...l, source_id: "not-the-source" }));
  assert.throws(
    () => buildGraph({ rawRecords: raw, licences: wrong }),
    /belongs to source/,
  );
});

test("traceability validation catches a raw record stripped of its licence row", () => {
  const graph = fixtureGraph();
  const edge = graph.edges[0];
  const raw = graph.rawRecords.get(edge.raw_record_id);
  raw.licence_record_id = null;
  const result = validateGraphTraceability(graph);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => /has no licence row/.test(p)));
});

test("an unknown identifier is not-found-in-checked-sources, with no invented entity", () => {
  const graph = fixtureGraph();
  const answer = answerGraphQuery(graph, { entity: "parcel", id: "no-such-parcel" });
  assert.equal(answer.status, "not-found-in-checked-sources");
  assert.equal(answer.entity, null);
  assert.deepEqual(answer.edges, []);
  assert.deepEqual(answer.candidates, []);
  assert.equal(answer.conclusion, null);
  assert.ok(answer.coverage.checked_sources.includes("ny-property-assessment-rolls"));
});

test("empty graph answers incomplete-coverage rather than not-found", () => {
  const graph = createGraph();
  const answer = answerGraphQuery(graph, { entity: "parcel", id: "anything" });
  assert.equal(answer.status, "incomplete-coverage");
  assert.equal(answer.entity, null);
});

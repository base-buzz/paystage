import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { call, json, makeEnv } from "./helpers/env.mjs";

const MANIFEST_ROWS = readFileSync(new URL("../../catalog/manifest.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line));

async function getCatalog(env, query = "") {
  const response = await call(env, `/v1/catalog${query}`);
  return { response, body: await json(response) };
}

async function fetchAllRows(env, limit) {
  const rows = [];
  let offset = 0;
  for (;;) {
    const { response, body } = await getCatalog(env, `?limit=${limit}&offset=${offset}`);
    assert.equal(response.status, 200);
    rows.push(...body.rows);
    if (body.pagination.next_offset === null) {
      assert.equal(body.pagination.has_more, false);
      break;
    }
    assert.equal(body.pagination.has_more, true);
    assert.equal(body.pagination.next_offset, offset + body.rows.length);
    offset = body.pagination.next_offset;
  }
  return rows;
}

test("GET /v1/catalog needs no auth and returns the manifest rows with the same fields", async () => {
  const env = makeEnv();
  const rows = await fetchAllRows(env, 100);

  assert.equal(rows.length, MANIFEST_ROWS.length);
  assert.deepEqual(rows, MANIFEST_ROWS);

  const manifestFields = Object.keys(MANIFEST_ROWS[0]).sort();
  for (const row of rows) {
    assert.deepEqual(Object.keys(row).sort(), manifestFields);
  }
});

test("GET /v1/catalog paginates with limit and offset without dropping or duplicating rows", async () => {
  const env = makeEnv();
  const rows = await fetchAllRows(env, 5);

  assert.deepEqual(rows, MANIFEST_ROWS);
  assert.equal(new Set(rows.map((row) => `${row.source_id}\u0000${row.jurisdiction}`)).size, MANIFEST_ROWS.length);

  const first = await getCatalog(env, "?limit=5");
  assert.equal(first.response.status, 200);
  assert.equal(first.body.schema, "recordseal.catalog.v1");
  assert.equal(first.body.pagination.limit, 5);
  assert.equal(first.body.pagination.offset, 0);
  assert.equal(first.body.pagination.total, MANIFEST_ROWS.length);
  assert.equal(first.body.pagination.returned, Math.min(5, MANIFEST_ROWS.length));
  assert.equal(first.body.pagination.next_offset, MANIFEST_ROWS.length > 5 ? 5 : null);

  const beyond = await getCatalog(env, `?limit=10&offset=${MANIFEST_ROWS.length + 10}`);
  assert.equal(beyond.response.status, 200);
  assert.deepEqual(beyond.body.rows, []);
  assert.equal(beyond.body.pagination.returned, 0);
  assert.equal(beyond.body.pagination.next_offset, null);
  assert.equal(beyond.body.pagination.has_more, false);

  const defaults = await getCatalog(env);
  assert.equal(defaults.response.status, 200);
  assert.equal(defaults.body.pagination.limit, 50);
  assert.equal(defaults.body.pagination.offset, 0);
  assert.equal(defaults.body.pagination.returned, Math.min(50, MANIFEST_ROWS.length));
});

test("GET /v1/catalog rejects malformed pagination parameters", async () => {
  const env = makeEnv();
  for (const query of ["?limit=0", "?limit=101", "?limit=abc", "?limit=1.5", "?limit=", "?offset=-1", "?offset=abc", "?offset="]) {
    const { response, body } = await getCatalog(env, query);
    assert.equal(response.status, 400, `${query} should be rejected`);
    assert.equal(body.error.code, "invalid_request");
  }
});

test("GET /v1/catalog rejects non-GET methods with 405 Allow: GET", async () => {
  const env = makeEnv();
  for (const method of ["POST", "PUT", "DELETE"]) {
    const response = await call(env, "/v1/catalog", { method });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "GET");
    assert.equal((await json(response)).error.code, "method_not_allowed");
  }
});

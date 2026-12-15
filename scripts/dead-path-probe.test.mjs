/**
 * #1185 / R348 — a sweep's 404 is not a final status until both methods and redirects were tried.
 *
 * These fixtures pin the four classes and the shape that produced each row's final status:
 *   - a 402 from ANY shape is payable (a POST-only or redirected challenge is not dead);
 *   - a 405 is `alive-method-mismatch`, NEVER dead;
 *   - dead requires GET and POST (after redirects) to both answer 404, so the dead count is a floor;
 *   - every row names the shapes it tried and which shape produced the final status;
 *   - the published dead count states the shapes tried.
 *
 * Offline: no socket; fixtures and the committed artefact only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  PROBE_CLASSES,
  PROBE_SHAPES,
  SHAPES_TRIED,
  assertDeadPathProbeArtefact,
  buildProbeRow,
  classifyAttempts,
  summariseDeadPathProbe,
} from "./lib/dead-path-probe.mjs";

const attempt = (shape, status, extra = {}) => ({
  shape,
  method: shape.startsWith("POST") ? "POST" : "GET",
  redirectsFollowed: shape.includes("redirects"),
  status,
  bytes: 0,
  finalUrl: "https://a.example/x",
  location: null,
  payee: null,
  challengeSource: null,
  challengeVersion: null,
  error: status === null ? "no answer" : null,
  ...extra,
});

const row = (host, attempts) =>
  buildProbeRow({
    host,
    path: `${host}/x`,
    url: `https://${host}/x`,
    storedMethod: "GET",
    storedStatus: 404,
    readAt: "2026-12-15T00:00:00.000Z",
    attempts,
  });

test("both methods 404 is dead, and the row records both shapes and the final shape", () => {
  const dead = row("dead.example", [attempt("GET", 404), attempt("POST {}", 404)]);
  assert.equal(dead.statusClass, PROBE_CLASSES.DEAD);
  assert.equal(dead.status, 404);
  assert.equal(dead.dead, true);
  assert.deepEqual(dead.shapesTried, ["GET", "POST {}"]);
  assert.equal(dead.finalShape, "POST {}");

  const summary = summariseDeadPathProbe([dead]);
  assert.equal(summary.recorded, 1);
  assert.equal(summary.dead, 1);
  assert.equal(summary.closes, true);
  assert.deepEqual(summary.shapesTried, [...SHAPES_TRIED]);
  assert.match(summary.caveat, /floor/);
});

test("a 402 from the POST shape counts as payable, and no payee is payable-not-addressable", () => {
  const payable = row("post-only.example", [attempt("GET", 404), attempt("POST {}", 402)]);
  assert.equal(payable.statusClass, PROBE_CLASSES.PAYABLE);
  assert.equal(payable.status, 402);
  assert.equal(payable.finalShape, "POST {}");
  assert.equal(payable.payee, null);
  assert.equal(payable.addressable, false);

  const withPayee = row("header.example", [
    attempt("GET", 404),
    attempt("POST {}", 402, { payee: "0xabc0000000000000000000000000000000000001" }),
  ]);
  const summary = summariseDeadPathProbe([payable, withPayee]);
  assert.equal(summary.payable, 2);
  assert.equal(summary.payableWithPayee, 1);
  assert.equal(summary.payableWithoutPayee, 1);
  assert.equal(summary.dead, 0);
});

test("a 405 is alive-method-mismatch on every shape and is never dead", () => {
  const get405 = row("get405.example", [attempt("GET", 405), attempt("POST {}", 404)]);
  const post405 = row("post405.example", [attempt("GET", 404), attempt("POST {}", 405)]);
  for (const item of [get405, post405]) {
    assert.equal(item.statusClass, PROBE_CLASSES.ALIVE_METHOD_MISMATCH);
    assert.equal(item.status, 405);
    assert.equal(item.aliveMethodMismatch, true);
    assert.equal(item.dead, false);
  }
  assert.equal(get405.finalShape, "GET");
  assert.equal(post405.finalShape, "POST {}");

  const summary = summariseDeadPathProbe([get405, post405]);
  assert.equal(summary.aliveMethodMismatch, 2);
  assert.equal(summary.dead, 0);
  assert.equal(summary.closes, true);
});

test("redirects are followed after the method shapes, and the redirect shape is recorded", () => {
  const recovered = row("moved.example", [
    attempt("GET", 301),
    attempt("POST {}", 404),
    attempt("GET+redirects", 402, { payee: "0xabc0000000000000000000000000000000000002" }),
  ]);
  assert.equal(recovered.statusClass, PROBE_CLASSES.PAYABLE);
  assert.equal(recovered.finalShape, "GET+redirects");
  assert.deepEqual(recovered.shapesTried, ["GET", "POST {}", "GET+redirects"]);

  const stillDead = row("moved-dead.example", [
    attempt("GET", 404),
    attempt("POST {}", 302),
    attempt("POST {}+redirects", 404),
  ]);
  assert.equal(stillDead.statusClass, PROBE_CLASSES.DEAD);
  assert.equal(stillDead.finalShape, "POST {}+redirects");
  assert.equal(stillDead.dead, true);
});

test("403, 500 and connection failures are other, never dead", () => {
  const other = row("auth.example", [attempt("GET", 403), attempt("POST {}", 404)]);
  const server = row("server.example", [attempt("GET", 404), attempt("POST {}", 500)]);
  const down = row("down.example", [attempt("GET", null), attempt("POST {}", null)]);
  for (const item of [other, server, down]) {
    assert.equal(item.statusClass, PROBE_CLASSES.OTHER);
    assert.equal(item.dead, false);
  }
  const summary = summariseDeadPathProbe([other, server, down]);
  assert.equal(summary.other, 3);
  assert.equal(summary.dead, 0);
});

test("the published dead count states the shapes tried", () => {
  const summary = summariseDeadPathProbe([row("a.example", [attempt("GET", 404), attempt("POST {}", 404)])]);
  assert.deepEqual(summary.shapesTried, ["GET", "POST with an empty JSON body", "redirects followed"]);
  assert.deepEqual(summary.probeShapes, [...PROBE_SHAPES]);
});

const goodArtefact = () => {
  const rows = [
    row("dead.example", [attempt("GET", 404), attempt("POST {}", 404)]),
    row("post402.example", [attempt("GET", 404), attempt("POST {}", 402)]),
    row("get405.example", [attempt("GET", 405), attempt("POST {}", 404)]),
  ];
  return {
    schema: "paystage-dead-path-probe/v1",
    shapesTried: [...SHAPES_TRIED],
    source: { file: "docs/state/host-sweep-404-2026-12-06.json", recordedRows: rows.length },
    summary: summariseDeadPathProbe(rows),
    rows,
  };
};

test("the guard refuses a dead count that does not re-derive, and refuses a 405 called dead", () => {
  const good = goodArtefact();
  assert.equal(assertDeadPathProbeArtefact(good).dead, 1);

  const badCount = structuredClone(good);
  badCount.summary.dead += 1;
  assert.throws(() => assertDeadPathProbeArtefact(badCount), /does not re-derive|summary\.dead/);

  const bad405 = structuredClone(good);
  const row405 = bad405.rows.find((item) => item.host === "get405.example");
  row405.statusClass = PROBE_CLASSES.DEAD;
  row405.dead = true;
  row405.status = 404;
  assert.throws(() => assertDeadPathProbeArtefact(bad405), /405/);

  const noShape = structuredClone(good);
  delete noShape.rows[0].finalShape;
  assert.throws(() => assertDeadPathProbeArtefact(noShape), /which shape produced the final status/);

  const noShapesTried = structuredClone(good);
  noShapesTried.shapesTried = ["GET"];
  assert.throws(() => assertDeadPathProbeArtefact(noShapesTried), /shapes tried|shapesTried/);

  const bad402 = structuredClone(good);
  const row402 = bad402.rows.find((item) => item.host === "post402.example");
  row402.statusClass = PROBE_CLASSES.DEAD;
  row402.dead = true;
  assert.throws(() => assertDeadPathProbeArtefact(bad402), /402/);
});

test("the committed dead-path artefact re-derives, records the final shape on every row and never calls a 405 dead", () => {
  const committed = JSON.parse(readFileSync(new URL("../apps/console/src/lib/dead-path-probe.generated.json", import.meta.url), "utf8"));
  const derived = assertDeadPathProbeArtefact(committed);
  assert.equal(committed.summary.recorded, committed.rows.length);
  assert.equal(derived.dead, committed.summary.dead);
  assert.ok(committed.rows.every((item) => PROBE_SHAPES.includes(item.finalShape)));
  assert.ok(committed.rows.every((item) => !(item.status === 405 && item.statusClass === PROBE_CLASSES.DEAD)));
  assert.deepEqual(committed.shapesTried, [...SHAPES_TRIED]);
});

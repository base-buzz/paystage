/**
 * The method-and-redirect probe for a sweep's 404 class (#1185 / R348).
 *
 * R348 re-probed all 370 rows recorded as HTTP 404 in the 2026-12-06 host sweep with their stored
 * method and the alternate method, following redirects: 345 were dead on both methods, 7 answered a
 * 402 to the alternate method, 5 answered 405 (alive, wrong method), and 13 were something else.
 * The defect in a single-method, no-redirect sweep is the same in both directions R339 and R348
 * measured: **one probe shape's null is not an absence.**
 *
 * So a row is not given a final status until these shapes have been tried, in this order:
 *
 *   1. `GET`
 *   2. `POST {}` — POST with an empty JSON body and a JSON content type
 *   3. `GET+redirects` — GET following redirects, for a GET that answered 3xx
 *   4. `POST {}+redirects` — POST with an empty JSON body following redirects, for a POST 3xx
 *
 * The recorded row carries the shape that produced its final status (`finalShape`) and every shape
 * it tried (`shapesTried`). A 402 from any shape counts as **payable**, whatever the shape; a 405
 * from any shape is **`alive-method-mismatch`**, never dead; and a row is **dead** only when both
 * GET and POST (after any redirect they served) answered 404.
 *
 * The dead count is a floor, not a ceiling: an endpoint that needs a real request body still reads
 * 404 to a bodiless POST, and is counted dead here. A recovered 402 with no payee in the bodiless
 * response is payable, not yet addressable — the same limit R348 recorded for its seven hosts.
 *
 * Pure and offline: `scripts/probe-dead-paths.mjs` owns the sockets; fixtures and the guard call
 * these functions so every class and every published number re-derives from the rows.
 */

/** The ordered shapes the probe tries. A row records the shapes it actually reached. */
export const PROBE_SHAPES = Object.freeze(["GET", "POST {}", "GET+redirects", "POST {}+redirects"]);

/** The two base method shapes; redirect shapes are their follow-ups. */
export const METHOD_SHAPES = Object.freeze(["GET", "POST {}"]);

/** Human descriptions for a sentence that states what was tried. */
export const SHAPE_LABELS = Object.freeze({
  GET: "GET",
  "POST {}": "POST with an empty JSON body",
  "GET+redirects": "GET with redirects followed",
  "POST {}+redirects": "POST with an empty JSON body, redirects followed",
});

/** The shapes-tried line a published dead count must state. */
export const SHAPES_TRIED = Object.freeze(["GET", "POST with an empty JSON body", "redirects followed"]);

/** The exact per-row classes. `alive-method-mismatch` is a 405 and never dead. */
export const PROBE_CLASSES = Object.freeze({
  DEAD: "dead",
  PAYABLE: "payable",
  ALIVE_METHOD_MISMATCH: "alive-method-mismatch",
  OTHER: "other",
});

const ZERO_ADDRESS = /^0x0{40}$/i;
const validShape = (shape) => PROBE_SHAPES.includes(shape);
const redirectShapeOf = (shape) => (shape === "GET" ? "GET+redirects" : shape === "POST {}" ? "POST {}+redirects" : null);

/** The shape that produced a row's final status, or a null status for a connection failure. */
function finalAttemptForMethod(attempts, methodShape) {
  const base = attempts.find((attempt) => attempt.shape === methodShape) ?? null;
  const redirectShape = redirectShapeOf(methodShape);
  const followed = redirectShape ? attempts.find((attempt) => attempt.shape === redirectShape) ?? null : null;
  return followed ?? base;
}

/**
 * Classify one row from its attempts alone. This is the rule a fixture proves without a socket.
 *
 * Precedence is deliberate: any 402 is payable; otherwise any 405 is `alive-method-mismatch`;
 * dead needs GET and POST (after their redirects) to both be 404; everything else is `other`.
 */
export function classifyAttempts(attempts) {
  if (!Array.isArray(attempts) || attempts.length === 0) throw new Error("dead-path-probe: a row has no attempts to classify");
  for (const attempt of attempts) {
    if (!attempt || typeof attempt !== "object" || !validShape(attempt.shape)) {
      throw new Error(`dead-path-probe: unknown probe shape ${JSON.stringify(attempt?.shape)}`);
    }
  }

  const payableAttempt = attempts.find((attempt) => attempt.status === 402);
  if (payableAttempt) {
    const cleanPayee = (value) =>
      typeof value === "string" && value.trim() !== "" && !ZERO_ADDRESS.test(value.trim()) ? value.trim() : null;
    const bodyPayee = cleanPayee(payableAttempt.bodyPayee ?? null);
    const headerPayee = cleanPayee(payableAttempt.headerPayee ?? null);
    const payee = cleanPayee(payableAttempt.payee ?? null) ?? bodyPayee ?? headerPayee;
    const payeeSource = bodyPayee !== null ? "body" : headerPayee !== null ? "header" : null;
    return {
      status: 402,
      finalShape: payableAttempt.shape,
      statusClass: PROBE_CLASSES.PAYABLE,
      payable: true,
      dead: false,
      aliveMethodMismatch: false,
      payee,
      payeeSource,
      bodyPayee,
      headerPayee,
      addressable: payee !== null,
    };
  }

  const mismatchAttempt = attempts.find((attempt) => attempt.status === 405);
  if (mismatchAttempt) {
    return {
      status: 405,
      finalShape: mismatchAttempt.shape,
      statusClass: PROBE_CLASSES.ALIVE_METHOD_MISMATCH,
      payable: false,
      dead: false,
      aliveMethodMismatch: true,
      payee: null,
      payeeSource: null,
      bodyPayee: null,
      headerPayee: null,
      addressable: false,
    };
  }

  const getFinal = finalAttemptForMethod(attempts, "GET");
  const postFinal = finalAttemptForMethod(attempts, "POST {}");
  const bothMethodsTried = Boolean(getFinal && postFinal);
  if (bothMethodsTried && getFinal.status === 404 && postFinal.status === 404) {
    return {
      status: 404,
      finalShape: postFinal.shape,
      statusClass: PROBE_CLASSES.DEAD,
      payable: false,
      dead: true,
      aliveMethodMismatch: false,
      payee: null,
      payeeSource: null,
      bodyPayee: null,
      headerPayee: null,
      addressable: false,
    };
  }

  /** The last shape tried is the one whose status the row records when no rule above decided it. */
  const final = attempts[attempts.length - 1];
  return {
    status: Number.isInteger(final.status) ? final.status : null,
    finalShape: final.shape,
    statusClass: PROBE_CLASSES.OTHER,
    payable: false,
    dead: false,
    aliveMethodMismatch: false,
    payee: null,
    payeeSource: null,
    bodyPayee: null,
    headerPayee: null,
    addressable: false,
  };
}

/** Derive the summary from one row's attempts plus its host identity (the generator's per-row half). */
export function buildProbeRow({ host, path, url, storedMethod, storedStatus, readAt, attempts }) {
  const verdict = classifyAttempts(attempts);
  return {
    host,
    path: path ?? null,
    url: url ?? (path ? `https://${path}` : null),
    storedMethod: storedMethod ?? null,
    storedStatus: storedStatus ?? 404,
    readAt,
    attempts,
    shapesTried: attempts.map((attempt) => attempt.shape),
    status: verdict.status,
    finalShape: verdict.finalShape,
    statusClass: verdict.statusClass,
    payable: verdict.payable,
    dead: verdict.dead,
    aliveMethodMismatch: verdict.aliveMethodMismatch,
    payee: verdict.payee,
    payeeSource: verdict.payeeSource,
    bodyPayee: verdict.bodyPayee,
    headerPayee: verdict.headerPayee,
    addressable: verdict.addressable,
  };
}

/** The row-level shapes attempted for one logical method, after redirects. */
function resolvedShapeSet(attempts) {
  const shapes = new Set(attempts.map((attempt) => attempt.shape));
  return shapes;
}

/**
 * Derive every published count from the committed rows. The page and the guard read only this
 * function, so the dead count cannot drift from the rows or from the shapes that produced them.
 */
export function summariseDeadPathProbe(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const counts = {
    [PROBE_CLASSES.DEAD]: 0,
    [PROBE_CLASSES.PAYABLE]: 0,
    [PROBE_CLASSES.ALIVE_METHOD_MISMATCH]: 0,
    [PROBE_CLASSES.OTHER]: 0,
  };
  const finalShapeCounts = Object.fromEntries(PROBE_SHAPES.map((shape) => [shape, 0]));
  let payableWithPayee = 0;
  let payableWithoutPayee = 0;
  let payableWithBodyPayee = 0;
  let payableWithoutBodyPayee = 0;
  let payableWithHeaderPayee = 0;
  let payableWithoutHeaderPayee = 0;

  for (const row of list) {
    if (!row || typeof row !== "object") throw new Error("dead-path-probe: a row is not an object");
    if (!Object.prototype.hasOwnProperty.call(counts, row.statusClass)) {
      throw new Error(`dead-path-probe: ${row.host ?? "a row"} has statusClass ${JSON.stringify(row.statusClass)}`);
    }
    counts[row.statusClass] += 1;
    if (!validShape(row.finalShape)) {
      throw new Error(`dead-path-probe: ${row.host ?? "a row"} does not record which shape produced the final status (finalShape ${JSON.stringify(row.finalShape)})`);
    }
    finalShapeCounts[row.finalShape] += 1;
    if (row.statusClass === PROBE_CLASSES.PAYABLE) {
      if (row.payee !== null && row.payee !== undefined) payableWithPayee += 1;
      else payableWithoutPayee += 1;
      if (row.bodyPayee !== null && row.bodyPayee !== undefined) payableWithBodyPayee += 1;
      else payableWithoutBodyPayee += 1;
      if (row.headerPayee !== null && row.headerPayee !== undefined) payableWithHeaderPayee += 1;
      else payableWithoutHeaderPayee += 1;
    }
  }

  const recorded = list.length;
  const dead = counts[PROBE_CLASSES.DEAD];
  const payable = counts[PROBE_CLASSES.PAYABLE];
  const aliveMethodMismatch = counts[PROBE_CLASSES.ALIVE_METHOD_MISMATCH];
  const other = counts[PROBE_CLASSES.OTHER];

  return {
    recorded,
    dead,
    payable,
    payableWithPayee,
    payableWithoutPayee,
    payableWithBodyPayee,
    payableWithoutBodyPayee,
    payableWithHeaderPayee,
    payableWithoutHeaderPayee,
    aliveMethodMismatch,
    other,
    closes: dead + payable + aliveMethodMismatch + other === recorded,
    deadSharePct: recorded === 0 ? null : Math.round((dead / recorded) * 1000) / 10,
    shapesTried: [...SHAPES_TRIED],
    probeShapes: [...PROBE_SHAPES],
    finalShapeCounts,
    caveat:
      "The dead count is a floor, not a ceiling: an endpoint that needs a real request body still answers 404 to a bodiless POST and is counted dead. A recovered 402 with no payee in the body is payable, not just dead; a payee in the payment-required header is recorded separately as the R349 read path.",
  };
}

/**
 * Refuse an artefact whose published counts do not re-derive, whose row lacks the shape that
 * produced its final status, or whose language turns a 405 into a dead row. Called by the offline
 * check and the tests so the guard is one function, not two copies.
 */
export function assertDeadPathProbeArtefact(record) {
  if (record === null || typeof record !== "object") throw new Error("dead-path-probe: the artefact is not an object");
  if (record.schema !== "paystage-dead-path-probe/v1") {
    throw new Error(`dead-path-probe: schema is ${JSON.stringify(record.schema)}, expected paystage-dead-path-probe/v1`);
  }
  const rows = Array.isArray(record.rows) ? record.rows : null;
  if (rows === null) throw new Error("dead-path-probe: the artefact has no rows");
  if (rows.length === 0) throw new Error("dead-path-probe: the artefact has no probed rows");
  if (!Array.isArray(record.shapesTried) || record.shapesTried.length === 0) {
    throw new Error("dead-path-probe: the artefact does not state the shapes tried");
  }
  if (JSON.stringify(record.shapesTried) !== JSON.stringify(SHAPES_TRIED)) {
    throw new Error("dead-path-probe: shapesTried does not match the probe order GET, POST with an empty JSON body, redirects followed");
  }

  const derived = summariseDeadPathProbe(rows);
  if (derived.closes !== true) throw new Error("dead-path-probe: dead + payable + alive-method-mismatch + other do not close to recorded");

  for (const [index, row] of rows.entries()) {
    const who = row?.host ?? `row ${index}`;
    if (typeof row?.host !== "string" || row.host.trim() === "") throw new Error(`dead-path-probe: row ${index} has no host`);
    if (!Array.isArray(row.attempts) || row.attempts.length === 0) throw new Error(`dead-path-probe: ${who} has no attempts`);
    if (!Array.isArray(row.shapesTried) || row.shapesTried.length === 0) throw new Error(`dead-path-probe: ${who} does not record the shapes tried`);
    if (!validShape(row.finalShape)) throw new Error(`dead-path-probe: ${who} does not record which shape produced the final status`);
    if (!row.shapesTried.includes(row.finalShape)) throw new Error(`dead-path-probe: ${who} finalShape ${row.finalShape} was not one of the shapes tried`);
    if (JSON.stringify(row.shapesTried) !== JSON.stringify(row.attempts.map((attempt) => attempt.shape))) {
      throw new Error(`dead-path-probe: ${who} shapesTried does not match its attempts`);
    }
    const derivedRow = classifyAttempts(row.attempts);
    for (const key of ["status", "finalShape", "statusClass", "payable", "dead", "aliveMethodMismatch", "payee", "payeeSource", "bodyPayee", "headerPayee", "addressable"]) {
      if (row[key] !== derivedRow[key]) {
        throw new Error(`dead-path-probe: ${who} ${key} is ${JSON.stringify(row[key])}, the attempts derive ${JSON.stringify(derivedRow[key])}`);
      }
    }
    const saw405 = row.attempts.some((attempt) => attempt.status === 405);
    if (saw405 && row.statusClass === PROBE_CLASSES.DEAD) {
      throw new Error(`dead-path-probe: ${who} is a 405 (alive-method-mismatch) and must never be recorded as dead`);
    }
    if (row.statusClass === PROBE_CLASSES.DEAD) {
      const getSaw = row.attempts.some((attempt) => attempt.shape === "GET" || attempt.shape === "GET+redirects");
      const postSaw = row.attempts.some((attempt) => attempt.shape === "POST {}" || attempt.shape === "POST {}+redirects");
      if (!getSaw || !postSaw) throw new Error(`dead-path-probe: ${who} is dead without trying both GET and POST`);
    }
    if (row.statusClass === PROBE_CLASSES.ALIVE_METHOD_MISMATCH && row.status !== 405) {
      throw new Error(`dead-path-probe: ${who} is alive-method-mismatch with status ${row.status}, expected 405`);
    }
    const saw402 = row.attempts.some((attempt) => attempt.status === 402);
    if (saw402 && row.statusClass !== PROBE_CLASSES.PAYABLE) {
      throw new Error(`dead-path-probe: ${who} answered 402 and must be counted payable`);
    }
  }

  for (const [key, value] of Object.entries(derived)) {
    if (key === "finalShapeCounts") {
      for (const [shape, count] of Object.entries(value)) {
        if (record.summary?.finalShapeCounts?.[shape] !== count) {
          throw new Error(`dead-path-probe: summary.finalShapeCounts.${shape} is ${record.summary?.finalShapeCounts?.[shape]}, the rows derive ${count}`);
        }
      }
      continue;
    }
    const published = record.summary?.[key];
    if (typeof value === "object" && value !== null && Array.isArray(value)) {
      if (JSON.stringify(published) !== JSON.stringify(value)) throw new Error(`dead-path-probe: summary.${key} does not re-derive from the rows`);
    } else if (published !== value) {
      throw new Error(`dead-path-probe: summary.${key} is ${JSON.stringify(published)}, the rows derive ${JSON.stringify(value)}`);
    }
  }
  return derived;
}

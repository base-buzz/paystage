import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DeadPathSection } from "@/components/board-site/DeadPathSection";
import {
  DEAD_PATH_PROBE,
  deadPathCountSentence,
  deadPathRecoveredSentence,
  type DeadPathProbeRecord,
  type DeadPathProbeRow,
} from "@/lib/dead-path-probe";

/**
 * #1185 / R348 — a sweep's 404 class re-probed with both methods and redirects.
 *
 * The published dead count must carry the shapes tried, the recovered payable class must not be
 * dead, and a 405 must be `alive-method-mismatch`, never dead.
 */
const format = new Intl.NumberFormat("en-US");

function reDerive(rows: DeadPathProbeRow[]) {
  const counts = { dead: 0, payable: 0, "alive-method-mismatch": 0, other: 0 };
  let payableWithPayee = 0;
  for (const row of rows) {
    counts[row.statusClass] += 1;
    if (row.statusClass === "payable" && row.payee !== null) payableWithPayee += 1;
  }
  return {
    recorded: rows.length,
    dead: counts.dead,
    payable: counts.payable,
    payableWithPayee,
    payableWithoutPayee: counts.payable - payableWithPayee,
    aliveMethodMismatch: counts["alive-method-mismatch"],
    other: counts.other,
  };
}

describe("#1185 the 404 class is re-derived with both methods and redirects", () => {
  const rows = DEAD_PATH_PROBE.rows;
  const derived = reDerive(rows);

  it("re-derives every published count from the committed rows", () => {
    expect(rows.length).toBeGreaterThan(0);
    expect(derived.recorded).toBe(DEAD_PATH_PROBE.summary.recorded);
    expect(derived.dead).toBe(DEAD_PATH_PROBE.summary.dead);
    expect(derived.payable).toBe(DEAD_PATH_PROBE.summary.payable);
    expect(derived.payableWithPayee).toBe(DEAD_PATH_PROBE.summary.payableWithPayee);
    expect(derived.payableWithoutPayee).toBe(DEAD_PATH_PROBE.summary.payableWithoutPayee);
    expect(DEAD_PATH_PROBE.summary.payableWithBodyPayee + DEAD_PATH_PROBE.summary.payableWithoutBodyPayee).toBe(
      DEAD_PATH_PROBE.summary.payable,
    );
    expect(DEAD_PATH_PROBE.summary.payableWithHeaderPayee + DEAD_PATH_PROBE.summary.payableWithoutHeaderPayee).toBe(
      DEAD_PATH_PROBE.summary.payable,
    );
    expect(derived.aliveMethodMismatch).toBe(DEAD_PATH_PROBE.summary.aliveMethodMismatch);
    expect(derived.other).toBe(DEAD_PATH_PROBE.summary.other);
    expect(DEAD_PATH_PROBE.summary.closes).toBe(true);
    expect(derived.dead + derived.payable + derived.aliveMethodMismatch + derived.other).toBe(derived.recorded);
    expect(derived.dead).not.toBe(derived.recorded);
  });

  it("records the shapes tried and which shape produced the final status on every row", () => {
    const allowed = ["GET", "POST {}", "GET+redirects", "POST {}+redirects"];
    expect(DEAD_PATH_PROBE.shapesTried).toEqual(["GET", "POST with an empty JSON body", "redirects followed"]);
    for (const row of rows) {
      expect(allowed, row.host).toContain(row.finalShape);
      expect(row.shapesTried, row.host).toContain(row.finalShape);
      expect(row.shapesTried.length, row.host).toBeGreaterThanOrEqual(1);
      expect(row.attempts.length, row.host).toBeGreaterThanOrEqual(1);
    }
  });

  it("never records a 405 as dead, and counts a 402 from any shape as payable", () => {
    for (const row of rows) {
      const saw405 = row.attempts.some((attempt) => attempt.status === 405);
      const saw402 = row.attempts.some((attempt) => attempt.status === 402);
      if (saw405) expect(row.statusClass, row.host).not.toBe("dead");
      if (saw405 && !saw402) {
        expect(row.statusClass, row.host).toBe("alive-method-mismatch");
        expect(row.dead, row.host).toBe(false);
        expect(row.status, row.host).toBe(405);
      }
      if (saw402) {
        expect(row.statusClass, row.host).toBe("payable");
        expect(row.dead, row.host).toBe(false);
      }
      if (row.statusClass === "dead") {
        expect(row.status, row.host).toBe(404);
        expect(row.dead, row.host).toBe(true);
        const get = row.attempts.find((attempt) => attempt.shape === "GET" || attempt.shape === "GET+redirects");
        const post = row.attempts.find((attempt) => attempt.shape === "POST {}" || attempt.shape === "POST {}+redirects");
        expect(get, row.host).toBeDefined();
        expect(post, row.host).toBeDefined();
      }
    }
  });

  it("publishes the dead count with the shapes tried and keeps the recovered class apart", () => {
    const sentence = deadPathCountSentence();
    expect(sentence).toContain(`${format.format(DEAD_PATH_PROBE.summary.dead)} are dead`);
    expect(sentence).toContain(`${format.format(DEAD_PATH_PROBE.summary.recorded)} hosts`);
    expect(sentence).toContain("GET, then POST with an empty JSON body, then redirects followed");
    expect(sentence).toContain("405");

    const recovered = deadPathRecoveredSentence();
    expect(recovered).toContain(`${format.format(DEAD_PATH_PROBE.summary.payable)} answered 402`);
    expect(recovered).toContain("alive-method-mismatch");
    expect(recovered).toContain(`${format.format(DEAD_PATH_PROBE.summary.aliveMethodMismatch)} answered 405`);
    expect(recovered).not.toContain(`${DEAD_PATH_PROBE.summary.payable} dead`);
  });

  it("renders the method note section with the dead count, shapes and recovered classes", () => {
    const markup = renderToStaticMarkup(createElement(DeadPathSection));
    expect(markup).toContain("data-dead-path-section");
    expect(markup).toContain("data-dead-count");
    expect(markup).toContain(`>${format.format(DEAD_PATH_PROBE.summary.dead)}</strong> of ${format.format(DEAD_PATH_PROBE.summary.recorded)}`);
    expect(markup).toContain("POST with an empty JSON body");
    expect(markup).toContain("redirects followed");
    expect(markup).toContain("alive-method-mismatch");
    expect(markup).toContain("never as dead");
    expect(markup).toContain(DEAD_PATH_PROBE.summary.caveat);
  });

  it("a fixture with a 405 row renders it as alive-method-mismatch and zero dead", () => {
    const fixtureRows: DeadPathProbeRow[] = [
      {
        ...rows[0],
        host: "fixture-405.example",
        attempts: [
          { ...rows[0].attempts[0], shape: "GET", status: 405, payee: null, error: null },
          { ...rows[0].attempts[0], shape: "POST {}", method: "POST", status: 404, payee: null, error: null },
        ],
        shapesTried: ["GET", "POST {}"],
        status: 405,
        finalShape: "GET",
        statusClass: "alive-method-mismatch",
        payable: false,
        dead: false,
        aliveMethodMismatch: true,
        payee: null,
        payeeSource: null,
        bodyPayee: null,
        headerPayee: null,
        addressable: false,
      },
    ];
    const fixture: DeadPathProbeRecord = {
      ...DEAD_PATH_PROBE,
      rows: fixtureRows,
      summary: {
        ...DEAD_PATH_PROBE.summary,
        recorded: 1,
        dead: 0,
        payable: 0,
        payableWithPayee: 0,
        payableWithoutPayee: 0,
        payableWithBodyPayee: 0,
        payableWithoutBodyPayee: 0,
        payableWithHeaderPayee: 0,
        payableWithoutHeaderPayee: 0,
        aliveMethodMismatch: 1,
        other: 0,
        deadSharePct: 0,
        finalShapeCounts: { GET: 1, "POST {}": 0, "GET+redirects": 0, "POST {}+redirects": 0 },
      },
    };
    expect(deadPathCountSentence(fixture)).toContain("0 are dead");
    expect(deadPathRecoveredSentence(fixture)).toContain("1 answered 405 and are recorded as alive-method-mismatch");
    const markup = renderToStaticMarkup(createElement(DeadPathSection, { record: fixture }));
    expect(markup).toContain("data-dead-count");
    expect(markup).toContain(">0</strong> of 1");
    expect(markup).toContain("never as dead");
  });
});

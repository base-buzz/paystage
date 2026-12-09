/**
 * `GET /statement?period=YYYY-MM` (#725) — one month of settled payments, in integer cents.
 *
 * Public and read-only, mounted **before** the payment gate: reading a statement is a read, not a new
 * paid judgement. The store is the same `public.events` table the accrual, the roll-up and the board
 * read; the aggregation is `statement.ts`; both CSVs are rendered from the same body the JSON
 * response uses, so the download and the API cannot disagree.
 *
 * `?format=csv&party=buyer|seller` returns a downloadable CSV. A CSV without a party is a 400 rather
 * than a guess: buyer rows and seller rows answer different questions and each CSV carries one of
 * them plus a footer naming the rounding residual and its account.
 *
 * Storage that is missing or failed is a 503, never an empty statement: "could not look" and "no
 * settlements this month" are different facts, and a header-only CSV with a 0.00 total would state
 * the wrong one.
 */

import { Hono } from "hono";
import { VERIFIED_PAYEES } from "@paystage/preflight";
import { PROBLEMS } from "../problem.js";
import {
  buildCounterpartyIndex,
  buildStatement,
  buildStatementCsv,
  parseStatementPeriod,
  type CounterpartyIndex,
} from "../statement.js";
import type { StatementStore } from "../statement-store.js";

const CACHE = { "cache-control": "no-store, max-age=0" };

/** Built once per isolate from the generated registry; the aggregation stays a pure function. */
const VERIFIED_COUNTERPARTIES: CounterpartyIndex = buildCounterpartyIndex(VERIFIED_PAYEES);

export interface StatementRouteOptions {
  /** `undefined` means this deployment has no store; the route answers 503 rather than zeroes. */
  store: StatementStore | undefined;
  now?: () => Date;
  /** Test seam: the payee → business-name index. Defaults to the verified registry. */
  counterparties?: CounterpartyIndex;
}

export function createStatementRoutes(options: StatementRouteOptions): Hono {
  const routes = new Hono();
  const index = options.counterparties ?? VERIFIED_COUNTERPARTIES;

  routes.get("/statement", async (c) => {
    const period = parseStatementPeriod(c.req.query("period"));
    if (!period.ok) {
      return c.req.query("period") === undefined || c.req.query("period") === ""
        ? c.json(PROBLEMS.statementPeriodRequired(), 400, CACHE)
        : c.json(PROBLEMS.statementInvalidPeriod(period.reason), 400, CACHE);
    }

    const format = (c.req.query("format") ?? "json").trim().toLowerCase();
    if (format !== "json" && format !== "csv") {
      return c.json(
        PROBLEMS.statementFormatInvalid(`\`format\` is "${format}"; the supported values are json and csv.`),
        400,
        CACHE,
      );
    }

    const party = (c.req.query("party") ?? "").trim().toLowerCase();
    if (format === "csv" && party !== "buyer" && party !== "seller") {
      return c.json(
        PROBLEMS.statementPartyInvalid(
          party === ""
            ? "`format=csv` needs `party=buyer` or `party=seller`."
            : `\`party\` is "${party}"; the supported values are buyer and seller.`,
        ),
        400,
        CACHE,
      );
    }

    if (options.store === undefined) {
      return c.json(PROBLEMS.statementSourceUnavailable(), 503, CACHE);
    }

    try {
      const events = await options.store.read(period.start, period.end);
      const body = buildStatement({
        period: period.period,
        events,
        counterparties: index,
        asOf: (options.now?.() ?? new Date()).toISOString(),
      });

      if (format === "csv") {
        const csv = buildStatementCsv(body, party as "buyer" | "seller");
        const filename = `paystage-statement-${period.period}-${party}.csv`;
        return c.body(csv, 200, {
          ...CACHE,
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="${filename}"`,
        });
      }

      return c.json(body, 200, CACHE);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "statement_build_failed",
          period: period.period,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.statementSourceUnavailable(), 503, CACHE);
    }
  });

  return routes;
}

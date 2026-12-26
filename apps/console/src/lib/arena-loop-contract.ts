/**
 * #1098 — the loop board the402pump's deck reads.
 *
 * The loop schema is deliberately not exposed through PostgREST, so the deck asks the host's loop API for one
 * document: `GET ${LOOP_API_URL}/board` (`bin/loop-api.mjs` → `bin/lib/loop-board.mjs`). This module only parses
 * it; the shape is the API's contract, and every failure is a named absence rather than an empty board:
 *
 *  - `not_configured` — `LOOP_API_URL` / `LOOP_API_TOKEN` are unset on this deployment;
 *  - `forbidden` — the API refused the token;
 *  - `unreachable` — no answer, a non-200, or a payload that is not the contract.
 *
 * A panel that cannot read the board says so. It never renders `0` rows, `0` closures or a flat sparkline as if
 * the loop were quiet.
 */

const HOURS = 24;

export type LoopDirection = "up" | "down" | "flat";

export interface LoopFigure {
  label: string;
  window: "24h";
  value: number;
  previous: number;
  deltaPct: number | null;
  direction: LoopDirection;
  moved: boolean;
  sparkline: number[];
}

export interface LoopTabRow {
  rowId: number;
  title: string;
  state: string;
  kind: string | null;
  repo: string | null;
  ageMinutes: number | null;
  figure: LoopFigure;
  take: { href: string; command: string; preset: string };
}

export interface LoopTab {
  available: boolean;
  n: number | null;
  reason: string | null;
  rows: LoopTabRow[];
}

export interface LoopVerdict {
  id: number | null;
  at: string;
  verdict: "closed" | "failed" | "refused";
  rowId: number | null;
  title: string | null;
  reason: string | null;
}

export interface LoopBoard {
  generatedAt: string;
  window: "24h";
  readiness: { ok: boolean; reason: string | null };
  tabs: {
    new: LoopTab;
    oneConditionFromDone: LoopTab;
    closed: LoopTab;
  };
  ticker: LoopVerdict[];
}

export type LoopBoardRead =
  | { ok: true; board: LoopBoard }
  | { ok: false; reason: "not_configured" | "forbidden" | "unreachable" };

const numberOr = (value: unknown, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const textOr = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);

function parseSparkline(value: unknown): number[] {
  const line = Array.isArray(value) ? value.slice(0, HOURS).map((n) => Math.max(0, Math.trunc(numberOr(n)))) : [];
  while (line.length < HOURS) line.push(0);
  return line;
}

function parseFigure(value: unknown): LoopFigure {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const direction = raw.direction === "down" || raw.direction === "flat" ? raw.direction : "up";
  return {
    label: textOr(raw.label) ?? "events",
    window: "24h",
    value: Math.max(0, Math.trunc(numberOr(raw.value))),
    previous: Math.max(0, Math.trunc(numberOr(raw.previous))),
    deltaPct: typeof raw.delta_pct === "number" && Number.isFinite(raw.delta_pct) ? raw.delta_pct : null,
    direction,
    moved: raw.moved === true,
    sparkline: parseSparkline(raw.sparkline),
  };
}

function parseRow(value: unknown): LoopTabRow | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const rowId = Math.trunc(numberOr(raw.row_id, Number.NaN));
  if (!Number.isFinite(rowId) || rowId <= 0) return null;
  const action = (raw.next_action && typeof raw.next_action === "object" ? raw.next_action : {}) as Record<string, unknown>;
  return {
    rowId,
    title: textOr(raw.title) ?? "untitled row",
    state: textOr(raw.state) ?? "unknown",
    kind: textOr(raw.kind),
    repo: textOr(raw.repo),
    ageMinutes: typeof raw.age_minutes === "number" && Number.isFinite(raw.age_minutes) ? Math.max(0, Math.round(raw.age_minutes)) : null,
    figure: parseFigure(raw.figure),
    take: {
      href: textOr(action.href) ?? `/admin?tab=queue&row=${rowId}`,
      command: textOr(action.command) ?? "",
      preset: textOr(action.preset) ?? (raw.repo === "ops" ? "ops" : "paystage"),
    },
  };
}

function parseTab(value: unknown): LoopTab {
  if (!value || typeof value !== "object") return { available: false, n: null, reason: "the API did not return this tab", rows: [] };
  const raw = value as Record<string, unknown>;
  const rows = Array.isArray(raw.rows) ? raw.rows.map(parseRow).filter((row): row is LoopTabRow => row !== null) : [];
  return {
    available: raw.available !== false,
    n: typeof raw.n === "number" && Number.isFinite(raw.n) ? Math.max(0, Math.trunc(raw.n)) : raw.available === false ? null : rows.length,
    reason: textOr(raw.reason),
    rows,
  };
}

function parseVerdict(value: unknown): LoopVerdict | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const at = textOr(raw.at);
  if (!at || !Number.isFinite(Date.parse(at))) return null;
  const verdict = raw.verdict === "closed" || raw.verdict === "failed" || raw.verdict === "refused" ? raw.verdict : null;
  if (!verdict) return null;
  return {
    id: typeof raw.id === "number" && Number.isFinite(raw.id) ? Math.trunc(raw.id) : null,
    at,
    verdict,
    rowId: typeof raw.row_id === "number" && Number.isFinite(raw.row_id) ? Math.trunc(raw.row_id) : null,
    title: textOr(raw.title),
    reason: textOr(raw.reason),
  };
}

/** Pure so a fixture can pin the contract without a loop API. */
export function parseLoopBoard(value: unknown): LoopBoard | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const tabs = (raw.tabs && typeof raw.tabs === "object" ? raw.tabs : {}) as Record<string, unknown>;
  const generatedAt = textOr(raw.generated_at) ?? new Date(0).toISOString();
  const readiness = (raw.readiness && typeof raw.readiness === "object" ? raw.readiness : {}) as Record<string, unknown>;
  return {
    generatedAt,
    window: "24h",
    readiness: { ok: readiness.ok === true, reason: textOr(readiness.reason) },
    tabs: {
      new: parseTab(tabs.new),
      oneConditionFromDone: parseTab(tabs.one_condition_from_done),
      closed: parseTab(tabs.closed),
    },
    ticker: Array.isArray(raw.ticker)
      ? raw.ticker
          .map(parseVerdict)
          .filter((verdict): verdict is LoopVerdict => verdict !== null)
          .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
          .slice(0, 20)
      : [],
  };
}

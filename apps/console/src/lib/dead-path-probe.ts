/**
 * The 404 class re-probed with both methods and redirects (#1185 / R348).
 *
 * The numbers are imported from the generated record — never typed in a component — so a new probe
 * changes the published dead count after the generator runs, and no hand edit can move it. The
 * `scripts/check-dead-path-probe.mjs` guard re-derives the record and refuses drift between the
 * committed 404-class input, the generated JSON and this module's consumers.
 */
import generated from "@/lib/dead-path-probe.generated.json";

export type DeadPathStatusClass = "dead" | "payable" | "alive-method-mismatch" | "other";

export type DeadPathProbeShape = "GET" | "POST {}" | "GET+redirects" | "POST {}+redirects";

export interface DeadPathAttempt {
  shape: DeadPathProbeShape;
  method: "GET" | "POST";
  redirectsFollowed: boolean;
  status: number | null;
  bytes: number;
  finalUrl: string;
  location: string | null;
  payee: string | null;
  payeeSource: "body" | "header" | null;
  bodyPayee: string | null;
  headerPayee: string | null;
  challengeSource: string | null;
  challengeVersion: number | null;
  error: string | null;
}

export interface DeadPathProbeRow {
  host: string;
  path: string | null;
  url: string | null;
  storedMethod: string | null;
  storedStatus: number;
  readAt: string;
  attempts: DeadPathAttempt[];
  shapesTried: DeadPathProbeShape[];
  status: number | null;
  finalShape: DeadPathProbeShape;
  statusClass: DeadPathStatusClass;
  payable: boolean;
  dead: boolean;
  aliveMethodMismatch: boolean;
  payee: string | null;
  payeeSource: "body" | "header" | null;
  bodyPayee: string | null;
  headerPayee: string | null;
  addressable: boolean;
}

export interface DeadPathProbeSummary {
  recorded: number;
  dead: number;
  payable: number;
  payableWithPayee: number;
  payableWithoutPayee: number;
  payableWithBodyPayee: number;
  payableWithoutBodyPayee: number;
  payableWithHeaderPayee: number;
  payableWithoutHeaderPayee: number;
  aliveMethodMismatch: number;
  other: number;
  closes: boolean;
  deadSharePct: number | null;
  shapesTried: string[];
  probeShapes: DeadPathProbeShape[];
  finalShapeCounts: Record<DeadPathProbeShape, number>;
  caveat: string;
}

export interface DeadPathProbeRecord {
  schema: string;
  at: string;
  probeWindow: { startedAt: string; finishedAt: string };
  source: {
    file: string;
    recordedStatus: number;
    recordedRows: number;
    sweepAt: string | null;
    originalSweep: string;
    snapshot: string | null;
    note: string | null;
  };
  method: string;
  shapesTried: string[];
  probeShapes: DeadPathProbeShape[];
  sourceTotal: number;
  fetched: number;
  complete: boolean;
  summary: DeadPathProbeSummary;
  rows: DeadPathProbeRow[];
}

export const DEAD_PATH_PROBE = generated as unknown as DeadPathProbeRecord;

const count = new Intl.NumberFormat("en-US");

/** "GET → POST with an empty JSON body → redirects followed" — the shapes a dead count states. */
export function deadPathShapesPhrase(record: DeadPathProbeRecord = DEAD_PATH_PROBE): string {
  return record.summary.shapesTried.join(" → ");
}

/** The one sentence that publishes the dead count, its listed-path probe, its date and the shapes tried. */
export function deadPathCountSentence(record: DeadPathProbeRecord = DEAD_PATH_PROBE): string {
  const s = record.summary;
  return (
    `Of the ${count.format(s.recorded)} hosts the 2026-12-06 sweep recorded as 404 at their listed path, ` +
    `${count.format(s.dead)} are dead at that listed path after trying GET, then POST with an empty JSON body, then redirects followed. ` +
    `A 405 is recorded as alive-method-mismatch and is never counted dead; a host root answering 200 is not this probe.`
  );
}

/** The recovered class kept apart from the dead one: payable is not dead and not necessarily addressable. */
export function deadPathRecoveredSentence(record: DeadPathProbeRecord = DEAD_PATH_PROBE): string {
  const s = record.summary;
  const payable =
    `${count.format(s.payable)} answered 402 to one of those shapes and are counted payable, not dead` +
    (s.payableWithoutBodyPayee > 0
      ? `; ${count.format(s.payableWithoutBodyPayee)} of them carry no payee in the body with the bodiless probe — payable, not yet addressable from the body` +
        (s.payableWithHeaderPayee > 0
          ? ` (${count.format(s.payableWithHeaderPayee)} carry a payee in the payment-required header, the R349 read path)`
          : "")
      : s.payableWithoutPayee > 0
        ? `; ${count.format(s.payableWithoutPayee)} of them carry no payee at all — payable, not yet addressable`
        : "") +
    ".";
  const mismatch = `${count.format(s.aliveMethodMismatch)} answered 405 and are recorded as alive-method-mismatch, never as dead.`;
  const other = `${count.format(s.other)} fell in other classes (an auth wall, a server error, or no connection).`;
  return `${payable} ${mismatch} ${other}`;
}

/** The recorded shape counts, for a small table or list beside the sentence. */
export function deadPathShapeCounts(record: DeadPathProbeRecord = DEAD_PATH_PROBE): { shape: DeadPathProbeShape; count: number }[] {
  return record.probeShapes.map((shape) => ({ shape, count: record.summary.finalShapeCounts[shape] ?? 0 }));
}

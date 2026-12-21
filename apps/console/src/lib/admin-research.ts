import "server-only";

import type { OverviewWindow } from "@/lib/admin-overview";
import {
  readLoopResearch,
  type LoopResearchClaimTotals,
  type LoopResearchQueued,
  type LoopResearchRead,
  type LoopResearchSource,
  type LoopResearchStatusCounts,
} from "@/lib/admin-loop";

/**
 * The Research tab: the R# queue and the claim ledger, read from the loop API's `/research` (#1649).
 *
 * **Why the loop API and not `research_seeds`.** The queue is `docs/research-backlog.md` and the
 * ledger is `loop.research_claims`; neither is reachable from the admin Worker (`research_seeds` is
 * a separate manifest table, and the loop schema is deliberately unexposed). `GET /research`
 * serves both, parsed by the same code the picker uses, so the admin cannot disagree with the
 * picker about what is queued.
 *
 * **Absent is null, never zero.** A source the API could not read keeps its counts `null` and names
 * itself in `errors[]`; the tab prints a banner for it and draws no panel. A source that is present
 * and genuinely empty is a measured zero and renders as one.
 */

export interface ResearchData {
  window: OverviewWindow;
  readAt: string;
  read: LoopResearchRead;
}

export interface ResearchQueue {
  source: LoopResearchSource;
  statusCounts: LoopResearchStatusCounts | null;
  queued: LoopResearchQueued[] | null;
}

export interface ResearchClaims {
  source: LoopResearchSource;
  totals: LoopResearchClaimTotals | null;
  lastClaimedAt: string | null;
  lastAnsweredAt: string | null;
  lastUpdate: string | null;
}

/** The queue block when the read answered, or null. */
export function researchQueue(data: ResearchData): ResearchQueue | null {
  return data.read.ok ? data.read.queue : null;
}

/** The claim ledger when the read answered, or null. */
export function researchClaims(data: ResearchData): ResearchClaims | null {
  return data.read.ok ? data.read.claims : null;
}

/** How many queued subjects are pickable right now (a known lever and no gate). */
export function pickableCount(data: ResearchData): number | null {
  const queued = researchQueue(data)?.queued;
  return queued ? queued.filter((row) => row.pickable).length : null;
}

/** Pure: the reader's payload plus the page's window and read time. */
export function buildResearch(read: LoopResearchRead, window: OverviewWindow, now: number): ResearchData {
  return { window, readAt: new Date(now).toISOString(), read };
}

export async function readResearch(window: OverviewWindow, now: number = Date.now()): Promise<ResearchData> {
  return buildResearch(await readLoopResearch(), window, now);
}

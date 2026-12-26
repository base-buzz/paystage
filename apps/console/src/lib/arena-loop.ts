import "server-only";

/**
 * The one read of the loop board the402pump's deck renders (`GET ${LOOP_API_URL}/board`).
 *
 * The contract (types and the pure parser) lives in `arena-loop-contract.ts` so a test can pin it without the
 * `server-only` marker. This module is the server half: env, fetch, timeout, and a named failure.
 */
import {
  parseLoopBoard,
  type LoopBoardRead,
} from "@/lib/arena-loop-contract";

export * from "@/lib/arena-loop-contract";

const LOOP_TIMEOUT_MS = 5_000;

export const LOOP_BOARD_NOT_CONFIGURED =
  "the loop board is not configured on this deployment (LOOP_API_URL and LOOP_API_TOKEN are unset)";

export function loopBoardFailureSentence(reason: "not_configured" | "forbidden" | "unreachable"): string {
  if (reason === "not_configured") return LOOP_BOARD_NOT_CONFIGURED;
  if (reason === "forbidden") return "the loop board refused the token (401/403), so nothing here was read";
  return "the loop board did not answer, so nothing here was read";
}

/** The one read. A failure is a named state, never an empty board. */
export async function readLoopBoard(): Promise<LoopBoardRead> {
  const base = process.env.LOOP_API_URL?.trim();
  const token = process.env.LOOP_API_TOKEN?.trim();
  if (!base || !token) return { ok: false, reason: "not_configured" };
  try {
    const response = await fetch(`${base.replace(/\/+$/, "")}/board`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOP_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) return { ok: false, reason: "forbidden" };
    if (!response.ok) return { ok: false, reason: "unreachable" };
    const board = parseLoopBoard(await response.json());
    return board ? { ok: true, board } : { ok: false, reason: "unreachable" };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

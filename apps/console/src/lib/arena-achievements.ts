import type { AchievementAward } from "./arena-social";

/**
 * The committed achievement ledger (#645).
 *
 * An achievement is earned by a finite discovery event and stays earned. This file is the record; `arena-social.ts`
 * derives the badges and the UI prints them. Nothing here is a season score, so a season reset cannot remove an
 * award — unlike the league boards, which are recomputed from the current season's beacon points on every read.
 *
 * Why a committed file and not a beacon field: the signed beacon claim carries `player`, `day` and `points`, and
 * extending a security-sensitive format for a badge is the same trade #636 refused for class and guild. A write path
 * (a table plus an authenticated route for a verifiable event) is the missing piece named in `arena-leagues.md`.
 *
 * Adding an award is a one-line change:
 *
 *   { handle: "ada", achievement: "first-blood", earnedOn: "2026-12-02", evidence: "first attributed settlement for payee <host>" },
 *
 * `achievement` must be `first-blood | cartographer`, `earnedOn` is UTC `YYYY-MM-DD`, and `evidence` names the finite
 * event. Points only: no destination address and no amount.
 */
export const ARENA_ACHIEVEMENT_AWARDS: readonly AchievementAward[] = [] as const;

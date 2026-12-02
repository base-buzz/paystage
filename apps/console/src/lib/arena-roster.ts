import type { RosterEntry } from "./arena-social";

/**
 * The Arena class and guild registry (#636).
 *
 * This is deliberately a committed file and not a beacon field: extending the signed beacon claim would change a
 * security-sensitive format for a label. A player with no entry here still appears on the solo ladder; they are
 * **unranked** on a class ladder and compete solo until an entry is added.
 *
 * Adding a player is a two-line change:
 *
 *   { handle: "ada", class: "prober", guild: "the-cartographers" },
 *
 * `class` must be one of `prober | settler | cartographer | fixer`, and `guild` is a slug or `null`.
 * A write path (a table + an authenticated route) is the missing piece named in the plan; until then this file is
 * the registry.
 */
export const ARENA_ROSTER: readonly RosterEntry[] = [] as const;

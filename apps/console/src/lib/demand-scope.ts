/**
 * The scope every demand figure carries until `events.demand_host` is populated (#920, R155).
 *
 * R155 measured `demand_host` null on 22,749 of 22,754 events and only two distinct callee hosts ever recorded. Until
 * #696 writes the column, a demand figure drawn from our data describes calls and payments our own observation recorded
 * against our own endpoints — it is not a measure of who called the market. The sentence lives here once and is rendered
 * by `DemandScope`; `scripts/check-demand-labels.mjs` fails the build when a demand publisher renders a figure without it.
 *
 * The third-party variant exists because a counter we read from someone else's catalogue (Bazaar's `l30DaysTotalCalls`,
 * x402scan's recipient figures) is not our endpoints' traffic either. It must say whose counter it is rather than borrow
 * the our-endpoints sentence, which would be false. Both variants are rendered by the same component so a reader always
 * finds the scope in the same shape.
 */

/** The literal scope label. The check looks for it in the rendered component, not in a paragraph of its own. */
export const DEMAND_ENDPOINTS_ONLY = "Our endpoints only";

/** The sentence after the label: what the figure includes, and what it cannot say. */
export const DEMAND_ENDPOINTS_ONLY_NOTE =
  "This figure counts calls and payments our own observation recorded against our own endpoints, not market demand. " +
  "events.demand_host is still empty for outside callees (R155), so no figure here can say who called anyone else.";

/** A counter published by another project, read and sampled by us — not our endpoints, not a market census. */
export const THIRD_PARTY_DEMAND = "Third-party counter";

export const THIRD_PARTY_DEMAND_NOTE =
  "This figure is a counter published by someone else, sampled and read by our collector. It is not our endpoints' " +
  "traffic and not a census of market demand.";

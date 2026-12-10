/**
 * **The third address in a `payTo ≠ revenue` explanation: the fee sponsor.**
 *
 * R106 (read 2026-12-07) decoded 54 Solana `PAYMENT-REQUIRED` challenges. Every one carries an
 * `extra.feePayer` that differs from its `payTo`, so the fee payer is a sponsor paying the network
 * fee, not a party taking a cut. The sponsors are few: four addresses across the 54 sellers, one of
 * them covering 45 (83%).
 *
 * That finding is why the explanation below names **three** addresses — payer, `payTo`, sponsor —
 * rather than the two a transfer-only reading sees. The source, its date and the read date travel
 * with the copy (rule 28), and a test fails if the sponsor clause, its numbers or its citation is
 * dropped.
 *
 * Source: `docs/research/r106-solana-splits-are-invisible-but-the-sponsor-is-not.md`, 2026-12-07.
 * Nothing here is re-derived: the figures are the file's own.
 */
export const SPONSOR_CONCENTRATION = {
  /** Distinct fee sponsors across the sample. */
  sponsors: 4,
  /** Solana-capable sellers in the sample (60 hosts probed, 54 with a Solana `accepts` entry). */
  sellers: 54,
  /** Sellers covered by the largest single sponsor. */
  largestSponsorSellers: 45,
  /** The concentration as r106 states it: 45 of 54 is 83%. */
  largestSponsorSharePct: 83,
  /** The largest sponsor address, quoted from r106's table. */
  largestSponsor: "BENrLoUbndxoNMUS5JXApGMtNykLjFXXixMtpDwDR9SP",
  source: "docs/research/r106-solana-splits-are-invisible-but-the-sponsor-is-not.md",
  dated: "2026-12-07",
  readOn: "2026-12-10",
} as const;

/**
 * The explanation that replaces a two-address read of `payTo ≠ revenue`.
 *
 * It names the payer, the `payTo` that receives the money **and** the fee sponsor — the third
 * address — then states the concentration with r106's own figures and citation. Keep this as one
 * string so every surface prints the same words and the guard checks the published copy, not a
 * helper's intent.
 */
export const PAYTO_REVENUE_THIRD_ADDRESS =
  "payTo ≠ revenue, and the fee sponsor is a third address. A settlement does not carry two " +
  "addresses, it carries three: the payer, the payTo that receives the money, and — on Solana — the " +
  "fee sponsor in the challenge's extra.feePayer, which pays the network fee. The address receiving " +
  "money is not the address paying fees, so a naive read of \"who is the operator\" from the fee flow " +
  "would name the sponsor, not the seller. The sponsor set is small: " +
  `${SPONSOR_CONCENTRATION.sponsors} fee sponsors cover the ${SPONSOR_CONCENTRATION.sellers} sampled Solana ` +
  `sellers, and one of them — ${SPONSOR_CONCENTRATION.largestSponsor} — covers ` +
  `${SPONSOR_CONCENTRATION.largestSponsorSellers} (${SPONSOR_CONCENTRATION.largestSponsorSharePct}%). ` +
  `Source: ${SPONSOR_CONCENTRATION.source}, ${SPONSOR_CONCENTRATION.dated} ` +
  `(read ${SPONSOR_CONCENTRATION.readOn}).`;

/**
 * True only when the copy names all three addresses in the settlement flow.
 *
 * A two-address explanation (payer + `payTo`) returns false, which is what the test asserts: the
 * guard fails on the regression the row exists to stop, not merely on a typo.
 */
export function explanationNamesThreeAddresses(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("payer") &&
    lower.includes("payto") &&
    (lower.includes("fee sponsor") || lower.includes("feepayer")) &&
    lower.includes("three")
  );
}

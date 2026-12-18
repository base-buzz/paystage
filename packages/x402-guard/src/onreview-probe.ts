/**
 * The legacy `onReview` default, in one place, so a test can pin the option's value.
 *
 * Before #1032 `src/index.ts` read `options.onReview ?? "pay"` and let a review through. Since #1032 a review is
 * never authorised by this option — a step-up instrument is — so the value here is a compatibility fact, not a
 * permission. Keeping it asserted stops the old default from quietly reappearing as behaviour.
 */
export function severityOfDefault(options: { explicit?: "pay" | "refuse" } = {}): "pay" | "refuse" {
  return options.explicit ?? "pay";
}

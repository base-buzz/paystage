import type { CSSProperties } from "react";
import { LARGE_VALUE_INCOME, largeValueCaveatSentence } from "@/lib/income-large-value";

/**
 * #1674 — the counted total with and without the `developers.ethos.network` large-value provider.
 *
 * Rendered beside /lab's observatory panel, the 402board headline and the income ranking so no surface
 * publishes the treasury-inflated total without naming the excluded provider and the without-it figure.
 *
 * The source URL gets a zero-width break opportunity after each `/` and `.` so a narrow viewport wraps
 * it between path segments instead of mid-word (`ethos.n` / `etwork`), which is what a vision review
 * named at 390px. The visible text is unchanged; only the wrap points are.
 */
const breakableUrl = (url: string) => url.replace(/([/.])/g, "$1\u200B");

export function IncomeLargeValueCaveat({
  className,
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  const sentence = largeValueCaveatSentence();
  const url = LARGE_VALUE_INCOME.sourceUrl;
  const [before, ...after] = sentence.split(url);
  return (
    <p
      className={className}
      style={{ overflowWrap: "break-word", ...style }}
      data-large-value-caveat={LARGE_VALUE_INCOME.provider}
      data-large-value-counted={LARGE_VALUE_INCOME.income7dCounted}
      data-large-value-with={LARGE_VALUE_INCOME.income7dCountedWithLargeValue}
    >
      <strong>Large-value address caveat.</strong> {before}
      <a href={url} style={{ color: "inherit", textDecoration: "underline" }}>{breakableUrl(url)}</a>
      {after.join(url)}
    </p>
  );
}

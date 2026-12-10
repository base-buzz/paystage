import { settlementCostSourceLine } from "@/lib/settlement-cost";

/**
 * The provenance line for the third-party settlement cost (#945). One constant, one sentence: the URL,
 * the provider's exact quote and the read date travel with the number instead of living only in code.
 */
export function SettlementCostSource({ className }: { className?: string }) {
  return (
    <p className={className} data-settlement-cost-source>
      {settlementCostSourceLine()}
    </p>
  );
}

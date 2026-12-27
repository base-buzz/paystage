import { SANCTIONED_ADDRESS_NOTICE_COVERAGE_META } from "@paystage/preflight";

/**
 * #2143: the one sentence the address screen prints for where its dates come from. The numbers are read from the
 * generated coverage metadata (itself generated from docs/state/sanctions/notice-address-coverage.json), never
 * typed into the page. The wording names both sources: notice-dated and snapshot first-seen (estimated).
 */
export function listedFromCoverageSentence(): string {
  const { covered, uncovered } = SANCTIONED_ADDRESS_NOTICE_COVERAGE_META;
  return (
    `${covered.total} of ${covered.of} addresses notice-dated (${covered.percent.toFixed(1)}%); ` +
    `${uncovered} snapshot first-seen (estimated)`
  );
}

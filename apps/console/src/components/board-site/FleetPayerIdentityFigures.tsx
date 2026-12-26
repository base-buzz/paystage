import IDENTITY_JSON from "@/lib/fleet-payer-identity.generated.json";
import {
  identitySentence,
  readFleetPayerIdentity,
  RELAY_IS_NOT_A_BUYER,
  type FleetPayerIdentity,
} from "@/lib/fleet-payer-identity";

/**
 * The fleet's payer identity beside the payer count (#1839, R790).
 *
 * `Wallets 7d` is one number and it answers three questions at once. This panel prints the three
 * separately and says what each is: **authorising wallets** (who sends the payments), **funding
 * clusters** (who funded them) and **relay submitters** (who broadcasts them and pays the gas).
 * The relay group is infrastructure, so its figure carries the not-a-buyer sentence; a reader who
 * merged it with the wallets would be reading one funded group as an owner.
 *
 * The figures are read from the committed artifact and validated on read; nothing is typed here.
 */
const IDENTITY: FleetPayerIdentity = readFleetPayerIdentity(IDENTITY_JSON);

export function FleetPayerIdentityFigures({ identity = IDENTITY }: { identity?: FleetPayerIdentity }) {
  return (
    <div className="board-facts" data-fleet-payer-identity data-capture={identity.measured_on}>
      <div data-metric="authorising-wallets">
        <dt>Authorising wallets</dt>
        <dd data-source="observatory" data-captured-at={identity.measured_on}>
          <strong>{identity.figures.authorising_wallets.value}</strong> wallets that send the payments ·{" "}
          {identity.figures.authorising_wallets.definition}
        </dd>
      </div>
      <div data-metric="funding-clusters">
        <dt>Funding clusters</dt>
        <dd data-source="observatory" data-captured-at={identity.measured_on}>
          <strong>{identity.figures.funding_clusters.clusters}</strong> first-hop funders, largest{" "}
          {identity.figures.funding_clusters.largest} ({((identity.figures.funding_clusters.largest_share ?? 0) * 100).toFixed(1)}%)
        </dd>
      </div>
      <div data-metric="relay-submitters">
        <dt>Relay submitters</dt>
        <dd data-source="observatory" data-captured-at={identity.measured_on}>
          <strong>{identity.figures.relay_submitters.count}</strong> broadcasting wallets,{" "}
          {identity.figures.relay_submitters.funded_from_one_address} funded from one address
        </dd>
      </div>
      <p className="board-note" data-fleet-payer-identity-not-a-buyer>
        {RELAY_IS_NOT_A_BUYER}.
      </p>
      <p className="board-note">
        {identitySentence(identity)} · measured {identity.measured_on} ·{" "}
        <a href={identity.method_url} rel="noopener noreferrer">
          method
        </a>
      </p>
    </div>
  );
}

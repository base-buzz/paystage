import {
  NON_EVM_GAP,
  NON_EVM_GAP_LABEL,
  chainSplitPhrase,
  fullReadPhrase,
  isLabelledNotCollected,
  samplePhrase,
} from "@/lib/non-evm-gap";

/**
 * #1578 — the non-EVM payee gap on /wallets: labelled, not collected.
 *
 * The store carries 107 payees that are not Base-EVM (106 Solana, 1 Stellar) on 127 hosts. The
 * Base-EVM collector reads the EVM payee on those hosts; no Solana or Stellar row is in this store
 * snapshot, so those addresses are recorded as `skipped_non_evm` and never dropped. The hosts
 * usually also take EVM (19 of the 20 sampled, 69 of 122 answering on the fuller read), so the
 * non-EVM address is an extra accept, not the host's only payment surface.
 *
 * Every figure here has its date and its population; the panel never adds the sample and the full
 * read together and never calls an address a seller.
 */
export function NonEvmGapPanel() {
  const gap = NON_EVM_GAP;
  const fullRead = fullReadPhrase(gap);
  const labelled = isLabelledNotCollected(gap);
  return (
    <section
      aria-label="Non-EVM payee gap"
      data-non-evm-gap={gap.label}
      data-non-evm-gap-collected={gap.collected ? "true" : "false"}
      data-non-evm-gap-date={gap.hostsDate}
      style={{
        border: "1px solid color-mix(in oklab, currentColor 18%, transparent)",
        borderRadius: 10,
        padding: "12px 14px",
        margin: "0 0 20px",
        overflowWrap: "anywhere",
      }}
    >
      <h2 style={{ margin: "0 0 6px", fontSize: "1.05em" }}>
        Non-EVM payees: labelled <code>{NON_EVM_GAP_LABEL}</code>, not collected
      </h2>
      <p style={{ margin: "0 0 6px" }}>
        <strong>{gap.payees}</strong> non-EVM payees ({chainSplitPhrase(gap)}) on <strong>{gap.hosts}</strong> hosts,
        measured {gap.hostsDate}. {labelled ? "They are labelled, not collected: " : ""}
        the store holds no Solana or Stellar observation row for them, so a missing row here is a labelled gap,
        not a default value.
      </p>
      <p style={{ margin: "0 0 6px" }}>
        The hosts also speak EVM: {samplePhrase(gap)} (sample {gap.sample.date}).{fullRead ? ` The fuller read: ${fullRead}.` : ""}{" "}
        So a second collector is not what covers the hosts.
      </p>
      <p style={{ margin: 0, fontSize: "0.92em", opacity: 0.8 }}>
        This is not &ldquo;{gap.notThis[0]}&rdquo; and not &ldquo;{gap.notThis[1]}&rdquo;.
      </p>
    </section>
  );
}

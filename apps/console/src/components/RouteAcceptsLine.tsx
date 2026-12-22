import { networkLabel } from "@/lib/hosted-endpoints";

/**
 * The networks a paid route accepts, from the same `accepts[]` data the 402 challenge is built from.
 *
 * A seller's multi-network coverage is the one seller field with measured demand behind it (#1812);
 * a risk badge has no variance yet and is deliberately not rendered. Unknown networks keep their raw
 * CAIP-2 id rather than being guessed, and an empty challenge says so instead of implying Base.
 */
export function routeAcceptsCoverage(networks: readonly (string | null | undefined)[]): {
  networks: string[];
  line: string;
} {
  const labels: string[] = [];
  for (const network of networks) {
    const raw = typeof network === "string" ? network.trim() : "";
    if (!raw) continue;
    const label = networkLabel(raw);
    if (!labels.includes(label)) labels.push(label);
  }
  return {
    networks: labels,
    line: labels.length === 0 ? "accepts: not stated by the 402 challenge" : `accepts: ${labels.join(", ")}`,
  };
}

/**
 * One line beside the route's read time. The literal `accepts:` text is rendered from the same helper
 * everywhere so no surface paraphrases the networks differently.
 */
export function RouteAcceptsLine({
  networks,
  readAt,
  className,
}: {
  networks: readonly (string | null | undefined)[];
  /** The page's or challenge's read time, ISO string. Null prints that the read time was not stated. */
  readAt: string | null;
  className?: string;
}) {
  const coverage = routeAcceptsCoverage(networks);
  return (
    <p
      className={className}
      style={{ overflowWrap: "anywhere" }}
      data-route-accepts-line
      data-accepts-count={coverage.networks.length}
    >
      <span>{coverage.line}</span>
      <span data-route-read-time>
        {" · "}
        {readAt ? (
          <>
            read <time dateTime={readAt}>{readAt}</time>
          </>
        ) : (
          "read time not stated"
        )}
      </span>
    </p>
  );
}

/**
 * The Add to Apple Wallet control, in exactly one implementation (#2010).
 *
 * Apple's badge guidelines are explicit: use the badge artwork Apple provides, do not create your
 * own version, do not stretch, dim or animate it, and keep clear space of at least .1X (X = the
 * badge height) around it. So this renders the official SVG as an image at its own aspect ratio
 * (110.095 × 34.016), inside a link, with the surrounding padding as the clear space. There is no
 * colour, size or icon override: a prop that could restyle it would be the hand-rolled button
 * again with a badge picture inside.
 *
 * The Apple-only boundary is the other half of the row. `@paystage/pass` can emit Google Wallet
 * object JSON, but this deployment has no Google Wallet issuer account and no signed save link,
 * so there is no Google Wallet button here and there must not be one: `wallet-support.ts` states
 * the boundary on the page, and the tests refuse a second wallet mark in this file.
 *
 * A caller renders this only when the card can actually be built. A badge that leads to an
 * error is worse than the sentence saying why the card is unavailable.
 */

/** Apple's badge viewBox, kept so the rendered image is never stretched to a different ratio. */
export const APPLE_WALLET_BADGE = { width: 110.095, height: 34.016 } as const;

/** Where the official artwork is served from (copied from `apps/console/public/wallet/` at build time). */
export const APPLE_WALLET_BADGE_SRC = "/wallet/add-to-apple-wallet.svg";

/**
 * Apple's trademark credit line, trimmed to the marks this app actually uses. The guidelines ask
 * for it wherever legal information is shown, and list only the trademarks actually used.
 */
export const APPLE_TRADEMARK_LINE =
  "Apple and iPhone are trademarks of Apple Inc., registered in the U.S. and other countries.";

export function AddToAppleWallet({
  href,
  download,
  height = 44,
  className = "",
}: {
  href: string;
  /** The suggested filename for a .pkpass download; omitted when the link opens a page. */
  download?: string;
  /** Rendered badge height in px. Width follows the badge's own ratio. */
  height?: number;
  className?: string;
}) {
  return (
    <a
      href={href}
      {...(download ? { download } : {})}
      data-add-to-apple-wallet=""
      // .2X clear space on every side, above the guidelines' .1X minimum (X is the badge height):
      // rounding 0.1X at 44px to 5px was called cramped by a vision reader, and more room is allowed.
      style={{ padding: Math.ceil(height / 5) }}
      className={`inline-flex w-fit items-center justify-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-deep focus-visible:ring-offset-2 ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- Apple's SVG is served as-is; next/image would rewrite it. */}
      <img
        src={APPLE_WALLET_BADGE_SRC}
        alt="Add to Apple Wallet"
        // Height is the only dimension set: the width follows the artwork's intrinsic ratio, so a
        // rounded number can never squash the badge by a fraction of a percent. Do not add an
        // aspect-ratio override here; it was tried on 2026-12-26 and changed nothing because the
        // SVG already carries one.
        height={height}
        style={{ height, width: "auto" }}
        className="block"
      />
    </a>
  );
}

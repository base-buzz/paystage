"use client";

import type { ReactNode } from "react";
import { sendPageview } from "@/lib/pageview-send";

/**
 * A cross-property link that declares the referral it makes (#991).
 *
 * The click sends the same landing event as `PageviewBeacon`, with both labels set explicitly by our own page:
 * `referrer` is the property the visitor is on, `destination` is the property the link leads to. That is the whole
 * measurement — the `Referer` header is never read, and neither value is inferred from the request.
 *
 * The click is not prevented and no tracking failure can block the navigation: `sendPageview` is fire-and-forget.
 */
export function ReferralLink({
  href,
  referrer,
  destination,
  children,
  ...rest
}: {
  href: string;
  /** Declared property this page is on, e.g. `paystage.xyz`. */
  referrer: string;
  /** Declared property the click leads to, e.g. `402board.com`. */
  destination: string;
  children: ReactNode;
  rel?: string;
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <a
      href={href}
      {...rest}
      onClick={() => {
        try {
          sendPageview({ path: window.location.pathname, referrer, destination });
        } catch {
          // A measurement failure must not break the link.
        }
      }}
    >
      {children}
    </a>
  );
}

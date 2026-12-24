import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import "./globals.css";
import { SiteHeader } from "@/components/SiteHeader";
import { navPropertyForHost } from "@/lib/site-nav";
import { ThemeScript } from "@/components/ThemeScript";
import { ALTERNATE_TYPES } from "@/lib/discovery-links";

export const metadata: Metadata = {
  metadataBase: new URL("https://paystage.xyz"),
  title: {
    default: "PayStage — Safety tools for AI agent payments",
    template: "%s — PayStage",
  },
  // 148 characters. The previous one was 211 and Google truncates around 150–160, so the end of the
  // sentence — the part that says what it actually does — was the part being cut off.
  description:
    "Read-only preflight for AI agent payments: get pay, review or do-not-pay before anything is signed, with the rule that fired.",
  alternates: {
    types: ALTERNATE_TYPES,
  },
  // The mark, not a theme-coloured rectangle: SVG first for the tab, the ICO for the sizes that ignore SVG, and the
  // 512 PNG for installers that want a raster. Apple gets its own 180 because iOS ignores the rest.
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    url: "https://paystage.xyz",
    siteName: "PayStage",
    title: "Stop the payment before it's signed.",
    description:
      "Read-only preflight for AI agent payments: pay, review or do-not-pay — with the rule that fired.",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "PayStage — stop the payment before it's signed" }],
  },
  twitter: {
    // summary_large_image, not `summary`: the small card renders a thumbnail and loses the headline,
    // which is the entire message.
    card: "summary_large_image",
    title: "Stop the payment before it's signed.",
    description: "Read-only preflight for AI agent payments. Pay, review or do-not-pay — with the rule that fired.",
    images: ["/og.png"],
  },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  /**
   * The game host is rewritten to `/arena` inside this build (see `next.config.ts`), so the browser's pathname there
   * is `/`, not `/arena`. It has not opted in to a shared nav, so it gets none; `SiteHeader` also hides itself by
   * pathname for direct `/arena` visits. `headers()` makes the root dynamic, which is the cost of keeping the
   * marketing chrome out of the server HTML instead of hiding it after paint.
   */
  const host = ((await headers()).get("host") ?? "").split(":")[0].toLowerCase();
  /**
   * #1259: the nav is an explicit host opt-in (`lib/site-nav.ts`). A host not named there serves no shared nav —
   * the game and the board own their own shells, and a new property adds itself rather than inheriting PayStage's
   * chrome. mint402's nav is its own four links on its own host.
   */
  const navProperty = navPropertyForHost(host);

  return (
    <html lang="en">
      <body>
        <ThemeScript />
        {/* Kept in the root layout for every host that opted in; the arena and the board own their shells. */}
        {navProperty ? <SiteHeader property={navProperty} /> : null}
        {children}
      </body>
    </html>
  );
}

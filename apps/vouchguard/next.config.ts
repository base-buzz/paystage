import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Same output mode as apps/console, which @opennextjs/cloudflare consumes.
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,

  /**
   * `/verify` is served by this app now (#1310), reading the same public record as the engine's page and the
   * `.well-known/vouchguard.json` descriptor. The two older aliases keep working: a pass QR path or the engine's
   * `/v/<serial>` link lands on the local verify page with the serial preserved, because a redirect that loses it
   * answers the wrong question.
   */
  async redirects() {
    return [
      { source: "/v/:serial", destination: "/verify?serial=:serial", permanent: true },
      /**
       * The pass's own QR says `paystage.xyz/m/<serial>`, and this domain answered 404 to anyone who edited the host (#502). A stranger
       * retyping a link — or a scanner that normalises to the site they came from — should land on a page that answers, not a 404 that
       * reads as "the pass is fake".
       */
      { source: "/m/:serial", destination: "/verify?serial=:serial", permanent: true },
    ];
  },
};

export default nextConfig;

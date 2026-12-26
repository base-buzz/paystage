# The X account: @paystage_xyz (#1958)

Measured 2026-12-24 from R814 (`docs/research/r771-x-posts-2026-12-21.json` and
`docs/research/artefacts/r786/fxtwitter-paystage_xyz.json`; R814 is the row source).

## Account

- Handle: `@paystage_xyz`
- Name / bio: **paystage | agent payments**
- Location: `x402`
- Joined: Mar 2025
- Followers: 11 · Following: 184 · Posts: 12

## What it posts

The 12 posts are three 2025 seeds plus two Nov-2026 links to the mcp.so listing.
The captured posts are:

- 2025-05-05 — "he nose" (23 views)
- 2025-05-14 — a coinsniper link (51 views)
- 2025-06-06 — "Branding kit is live!" (47 views)
- 2026-11-10 — "PayStage https://mcp.so/servers/paystage-6d8a8f" (9 views, 0 likes, 0 replies)
- 2026-11-18 — "PayStage https://mcp.so/servers/paystage-6d8a8f" (10 views, 0 likes, 0 replies)

**Last post: 2026-11-18, the mcp.so listing link `https://mcp.so/servers/paystage-6d8a8f`.**
Nothing has been posted after 2026-11-18. This is not an active presence.

## Ownership and reachability

Ownership is **asserted by Dave, not API-verified**: there is no API that proves
handle ownership to us without a logged-in session. `r.jina.ai` returns an X login
wall for every handle and Wayback has no snapshot. The account is declared once in
`apps/console/src/lib/agent-manifest.ts` (`SOCIALS` / `X_ACCOUNT`) and rendered on
the landing page, `/llms.txt`, `/.well-known/paystage.json` and the READMEs.

The guard is `scripts/check-social-claims.mjs`: a social note must name the account
and the last-post date, and may not describe the account as active or its ownership
as verified.

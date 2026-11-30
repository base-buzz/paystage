# intel402.xyz

Static site for intel402, built from `ops/proposals/intel402-site/` and the launch pack.
Plain HTML and one CSS file: no framework, no build step, no external fonts or CDN, no
tracking script. Cloudflare Pages can serve this directory directly.

## Pages

`/` · `/seller` · `/category` · `/cost` · `/pricing` · `/quickstart` · `/method` ·
`/status` · `/terms` · `/privacy`

Plus `/llms.txt`, `/sitemap.xml`, `/robots.txt`, `/.well-known/security.txt` and a
`404.html`. Flat HTML files are served at clean URLs by Cloudflare Pages (`seller.html` at
`/seller`).

## The honesty rule

Every page carries the "not yet live" strip until the three routes are deployed. Every page
that prices a route also states it in context. `scripts/check-intel402-site.mjs` fails when a
required page or internal link is missing, when a price-bearing page loses the not-live
sentence, or when the sitemap, robots, llms.txt or security.txt drift from the pages.

## Deploy

Cloudflare Pages project for `intel402.xyz`: output directory `apps/intel402`, no build
command. The Master deploys; this directory is the artifact. Do not point Pages at
`ops/proposals/intel402-site/`. After deploying, check that `/seller` serves the seller page
(clean URLs) and that `/.well-known/security.txt` returns 200 — both are asserted in the
directory, but only the host can prove them over HTTP.

## Check

`node scripts/check-intel402-site.mjs` — no network. It also runs in `scripts/ci-local.mjs`
and in CI.

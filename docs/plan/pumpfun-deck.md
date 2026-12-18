# pump.fun/deck — a design specification read from the live DOM, CSS and flight payload

**Status:** evidence snapshot re-read on **2026-12-14 21:52 NZDT (08:52 UTC)**, deployment `dpl_5ombHadnPEeQTquSiYbmYb8w7fFj`. It supersedes the 2026-12-13 20:33 NZDT read of `dpl_EfyU7UaDMP5nVqrxe8gVq9iewaCL`; the three CSS bundles carry the same immutable chunk names and byte sizes, and the page moved only where **What changed since the first read** says it did. This is a description, not a build spec and not a UI to copy.
**Subject:** <https://pump.fun/deck>.
**Method:** `curl` of the page, its three stylesheets and the 109 `/_next/static/immutable/chunks/*.js` scripts named in server HTML. The primary evidence is the 2026-12-14 read; a prior 2026-12-13 read is retained only where this document says so. The captures and the measurement script are in the lane's `artefacts/` directory (not committed). A headless Chromium launch on 2026-12-14 08:56Z loaded the page but produced no screenshot before a 120s timeout, so **anything that only exists after hydration is labelled `unverified`** rather than guessed. No authenticated state, cookie or credential was used.

The operator asked for the design *principles* on 2026-12-13 20:30 NZDT, then for exact parity on the opening cut at 20:47 NZDT and again on 2026-12-14 07:50 NZDT (backlog #1151; the build order is `pumpfun-deck-clone.md` in the ops plan store, not this repo). This document is the measurement layer for both: the interface inventory is here, the build decisions are there.

The most useful finding is also the least flattering to the brief: **most of the motion vocabulary belongs to other pump.fun surfaces, not to `/deck`.** The deck's server HTML contains one keyframe animation — the loading skeleton's `animate-pulse` — while the 178 keyframes are the app-wide library that client code draws from when values change. That distinction changes what is worth copying.

**What this document answers:** layout grammar (§1) · row and card anatomy (§2) · per-panel behaviour (§3) · the animation inventory with a name and evidence for every keyframe (§4 and Appendix A) · transport evidence and the substitute we can run (§5) · what transfers to `the402pump.fun` under the paper/serif/mono language and what does not (§6) · what remains unverified (Appendix C).

## What changed since the first read (2026-12-13 → 2026-12-14)

Both reads are of the same product a day apart. These are the differences that a reader re-using the earlier numbers would get wrong:

| Measurement | 2026-12-13 | 2026-12-14 | Why it moved |
|---|---:|---:|---|
| deployment id | `dpl_EfyU7UaDMP5nVqrxe8gVq9iewaCL` | `dpl_5ombHadnPEeQTquSiYbmYb8w7fFj` | new deploy |
| page bytes | 1,746,340 | **1,746,398** | new live rows, same skeleton |
| `transition-colors` occurrences | 262 | **251** | fewer SSR utility classes |
| `tabular-nums` occurrences | 136 | **125** | same |
| live/entries counters | 36,125 / 36,127 | **42,106 / 42,108** | the competition is still running |
| top-3 standings | cupsey / ily / nima | **nima / cupsey / PortaP** | live PnL |
| skeleton size claim | 524,188 bytes | **160,077 bytes** | the earlier number is not reproducible with the current marker range; the range and method are now explicit in §4.1, and the pulse count (245/246) is unchanged |
| top offset | 109px (the `var()` fallback) | **128px at `md`** (`[--layout-top-offset:64px] md:[--layout-top-offset:128px]`) | the fallback was quoted as if it were the value |
| search evidence | visible placeholder "Search anything coins stocks users" | **still there, but split across three spans: `Search ` + a rolling `anything / coins / stocks / users`; the control's `aria-label` is `Search for coins and users` and it carries a `/` kbd hint.** The earlier sentence was right about the copy, wrong to call it a placeholder attribute | the input is a button with rolling label spans, not a `<input placeholder>` |

Every number in the rest of this document is from the 2026-12-14 read unless a row says otherwise. Tags `S1`–`S8` are defined in Appendix B; a claim without a tag is a design judgement, not a measurement.

## What I verified, and where the brief was wrong

These are measurements from the page as served on 2026-12-14, not corrections of the operator's memory. Where the brief and the page disagree, the page wins.

| Brief said | Measured on 2026-12-14 | Evidence |
|---|---|---|
| server-rendered Next.js + Tailwind | **True.** `data-dpl-id="dpl_5ombHadnPEeQTquSiYbmYb8w7fFj"`, 342 `/_next/static` references, 109 unique script chunks, Tailwind `--tw-*` variables and utilities | S1 |
| page HTML ~1.1 MB | **1,746,398 bytes (1.67 MiB).** The `aria-hidden` hydration skeleton between the first `screeners-hydration-skeleton` marker and the first `screeners-deck` marker *after it* is **160,077 bytes** and holds 245 of the 246 `animate-pulse` occurrences | S1 |
| 470 `animate-pulse` usages | **246 occurrences, not 470. 245 are inside the hydration skeleton; 1 is in the live deck's hidden fourth-column fill.** The live deck's three content columns have none in server HTML | S1 |
| 25 `transition-colors` | **251.** 50 of them are inside the skeleton segment | S1 |
| 3 `transition-transform` | **3. Confirmed.** Also 53 `transition-none`, 1 `transition-all` | S1 |
| no framer-motion | **False at bundle level, true for the deck's keyframes.** No literal `framer-motion` string and no `motion/react` import, but **four** loaded chunks contain Framer projection code (`data-framer-portal-id`, `layoutId`, `projection`, `MotionConfig`); one of those chunks also contains competition-preview code. The deck's own motion is CSS | S1, S5 |
| three CSS bundles carry 13 + 1 + 0 = 14 keyframes | **178 distinct names.** 76 in `0fm_ywp6mhopq.css`, 102 distinct in `1z0qaboqv6oq-.css` (104 occurrences; `ping` and `pulse` are each defined twice), 0 in `0absx5qnv9p9v.css`. 180 total occurrences | S2, S3, S4 |
| four columns: Coins · Callouts · Leaderboard · Perps | **Three content columns.** The skeleton has three hidden 360px `screeners-hydration-skeleton-fill` slots at container widths ≥1612px, ≥2016px and ≥2420px; the live deck has one at ≥1612px with a single pulse. None has a title or content. There is also a hidden shell rail seat (360px, ≥1180px) containing only a placeholder. **Perps is a top-nav destination, not a deck column.** | S1 |
| Coins tabs: Trending / Movers / Mayhem / New | **Seven tabs:** Trending, Movers, Mayhem, New, Graduated, Most holders, Soon. Active tab is Trending (`data-board="trending"`); the window control offers **1h / 4h / 12h / 24h** and is set to 1h | S1 |
| Leaderboard tabs: Traders / Rewards / Squads | **Two tabs:** Traders, Rewards. **No Squads tab in the server HTML.** The Callouts column adds three tabs of its own: **For you, Most recent, Best** | S1 |
| $1M Christmas panel with LIVE, countdown, Join, ToS, Standings | **The data exists in the RSC flight payload but the panel is not in the server-rendered deck HTML.** The card is client-rendered after hydration; its visual layout, badge and Standings table are `unverified` without JS. The data fields are verified: 42,108 entries / 42,106 participants at read time | S1, S6 |
| Perps rows with 10x/x5/x10 leverage chips | **Not on this page.** `/perps` returned HTTP 403 (Cloudflare) to `curl` on 2026-12-14, so the Perps row anatomy is `unverified`. Do not copy a row that was never seen | S1 |
| Coins rows have a rank, a HOT badge and a watchlist star | **No rank, no HOT badge in the anonymous server HTML.** The watchlist slot exists but is `w-0` until `data-pf-auth="in"`; then it is 36px (`[[data-pf-auth=in]_&]:w-9`). The row's only permanent leading art is the 36px coin avatar | S1 |
| ticker strip "Trending … @handle +$…" | **The 32px slot exists (`topbar-info-bar`), but the server HTML has only a rail-toggle button and an empty `<template id="P:9">`.** The scrolling handles and `+$` totals are not in SSR; content, order and speed are `unverified` | S1 |
| search field shows a ⌘/ hint | **No ⌘ hint; the SSR hint is `/`.** A search control exists (`role="search"`, 40px tall, `rounded-xl`, `aria-label="Search for coins and users"`) with the rolling label `Search ` + `anything / coins / stocks / users` and a `<kbd>` containing `/` (hidden below `sm`). The string table separately carries `⌘K` for the dialog. The brief's "⌘/" conflated the two | S1 |

The rest of this document uses source tags `S1`–`S8`; they are defined in **Appendix B**. A claim without a tag is a design judgement, not a measurement.

## 1. Layout grammar

### 1.1 The shell

The deck is a full-bleed application page, not a centred marketing page. The server HTML carries both `data-full-bleed-page="true"` and `data-fullwidth-page="true"`; the deck fills the area between the top chrome and the footer. At ≥1180px a hidden shell rail seat can occupy 360px on the left (see the table), so "full-bleed" means full-width inside that optional rail, not edge to edge at every viewport.

| Element | Measured value | How it is expressed |
|---|---|---|
| announcement banner | **32px** (`h-8`) | `topbar-banner-fallback`; copy is injected from the string table after load |
| top bar | **64px** (`h-16`) | logo, seven nav items (Home, Coins, Perps, Predict, Packs, Leaderboard, More), search, Deposit, Create |
| ticker / info strip | **32px** (`h-8`) | `topbar-info-bar`; a 32px rail-toggle button plus an empty `<template id="P:9">` in SSR |
| top offset | **128px at `md`**, 64px below it | `[--layout-top-offset:64px] md:[--layout-top-offset:128px]` on `.pump-main-shell`; `var(--layout-top-offset,109px)` supplies 109px only if the variable is absent |
| footer offset | **33px fallback** | `var(--layout-footer-offset,33px)`; no override was found in SSR |
| deck viewport | `calc(100dvh - var(--layout-top-offset,109px) - var(--layout-footer-offset,33px))` | `data-full-bleed-page="true" data-fullwidth-page="true"` wrapper |
| deck padding | **16px** left/right (`px-4`), **4px** top/bottom (`py-1`) | `screeners-deck` inner flex row |
| column gap | **4px** (`gap-1`) | same row |
| column width | **360px / 450px / 360px** flex-basis, each `min-width:360px` | inline `flex-basis` on the three `screeners-sortable-column` wrappers |
| reserved skeleton fills | **360px each**, `hidden @[1612px]:block`, `@[2016px]:block`, `@[2420px]:block` | three `screeners-hydration-skeleton-fill` slots in the skeleton; a fourth fill exists in the live deck at ≥1612px |
| optional shell rail | **360px**, hidden below `min-[1180px]`, sticky | `data-pf-shell-rail-seat` + `data-pf-rail-slot="placeholder"`; width is driven by `--pf-rail-width` / `railColumns` |
| column chrome | **12px** radius (`rounded-xl`), **1px** border `border-border-primary`, background `bg-bg-primary` | `screeners-column` |
| column resize grip | **8px** wide, full-height, `aria-valuemin=360`, `aria-valuemax=3840` | `screeners-column-resize` |

The layout is **flex, not CSS grid**. Each column is a `div` with `flex-basis` + `grow shrink`; the three widths total 1170px, so at 1440px the free 270px is distributed by `grow`. The visible page is therefore wider than 1170 but never a fixed 4-up grid.

Two things can be mistaken for a fourth column, and neither is a deck pane:

- the **skeleton fill** at container width ≥1612px: one header-shaped pulse bar, no title, tabs or data. At the operator's 1624px screenshot width the live deck's fill is visible as an empty 360px card;
- the **shell rail seat** at ≥1180px: 360px, sticky, currently only a placeholder (`data-pf-rail-slot="placeholder"`); it is the left "coin alerts" rail, not a column, and its content is client-controlled.

**Perps is a top-nav destination, not a deck column.**

### 1.2 Panel chrome

Every column is a `<section>` with the same anatomy:

```html
<section aria-label="Coins column" data-testid="screeners-column"
  class="rounded-xl border border-solid border-border-primary bg-bg-primary
         overflow-clip [contain:layout] group/scol relative flex h-full min-h-0
         w-full min-w-0 flex-col">
```

The pane header is a drag handle as well as a title bar:

```html
<header role="button" tabindex="0" aria-roledescription="sortable"
  aria-label="Move Coins — drag to reorder"
  data-testid="screeners-pane-header" data-title-band="true"
  class="flex shrink-0 items-center justify-between border-b border-border-primary
         px-5 h-auto py-3 @container gap-1 @[400px]:gap-2 cursor-grab
         touch-none active:cursor-grabbing">
```

Measured header values:

| Property | Value | Derivation |
|---|---|---|
| height | **52px + 1px border** | `py-3` = 12px top/bottom + a 28px title/control row (`h-7`); the earlier 44px figure was `leading-5` arithmetic that ignored the 28px control |
| padding | **20px** left/right (`px-5`), **12px** top/bottom (`py-3`) | Tailwind |
| title | **14px / 16px at <400px, 14/20 at ≥400px, weight 500**, `--color-text-primary` | `text-[14px] leading-4`, `@[400px]:text-sm @[400px]:leading-5 font-medium` |
| drag grip | **16px** box, 14px icon, `text-text-quaternary` | `size-4`, `[&>svg]:size-3.5` |
| action buttons | **24px** square below a 400px container, **28px** at ≥400px (`size-6` / `size-7`), 14px icon, ghost | `data-size="28"`; the action group is `h-6 [&>button]:size-6 @[400px]:h-7 @[400px]:[&>button]:size-7` |
| control gap | **4px** below 400px, **8px** at ≥400px | `gap-1 @[400px]:gap-2` |

The header controls, in DOM order, are **Legend, Filters, Split down, Split right, Expand, Close, pane options (kebab)** for Coins. Callouts has **Filters** instead of Legend. Leaderboard has no Legend or Filters, just **Split down, Split right, Expand, Close, kebab**.

There is **no collapse/chevron** in the header. The brief's "collapse/expand/kebab" is two-thirds right: expand and kebab exist; collapse does not. A pane is removed with **Close**, resized by the 8px separator, or split.

The pane title itself is a dropdown button, not a static label:

```html
<button aria-label="Coins — change view" data-testid="screeners-pane-view-trigger"
  class="grid h-7 grid-cols-[auto_minmax(2rem,1fr)_auto] items-center gap-1
         rounded-md px-1 text-[14px] font-medium leading-4 ...">
  <svg/><span class="min-w-0 truncate">Coins</span><svg/>
</button>
```

The `data-pane-view` attribute on the pane was `movers` while the active board tab was `Trending`; the pane view and the board tab are separate state, not the same label.

### 1.3 Inner tab row

The tab strip under the header is a fixed-height band:

| Property | Value | Evidence |
|---|---|---|
| strip height | **44–45px** (`min-h-11` / `!h-[45px]`) | the list overlaps the 1px border with `-mb-px` |
| item gap | **24px** (`gap-6`) | `tabs_underline_list` |
| label | **14px / 20px, weight 600** | `!text-sm`, `font-semibold` |
| inactive | `--color-text-tertiary` `#9196a1` | `!text-text-tertiary` |
| active | `--color-text-primary` `#ebebeb` + underline indicator | `data-[active]:!text-text-primary`; hidden indicator span |
| hover | text goes primary | `hover:!text-text-primary` |
| horizontal padding | **20px** (`px-5`), with `-mx-[var(--screeners-pad)]` band bleed | `screeners-control-band` |

The active board is a `button role="tab"` with `aria-selected="true"` and `data-active=""`; it is **not an `<a href>`**. That is strong evidence the switch is in-place after hydration, not a navigation. Each column's SSR carries only its active board — `data-board="trending"` (Coins), `"for_you"` (Callouts), `"traders"` (Leaderboard) — so the other tabs' content is fetched or swapped client-side.

Each of the three columns has its own tab strip. The counts in the DOM are seven (Coins) + three (Callouts: **For you**, **Most recent**, **Best**) + two (Leaderboard: **Traders**, **Rewards**). The active tab in each strip is marked `aria-selected="true"`; the Callouts strip's active item is **For you**, and the board value is `global-callouts`.

### 1.4 List density

The repeating row is the product. Its measurements are deliberately tight:

| Row | Height | Horizontal rhythm | Type |
|---|---|---|---|
| Coins | **min 56px** (`min-h-14`), 8px vertical padding | 20px edge pad, 12px gap, 36px avatar, 0/36px watchlist | ticker 14/20 semibold; price 12/16 tertiary; mcap 14/20 semibold |
| Callouts | variable; **9-line clamp** on body | 20px edge pad, 36px avatar, 12px gap, thread spine | body 14/18; meta 12–14; position chip 12/18 |
| Leaderboard | **min 56px** | 20px edge pad, grid `20px 36px minmax(0,1fr)`, 12px column gap | rank 12/16; handle 14/20; PnL 14/20 |

`tabular-nums` appears **125 times** in the 2026-12-14 HTML (136 in the 2026-12-13 read). Numbers are right-aligned in a column, not merely monospaced: the Coins figure stack is `items-end`, the Leaderboard trailing figure is `text-right`, the Callout position figures are `items-end`. That is the single most important detail for copying the "instrument" feel.

### 1.5 Degradation, honestly

There is **no column-stacking rule in the deck's server HTML**. Each column has `min-width:360px`; three columns need at least 1080px before gaps and padding (about 1112px), and the deck container is `overflow-x-hidden`. At narrower widths the server markup cannot present all three columns; the mobile presentation is therefore a client branch or a different route, and I could not verify it without JS.

What *is* evidenced:

- the page height switches at `max-sm` to `calc(100dvh - var(--layout-top-offset,109px) - 62px - env(safe-area-inset-bottom))`, reserving a 62px bottom area;
- `max-sm` variants hide some controls and add safe-area padding; the shell carries `max-sm:pb-[calc(62px+env(safe-area-inset-bottom))]`;
- no `grid-cols-1`, `flex-col`, or `hidden md:flex` rule was found on the deck columns themselves.

So: **do not claim "it stacks into one column on mobile" from this evidence.** The honest statement is "the column system has a 360px floor and clips; the narrow-width branch is unverified." A headless Chromium run at 390×844 was attempted on 2026-12-14 and timed out before producing a screenshot (Appendix C).

### 1.6 First-load veil

The deck is not the first thing a new visitor sees. A server-rendered clickwrap dialog sits above it:

```html
<div role="dialog" aria-modal="true" data-clickwrap-overlay
  class="fixed inset-0 z-[999] flex items-center justify-center p-6 ...">
  <div data-testid="clickwrap-backdrop" class="absolute inset-0 bg-black/45"></div>
  <div class="relative flex w-full max-w-screen-sm flex-col p-6 ... overlay-glass
              rounded-xl border border-border-tertiary text-text-primary shadow-lg">
```

It contains a 16:9 image (`/dialog-clickwrap-cover.webp?dpl=dpl_5omb…`, 592×333), the heading **"Welcome to Pump.fun!"**, the risk paragraph *"Pump lets anyone create coins, giving everyone equal access to buy and sell from the start. Prices can move quickly, so trade carefully."*, Terms of Use / Privacy Notice links, an age/consent checkbox (*"I have read and agree to everything listed above, and I am over 18"*), and **"Agree and continue"**. The backdrop is `bg-black/45`; the card is max 640px (`max-w-screen-sm`), 24px padding, 12px radius, `overlay-glass`. Below 640px it becomes a bottom sheet: `max-[640px]:items-end max-[640px]:p-0`, `max-[640px]:rounded-t-[24px]`.

This matters for the copy: the reference's first impression is **a consent gate**, not a live board. The board's density is what you get after agreeing. A property that wants the "alive" first impression without the legal gate should not pretend the gate does not exist; it should decide whether its own first screen is a disclosure or a dashboard.

## 2. Row anatomy

### 2.1 Coins row

A full row is a `div role="listitem"` with a single absolutely positioned cover link over the whole row; the rest of the row is presentational. The hit target is therefore **the entire 56px row**, not a small link.

```html
<div role="listitem" data-testid="trending-coin-row" data-density="comfortable"
  class="px-[var(--screeners-pad,0px)] transition-colors hover:bg-bg-tertiary
         group/coin-row [content-visibility:auto] [contain-intrinsic-size:auto_56px]
         relative flex min-h-14 items-center gap-3 py-2">
  <a aria-label="Pikku" class="absolute inset-0 z-[1] focus-inset"
     href="/coin/7nNyXs3zwEPz8fHTNLRX3WuqpriufvSd4caBmyfTpump"></a>
```

From left to right:

1. **Watchlist slot** — `coin-row-watchlist-slot`, `transition-[width] duration-200 ease-out motion-reduce:transition-none`, `w-0`, and `[[data-pf-auth=in]_&]:w-9` (36px). Anonymous, it takes no space. The star is not rendered in the server HTML; it is an auth-only control.
2. **Coin art** — 36×36px, `rounded-md` (8px), with a `clip-path` notch cut out of the top-right corner (`data-corner-notch`). A 10px chain badge (Solana) and a 10px launchpad badge (Pump) sit at `-bottom-0.5 -right-0.5` in a 1px capsule.
3. **Ticker and name** — the visible bold string is the **symbol** (first row at the 08:52Z read: `Pikku`), 14/20 semibold. The full coin name is in `data-coin-name`, not shown as a second line in this density.
4. **Price** — 12/16, `text-text-tertiary` `#9196a1`, `tabular-nums`, e.g. `$0.0₃3709` (subscript-zero notation for small decimals).
5. **Social icon** — optional X link, 14px, `text-text-quaternary`.
6. **Market cap** — the primary right figure: 14/20, semibold, `text-text-primary`, `tabular-nums`, e.g. `$361K`. It sits in a right-aligned `flex-col` (`trending-coin-row-figures`).
7. **Change slot** — a 16px-high (`h-4`) right-aligned slot **below** the market cap. In this server snapshot it is **empty**; the percentage is client-filled. The CSS defines gain `#6f9` and loss `#ff6680`, but no negative row was present to observe.
8. **No rank, no HOT badge.** Neither exists in the deck's anonymous server HTML. `HOT` appears only in the string table. The prior 2026-12-02 reference recorded a flickering flame badge on rows; that is **not in the current build's server DOM** and is `unverified` for the live page.

The visual hierarchy is therefore **market cap first, price second, change third**, which is the opposite of a typical exchange row. The number that matters to the casino is the size of the coin, not the last trade.

### 2.2 Perps row — not verified

The brief asks for "avatar, ticker and name, price, % change, leverage chips (`10x`/`x5`/`x10`), watchlist star". None of that is in `/deck`'s DOM, and `/perps` refused `curl` with a Cloudflare 403 on both 2026-12-13 and 2026-12-14. The headless browser run did not complete. Therefore:

- **Perps row anatomy: `unverified`.**
- **The four-column layout that would contain it: `unverified` / contradicted for `/deck`.**
- **Leverage chips: `unverified`.**

Copying a Perps row from memory would violate the one rule that matters here. The document should say "go look at `/perps` with a browser before designing that panel", not invent it.

### 2.3 Callout card

A callout is an `<article data-testid="feed-callout-card">` with a full-card cover link, a 36px avatar, a thread spine, and a body column. The feed is a list of these articles, separated by 1px `divide-border-primary`.

Measured anatomy:

| Part | Detail | Evidence |
|---|---|---|
| avatar | 36×36, `rounded-full`, `size-9` | `img.size-9` |
| handle | 14/20, semibold, `text-text-primary`, hover underline | `font-semibold text-sm leading-5` |
| X badge | 14px icon, `text-text-quaternary`, links to `x.com/<handle>` | `user-x-badge` |
| timestamp | 14/18 or 14/16, `text-text-quaternary`, `<time datetime=...>`, relative label (`2m`, `15m`, `1d`) | `callout-age-dot` + `<time>` |
| body | 14/18, `text-text-primary`, `whitespace-pre-wrap`, **`line-clamp-[9]`** | `callout-note` |
| "Show more" | **"Show more updates"** is for the *thread updates*, not the body. It is a 24px-high text button with a dotted spine. The body itself is clamped, not expandable in server HTML | `callout-updates-show-more` |
| thread update | one `callout-update-row` is server-rendered (first card at the 08:52Z read, `15m`): avatar, handle, age, body, like/share chips | `callout-update-row`, `callout-update` |
| position chip | max width **360px** (`max-w-[22.5rem]`), 12px radius, `bg-bg-inset-alpha`, 12px padding | `callout-position-mini-card` |
| position art | 40×40, `rounded-xl` | `callout-position-mini-card` |
| position fields | **Position** (cost basis, first card `$170.52`), **Profit** (`+$58.41`, `text-gain`), then **MC** (`$13K`) in the actions row | `callout-position-figures` |
| engagement | reply / repost / like / views / share chips, 12px labels, 8px padding, `rounded-md` | `callout-action-*` |
| market cap | `$13K` + `MC`, 12px, `text-mcap-low`, pushed right with `ml-auto` | `callout-market-cap-value` |

The position chip has a responsive trick worth stealing: below 212px (`@[13.25rem]`) the labels **Position** and **Profit** are `sr-only`; only the numbers show. Above that, labels appear and the figures switch from row to column. That is a container query, not a viewport query.

Five callout cards are server-rendered; **one** thread-update row is server-rendered under a "Show more updates" button (2026-12-14). The earlier draft said three update rows — that was not reproducible. **No pinned item or "Pinned" badge appears in the deck HTML.** The string table contains a `pin` vocabulary ("Pinned", "Pinned to coin", "Pinned to profile"), so the feature exists somewhere; it is `unverified` on this page.

### 2.4 Leaderboard row

A leaderboard row is a 56px grid: **20px rank / 36px avatar / flexible name-and-figure**, with a second "facts" line under the name.

```html
<li data-testid="leaderboard-row" data-ranked-row="true" data-lines="2"
  class="group relative grid items-center gap-x-3 transition-colors hover:bg-bg-hover
         min-h-14 grid-cols-[20px_36px_minmax(0,1fr)] py-2 px-[var(--screeners-pad,0px)]
         cursor-pointer">
```

- **Rank** is 12/16, `tabular-nums`, right-aligned in 20px. On hover/focus it is replaced by a **Follow** button (20px square) in the same slot. That is a nice density trick: the rank doubles as the action surface without adding a column.
- **Avatar** is 36px, circular, 1px border.
- **Handle** is 14/20, medium, with an optional X badge; the trailing **PnL** is 14/20, medium, `text-gain` for positive (first row at the 08:52Z read: `+$201,520.98`).
- **Facts line** is 12/16, `text-text-tertiary`: a facepile of 16px coin avatars, an overflow count, and position count. It is right-aligned and truncates.
- **No "unclaimed" or "paid" column exists in the server row.** Those words appear in the string table under `claim_status` ("Claimed", "Claimed (x/y)", "Unclaimed"), which belongs to a rewards/claim surface, not this Traders table.

The ordering is monotonic rank 1…24 in the server HTML; the underlying query is `["pnl-leaderboard","board","weekly","combined",100,"whole_wallet",null]`, and the payload rows carry `rank`, `pnlUsd`, `realizedPnlUsd`, `unrealizedPnlUsd`, `positionsCount`. So the sort is **by PnL descending, weekly, whole-wallet, 100-row cap**. The page renders 24 and carries a **"Load 50 more"** button that is `sr-only` until focus (`focus-visible:not-sr-only`); visible infinite scroll is the likely client path.

## 3. Panel-specific behaviour

### 3.1 Tab switching without a page load

The tab elements are `<button role="tab">` with `aria-selected` and `data-active`; no `href`, no route change. The active board's data is server-rendered (`data-board="trending"`), and the inactive tabs have no corresponding board markup in the server HTML. The switch therefore happens in the client after hydration. Whether it is a local state swap or a fetch is **`unverified`**; the absence of hrefs is enough to say it is not a page navigation.

The Coins board has **seven** tabs and a separate window radio group. The active tab is Trending and the active window is **1h**; 4h, 12h and 24h are present as inactive radios. The window control has two responsive faces: inline radios at wide widths and a dropdown chip at narrow widths (`trending-window-dropdown`, `trending-window-bare`). This is a good pattern for a dense panel: the same state has a chip face and a segmented face, and the layout chooses by container width.

The Callouts column runs a **three-tab** strip of its own — **For you** (active), **Most recent**, **Best** — and the Leaderboard runs **Traders** (active) / **Rewards**. The three strips are independent: `data-pane-view` values in SSR are `movers`, `global-callouts` and `leaderboard`, while the active tab labels are Trending, For you and Traders. Pane view and tab label are separate state, as in §1.2.

### 3.2 Countdown: it really does tick seconds

The competition data is in the RSC flight payload, not the rendered HTML. The live object is `slug: "1m-christmas-comp"`, `title: "$$1M Christmas Comp"`, `prizeCopy: "1000000"`, `phase: "live"`, `joinable: true`, `entriesCount: 42108`, `participants: 42106` at 2026-12-14 08:52Z. Its scoring window is:

| Field | Value |
|---|---|
| `registrationOpensAt` | `2026-12-08T16:00:00.000Z` |
| `registrationClosesAt` | `2026-12-24T16:00:00.000Z` |
| `startsAt` | `2026-12-10T16:00:00.000Z` |
| `endsAt` | `2026-12-24T16:00:00.000Z` |

The countdown math is in the competition chunk (`0g258zvo30abu.js`, S6):

```js
"v",0,(e,t)=>{let r=Math.max(0,Math.floor((e-t)/1e3));
return{days:Math.floor(r/86400),hours:Math.floor(r/3600)%24,
minutes:Math.floor(r/60)%60,seconds:r%60}}
```

So the UI derives **days / hours / minutes / seconds** from an `endsAt` epoch and clamps at zero. The string table confirms the labels: `unit_days: "Days"`, `unit_hours: "Hrs"`, `unit_minutes: "Min"`, `unit_seconds: "Sec"`, and `standings: "Standings"`, `terms_link: "Competition terms and conditions"`.

There is also a **one-second scheduler** in the same chunk:

```js
let s=new Map,i=new Map,a=new Set,o=0,u=null,
d=()=>{for(let e of(o=Date.now(),a))e()},
c=()=>{if(null!==u)return;let e=o+1e3-Date.now();
e<=0?d():u=setTimeout(()=>{u=null,d()},e)};
```

It aligns the next callback to the next whole second and fans out to registered listeners. That is evidence for a once-per-second UI tick, not for a once-per-second network message. **The countdown ticks seconds client-side; the price feed's message rate is separate and `unverified`.**

At zero, the data layer removes the competition from the live set:

```js
l=n.filter(t=>null===t.endsAtMs||e<t.endsAtMs)
```

and the countdown clamps to `0`. Whether the card swaps to an "ended" state, hides, or shows a winner is **`unverified`** without the client.

### 3.3 The LIVE badge

The only server-rendered "Live" is the left-nav item (`href="/live"`), not a badge. The competition payload says `phase: "live"` and `joinable: true`; the string table has `range_live: "LIVE"` for a prediction market, not necessarily this card. A **LIVE pill on the competition card is `unverified`**; it is client-rendered, and the server skeleton contains no badge text.

This is worth separating in our own design: **a live state is a fact with a timestamp**, not a decorative red/green dot. The reference can get away with an unlabelled LIVE badge because its data is a market feed; a ledger property cannot.

### 3.4 Standings, prizes and "unclaimed"

The competition object carries a `top` array with `rank`, `pnlUsd`, `realizedPnlUsd`, `unrealizedPnlUsd`, `positionsCount` and a handle/avatar. At 2026-12-14 08:52Z the first three are:

| Rank | Handle | PnL (USD) | Realized | Unrealized |
|---|---|---|---|---|
| 1 | `nima` | 52,600.48 | 54,782.56 | -2,182.08 |
| 2 | `cupsey` | 44,160.78 | 38,848.62 | 5,312.16 |
| 3 | `PortaP` | 26,314.59 | 26,988.26 | -673.67 |

The 2026-12-13 read had cupsey / ily / nima at 21,475.14 / 21,257.28 / 19,252.44. **The standings are live data, not a layout fixture; a doc that quotes them must say when.**

The prize tiers sum to exactly **1,000,000**: 300,000 + 150,000 + 100,000 + 50,000 + (6×30,000) + (10×12,000) + (10×10,000). The payload's `top` is ordered by rank.

**"Unclaimed" versus "paid" is not evidenced on this page.** The strings exist (`claim_status.claimed`, `claim_status.partial`, `claim_status.unclaimed`), but no claim column, badge or amount appears in the server HTML. If the operator saw a table with unclaimed/claimed amounts, it was either a different tab (`Rewards`), a signed-in state, or client-rendered content that `curl` cannot show. **Label it `unverified` and do not copy the column structure from the screenshot alone.**

### 3.5 The ticker strip

The slot is real; the content is not in the server HTML:

```html
<div class="flex gap-1 px-4 max-md:hidden pr-[var(--padding-x-main-end,1rem)]"
     data-testid="topbar-info-bar">
  <div data-pf-rail-toggle="" class="... hidden size-8 ... min-[1180px]:flex">
    <button aria-label="Hide left panel" aria-expanded="true" ...>…</button>
  </div>
  <div class="rounded-xl border ... bg-bg-primary overflow-clip flex h-8 min-w-0 flex-1
              items-center px-[3px] text-xs text-text-tertiary">
    <template id="P:9"></template>
  </div>
</div>
```

So: **32px tall, 1px border, 12px text, full width, hidden below `md`.** On ≥1180px it also carries a 32px rail-toggle button; the scrolling body is an empty template. There is no `@handle` or `+$` in the strip's server markup; the `+$` strings on the page belong to callout P&L and leaderboard PnL.

The prior 2026-12-02 CDP capture recorded "12+ holder handles with running `+$` totals" scrolling horizontally. That is a **prior measurement of an earlier build**, not a current one. The current content, order and speed are **`unverified`**. If we copy it, the safe design is a server-computed top-N list with a CSS marquee and a clear "as of" time; the speed should be a token, not a magic number.

### 3.6 Column resize, split and close

The separator is a real interactive control:

```html
<div role="separator" aria-orientation="vertical" aria-label="Resize Leaderboard column"
  aria-valuemin="360" aria-valuemax="3840" aria-valuenow="360"
  data-testid="screeners-column-resize"
  class="group/grip ... absolute inset-y-2 right-0 w-2 justify-end max-sm:hidden">
```

The minimum is **360px**, maximum **3840px**. The pane menu offers **Split down**, **Split right**, **Expand**, **Close**. The width is persisted in a `railColumns` state (a client script reads `d.state.railColumns` and clamps each to 360–3840). That is a product-level feature, not just chrome: the user can build their own multi-pane layout, which is why the default is three and the skeleton carries fill slots at 1612 / 2016 / 2420px (up to six 360px panes before the rail).

This is a principle worth copying **only if our panels are genuinely rearrangeable**. A drag handle that does nothing is worse than no handle.

## 4. Animation inventory

This is the centre of the document because the operator asked to detect the animations. The honest finding is in two layers:

1. **The CSS vocabulary is large:** 178 distinct `@keyframes` across the three bundles.
2. **The deck's server HTML uses one of them:** `animate-pulse`, 246 times, 245 of which are the hydration skeleton. The rest are definitions for client-applied classes, other routes, or card art.

So "178 animations on the deck" would be false. "178 keyframes available to the app, of which the deck plausibly uses a few dozen at runtime" is true and useful.

### 4.1 Provenance

| File | Bytes | `@keyframes` occurrences | Distinct names |
|---|---:|---:|---:|
| `0fm_ywp6mhopq.css` | 102,972 | 76 | 76 |
| `1z0qaboqv6oq-.css` | 509,909 | 104 | 102 (`ping` and `pulse` defined twice) |
| `0absx5qnv9p9v.css` | 3,331 | 0 | 0 |
| **total** | **616,212** | **180** | **178** |

The brief's "13 keyframes" in the first file and "1 keyframe" in the second are not what the current bundles contain. The total, 178, happens to match; the per-file counts do not.

The `0fm` bundle is the decorative one: 76 keyframes, of which **37 are `packs-*` card-art animations**; the rest are other card/turbo families. The 510KB bundle is the product one: 102 distinct names, including the data flashes, board transitions, toasts and the `predict-*` family. The 3.3KB bundle has no keyframes; it is tokens/resets.

### 4.2 What is actually on the page

| Class | Occurrences in server HTML | Where |
|---|---:|---|
| `animate-pulse` | **246** | 245 in the hydration skeleton (the 160,077-byte range from the first `screeners-hydration-skeleton` marker to the first `screeners-deck` marker after it), 1 in the live deck's hidden 4th-column fill |
| `animate-value-flash-up/down` | **0** | not in SSR; the class exists in CSS. Not found as a literal in the 109 page chunks either — see below |
| `terminal-cell-flash-gain/loss` | **0** | not in SSR |
| `callout-highlight-blink` | **0** | not in SSR; `?highlight_callout=<id>` links are present in callout cards |
| `watchlist-star-sparkle` | **0** | not in SSR |
| `hot-flame` | **0** | not in deck HTML (`.hot-flame` is defined in CSS) |
| `board-content-in` / `cup-stage-in` | **0** | not in SSR |
| `animate-none` | 24 | Tailwind's no-animation utility; not a motion |

This is why the brief's 470 pulse count and "25 transition-colors" did not reproduce: the server HTML is dominated by a **loading skeleton**, not by live rows. The live rows have `transition-colors` for hover, but their value flashes are not in SSR.

**A stronger statement than "client-applied":** across the 109 page chunks that are literally named by the server HTML, the `animate-*` literals are `animate-in`, `animate-out`, `animate-none`, `animate-pulse`, `animate-spin`, `animate-portfolio-series-in`, and the arbitrary `animate-[toast-life_var(--toast-life)_linear_forwards]`. The value/terminal/callout/watchlist classes are absent as literals. That is consistent with two possibilities, and the evidence does not choose between them: the deck applies them through a class name assembled at runtime, or they belong to other routes and lazy chunks not loaded on this page. **The runtime subset remains `unverified`.**

One SSR hint that the value flash is *intended* for these figures: the market-cap span carries `data-testid="trending-coin-row-mc"` and the classes `text-sm leading-5 tabular-nums text-text-primary font-semibold motion-reduce:animate-none` — it has a reduced-motion guard for an animation it does not carry in SSR. That is evidence of intent, not of trigger.

The skeleton is itself a design object worth studying: it mirrors the real layout exactly (same column widths, same 56px row rhythm, same 36px avatars, same 20/36/1fr leaderboard grid, same callout card anatomy), and every placeholder is a rounded bar/circle with `animate-pulse`. The page therefore has **one keyframe motion at first paint** — a slow breathing skeleton — and then a much quieter live state. That is the opposite of a strobe.

### 4.3 The four groups that matter

#### A. Data motion — worth copying

These are the animations that make a number feel like it moved, not like the page reloaded. They are short, one-shot, and colour/property-specific.

| Keyframe | Duration / easing | Animates | Trigger evidence | Verdict |
|---|---|---|---|---|
| `value-flash-up` / `value-flash-down` (+ `-alt`) | **0.9s ease-out** | `color` | class hook only; name + prior CDP observation say "value change"; exact wiring **`unverified`** | **Copy.** This is the core. 900ms is calmer than the old 1800ms reference |
| `terminal-cell-flash-gain` / `-loss` | **0.9s ease-out** | `background-color` (35% gain/loss → transparent) | arbitrary class `animate-[terminal-cell-flash-gain_900ms_ease-out]`; cell update inferred, **`unverified`** | **Copy** for table cells; subtler than a text colour flash |
| `board-content-in` | **0.24s** `cubic-bezier(.33,1,.68,1)` | `opacity`, `translateY(8px)` | `.board-content-in`, mount/board switch | **Copy.** 240ms is the right order for a panel |
| `board-fade-in` | duration inherited | `opacity` | reduced-motion fallback (`animation-name:board-fade-in`) | **Copy as the reduced-motion path** |
| `cup-stage-in` | **0.24s** same curve | `opacity`, `translateY(8px) scale(.985)` | `.cup-stage-in`, mount | **Copy** for a stage/podium |
| `cup-rise-in` | **0.36s** same curve | `opacity`, `translateY(12px)` | `.cup-rise-in`, rank rise | **Copy** if rows reorder |
| `cup-board-in` | **0.28s** + **0.12s delay** | `opacity`, `translateY(12px)` | `.cup-board-in`, board mount | **Copy sparingly**; the delay is a staged reveal |
| `callout-highlight-blink` | **0.5s ease-in-out ×3** | `border-color` → gain green at 50% | card links carry `?highlight_callout=<id>`; class application **`unverified`** | **Copy** for "jump to this row" — but use a neutral accent, not green |
| `row-pulse-blush` | **0.9s / 0.6s** | `background-color` | `.animate-table-row-bump`, row update | **Copy** for a changed row |
| `portfolio-series-in` / `figure-in` | **0.24s** `cubic-bezier(.23,1,.32,1)` | `opacity`, `transform` | class hook; data mount | **Copy** for chart/figure mount |
| `pump-chart-in` | **0.5s** `cubic-bezier(.22,1,.36,1)` | `opacity`, `transform` | `.pump-chart-in .recharts-wrapper` | **Copy** once, on chart mount |
| `hr-podium-in` | **0.5s** `cubic-bezier(.22,1,.36,1)` | `opacity`, `transform` | class hook | **Maybe**; only for a real podium |
| `coin-link-pill-flash-up/down` | **0.6s ease-out** | `color` | class hook | **Copy** for inline links that change |
| `watchlist-star-sparkle` | **0.6s ease-out** | `opacity`, `scale(1.3)` | class hook; star toggle inferred | **Copy with restraint**; one 600ms sparkle, no loop |
| `toast-life` | `var(--toast-life)` linear forwards | `transform` (progress bar) | `.animate-[toast-life_var(--toast-life)_linear_forwards]` | **Copy**; pair with a real dismiss timer |
| `switch-gold-sweep` / `glint` / `track-sweep` | **4s linear infinite** | `background-position`, `color` | `.switch-gold-label` | **No** for us; reward-shop decoration |

The key rule: **the flash is a consequence of a diff, not a heartbeat.** If a poll returns the same number, no class is applied. The reference's old measured rate was about one class-change flash every 3 seconds across the page; the current CSS's 900ms one-shot is consistent with a feed where a given field changes every few seconds, not with a continuous strobe.

#### B. State feedback — copy the grammar, not the chrome

| Keyframe | Duration / easing | Animates | Trigger evidence | Verdict |
|---|---|---|---|---|
| `hover-panel-in` / `-out` | **0.16s** `cubic-bezier(.32,.72,0,1)` / **0.11s ease-in** | `opacity`, `transform` | `.hover-panel-pop[data-state=open]` | **Copy** for popovers; 160ms is right |
| `quick-buy-pill-open` / `-close` | **0.18s** / **0.14s** | `background-color`, `min-width`, `color`, `border-color`, `gap`, `padding-inline` | `[data-quick-buy-phase=opening]` | **No**; trading-specific micro-interaction |
| `quick-buy-bolt-*` / `label-*` | 0.18s / 0.14s | width/height, opacity/grid-template | same phase hook | **No** |
| `enter` / `exit` | duration from context | `opacity`, `transform` | `.data-[state=open]:animate-in`, `.data-[state=closed]:animate-out` | **Copy** the convention; it is a good default |
| `spring-in` | **1.2s ease-in-out** | `transform` | `.group:hover .group-hover:animate-spring-in` | **No**; 1.2s is too slow for a hover |
| `notification-shake` | **5.5s infinite** | `transform` | `.animate-notification-shake` | **No**; a 5.5s shake is an attention hack |
| `press-hand-tap` / `ring` | **2.4s** | `transform`, `opacity` | class hook | **No**; onboarding gesture |
| `search-reel-*` (8 names) | 0.285s–0.42s; `hold` 4s | `opacity`, `transform`, `clip-path` | class hooks; search dialog | **No**; hero-search choreography |
| `mayhem-party-pop` / `fade` | 0.42s / 0.2s | `opacity`, `transform` | class hook | **No**; event decoration |
| `voice-chat-event-*` | 1.75s–2.8s infinite | `box-shadow`, `opacity`, `transform` | `motion-safe` class | **No**; live-audio surface |

The useful principle here is **state transitions get 100–200ms; content transitions get 240–500ms; loops are for ambient status only.** The reference mostly follows that; the exceptions (spring 1.2s, notification 5.5s, quick-buy) are product-specific and should not be imported wholesale.

#### C. Ambient — mostly noise for a ledger

| Keyframe | Duration / easing | Animates | Trigger evidence | Verdict |
|---|---|---|---|---|
| `pulse` | **2s** `cubic-bezier(.4,0,.6,1)` infinite (variants 0.6–2.4s) | `opacity` | `.animate-pulse`; **245 skeleton uses** | **Copy only for skeletons**, never for live values |
| `ping` | **1s** `cubic-bezier(0,0,.2,1)` infinite | `opacity`, `scale(2)` | `.animate-ping` | **No**; notification dot |
| `bounce` | **1s** infinite | `transform` | `.animate-bounce` | **No** |
| `spin` | **1s** linear infinite | `rotate` | `.animate-spin` / spinners | **Copy** only as a loading spinner |
| `hot-flame-flicker` | **1.6s ease-in-out** infinite | `scale`, `rotate` | `.hot-flame` | **No** for us; a flickering flame is the casino tell |
| `boost-glow-pulse` | **2.4s ease-in-out** infinite | `box-shadow` | `.animate-boost-glow-pulse` | **No**; neon glow |
| `boost-grad-flow` | **2.4s linear** infinite | `background-position` | `.animate-boost-grad-flow` | **No**; gradient flow |
| `coin-pulse-*` (4 names) | **0.82s** | `box-shadow`, `transform`, `opacity` | class hooks | **No**; coin-card pulse |
| `callout-marker-pulse` | **1.8s ease-out** | `outline-offset`, `outline-color` | class hook | **No**; map-marker effect |
| `ath-border-spin` | **2.381s linear** infinite | `transform` (border gradient) | `.ath-animated-border:before` | **No** |
| `callouts-marquee` | **60s linear** infinite | `translateX(-50%)` | `.animate-callouts-marquee` | **Maybe**; only if a ticker has real content |
| `payouts-marquee-vertical` | **40s linear** infinite | `translateY(-50%)` | `.animate-payouts-marquee-vertical` | **Maybe**; same rule |
| `switch-gold-*` (3) | **4s linear** infinite | background/colour | `.switch-gold-label` | **No** |

The ambient group is where pump.fun's casino identity lives: green glow, flame, ping, gradient. **For a property whose claim is "these numbers were measured", ambient motion is a liability unless it encodes freshness.** A slow pulse on a "stale" chip is useful; a flame on a HOT badge is not.

#### D. Decorative — do not copy

**73 of the 178 keyframes are card art** (37 `packs-*`, 23 `turbo-*`, plus `Qy8ccG_*`, `NrGG-q_*`, `n2werq_*`, `sv6IZW_*`, `IS8bhW_*`, `_65JHJa_*`, etc.). They animate 3D card reveals: `packs-breathe`, `packs-rays` (42s), `packs-twinkle`, `packs-float`, `packs-glint`, `packs-lustre`, `packs-gold-sway`, `packs-shimmer`, `packs-card-spin`, `packs-burn`, `packs-card-melt`, `turbo-sweep`, `turbo-turn-rare`, `turbo-hero-flash`, and so on. Durations range from 0.13s jitter to 45s rays.

They are beautiful and entirely wrong for a paper ledger. **Verdict: noise for us.** They are also evidence of the reference's real business: digital collectible packs, not the leaderboard. Copying the card-art vocabulary would import a product we do not have.

**23 more are the `predict-*` surface** (prediction-market combos, clocks, chance shimmer, chart scan). **Verdict: not applicable.** They are product-specific to binary markets.

### 4.4 What I would copy, in one line

**Copy the 900ms value flash, the 240ms board fade, the 56px row rhythm, the right-aligned tabular figure, the skeleton that mirrors the final layout, and the as-of stamp. Do not copy the flame, the glow, the gradient, the card art, or any loop that is not tied to a timestamp.**

## 5. Data and cadence

### 5.1 What must be live for the page to feel like this

| Surface | What changes | Server HTML | Runtime cadence |
|---|---|---|---|
| Coins price | last price per coin | present (e.g. `$0.0₃1992`) | **`unverified`**; websocket transport exists, message rate not measured |
| Coins % change | 1h change | **empty slot** | client-filled; cadence **`unverified`** |
| Coins market cap | size | present (`$191K`) | likely recomputed with price; **`unverified`** |
| Leaderboard | PnL and rank | present, 24 rows | weekly query; realtime refresh **`unverified`** |
| Countdown | D/H/M/S | not rendered; data in payload | **1s client scheduler** (verified) |
| Ticker | top handles + `+$` | **empty slot** | **`unverified`** |
| Callouts | new posts, likes, views | 5 cards server-rendered | **`unverified`**; thread updates suggest a feed subscription |
| LIVE badge | phase | data says `live` | **`unverified`** visual |

The server HTML is a **snapshot plus a skeleton**, not a static page. The real page is a client app that hydrates a large RSC payload. That is why the HTML is 1.7 MB and why the pulse count is dominated by loading placeholders.

### 5.2 Transport evidence: NATS over websocket

The RSC payload contains three NATS websocket configs and a livechat URL:

```json
"CORE": {
  "timeout": 5000,
  "waitOnFirstConnect": true,
  "reconnect": true,
  "reconnectTimeWait": 1000,
  "maxReconnectAttempts": -1,
  "pingInterval": 5000,
  "maxPingOut": 2,
  "servers": "wss://prod-v2.nats.realtime.pump.fun",
  "user": "<redacted>",
  "pass": "<redacted>"
},
"UNIFIED": { "servers": "wss://unified-prod.nats.realtime.pump.fun", ... },
"MULTICHAIN": { "servers": "wss://multichain-prod.nats.realtime.pump.fun", ... }
```

plus `"livechatUrl": "wss://livechat.pump.fun"` in the app config, and `"instances": ["UNIFIED", "CORE"]` beside the configs (MULTICHAIN is configured but not in that list). The four URLs are real and loaded by the page; the connection settings prove a **long-lived, auto-reconnecting websocket** is configured. They do not prove it is the only transport — I did not find a polling endpoint, but absence of polling is not proven. A 5s connect timeout, 1s reconnect wait, infinite reconnect attempts and 5s ping interval are the shape of a feed that is expected to stay open.

**Security note:** the payload also carries inline `user` / `pass` fields for the NATS connections. The strings are present in the public HTML; I have redacted them here and will not copy them into this repo or into any build. Any imitation must use short-lived, per-client tokens issued by our own backend, not a shared subscriber credential embedded in HTML. A shared credential in a public page is not a secret; it is a rate-limit and abuse problem waiting to happen. If the operator wants to raise it with pump.fun, the evidence is in the lane's capture, not in this document.

**What this implies about cadence:** the transport is **push**, so the UI can repaint on every message. It does **not** imply a fixed tick. The page also runs a 1s scheduler for countdowns, which is separate. The honest statement is: "updates arrive as messages; the only measured fixed cadence is the 1s countdown tick."

### 5.3 The honest substitute for our stack — and the part already running

We do not need NATS to get 80% of the feel. The substitute is a **snapshot + diff poll + derived-figure job**, with the animation applied only to changed fields. **The polling half already exists in the repo and is deployed; the diff and the stale state are the missing half.**

**What we can run today** (measured 2026-12-14T09:09Z):

| Piece | Evidence |
|---|---|
| `GET https://the402pump.fun/arena/tape` | **200**, `content-type: application/json`, `cache-control: public, max-age=0, s-maxage=30, stale-while-revalidate=30`; body at that read: `{"at":1797239348348,"ok":true,"windowDays":7,"settlements":0,"tape":[]}` (71 bytes) |
| server route | `apps/console/src/app/arena/tape/route.ts` — `readBoard()` + `deriveLedger()`, no per-viewer query |
| source cache | `apps/console/src/lib/board.ts:93-108` — 60s cache, comment at :82: *"the board is cached for a minute, because rendering it exceeded the Worker's CPU budget and served 1102s"* |
| client pulse | `apps/console/src/components/arena/ArenaPulse.tsx` — `POLL_MS = 5_000`, `FLASH_MS = 1_800`, `fetch("/arena/tape", {cache:"no-store"})`, rewrites every `[data-arena-asof]` cell with `checked HH:MM:SS UTC` |
| the gap | the pulse **does not diff rows** and has no stale state; the only flashing element is the as-of cell. That is honest but it is not yet the per-value flash the reference has |

The live page is <https://the402pump.fun/arena>; its `AsOf` component is `apps/console/src/components/arena/ArenaPanels.tsx:44` (`checked <clock> UTC`), and the `no token` chip with a reason is at `ArenaPanels.tsx:71,101`. The rest of this section is the design for the missing half.

**Architecture**

1. **Derived-figure job** (server, scheduled):
   - reads indexed x402 settlement events (and any price/market data we actually have);
   - computes per-endpoint `volume_1h`, `volume_24h`, `payers_1h`, `delta_pct_1h`, `mcap_like` (only if we have a real supply/price source);
   - writes a snapshot row with `as_of`, `source_window_start`, `source_window_end`, `n_events`, `n_payers`, `method_version`;
   - never overwrites history; each run is a new row, so a number can be re-derived.
2. **Snapshot endpoint** — extend the existing `GET /arena/tape` rather than add a second path:
   - it already returns `at`, `windowDays`, `settlements`, `tape`; the addition is the per-row snapshot (id, fields, `as_of`) and a `snapshot_id`;
   - add `If-None-Match` / ETag; a 304 means "nothing changed", so the client does not flash;
   - include `stale_after_ms` and `next_poll_ms` (the client hard-codes 5s today).
3. **Client poll** — `ArenaPulse.tsx` is the starting point:
   - every 5–15s with jitter and backoff; pause when the tab is hidden (today: fixed 5s, no visibility pause);
   - diff by entity id + field; apply `animate-value-flash-up/down` only to fields whose value changed (today: no diff, only the as-of cell flashes);
   - update an `as-of` clock on every successful poll; show "stale" if `now - as_of > stale_after_ms` (today: the clock updates, the stale state does not exist).
4. **Countdown**:
   - server sends `ends_at` as an epoch; client ticks 1s locally; stops at zero and shows an explicit "ended" state;
   - no countdown if there is no real deadline.
5. **Ticker**:
   - server computes top N by 1h change; client renders a CSS marquee with a 40–60s duration token;
   - the same `snapshot_id` feeds the ticker and the panels, so they cannot disagree.
6. **Freshness contract**:
   - the "live" badge is bound to `connected && now - as_of < stale_after_ms`;
   - when stale, the badge changes to "as of HH:MM" and **stops pulsing**;
   - every panel header carries the same as-of cell.

**What would visibly differ from the original**

| Dimension | pump.fun | Our honest substitute |
|---|---|---|
| price cadence | push; interval not measured | 5–15s poll; flash only on change |
| leaderboard churn | live PnL, push transport; exact rank churn `unverified` | rank moves at poll boundaries; a rank change is a 240ms reorder, not a continuous drift |
| order flow | full market/order data behind the number | we show settled volume/payers, not live orders |
| countdown | 1s tick, exact | **same** — this one we can match honestly |
| ticker | live top handles | top N from the same snapshot; slower scroll; labels the window |
| "LIVE" | ambient badge | freshness-bound badge with a timestamp |
| scale | 42,106 participants, $1M prize (2026-12-14) | our real n; never a headline number we cannot populate |

The critical difference is not speed; it is **provenance**. A poll every 10s with an `as_of` stamp and a link to the settlement is more honest than a websocket that looks faster but cannot be audited. The reference's design works because the numbers are the product; ours must show where the numbers came from.

## 6. Copy to our properties

**Read this section twice, because the direction moved.** The table below answers the question the row asks: *under the paper/serif/mono language, which principles transfer and which do not?* A "No" in that table means **does not transfer into that language**, not "must not ship": the operator's later decisions — 2026-12-13 20:47 NZDT and 2026-12-14 07:50 NZDT (backlog #1151) — choose **exact parity with pump.fun for the opening cut**, with our data and logo. §6.3 records both, and the clone build order is the authority for what ships. This document's job is to say what each element *is*, so the build can copy it deliberately rather than by accident.

### 6.1 The mapping

| pump.fun principle | Evidence | `the402pump.fun` | `paystage.xyz` |
|---|---|---|---|
| full-bleed panel grid, 4px gutters, 12px panel radius | S1 | **Keep.** The arena is already a dark panel surface; keep the 4px gutter, drop any page max-width | **No.** Paper pages need margins; a full-bleed dark grid breaks the assay-office metaphor |
| header + tab strip + 56px rows | S1 | **Keep.** `arena-card` already uses a 56px min-height and a 4-column grid (`16px 24px 1fr auto`) | **Keep the rhythm, not the chrome.** Ledger rows can be 56px with 1px stone rules |
| right-aligned tabular figures | S1 | **Keep.** `arena-card-numbers` is `align-items:flex-end` and `.arena-card-value` / `.arena-card-delta` set `font-variant-numeric: tabular-nums` (`arena.css:372,391,412`) | **Keep.** Mono data is the house style |
| 900ms value flash on change | S2 | **Keep, but shorten.** The arena currently uses `value-flash 1800ms`; the reference now uses **900ms**. Change the token, keep the diff rule | **Keep as a 900ms ink/underline flash**, not a neon colour flash |
| 240ms board fade | S2 | **Keep.** Already has `cup-board-in 280ms` and `cup-stage-in 240ms` | **Keep as a 240ms opacity fade only** |
| skeleton that mirrors layout | S1 | **Keep.** It is the best loading pattern on the page | **Keep** for any server-rendered table |
| `hot-flame-flicker` | S2 | **Remove or make static.** The arena already copied it; a flickering flame is the casino tell | **No** |
| `boost-glow-pulse` / `boost-grad-flow` | S2 | **No.** Neon glow is not a measurement | **No** |
| 37 `packs-*` card-art animations | S2 | **No.** We do not sell packs | **No** |
| `predict-*` family (23) | S2 | **No.** We do not run binary markets | **No** |
| countdown / prize theater | S1/S6 | **Only for a real season with a real deadline and no money prize.** The property page says Season 1 is points only; a $1M-style countdown would contradict it | **No** unless a real dated deadline exists |
| ticker strip | S1 | **Maybe.** Top payers this hour is a good fit, but only with the same snapshot and an as-of label | **No**; a scrolling ticker fights the ledger |
| "no token" chip / explicit absence | arena code | **Keep.** It is the best honesty device on the property | **Keep** the same instinct: label missing data, never blank it |

### 6.2 What already exists on the402pump

The arena is not a blank page. It already has:

- `arena-card` with a **16px / 24px / 1fr / auto** grid, 56px min-height, 8px gap, 4px/8px padding, 1px border, 12px radius;
- `arena-card-numbers` with `align-items:flex-end`; `.arena-card-value` and `.arena-card-delta` carry `font-variant-numeric: tabular-nums`;
- `arena-delta-up` / `arena-delta-down` / `arena-delta-flat` colour rules;
- `hot-flame-flicker 1600ms infinite`, `cup-stage-in 240ms`, `cup-rise-in 360ms`, `cup-board-in 280ms`, `value-flash 1800ms`;
- an `AsOf` component that stamps every panel with `checked HH:MM UTC`;
- a `no token` chip with a reason, not a placeholder.

So the copy is not "add motion"; it is **edit the motion we already have**:

1. **Shorten `value-flash` from 1800ms to 900ms** and apply it only on a field diff.
2. **Keep `cup-*` for mount/reorder**, but remove any loop that is not a freshness indicator.
3. **Make the flame static or delete it.** A `HOT` badge can be a static chip; the flicker adds no information.
4. **Add a stale state** to `AsOf`: if the last successful read is older than the declared window, the stamp becomes the warning colour and the "live" label changes to "as of".
5. **Do not add a fourth column just because the reference has a fill slot.** The arena's information architecture is its own.

### 6.3 What survives the paper/serif translation

The assay-office language is **paper `#F6F3EB`, stone `#DAD6CD`, ink `#1F1E1C`, muted `#6E6D69`, serif claim, mono data, hairline rules, a stamp** (`docs/design-tokens.css`; the arena already uses dark tokens under `apps/console/src/app/arena/arena.css`). In that language:

| Principle | Transfers? | Why |
|---|---|---|
| 56px row, 20px edge rhythm, right-aligned mono figures | **Yes** | Density and alignment are structure, not skin. `arena-card` already uses a 56px min-height and `arena-card-numbers` is `items-end tabular-nums` |
| 900ms one-shot flash on a real field diff | **Yes** | It encodes *a value changed*. On paper it becomes ink → accent → ink or a 2px underline, not neon green |
| 240ms board/panel fade, 240–360ms staged entrance | **Yes** | It encodes *a panel arrived*, which is true on any surface |
| Skeleton that mirrors the final layout | **Yes** | It is the best loading pattern on the page and it prevents layout jump |
| As-of stamp and explicit "no data" chip | **Yes — and this is the point** | The reference has no as-of cell on the deck panels; ours must. The `AsOf` component already stamps `checked HH:MM UTC` |
| Container-query label collapse (Position/Profit at 13.25rem) | **Yes** | A density technique, not a brand |
| Direction colour (green gain / red loss) | **Partial** | A direction is a signed mono figure first. The honeypot case — a gain that is a drain — is never painted green because it went up |
| Neon green glow, flame, gradient sweep, 60s marquee, `packs-*` card art | **No** | They encode no measurement. They are the casino layer: decorative, and recorded here as decorative |
| Countdown / prize theatre | **No, unless real** | The402pump Season 1 is points only; a $1M-style countdown with no prize would be false. A real dated deadline is the only exception |
| LIVE badge as an ambient pulse | **No** | Live is a fact with a timestamp; it must bind to freshness (`connected && now - as_of < stale_after_ms`), not to a CSS loop |
| `predict-*` family (23 keyframes) | **No** | Binary prediction markets are not our product |

**Operator decision, 2026-12-13 20:47 NZDT:** the decorative layer **is in scope** for the opening cut — dark panel chrome, flame, glow, gradient flow, `packs-*` art and the marquee are adopted, starting from pump.fun's look and assessing afterwards. **2026-12-14 07:50 NZDT (backlog #1151):** *"the opening cut must match pumpfun — same layout, same animations and colours, everything the same with our data switched in … our logo replaces the pill-shaped one."* The award for "exact parity" is therefore explicit and later than this document's first read. The table above is not in conflict with it: it says which elements carry meaning, so the build can spend its evidence budget where it matters.

**What the row's own decision records:** when #1108 was filed, the decision line said *"Neon glow and the packs card art are recorded as decorative and not for us — a scoreboard styled as a casino invites the reading that its numbers are invented."* That is the recommendation of this specification under the paper/serif language, and it is the reason the decorative layer is named rather than blended. The operator's later parity direction overrules it for the clone surface; the evidence layer stays non-negotiable.

**Translation rule:** **colour is a status, not a mood.** On paper, a changed number should flash **ink → accent → ink** or gain a 2px underline, not turn neon green. The gain/loss direction can be a small `▲`/`▼` plus a mono sign; the hue is optional. Under a parity build the same rule survives as *the gain/loss semantics do not change when the hue does*.

### 6.4 The risk, named plainly

**A scoreboard that looks like a casino invites the reading that the numbers are invented.**

pump.fun can carry casino semantics because its numbers are **market prices with visible liquidity and a live order book**. The flame, the green glow, the $1M prize and the 42,106 participants (2026-12-14) are believable because the market behind them is the product. `the402pump.fun` is a **ledger of attested settlements**. Its numbers are real, but a stranger cannot see the chain from the row. If we copy the casino chrome without the market's visible depth, the design says "this is a game" louder than the copy says "this is measured" — and the reader will reasonably conclude the numbers are decorative.

The mitigation is not "less lively". It is **more provenance in the same space**:

- every panel carries **as of** and **window** (e.g. `1h · 20:31 NZDT`);
- every aggregate carries **n** (settlements, payers) and a link to the query or a sample tx;
- a **stale** state is visible, not hidden;
- no prize money, no countdown unless there is a real deadline, no flame, no "HOT" without a definition;
- the "live" badge is **bound to freshness**, not to a CSS loop.

That was the line I drew; **the operator overruled it on 2026-12-13 20:47 NZDT and reaffirmed exact parity on 2026-12-14 07:50 NZDT** (backlog #1151), starting with pump.fun and assessing after. The mitigation above is therefore not optional garnish — it is the only thing standing between "this looks like pump.fun" and "this looks like a fake pump.fun". Copy the surface, keep the provenance: as-of and window on every panel, n on every aggregate, a stale state that shows, and a live badge bound to freshness rather than to a CSS loop.

## Appendix A — full keyframe inventory

All 178 distinct names, grouped by the surface they most plausibly serve. Durations/easings are from the first CSS class rule that names the keyframe; `—` means the CSS defines the keyframe but no class rule in these three bundles supplies a duration (it is set inline or by JS). **Unless a row says otherwise, the class is not in the server HTML; where and whether it is applied at runtime is `unverified` (§4.2).** The name set was compared programmatically with the live CSS on 2026-12-14: 178 appendix names, 178 distinct live names, zero missing, zero extra.

| keyframe | group | duration / easing | properties |
|---|---|---|---|
| `ath-border-spin` | data/state | 2.381s · linear | transform |
| `board-content-in` | data/state | .24s · cubic-bezier(.33,1,.68,1) | opacity, transform |
| `board-fade-in` | data/state | — | opacity |
| `callout-highlight-blink` | data/state | .5s · ease-in-out | border-color |
| `callout-marker-pulse` | data/state | 1.8s · ease-out | outline-offset, outline-color |
| `coin-header-tile-in` | data/state | .22s · cubic-bezier(.2,.8,.2,1) | opacity, transform |
| `coin-link-pill-flash-down` | data/state | .6s · ease-out | color |
| `coin-link-pill-flash-up` | data/state | .6s · ease-out | color |
| `coin-pulse-glow` | data/state | .82s · cubic-bezier(.22,.61,.36,1) | opacity |
| `coin-pulse-rail` | data/state | .82s · cubic-bezier(.22,.61,.36,1) | opacity, transform |
| `coin-pulse-ring` | data/state | .82s / .6s · cubic-bezier(.22,.61,.36,1) / ease-out | box-shadow |
| `coin-pulse-scale` | data/state | .82s · cubic-bezier(.22,.61,.36,1) | transform |
| `cup-board-in` | data/state | .28s · cubic-bezier(.33,1,.68,1) | opacity, transform |
| `cup-film-in` | data/state | .6s · cubic-bezier(.33,1,.68,1) | opacity, transform |
| `cup-rise-in` | data/state | .36s · cubic-bezier(.33,1,.68,1) | opacity, transform |
| `cup-stage-in` | data/state | .24s · cubic-bezier(.33,1,.68,1) | opacity, transform |
| `hot-flame-flicker` | data/state | 1.6s · ease-in-out | transform |
| `hr-podium-in` | data/state | .5s · cubic-bezier(.22,1,.36,1) | opacity, transform |
| `notification-shake` | data/state | 5.5s | transform |
| `portfolio-bones-in` | data/state | .15s · ease-out | opacity |
| `portfolio-figure-in` | data/state | .24s · cubic-bezier(.23,1,.32,1) | opacity, transform |
| `portfolio-series-in` | data/state | .24s · cubic-bezier(.23,1,.32,1) | opacity, transform |
| `pump-chart-in` | data/state | .5s · cubic-bezier(.22,1,.36,1) | opacity, transform |
| `row-pulse-blush` | data/state | .9s / .6s · cubic-bezier(.22,.61,.36,1) / ease-out | background-color |
| `row-pulse-rail` | data/state | .9s · cubic-bezier(.22,.61,.36,1) | box-shadow |
| `switch-gold-glint` | data/state | 4s · linear | color |
| `switch-gold-sweep` | data/state | 4s · linear | background-position |
| `switch-gold-track-sweep` | data/state | 4s · linear | background-position |
| `terminal-cell-flash-gain` | data/state | .9s · ease-out | background-color |
| `terminal-cell-flash-loss` | data/state | .9s · ease-out | background-color |
| `toast-life` | data/state | — · linear | transform |
| `value-flash-down` | data/state | .9s · ease-out | color |
| `value-flash-down-alt` | data/state | .9s · ease-out | color |
| `value-flash-up` | data/state | .9s · ease-out | color |
| `value-flash-up-alt` | data/state | .9s · ease-out | color |
| `watchlist-star-sparkle` | data/state | .6s · ease-out | opacity, transform |
| `boost-chip-rise` | shell/interaction | 3.6s · cubic-bezier(.33,0,.2,1) | opacity, transform |
| `boost-glow-pulse` | shell/interaction | 2.4s · ease-in-out | box-shadow |
| `boost-grad-flow` | shell/interaction | 2.4s · linear | background-position |
| `bounce` | shell/interaction | 1s | animation-timing-function, transform |
| `callouts-marquee` | shell/interaction | 60s · linear | transform |
| `chat-dock-expand-column-out` | shell/interaction | — | opacity |
| `coin-link-pill-gradient-shift` | shell/interaction | 4s · linear | background-position |
| `cta-grow` | shell/interaction | 2s · ease-in-out | transform |
| `enter` | shell/interaction | — | opacity, transform |
| `exit` | shell/interaction | — | opacity, transform |
| `hover-panel-in` | shell/interaction | .16s · cubic-bezier(.32,.72,0,1) | opacity, transform |
| `hover-panel-out` | shell/interaction | .11s · ease-in | opacity, transform |
| `indeterminate-progress-bar` | shell/interaction | 1s · ease-in-out | transform |
| `lMpz5G_spinner` | shell/interaction | 1s · steps(12,end) | rotate |
| `mayhem-party-fade` | shell/interaction | .2s · ease-out | opacity |
| `mayhem-party-pop` | shell/interaction | .42s · cubic-bezier(.23,1,.32,1) | opacity, transform |
| `payouts-marquee-vertical` | shell/interaction | 40s · linear | transform |
| `ping` | shell/interaction | 1s · cubic-bezier(0,0,.2,1) | opacity, transform |
| `press-hand-ring` | shell/interaction | 2.4s · ease-out | opacity, transform |
| `press-hand-tap` | shell/interaction | 2.4s · cubic-bezier(.45,0,.2,1) | transform |
| `pulse` | shell/interaction | 2s (default); 0.6–2.4s variants · ease-out / ease-in-out / cubic-bezier(.4,0,.6,1) / cubic-bezier(.22,.61,.36,1) | opacity |
| `quick-buy-bolt-close` | shell/interaction | .14s · ease-in | width, height |
| `quick-buy-bolt-open` | shell/interaction | .18s · cubic-bezier(.22,.61,.36,1) | width, height |
| `quick-buy-label-close` | shell/interaction | .14s · ease-in | opacity, grid-template-columns |
| `quick-buy-label-open` | shell/interaction | .18s · cubic-bezier(.22,.61,.36,1) | opacity, grid-template-columns |
| `quick-buy-pill-close` | shell/interaction | .14s · ease-in | background-color, min-width, color, border-color, gap, padding-inline |
| `quick-buy-pill-open` | shell/interaction | .18s · cubic-bezier(.22,.61,.36,1) | background-color, min-width, color, border-color, gap, padding-inline |
| `recreate-shuffle-reel` | shell/interaction | .52s · cubic-bezier(.23,1,.32,1) | transform |
| `search-reel-art` | shell/interaction | .42s · cubic-bezier(.34,1.56,.64,1) | transform |
| `search-reel-chip` | shell/interaction | .285s · cubic-bezier(.34,1.56,.64,1) | opacity, transform |
| `search-reel-hold` | shell/interaction | 4s · linear | clip-path |
| `search-reel-in` | shell/interaction | — | opacity, animation-timing-function, transform |
| `search-reel-out` | shell/interaction | — | opacity, animation-timing-function, transform |
| `search-reel-part` | shell/interaction | .345s · cubic-bezier(.34,1.5,.64,1) | transform |
| `search-reel-search-glass` | shell/interaction | — | scale |
| `search-reel-search-part` | shell/interaction | .345s · cubic-bezier(.34,1.5,.64,1) | translate |
| `spin` | shell/interaction | 1s / 1.4s / .85s / 2.381s · steps(12,end) / cubic-bezier(.33, 1, .68, 1) / linear / cubic-bezier(.22, 1, .36, 1) | transform |
| `spring-in` | shell/interaction | 1.2s · ease-in-out | transform |
| `swooshInFromLeft` | shell/interaction | .5s · ease-out | opacity, transform |
| `voice-chat-event-glow` | shell/interaction | 2.8s · ease-in-out | box-shadow |
| `voice-chat-event-icon-pulse` | shell/interaction | 1.75s · ease-in-out | opacity, transform |
| `voice-chat-event-shimmer` | shell/interaction | 2.6s · ease-in-out | transform |
| `_1zGQ1a_hold` | card art | — | transform |
| `_65JHJa_packs-bob` | card art | 4.49s · ease-in-out | transform |
| `_65JHJa_packs-drop` | card art | .9s · cubic-bezier(.34,1.56,.64,1) | transform |
| `_65JHJa_packs-fade-in` | card art | .5s | opacity |
| `_65JHJa_packs-flash` | card art | .4s · ease-out | opacity |
| `_65JHJa_packs-jitter` | card art | .13s | transform |
| `_65JHJa_packs-led` | card art | .7s · steps(14,end) | clip-path |
| `_65JHJa_packs-panel-hide` | card art | .6s · cubic-bezier(.16,1,.3,1) | opacity, transform |
| `_65JHJa_packs-pill-bump` | card art | .5s · cubic-bezier(.34,1.56,.64,1) | transform |
| `_65JHJa_packs-pitch` | card art | 7.85s · ease-in-out | transform |
| `_65JHJa_packs-rise` | card art | .45s / .7s · cubic-bezier(.16,1,.3,1) | opacity, transform |
| `_65JHJa_packs-sway` | card art | 10.47s · ease-in-out | transform |
| `iIFL3a_turbo-best` | card art | .38s · cubic-bezier(.34,1.56,.64,1) | transform |
| `iIFL3a_turbo-breathe` | card art | .9s · ease-in-out | opacity |
| `iIFL3a_turbo-chip` | card art | .38s · cubic-bezier(.34,1.56,.64,1) | opacity, transform |
| `iIFL3a_turbo-collect` | card art | .56s / .2s · cubic-bezier(.5, .05, .6, 1) / ease-out | opacity, transform |
| `iIFL3a_turbo-collect-still` | card art | .2s · ease-out | opacity |
| `iIFL3a_turbo-fade-in` | card art | .32s / .4s / .22s | opacity |
| `iIFL3a_turbo-flash` | card art | .46s / .52s · linear | opacity |
| `iIFL3a_turbo-floor` | card art | .45s · ease-out | opacity, transform |
| `iIFL3a_turbo-glint` | card art | .34s · ease-out | opacity |
| `iIFL3a_turbo-hero-flash` | card art | .62s · ease-out | opacity |
| `iIFL3a_turbo-hero-pop` | card art | .52s · cubic-bezier(.34,1.56,.64,1) | scale |
| `iIFL3a_turbo-land` | card art | .34s / 1ms · cubic-bezier(.3,.7,.2,1) | opacity, transform |
| `iIFL3a_turbo-rays` | card art | 22.4s · linear | rotate |
| `iIFL3a_turbo-ring` | card art | .4s / .5s · ease-out | opacity, transform |
| `iIFL3a_turbo-rise` | card art | .45s · cubic-bezier(.16,1,.3,1) | opacity, transform |
| `iIFL3a_turbo-shiver` | card art | 1.7s / .34s · linear / cubic-bezier(.3,.7,.2,1) | rotate |
| `iIFL3a_turbo-sweep` | card art | 1.1s · linear | transform |
| `iIFL3a_turbo-total-bump` | card art | .26s · ease-out | transform |
| `iIFL3a_turbo-turn-common` | card art | .28s · cubic-bezier(.3,.6,.2,1) | transform |
| `iIFL3a_turbo-turn-rare` | card art | 1.37s · linear | transform |
| `iIFL3a_turbo-turn-uncommon` | card art | .41s · cubic-bezier(.3,.6,.2,1) | transform |
| `iIFL3a_turbo-wobble` | card art | 45ms · linear | rotate, translate |
| `iIFL3a_turbo-zoom-in` | card art | .24s · cubic-bezier(.2,.9,.25,1.1) | opacity, scale |
| `IS8bhW_packs-breathe` | card art | 3.2s · ease-in-out | opacity |
| `IS8bhW_packs-float` | card art | 2.6s / 2.4s · ease-in-out | transform |
| `IS8bhW_packs-glint` | card art | 3.4s · linear | transform |
| `IS8bhW_packs-gold-sway` | card art | 15s · ease-in-out | background-position |
| `IS8bhW_packs-lustre` | card art | 4.6s · ease-in-out | transform |
| `IS8bhW_packs-rays` | card art | 42s · linear | transform |
| `IS8bhW_packs-rise` | card art | .3s | opacity, transform |
| `IS8bhW_packs-rise-again` | card art | .3s | opacity, transform |
| `IS8bhW_packs-tremble` | card art | .22s · linear | transform |
| `IS8bhW_packs-twinkle` | card art | 5.6s · ease-in-out | opacity |
| `n2werq_slab-float` | card art | 6s · ease-in-out | transform |
| `n2werq_slab-hold-flash` | card art | .44s · ease-out | filter |
| `n2werq_slab-sink` | card art | 6s · ease-in-out | transform |
| `NrGG-q_fade-up` | card art | .8s · ease-out | opacity, translate |
| `NrGG-q_hint` | card art | 1.6s · ease-out | box-shadow |
| `NrGG-q_hit` | card art | .9s · ease-out | border-color, box-shadow |
| `NrGG-q_pulse` | card art | 1.8s · ease-out | box-shadow |
| `NrGG-q_rise` | card art | .8s · ease-out | transform |
| `Qy8ccG_rise` | card art | — · linear | opacity, scale |
| `Qy8ccG_shine` | card art | 7s · ease-in-out | translate |
| `Qy8ccG_twinkle` | card art | 3.2s · ease-in-out | opacity, scale |
| `sv6IZW_packs-back-sheen` | card art | 1.4s · linear | transform |
| `sv6IZW_packs-burn` | card art | .85s · linear | --burn, filter |
| `sv6IZW_packs-burn-rim` | card art | .85s · linear | --burn, opacity |
| `sv6IZW_packs-card-depth` | card art | 1.4s · cubic-bezier(.33, 1, .68, 1) | transform |
| `sv6IZW_packs-card-jitter` | card art | .13s | transform |
| `sv6IZW_packs-card-land` | card art | .5s · linear | scale |
| `sv6IZW_packs-card-melt` | card art | 1.6s · linear | --melt |
| `sv6IZW_packs-card-sold` | card art | .42s · ease-out | opacity, transform |
| `sv6IZW_packs-card-spin` | card art | 1.4s · cubic-bezier(.22, 1, .36, 1) | rotate |
| `sv6IZW_packs-card-zoom` | card art | 1.4s · linear | animation-timing-function, scale |
| `sv6IZW_packs-energy-veins` | card art | 1.6s · ease-in-out | background-position |
| `sv6IZW_packs-fly` | card art | .65s · linear | transform |
| `sv6IZW_packs-gold-sheen` | card art | 1.1s · ease-in-out | transform |
| `tw8cka_spark` | card art | 1s · ease | opacity, transform |
| `U3eGNa_packs-rip-lock-rise` | card art | .32s · cubic-bezier(.16,1,.3,1) | opacity, transform |
| `v2v6TW_packs-shaft-grow` | card art | .35s · ease-out | opacity, transform |
| `v2v6TW_packs-shaft-out` | card art | .4s · ease-out | opacity, transform |
| `predict-activity-row-in` | predict | .2s · cubic-bezier(.23,1,.32,1) | opacity, transform |
| `predict-callout-fade` | predict | — | opacity |
| `predict-callout-in` | predict | .2s · cubic-bezier(.23,1,.32,1) | opacity, transform |
| `predict-card-breathe` | predict | 4s · ease-in-out | --predict-card-breath, --predict-card-drift |
| `predict-chance-flash` | predict | .9s · cubic-bezier(.23,1,.32,1) | opacity |
| `predict-chance-shimmer` | predict | 1.2s · cubic-bezier(.65,0,.35,1) | transform |
| `predict-chance-spark` | predict | — | opacity |
| `predict-chart-scan` | predict | 1.8s · cubic-bezier(.65,0,.35,1) | transform |
| `predict-chart-scan-held` | predict | 1.8s · cubic-bezier(.65,0,.35,1) | transform |
| `predict-clock-beat` | predict | .2s · cubic-bezier(.23,1,.32,1) | transform |
| `predict-combo-drop` | predict | .46s · cubic-bezier(.2,.9,.25,1) | opacity, transform |
| `predict-combo-flow` | predict | 2.4s · linear | transform |
| `predict-combo-pulse` | predict | .9s · ease-out | transform |
| `predict-combo-ring` | predict | .9s / .42s · ease-out / cubic-bezier(.23,1,.32,1) | opacity, transform |
| `predict-combo-rise` | predict | .32s · cubic-bezier(.23,1,.32,1) | opacity, transform |
| `predict-combo-slam` | predict | .38s · cubic-bezier(.2,1.5,.35,1) | opacity, transform |
| `predict-combo-spark` | predict | .52s · cubic-bezier(.23,1,.32,1) | opacity, transform |
| `predict-combo-stamp` | predict | .36s | opacity, animation-timing-function, transform |
| `predict-combo-word-even` | predict | .22s · cubic-bezier(.23,1,.32,1) | opacity, filter, transform |
| `predict-combo-word-odd` | predict | .22s · cubic-bezier(.23,1,.32,1) | opacity, filter, transform |
| `predict-hold-lock` | predict | .2s · cubic-bezier(.23,1,.32,1) | opacity, transform |
| `predict-window-result-fade` | predict | — | opacity |
| `predict-window-result-in` | predict | .24s · cubic-bezier(.23,1,.32,1) | opacity, transform |
| `-F3T6a_hold-ring-reveal` | other | 60ms · linear | opacity |
| `-F3T6a_hold-ring-sweep` | other | — · linear | stroke-dashoffset |
| `pump-page-scroll-pill-carry` | other | — · linear | transform |
| `pump-page-scroll-pill-settle` | other | — · linear | transform |

## Appendix B — sources and method

| ID | Source | What it establishes |
|---|---|---|
| **S1** | `https://pump.fun/deck`, fetched **2026-12-14T08:52:36Z**, HTTP 200, **1,746,398 bytes**, `data-dpl-id="dpl_5ombHadnPEeQTquSiYbmYb8w7fFj"` (the retained `artefacts/deck-live.html` was last written at **09:10Z** and is **1,746,380 bytes**; the 246/251/3 counts are identical in both) | DOM, classes, server-rendered content, RSC flight payload, websocket config, 246 `animate-pulse`; the 2026-12-13 read was `dpl_EfyU7UaDMP5nVqrxe8gVq9iewaCL`, 1,746,340 bytes |
| **S2** | `https://pump.fun/_next/static/immutable/chunks/0fm_ywp6mhopq.css`, **102,972 bytes** | 76 keyframes, mostly `packs-*` card art |
| **S3** | `https://pump.fun/_next/static/immutable/chunks/1z0qaboqv6oq-.css`, **509,909 bytes** | 102 distinct keyframes (104 occurrences), tokens, data/state animations |
| **S4** | `https://pump.fun/_next/static/immutable/chunks/0absx5qnv9p9v.css`, **3,331 bytes** | 0 keyframes; tokens/reset |
| **S5** | 109 `/_next/static/immutable/chunks/*.js` scripts named by S1, **109 downloaded, 5,995,695 bytes** | client chunks; **four** chunks carry Framer projection code; no literal `framer-motion` string; the `animate-*` literals are `animate-in`, `animate-out`, `animate-none`, `animate-pulse`, `animate-spin`, `animate-portfolio-series-in`, `animate-[toast-life…]` |
| **S6** | `https://pump.fun/_next/static/immutable/chunks/0g258zvo30abu.js` | countdown math (`Math.max(0,Math.floor((e-t)/1e3))`), 1s scheduler, live-competition filter |
| **S7** | the 2026-12-02 CDP reference in the ops plan store (`/work/ops/docs/plan/pumpfun-reference.md`; not in this repo) | prior CDP measurements: 4-column layout, 7 flashes/20s, hot-flame, 1800ms value flash. Used only where labelled "prior" |
| **S8** | `apps/console/src/app/arena/arena.css`, `apps/console/src/app/arena/page.tsx`, `apps/console/src/components/arena/ArenaPanels.tsx`, live <https://the402pump.fun/arena> | our existing arena tokens/motion and the copy target |

**Reproduction commands** (the raw files are git-ignored and were not committed; `artefacts/` is excluded by `.git/info/exclude`):

```bash
OUT=artefacts/pumpfun-deck
mkdir -p "$OUT"
curl -sS -D "$OUT/headers.txt" -o "$OUT/deck.html" https://pump.fun/deck
for f in 0fm_ywp6mhopq 1z0qaboqv6oq- 0absx5qnv9p9v; do
  curl -sS -o "$OUT/$f.css" "https://pump.fun/_next/static/immutable/chunks/$f.css"
done

wc -c "$OUT/deck.html"                                              # 1746398
grep -o 'animate-pulse' "$OUT/deck.html" | wc -l                    # 246
grep -o 'transition-colors' "$OUT/deck.html" | wc -l                # 251
grep -o 'tabular-nums' "$OUT/deck.html" | wc -l                     # 125
grep -o 'wss://[^\\"]*' "$OUT/deck.html" | sort -u                  # 4 endpoints
grep -h -o '@keyframes [A-Za-z0-9_-]*' "$OUT"/*.css \
  | sed 's/.*@keyframes //' | sort -u | wc -l                       # 178 distinct
for f in 0fm_ywp6mhopq 1z0qaboqv6oq- 0absx5qnv9p9v; do
  printf '%s ' "$f"; grep -o '@keyframes ' "$OUT/$f.css" | wc -l    # 76 / 104 / 0
done

# the skeleton range and the pulse split
python3 - "$OUT/deck.html" <<'PY'
import sys
h = open(sys.argv[1], encoding="utf8").read()
a = h.find('data-testid="screeners-hydration-skeleton"')
b = h.find('data-testid="screeners-deck"', a)
seg = h[a:b]
print("skeleton bytes:", len(seg.encode()), "pulses:", seg.count("animate-pulse"))
print("pulses after deck:", h[b:].count("animate-pulse"))
PY

# the client-chunk animation literals (S5)
python3 - "$OUT/deck.html" <<'PY'
import re, sys
h = open(sys.argv[1], encoding="utf8").read()
srcs = sorted(set(re.findall(r'src="(/_next/static/immutable/chunks/[^"]+\.js)"', h)))
print(len(srcs), "scripts")
PY
grep -ohE 'animate-[A-Za-z0-9_-]+' "$OUT"/js/*.js | sort -u        # 7 literals, see §4.2
```

> The header capture is `/work/.wt/paystage-1108/artefacts/deck-headers-20261214T085236Z.txt`; it records HTTP 200, `server: cloudflare`, `cf-cache-status: DYNAMIC`, and `date: Mon, 14 Dec 2026 08:52:36 GMT`.

**Selector evidence for the measurements:**

```css
/* S3 — the value flash, 900ms, colour only */
.animate-value-flash-up{animation:.9s ease-out value-flash-up}
@keyframes value-flash-up{0%{color:rgb(var(--gain))}}

/* S3 — the cell flash, 900ms, background only */
.animate-\[terminal-cell-flash-gain_900ms_ease-out\]{
  animation:.9s ease-out terminal-cell-flash-gain}
@keyframes terminal-cell-flash-gain{
  0%{background-color:rgb(var(--gain) / .35)}to{background-color:#0000}}

/* S3 — board mount, 240ms */
.board-content-in{animation:.24s cubic-bezier(.33,1,.68,1) both board-content-in}

/* S2/S3 — the skeleton pulse */
@keyframes pulse{50%{opacity:.5}}
.animate-pulse{animation:2s cubic-bezier(.4,0,.6,1) infinite pulse}

/* S3 — reduced motion is honoured for the value flashes */
@media (prefers-reduced-motion:reduce){
  .animate-value-flash-up,.animate-value-flash-up-alt,
  .animate-value-flash-down,.animate-value-flash-down-alt{animation:none}
}
```

**Measured Tailwind values used in this document:**

```css
--radius:8px;                 /* rounded-md = 8px; rounded-xl = 12px */
.text-sm{font-size:.875rem;line-height:1.25rem}   /* 14/20 */
.text-xs{font-size:.75rem;line-height:1rem}       /* 12/16 */
.gap-1{gap:.25rem}            /* 4px */
.gap-3{gap:.75rem}            /* 12px */
.px-4{padding-left:1rem;padding-right:1rem}       /* 16px */
.px-5{padding-left:1.25rem;padding-right:1.25rem} /* 20px */
.py-3{padding-top:.75rem;padding-bottom:.75rem}   /* 12px */
.min-h-14{min-height:3.5rem}  /* 56px */
```

## Appendix C — what remains unverified

These are the claims I deliberately did **not** make. They are the first things a browser run should settle.

1. **The Perps panel.** `/perps` returned HTTP 403 (Cloudflare) on 2026-12-13 and again on 2026-12-14, and `/deck` has no Perps column. Row anatomy, leverage chips (`10x`/`x5`/`x10`), and the All/Crypto/Stocks/Commodities tabs are **`unverified`**. The four-column screenshot may be a different build, viewport, or signed-in state.
2. **The competition card's visual layer.** The $1M Christmas data, prize tiers, countdown units and 1s scheduler are verified. The **rendered** LIVE badge, countdown boxes, Join CTA, ToS line and Standings table are **`unverified`**; they are client-rendered after the hydration skeleton. The headless Chromium run below did not produce a screenshot.
3. **The ticker strip's content and speed.** The 32px slot exists, carries only a rail toggle and an empty `<template id="P:9">` in SSR. The "Trending … @handle +$186,985.89" content and its scroll speed are **`unverified`** for the current build; the 2026-12-02 capture is prior evidence only.
4. **"Unclaimed" vs "paid".** The strings exist; the deck HTML has no claim column. The table the operator saw is **`unverified`** on this page.
5. **Mobile stacking.** No stack rule exists in the deck's server HTML; the 360px columns clip. The mobile branch is **`unverified`**. A 390×844 render was attempted and timed out.
6. **The exact runtime subset of the 178 keyframes.** The classes are not in the server HTML, and most are not literals in the 109 page chunks either (§4.2). They may be built at runtime or belong to lazy chunks; the server HTML only proves the skeleton pulse. The curated table is the plausible subset based on names/selectors and the prior CDP capture, not a per-frame observation.
7. **The NATS message rate.** The websocket config is verified; the number of messages per second is **`unverified`**. The 1s scheduler is a UI tick, not the feed rate.
8. **The `HOT` badge.** Not in the current deck HTML; the string exists. **`unverified`** for `/deck`.
9. **Anything visible only after hydration.** A headless Chromium launch at 2026-12-14 08:56Z loaded the page (LaunchDarkly console traffic) but hit a 120s timeout and produced no screenshot; `/dev/shm` was unavailable and the retry used `--disable-dev-shm-usage`. The hydrated DOM, the competition card, the ticker and the mobile layout are therefore all `unverified` **as rendered**, even where their data is verified in the payload.

## Appendix D — corrections to the prior reference

The 2026-12-02 CDP reference (`/work/ops/docs/plan/pumpfun-reference.md`, not in this repo) is a useful prior measurement, but it is not the current build. The differences that matter:

| Prior reference | Current measurement |
|---|---|
| 4 columns: Coins · Callouts · Leaderboard · Stocks | 3 content columns; hidden skeleton fills at ≥1612 / ≥2016 / ≥2420px; Perps is a nav route |
| panel header ~40px with collapse chevron | **52px + 1px border** (§1.2: `py-3` plus a 28px control row), no collapse; Expand/Close/kebab |
| HOT badge with a 1600ms flicker on rows | **No HOT badge in the deck HTML**; `.hot-flame` is defined but not used here |
| value flash ~1800ms | **900ms** in the current CSS; the arena's 1800ms is a local choice, not the reference |
| 436 rows in the DOM | 24 coins + 5 callouts + 24 leaderboard rows in the server HTML (client may load more) |
| 7 flashes in 20s | prior CDP observation; current runtime **`unverified`** |
| 4-column layout at 1439px | three 360/450/360 columns; the 4th slot needs ≥1612px |

The prior document's **design principles** still hold: full-bleed panels, one accent for gain/action, four type sizes, right-aligned numbers, a flash on real change. Its **component inventory** is out of date.

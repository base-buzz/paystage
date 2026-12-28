/**
 * The pass face, as one SVG layout function (#434).
 *
 * Everything visual about the Vouch pass comes from here: the Wallet strip, the logo, the icon, and the 2x
 * article mock. `render-pass-assets.mjs` rasterises it and the lander can inline the same string, so the hero a
 * reader sees and the asset we upload cannot drift into two drawings.
 *
 * **Data in, pixels out.** This decides nothing: the state, the limit, the expiry and the principal are passed in,
 * and `ACTIVE` / `REVOKED` is not inferred here — it comes from the endpoint that owns the mandate (#423). A layout
 * function that could decide a verdict would be a second evaluator, which is the one thing this project cannot
 * afford.
 *
 * No fonts are loaded and no external assets are referenced: text uses the generic families Apple's own passes
 * fall back to, so a render on a build machine and a render on a phone look the same.
 */

/**
 * One token file, two runtimes (#440).
 *
 * `apps/console/src/lib/pass-tokens.json` is read here **and** by the `/m/[serial]` page, so the palette, the poster
 * tints, the type scale and the pad ratio cannot be two transcriptions that happen to agree. It is JSON rather than
 * `.ts` because this file is plain ESM and cannot import TypeScript: a `.ts` token file would be readable by the page
 * and not by the renderer, which is exactly the review-matching this row exists to remove.
 */
import TOKENS from "../../apps/console/src/lib/pass-tokens.json" with { type: "json" };
import { MARK, MARK_COLOURS, ticketGroup, tileSvg } from "./mark.mjs";

/** The token object itself, exported so a test can prove both runtimes read the same values. */
export const PASS_TOKENS = TOKENS;

// Palette from docs/proposals/vouch-brand.md. Gold is the scarce signal — the V and the tick, never more than
// about a tenth of any surface — so it appears here exactly once.
const { ink: INK, paper: PAPER, deep: DEEP, gold: GOLD, muted: MUTED, red: RED } = TOKENS.palette;

/**
 * The certificate face (#pass-redesign, operator-approved 2026-12-03).
 *
 * "Paper, not navy": a warm off-white ground with ink text and **one** accent — vermilion — used for the limit label and a hairline rule.
 * The header is *drawn*, not typeset: Wallet renders no custom fonts, so a serif header only exists if it is art, which is why the
 * strip carries "VOUCHED BY PAYSTAGE" rather than `logoText`.
 */
const CERT = TOKENS.certificate;
const C_PAPER = CERT.paper;
const C_INK = CERT.ink;
const C_ACCENT = CERT.accent;
const C_RULE = CERT.rule;
const C_QR_PAPER = CERT.qrPaper;

/** The lander mock's palette — the live spec from 2026-12-03. The certificate block above is retired. */
const CARD = TOKENS.card;
/** The vault pass face accepted from the operator preview on 2026-12-17 (#1521). */
const VAULT = TOKENS.vault;
const V_BODY = VAULT.body;
const V_FG = VAULT.foreground;
const V_LABEL = VAULT.label;
const V_MARK = VAULT.mark;

/** Serif stack for the certificate header: a real serif on the build machine, the closest system serif on a phone. */
const SERIF_STACK = "Iowan Old Style, Palatino Linotype, Palatino, Georgia, Times New Roman, serif";
/** Mono stack for the figures: the pass's numbers are a ledger, not prose. */
const MONO_STACK = "SF Mono, ui-monospace, Menlo, Consolas, Liberation Mono, monospace";
const TYPE = TOKENS.type;
const SPACING = TOKENS.spacing;
const GEOMETRY = TOKENS.geometry;

/** Short, stable, and readable aloud when a camera will not scan. */
export function shortCode(serial) {
  const clean = String(serial ?? "").replace(/[^a-z0-9]/gi, "").toUpperCase();
  return `vch-${(clean.slice(-3) || "000").padStart(3, "0")}`;
}

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * The abstract V geometry on the strip. Deliberately nothing literal: no card, no chip, no network arcs.
 * `revoked` desaturates it and swaps the accent for the refusal band, because the face must say so plainly.
 */
/**
 * The certificate header, drawn.
 *
 * Wallet renders **no custom fonts**, so a serif header cannot be type — it has to be art. This is the band Apple puts above the fields:
 * paper ground, a mark at the left, "VOUCHED BY PAYSTAGE" in small-caps serif, and the hairline rule in vermilion that makes it read as a
 * certificate rather than a product lockup. Revoked and expired keep the same geometry and lose the accent, because a greyed certificate
 * that still says "vouched" is a smaller lie than a red one that looks like a warning label.
 */
/**
 * The header band, drawn: teal field, mark and wordmark at the left, `ACTIVE` pill at the right.
 *
 * **Safe margins are the constraint.** Wallet crops the strip on device — the previous band lost "vouched by PayStage" at the edges, so every
 * element here is inset by at least 6% of the width and the pill by the same, and nothing is allowed to sit within ~8% of the top or bottom edge.
 * The band is art rather than fields because Wallet renders system fonts only: a teal band with a serif header cannot be a field, it can only be
 * a picture.
 */
function stripArtwork(width, height) {
  // Flat vault body: Apple paints the fields over the strip, so anything drawn here would collide with them.
  return `<rect x="0" y="0" width="${width}" height="${height}" fill="${V_BODY}"/>`;
}

/** The Lucide fingerprint print centred in a square box, as mark-only artwork (no wordmark, no tile). */
function fingerprintPrint({ x, y, size, colour = V_MARK, strokeScale = 1 }) {
  const { grid, stroke, paths } = MARK.print;
  const k = size / grid;
  return `<g data-print-set="${MARK.print.set}" data-print-grid="${grid}" data-print-stroke="${stroke}"
      transform="translate(${x} ${y}) scale(${k})"
      fill="none" stroke="${colour}" stroke-width="${stroke * strokeScale}" stroke-linecap="round" stroke-linejoin="round">
    ${paths.map((d) => `<path data-print="1" d="${d}"/>`).join("\n    ")}
  </g>`;
}

/**
 * The vault background for `posterGeneric` / `background.png` (#1521).
 *
 * Generated from the same tokens as every other pass asset, so the background, icon, logo and mock cannot drift:
 * obsidian body, a quiet gold frame and a mark-coloured fingerprint at the foot. No text and no second drawing.
 */
export function passBackgroundSvg({ width = 375, height = 520 } = {}) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 40 || h < 40) throw new TypeError("passBackgroundSvg: bad width/height");
  const mark = Math.min(w, h) * 0.34;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <radialGradient id="vault-glow" cx="78%" cy="16%" r="85%">
      <stop offset="0%" stop-color="${V_LABEL}" stop-opacity="0.16"/>
      <stop offset="55%" stop-color="${V_LABEL}" stop-opacity="0.03"/>
      <stop offset="100%" stop-color="${V_BODY}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="${V_BODY}"/>
  <rect width="${w}" height="${h}" fill="url(#vault-glow)"/>
  <rect x="${w * 0.055}" y="${h * 0.035}" width="${w * 0.89}" height="${h * 0.93}" rx="${w * 0.055}"
        fill="none" stroke="${V_LABEL}" stroke-opacity="0.32" stroke-width="${Math.max(1, w * 0.003)}"/>
  <path d="M ${w * 0.055} ${h * 0.24} L ${w * 0.945} ${h * 0.24}" stroke="${V_LABEL}" stroke-opacity="0.22" stroke-width="${Math.max(1, w * 0.002)}"/>
  <g transform="translate(${w - w * 0.055 - mark - w * 0.045} ${h - h * 0.035 - mark - h * 0.05})" opacity="0.85">
    ${fingerprintPrint({ x: 0, y: 0, size: mark, colour: V_MARK })}
  </g>
</svg>`;
}

/**
 * @param {object} face
 * @param {number} face.width            rendered width in px; everything else scales from it
 * @param {"ACTIVE"|"REVOKED"|"EXPIRED"} face.state
 * @param {string} face.limit            e.g. "$0.50" — the per-payment ceiling
 * @param {string} [face.window]         e.g. "$20.00 per 24h" — the second ceiling **as a window, not a lifetime
 *                                       total**: the policy schema has `velocity.windows[]` with `window_seconds`,
 *                                       `max_amount`, `max_count` and `per_payee_max_amount`, and no lifetime
 *                                       allowance anywhere (checked 2026-11-25). A plate showing only the per-payment
 *                                       ceiling lets a reader believe that is the most that can be lost — false by an
 *                                       unbounded factor; calling a window a "total" errs worse, because it makes the
 *                                       mandate look safer than it is.
 * @param {string} face.expiry           e.g. "31 Jan 2027"
 * @param {string} face.principal        the entity the mandate is issued to, e.g. "Northwind Ltd"
 * @param {string} face.serial           e.g. "vch-7F3", stable and readable aloud
 * @param {string} [face.fundedFrom]     what pays for it, e.g. "test credits" — a budget, never a chain (#454)
 * @param {string} [face.brand]          the wordmark; a parameter because the name is a working one
 * @param {string} [face.vouchedBy]      the sibling line under the wordmark
 * @param {string} [face.qrCells]        a 2D array of 0/1 when a real QR is available; omitted = no code drawn
 */
/**
 * Per-teammate tint, deterministic from the teammate's name.
 *
 * All seven are AA with white text, and **gold is deliberately absent**: gold belongs to the pass face and the site,
 * and a teammate colour that could be mistaken for a state signal is worse than no colour at all. Deterministic so the
 * same teammate looks the same on every device and in every render — a colour that changes per run is decoration.
 */
export const POSTER_TINTS = TOKENS.posterTints;

export function tintFor(name) {
  const text = String(name ?? "");
  let sum = 0;
  for (let i = 0; i < text.length; i++) sum = (sum * 31 + text.charCodeAt(i)) >>> 0;
  return POSTER_TINTS[sum % POSTER_TINTS.length];
}

/**
 * The certificate face (#pass-redesign, operator-approved 2026-12-03).
 *
 * Five fields and no more — **limit, remaining today, per-call, expires, serial** — and the drawing shows exactly those five. `WINDOW` is
 * deliberately absent: a mock that shows six fields while the phone shows five is a picture of a pass that does not exist, which is the gap this
 * project keeps having to remove. The window total lives on the back, beside the payees and the verify URL. At Wallet's rendered size a denser card is unreadable in a
 * queue, and the operator said so directly. The limit is the hero: `UP TO` in tiny mono caps above `$2.00` in large mono, with the ledger row
 * beneath it separated by hairlines, a serial at the foot, and the QR on plain white so it reads as a seal rather than decoration.
 *
 * **Data in, pixels out** is unchanged: this decides nothing. State, limit, expiry and principal arrive as arguments, and `REVOKED` /
 * `EXPIRED` comes from the endpoint that owns the mandate — a layout function that could decide a verdict would be a second evaluator.
 */
/**
 * The card, matching the lander mock (#pass-mock, operator-approved 2026-12-03).
 *
 * The mock is the spec, and it does four things better than the certificate face it replaces: **the agent is the hero**, not the limit; `ACTIVE`
 * is a pill at the top right rather than a word at the foot; a `VERIFY` block carries the short code so a stranger can check the pass without an
 * app; and `FUNDED BY` / `ISSUED BY` sit on the face, because provenance is the product's whole argument.
 *
 * One unit per field. The mock's own weakness was a mixed secondary line (`PER PURCHASE $0.50`, `WINDOW $20.00 / 24h`, `EXPIRES …` crammed
 * together); here each is its own lane, so a glance can read one without the others.
 *
 * **Data in, pixels out** is unchanged. State, limits and expiry are arguments; `ACTIVE`/`REVOKED` comes from the endpoint that owns the mandate.
 */
/**
 * The window as one unit: `$20.00 / 24h`.
 *
 * The mock wrote `WINDOW $20.00 / 24h` and a first attempt at this concatenated an undefined field into it, which is why the `state`/`window`
 * arguments now go through one function instead of an inline template: a missing value must print the amount alone, never the word "undefined".
 */
function windowLine(face) {
  const amount = face.windowAmount ?? "";
  const label = typeof face.window === "string" ? face.window.replace(/^per\s*/i, "/ ") : "";
  return `${amount}${label ? ` ${label}` : ""}`.trim();
}

/**
 * The card, as revised on 2026-12-03 after two model reviews (#pass-mock).
 *
 * The reviews changed four things and I took all four: **the limit leads and the agent is half its old size** (a pass is about the cap first);
 * `PRINCIPAL` becomes `ACTING FOR` because the former is jargon; the header carries **two drawn pills** — `ACTIVE` and `TEST MODE` (Wallet has no
 * field for a pill, so they are art); and the four secondary and four auxiliary fields are each one unit, one lane.
 *
 * **Three things a Wallet pass cannot do**, and this file does not pretend otherwise: no custom buttons (Manage lives on the verify page the pass
 * links to), no conditional colour (an amber expiry under seven days needs the device to re-render, which is the live pass, #719), and no
 * "used today" (a mandate is an authority, not a ledger). Each of those is a #719 feature, not a field.
 */
/**
 * `31 Jan 2027 · 58 days` — the day count is what makes an expiry actionable at a glance.
 *
 * Computed from the same ISO instant the field carries, so the label and the count cannot disagree; when the instant is unparseable the count
 * is omitted rather than guessed, which is the rule everywhere else in this file.
 */
function expiryWithDays(face) {
  const label = face.expiry ?? "";
  const raw = face.expiresAt;
  if (!raw) return label;
  const at = new Date(raw).getTime();
  if (!Number.isFinite(at)) return label;
  const days = Math.ceil((at - Date.now()) / 86_400_000);
  if (!Number.isFinite(days)) return label;
  return `${label} · ${days} days`;
}

export function passFaceSvg(face) {
  const width = Number(face.width);
  if (!Number.isFinite(width) || width < 80) throw new TypeError("passFaceSvg: width must be a number >= 80");
  const revoked = face.state === "REVOKED";
  const expired = face.state === "EXPIRED";
  const dead = revoked || expired;
  const ink = V_FG;
  const label = V_LABEL;
  const unit = width / 100;
  const f = (n) => Math.round(n * unit * 100) / 100;
  const pad = f(6.4);
  const height = Math.round(width * GEOMETRY.aspect);
  const bandH = f(30);

  const mono = (x, y, text, size, colour = ink, weight = 600, spacing = "0.06em", anchor = "start") =>
    `<text x="${x}" y="${y}" font-family="${MONO_STACK}" font-size="${size}" font-weight="${weight}" letter-spacing="${spacing}"
       text-anchor="${anchor}" fill="${colour}">${esc(text)}</text>`;
  const sans = (x, y, text, size, colour = ink, weight = 600, spacing = "0.01em", anchor = "start") =>
    `<text x="${x}" y="${y}" font-family="${FONT_STACK}" font-size="${size}" font-weight="${weight}" letter-spacing="${spacing}"
       text-anchor="${anchor}" fill="${colour}">${esc(text)}</text>`;

  /**
   * The short code is **derived from the serial**, never passed in (#pass-mock, 2026-12-03).
   *
   * The first cut let a fixture override it, and the result was a drawn card that read `7F3` while the signed archive read `000` — a picture and a
   * pass disagreeing about the verify code on a *security* artefact. The order is serial → code → art; an override here is how the two drifted.
   */
  const short = shortCode(face.serial).replace(/^vch-/, "");
  const agentName = (face.agent ?? "GROK BOT").toUpperCase();
  const agentVia = face.agentVia ?? "via Grok · research";
  const testMode = face.testMode !== false;
  const status = String(face.status ?? "SNAPSHOT").toUpperCase();
  const payees = face.payees ?? "not listed";

  const pillH = f(6.2);
  const pillY = f(7.4);
  const testW = f(22);
  const activeW = f(19);
  const testX = width - pad - testW;
  const activeX = testX - f(2.4) - activeW;

  const colR = width * 0.52;
  const row1Label = bandH + f(39.4);
  const row1Value = bandH + f(43.8);
  const row2Label = bandH + f(49.6);
  const row2Value = bandH + f(54.0);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="${V_BODY}"/>

  ${/* header band: art, because Wallet renders system fonts only and has no pill field */""}
  <rect x="0" y="0" width="${width}" height="${bandH}" fill="${V_BODY}"/>
  ${ticketMark({ x: pad, y: f(5.8), size: f(5.8), state: dead ? (revoked ? "REVOKED" : "EXPIRED") : "ACTIVE", body: V_BODY, print: V_MARK })}
  ${sans(pad + f(8.0), f(9.6), "VOUCHGUARD", f(3.8), V_FG, 700, "0.10em")}
  ${sans(pad + f(8.0), f(14.2), "SPENDING PASS", f(2.2), label, 500, "0.14em")}
  <rect x="${activeX}" y="${pillY}" width="${activeW}" height="${pillH}" rx="${pillH / 2}" fill="${label}"/>
  ${sans(activeX + activeW / 2, pillY + f(4.1), dead ? (revoked ? "REVOKED" : "EXPIRED") : status, f(2.6), V_BODY, 700, "0.14em", "middle")}
  ${testMode ? `<rect x="${testX}" y="${pillY}" width="${testW}" height="${pillH}" rx="${pillH / 2}" fill="none" stroke="${V_MARK}" stroke-width="${f(0.24)}"/>
  ${sans(testX + testW / 2, pillY + f(4.1), "TEST MODE", f(2.6), V_MARK, 700, "0.14em", "middle")}` : ""}

  ${/* the daily ceiling leads; the agent is subordinate */""}
  ${mono(pad, bandH + f(11.0), "DAILY CEILING (SNAPSHOT)", f(2.6), label, 650, "0.18em")}
  ${mono(pad, bandH + f(21.5), face.windowAmount ?? "", f(10.4), ink, 600, "-0.01em")}
  ${sans(pad, bandH + f(27.4), agentName, f(4.2), ink, 700, "0.04em")}
  ${sans(pad, bandH + f(31.2), agentVia, f(2.7), label, 500, "0.02em")}

  <rect x="${pad}" y="${bandH + f(34.6)}" width="${width - pad * 2}" height="${f(0.16)}" fill="${label}" opacity="0.28"/>

  ${mono(pad, row1Label, "PER PURCHASE", f(2.4), label, 650, "0.14em")}
  ${mono(pad, row1Value, face.limit, f(3.6), ink, 600, "0.01em")}
  ${mono(colR, row1Label, "STATUS", f(2.4), label, 650, "0.14em")}
  ${mono(colR, row1Value, dead ? (revoked ? "REVOKED" : "EXPIRED") : status, f(3.6), ink, 600, "0.01em")}
  ${mono(pad, row2Label, "EXPIRES", f(2.4), label, 650, "0.14em")}
  ${mono(pad, row2Value, expiryWithDays(face), f(3.4), ink, 600, "0.01em")}
  ${mono(colR, row2Label, "PRINCIPAL", f(2.4), label, 650, "0.14em")}
  ${mono(colR, row2Value, face.principal, f(3.4), ink, 600, "0.01em")}

  <rect x="${pad}" y="${bandH + f(57.6)}" width="${width - pad * 2}" height="${f(0.16)}" fill="${label}" opacity="0.28"/>

  ${/* the verify block: a stranger can check this without an app */""}
  ${mono(pad, bandH + f(64.0), "VERIFY", f(2.4), label, 650, "0.16em")}
  ${sans(pad, bandH + f(69.4), `paystage.xyz/m/${short}`, f(4.2), ink, 600, "0.01em")}
  ${sans(pad, bandH + f(73.0), "no app, no account", f(2.5), label, 500, "0.01em")}
  ${mono(colR, bandH + f(64.0), "PAYEES", f(2.4), label, 650, "0.16em")}
  ${mono(colR, bandH + f(69.4), payees, f(3.0), ink, 600, "0.02em")}

  <rect x="${pad}" y="${height - f(20.0)}" width="${width - pad * 2}" height="${f(0.16)}" fill="${label}" opacity="0.28"/>
  ${mono(pad, height - f(15.6), "ISSUED BY", f(2.4), label, 650, "0.14em")}
  ${sans(pad, height - f(11.6), "PayStage", f(3.2), ink, 600, "0.01em")}
  ${mono(colR, height - f(15.6), "FUNDED BY", f(2.4), label, 650, "0.14em")}
  ${sans(colR, height - f(11.6), face.fundedFrom ?? "test credits", f(3.2), ink, 600, "0.01em")}
  ${sans(pad, height - f(6.4), "A snapshot at issue. The link is the live view.", f(2.6), label, 500, "0.01em")}
  ${mono(width - pad, height - f(6.4), face.serial.length > 20 ? `${face.serial.slice(0, 16)}…` : face.serial, f(2.4), label, 500, "0.02em", "end")}
</svg>`;
}

/** The flat vault strip. Width and height are explicit because Apple fixes them. */
export function passStripSvg({ width, height }) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 40 || h < 20) throw new TypeError("passStripSvg: bad width/height");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${stripArtwork(w, h)}</svg>`;
}

const FONT_STACK = "Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif";

/**
 * The Wallet logo: the fingerprint mark alone in the vault mark colour, wordmark-free (#1521).
 *
 * The preview's 160×50 logo is a 40px mark centred on transparent — no wordmark, no filled block. The mark is
 * drawn from the same Lucide path set as the icon and brand kit, so there is one drawing.
 */
export function passLogoSvg({ width, height, ink = "mark" }) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 20 || h < 20) throw new TypeError("passLogoSvg: bad width/height");
  const size = Math.min(w, h) * 0.8;
  const x = (w - size) / 2;
  const y = (h - size) / 2;
  const colour = ink === "deep" ? V_MARK : ink === "paper" ? V_MARK : V_MARK;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  ${fingerprintPrint({ x, y, size, colour })}
</svg>`;
}

/**
 * The mark on the pass: the **ticket**, applied inverted.
 *
 * The geometry is in `scripts/lib/mark.mjs`, shared with the brand kit, so the pass, the verification page and the
 * marketing kit are one drawing. On the pass the ticket is painted as a **paper** body on the tinted poster (a teal
 * body on a teal tint would disappear), so the ink is the state colour: ink active, red revoked, the spec's grey
 * expired. The state still lives in the print, never in the silhouette — that is the settled spec, and it is what makes
 * the three pass marks one drawing with three inks.
 */
export function ticketMark({
  x = 0,
  y = 0,
  size = 100,
  state = "active",
  paper = PAPER,
  ink = INK,
  red = RED,
  body = null,
  print = null,
  strokeScale = 1,
} = {}) {
  const s = String(state).toUpperCase();
  const stateKey = s === "REVOKED" ? "revoked" : s === "EXPIRED" ? "expired" : "active";
  /**
   * Poster marks sit on paper, so they use the **paper** tones: the dark red and a mid grey read there, while the light on-body
   * tones would vanish (#487). One palette per surface, chosen by what the ink sits on rather than by state alone.
   */
  const printColour =
    print ?? (s === "REVOKED" ? red : s === "EXPIRED" ? MARK_COLOURS.printOnPaper.expired : ink);
  return ticketGroup({
    x,
    y,
    width: Number(size),
    body: body ?? paper,
    print: printColour,
    state: stateKey,
    strokeScale,
  });
}

/** The mark alone, for `icon.png` (29×29 in notifications): the vault tile, no type. */
export function passIconSvg({ width, height }) {
  const s = Math.min(Number(width), Number(height));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
  ${tileSvg({ size: s, body: V_BODY, print: V_MARK, label: "VouchGuard" })}
</svg>`;
}

/**
 * The iOS Face ID sheet, as a frame in the storyboard (#438).
 *
 * This is deliberately **not** our design: it is a system sheet, and the only thing we choose is *when* it appears.
 * The frame exists so a reader sees one biometric prompt and no form, which is the whole claim of the walkthrough.
 * A caption must say it is the system sheet; a mock that implied we drew it would be a claim about iOS.
 */
export function faceIdSheetSvg({ width = 750, prompt = "Approve “this job”?" } = {}) {
  const w = Number(width);
  const h = Math.round(w * 0.62);
  const pad = Math.round(w * 0.08);
  const sheetH = Math.round(h * 0.66);
  const y = h - sheetH;
  const f = (n) => Math.round((n * w) / 100 * 100) / 100;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="#0B0F19" opacity="0.55"/>
  <rect x="0" y="${y}" width="${w}" height="${sheetH}" rx="${f(3)}" fill="#F2F2F7"/>
  <rect x="${w / 2 - f(3)}" y="${y + f(1.4)}" width="${f(6)}" height="${f(0.8)}" rx="${f(0.4)}" fill="#C7C7CC"/>
  <text x="${w / 2}" y="${y + f(11)}" text-anchor="middle" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif"
        font-size="${f(4.6)}" font-weight="600" fill="#101322">Face ID</text>
  <text x="${w / 2}" y="${y + f(18)}" text-anchor="middle" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif"
        font-size="${f(3.6)}" font-weight="400" fill="#3C3C43">${esc(prompt)}</text>
  <circle cx="${w / 2}" cy="${y + f(19)}" r="${f(5.4)}" fill="none" stroke="#1A1F71" stroke-width="${f(0.6)}"/>
  <path d="M ${w / 2 - f(2.2)} ${y + f(19)} l ${f(1.8)} ${f(1.8)} l ${f(3.2)} ${-f(3.6)}" fill="none" stroke="#1A1F71"
        stroke-width="${f(0.7)}" stroke-linecap="round" stroke-linejoin="round"/>
  <rect x="${pad}" y="${y + sheetH - f(15)}" width="${w - pad * 2}" height="${f(0.2)}" fill="#D1D1D6"/>
  <text x="${pad}" y="${y + sheetH - f(7)}" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif"
        font-size="${f(3.4)}" font-weight="400" fill="#0A84FF">Cancel</text>
  <text x="${w - pad}" y="${y + sheetH - f(7)}" text-anchor="end" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif"
        font-size="${f(3.4)}" font-weight="600" fill="#0A84FF">OK</text>
</svg>`;
}

/**
 * The mandate page in a browser frame (#438): one mandate, the fields, and the one button that ends it.
 *
 * It shows the *page* rather than the pass because that is the correction the storyboard exists to make: the pass
 * cannot change anything. Every field here is data in — the page renders state, it does not decide.
 */
export function mandatePageSvg({ width = 750, state = "ACTIVE", limit = "$2.00", window = "$20.00 per 24h", expiry = "31 Jan 2027", principal = "Northwind Ltd", payees = ["api.onesource.io", "tanod.dev"], refusals = 2, serial = "vch-7F3" } = {}) {
  const w = Number(width);
  const h = Math.round(w * 1.22);
  const f = (n) => Math.round((n * w) / 100 * 100) / 100;
  const pad = f(7);
  const revoked = state === "REVOKED";
  const row = (y, label, value, extra = "") => `
    <text x="${pad}" y="${y}" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif" font-size="${f(2.8)}"
          font-weight="600" letter-spacing="0.12em" fill="${MUTED}">${esc(label)}</text>
    <text x="${pad}" y="${y + f(4.6)}" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif" font-size="${f(3.8)}"
          font-weight="600" fill="${INK}">${esc(value)}</text>${extra}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="#EDEBE6"/>
  <rect x="0" y="0" width="${w}" height="${f(7)}" rx="${f(1.6)}" fill="#DAD7CF"/>
  <circle cx="${f(4)}" cy="${f(3.5)}" r="${f(0.9)}" fill="#C4C0B6"/>
  <circle cx="${f(7)}" cy="${f(3.5)}" r="${f(0.9)}" fill="#C4C0B6"/>
  <circle cx="${f(10)}" cy="${f(3.5)}" r="${f(0.9)}" fill="#C4C0B6"/>
  <text x="${w / 2}" y="${f(4.4)}" text-anchor="middle" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif"
        font-size="${f(2.6)}" fill="#6B6862">paystage.xyz/m/${esc(String(serial).replace(/^vch-/, ""))}</text>
  <rect x="${f(6)}" y="${f(11)}" width="${w - f(12)}" height="${h - f(18)}" rx="${f(2)}" fill="${PAPER}"/>

  <text x="${pad + f(3)}" y="${f(19)}" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif"
        font-size="${f(4.4)}" font-weight="700" fill="${INK}">This mandate</text>
  <text x="${pad + f(3)}" y="${f(23.6)}" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif"
        font-size="${f(2.9)}" fill="${MUTED}">${esc(serial)} · ${esc(principal)} · <tspan fill="${revoked ? RED : INK}" font-weight="600">${esc(state)}</tspan></text>

  ${row(f(33), "LIMIT PER PURCHASE", limit, `<rect x="${w - pad - f(26)}" y="${f(28.6)}" width="${f(23)}" height="${f(6.4)}" rx="${f(1.4)}" fill="none" stroke="#C9C4B8"/>
     <text x="${w - pad - f(24)}" y="${f(33)}" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif" font-size="${f(3)}" fill="${MUTED}">change…</text>`)}
  ${row(f(43), "WINDOW CEILING", window)}
  ${row(f(52), "EXPIRES", expiry)}
  <text x="${pad}" y="${f(62)}" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif" font-size="${f(2.8)}"
        font-weight="600" letter-spacing="0.12em" fill="${MUTED}">APPROVED PAYEES</text>
  ${payees.map((p, i) => `
    <text x="${pad}" y="${f(67 + i * 5)}" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif"
          font-size="${f(3.4)}" fill="${INK}">${esc(p)}</text>
    <text x="${w - pad}" y="${f(67 + i * 5)}" text-anchor="end" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif"
          font-size="${f(3)}" fill="${MUTED}">remove</text>`).join("")}
  ${row(f(84), "REFUSALS THIS PERIOD", String(refusals))}
  <rect x="${pad}" y="${h - f(20)}" width="${w - pad * 2}" height="${f(7)}" rx="${f(1.6)}" fill="none" stroke="${RED}" stroke-width="${f(0.35)}"/>
  <text x="${w / 2}" y="${h - f(15.4)}" text-anchor="middle" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif"
        font-size="${f(3.2)}" font-weight="600" fill="${RED}">End this mandate</text>
</svg>`;
}

/**
 * Frame 8 (#438 follow-on): **four teammates, four passes, one principal.**
 *
 * The single face argues what a pass *is*; this argues what a household of them looks like — a different tint per
 * teammate, a different cap per job, the same ticket and the same "you tap Manage" line. Drawn from the same tokens as
 * the face so a reader cannot tell the two apart except by count.
 */
export function stackedTeammatesSvg({ width = 750, teammates } = {}) {
  const list = teammates ?? [
    { name: "Grok Bot", platform: "Grok", category: "research", limit: "$2.00", window: "$20.00 per 24h" },
    { name: "Claude Ops", platform: "Claude", category: "ops", limit: "$0.50", window: "$5.00 per 24h" },
    { name: "Code Agent", platform: "Cursor", category: "build", limit: "$1.00", window: "$10.00 per 24h" },
    { name: "Data Runner", platform: "Qwen", category: "data", limit: "$0.25", window: "$2.00 per 24h" },
  ];
  const w = Number(width);
  const cardH = Math.round(w * 0.30);
  const step = Math.round(cardH * 0.72);
  const footer = Math.round(w * 0.075);
  const h = step * (list.length - 1) + cardH + footer;
  const f = (n) => Math.round(((n * w) / 100) * 100) / 100;
  const pad = f(6);
  const cardW = w - pad * 2;
  /** Back to front, so the first teammate sits on top of the pile the way a hand of cards is held. */
  const cards = [...list]
    .reverse()
    .map((t, revIndex) => {
      const i = list.length - 1 - revIndex;
      const y = i * step + f(2);
      const tint = POSTER_TINTS[i % POSTER_TINTS.length];
      return `<g>
      <rect x="${pad}" y="${y}" width="${cardW}" height="${cardH}" rx="${f(3)}" fill="${tint}"/>
      <rect x="${pad}" y="${y}" width="${cardW}" height="${f(0.9)}" rx="${f(0.4)}" fill="${GOLD}"/>
      ${ticketMark({ x: pad + f(4.5), y: y + cardH - f(11.5) + f(7.5) * 0.19, size: f(7.5), state: "ACTIVE" })}
      ${labelAt(pad + f(14), y + cardH - f(6.6), t.name, f(5.2), "#FFFFFF", 600, "-0.01em")}
      ${labelAt(pad + f(14), y + cardH - f(2.6), `via ${t.platform} · ${t.category}`, f(2.6), "rgba(255,255,255,0.72)", 500, "0.03em")}
      ${labelAt(w - pad - f(4.5), y + cardH - f(6.6), t.limit, f(5.0), "#FFFFFF", 700, "-0.01em", "end")}
      ${labelAt(w - pad - f(4.5), y + cardH - f(2.6), t.window, f(2.6), "rgba(255,255,255,0.72)", 500, "0.02em", "end")}
    </g>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="${PAPER}"/>
  ${cards}
  ${labelAt(pad, h - f(2.4), "one principal · four teammates · each cap set by hand, each revocable on its own", f(2.4), MUTED, 500, "0.01em")}
</svg>`;
}

/** A tiny label helper for the composed frames; the face builds its own inside `passFaceSvg`. */
function labelAt(x, y, text, size, colour = MUTED, weight = 600, spacing = "0.02em", anchor = "start") {
  return `<text x="${x}" y="${y}" font-family="Noto Sans, -apple-system, Helvetica Neue, Arial, sans-serif" font-size="${size}"
    font-weight="${weight}" letter-spacing="${spacing}" text-anchor="${anchor}" fill="${colour}">${esc(text)}</text>`;
}

/**
 * Frame 9: **the setup screen — four presets, one tap.**
 *
 * The complaint every onboarding screen earns is "a blank form is homework". So the presets are jobs, not limits: the
 * human picks the job and the numbers arrive filled in, which is the only way a person sets a cap willingly.
 */
export function setupScreenSvg({ width = 750, presets } = {}) {
  const list = presets ?? [
    { title: "Research", line: "up to $2.00 each · $20 a day", tag: "reading · APIs" },
    { title: "Errands", line: "up to $0.50 each · $5 a day", tag: "small buys" },
    { title: "Build", line: "up to $1.00 each · $10 a day", tag: "CI · packages" },
    { title: "Custom…", line: "set the numbers yourself", tag: "blank form" },
  ];
  const w = Number(width);
  const rowH = Math.round(w * 0.14);
  const h = Math.round(rowH * list.length + w * 0.26);
  const f = (n) => Math.round(((n * w) / 100) * 100) / 100;
  const pad = f(7);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="${PAPER}"/>
  ${labelAt(pad, f(9), "Give a teammate a job", f(5.6), INK, 700, "-0.01em")}
  ${labelAt(pad, f(14), "Pick the job. The numbers arrive filled in; change any of them.", f(2.7), MUTED, 500, "0.01em")}
  ${list
    .map((p, i) => {
      const y = f(20) + i * rowH;
      const tint = tintFor(p.title);
      return `<g>
        <rect x="${pad}" y="${y}" width="${w - pad * 2}" height="${rowH - f(2.5)}" rx="${f(2.4)}" fill="${i === list.length - 1 ? "none" : PAPER}" stroke="${i === list.length - 1 ? "#CFC9BC" : "none"}" stroke-width="${f(0.3)}" stroke-dasharray="${i === list.length - 1 ? `${f(1.4)} ${f(1.1)}` : "0"}"/>
        <rect x="${pad + f(3)}" y="${y + f(3)}" width="${f(7)}" height="${f(7)}" rx="${f(1.6)}" fill="${tint}"/>
        ${labelAt(pad + f(13), y + f(6.4), p.title, f(4.4), INK, 600, "-0.01em")}
        ${labelAt(pad + f(13), y + f(10.8), p.line, f(3.0), MUTED, 500, "0.01em")}
        ${labelAt(w - pad - f(3), y + f(6.4), p.tag, f(2.6), MUTED, 500, "0.01em", "end")}
      </g>`;
    })
    .join("")}
  ${labelAt(pad, h - f(3), "the human picks a job once; the agent drafts every later change", f(2.9), MUTED, 500, "0.01em")}
</svg>`;
}

/**
 * `@paystage/ask/browser` — the reference approval card as a standalone web component.
 *
 * This file compiles to a single ESM script with **no runtime imports**, so any teammate with a
 * script tag can render it:
 *
 *   <script type="module" src="/path/to/browser.js"></script>
 *   <paystage-ask ask='{"seller":...}' endpoint="/api/mandate"></paystage-ask>
 *
 * It asks for a permission and resolves `approve | deny | approve-for-period` (also exposed as
 * `.approve()`, `.deny()` and `.approveForPeriod()`). It never takes a payment, never holds a
 * balance, never renders an input for a card number/CVV/account number, and never tracks the page.
 * The only network calls it makes are the configured decision/mandate endpoint and — when the ask
 * carries a `sellerRowUrl` instead of inline trust — that public board row URL.
 */
import type {
  Ask,
  AskDecision,
  AskResolution,
  AskTrust,
  DenyListState,
  IssuerKind,
  Period,
  SellerBoardRow,
} from "./types.js";

export const ASK_CARD_TAG = "paystage-ask";

const PERIOD_SECONDS: Record<Period, number> = { day: 86_400, week: 604_800, month: 2_592_000 };
const DECIMAL_RE = /^\d+(?:\.\d+)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHref(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const text = value.trim();
  if (/^https?:\/\//i.test(text) || text.startsWith("/")) return text;
  return null;
}

function shortAddress(address: string): string {
  return address.length > 18 ? `${address.slice(0, 8)}…${address.slice(-6)}` : address;
}

function periodLabel(period: Period): string {
  return period === "day" ? "1 day" : period === "week" ? "1 week" : "1 month";
}

function parsePeriod(value: unknown): Period {
  if (value === "day" || value === "week" || value === "month") return value;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (lower === "day" || lower === "daily" || lower === "24h") return "day";
    if (lower === "week" || lower === "weekly" || lower === "7d") return "week";
    if (lower === "month" || lower === "monthly" || lower === "30d") return "month";
  }
  throw new Error(`period must be one of day, week or month (got ${JSON.stringify(value)})`);
}

function parseAmount(value: unknown, field: string): string {
  const amount = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!DECIMAL_RE.test(amount)) throw new Error(`${field} must be a decimal string, e.g. "0.02"`);
  if (!(Number(amount) > 0)) throw new Error(`${field} must be greater than zero`);
  return amount;
}

function parseTimestamp(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${field} must be an ISO 8601 timestamp`);
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error(`${field} is not a parseable timestamp`);
  return new Date(ms).toISOString();
}

/**
 * The one date: `as_of`, the date the facts are true for. Mirrors `as-of.ts` (this file must stay a
 * single script with no runtime imports); `presentedAt` is the legacy alias, and a fetch or
 * generation time is never read as a date.
 */
function isRealUtcDate(text: string): boolean {
  const ms = Date.parse(`${text}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === text;
}

/**
 * Accepted input: `YYYY-MM-DD` or an ISO-8601 datetime with a zone. The published value is always
 * the UTC date `YYYY-MM-DD`; a datetime is truncated to its UTC date (#2022, R855). Non-dates
 * such as `rolling_probes` or `2024` are refused.
 */
function parseAsOfField(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error("as_of must be an ISO 8601 date or timestamp");
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    if (!isRealUtcDate(text)) throw new Error(`as_of is not a real calendar date: ${JSON.stringify(text)}`);
    return text;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(text)) {
    throw new Error(`as_of must be an ISO 8601 date or timestamp: ${JSON.stringify(text)}`);
  }
  if (!isRealUtcDate(text.slice(0, 10))) throw new Error(`as_of is not a real calendar date: ${JSON.stringify(text)}`);
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) throw new Error(`as_of is not a parseable date: ${JSON.stringify(text)}`);
  return new Date(ms).toISOString().slice(0, 10);
}

function requireHttpUrl(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${field} is required`);
  const text = value.trim();
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("not http(s)");
  } catch {
    throw new Error(`${field} must be an http(s) URL`);
  }
  return text;
}

function optionalEndpoint(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new Error(`${field} must be a string`);
  const text = value.trim();
  if (/^https?:\/\//i.test(text) || text.startsWith("/")) return text;
  throw new Error(`${field} must be an http(s) URL or an absolute path`);
}

function denyListState(value: unknown): DenyListState {
  return value === "clear" || value === "listed" || value === "unknown" ? value : "unknown";
}

/** Browser-side copy of `parseAsk`, kept import-free on purpose; tests compare the two on fixtures. */
export function normalizeBrowserAsk(input: unknown, options: { now?: Date } = {}): Ask {
  if (!isRecord(input)) throw new Error("an ask must be a JSON object");
  const now = options.now ?? new Date();
  const asOfSource = input.as_of ?? input.presentedAt;
  const asOf =
    asOfSource === undefined || asOfSource === null
      ? now.toISOString().slice(0, 10)
      : parseAsOfField(asOfSource);

  const rawSeller = input.seller;
  let seller: Ask["seller"];
  if (typeof rawSeller === "string" && rawSeller.trim() !== "") {
    const host = rawSeller.trim().toLowerCase();
    seller = { host, payee: null, name: host };
  } else if (isRecord(rawSeller) && typeof rawSeller.host === "string" && rawSeller.host.trim() !== "") {
    const host = rawSeller.host.trim().toLowerCase();
    const payee = typeof rawSeller.payee === "string" && rawSeller.payee.trim() !== "" ? rawSeller.payee.trim().toLowerCase() : null;
    const name = typeof rawSeller.name === "string" && rawSeller.name.trim() !== "" ? rawSeller.name.trim() : host;
    seller = { host, payee, name };
  } else {
    throw new Error("seller must be an object with a host (or a host string)");
  }

  let resource: Ask["resource"];
  if (typeof input.resource === "string") {
    resource = { method: "GET", url: requireHttpUrl(input.resource, "resource") };
  } else if (isRecord(input.resource)) {
    resource = {
      method: typeof input.resource.method === "string" && input.resource.method.trim() !== "" ? input.resource.method.trim().toUpperCase() : "GET",
      url: requireHttpUrl(input.resource.url, "resource.url"),
    };
  } else {
    throw new Error("resource must be an object with a url (or a URL string)");
  }

  let priceAmount: string;
  let priceCurrency: string | undefined;
  let priceNetwork: string | undefined;
  if (isRecord(input.price)) {
    priceAmount = parseAmount(input.price.amount, "price.amount");
    if (typeof input.price.currency === "string" && input.price.currency.trim() !== "") priceCurrency = input.price.currency.trim();
    if (typeof input.price.network === "string" && input.price.network.trim() !== "") priceNetwork = input.price.network.trim();
  } else if (typeof input.price === "string" || typeof input.price === "number") {
    priceAmount = parseAmount(input.price, "price");
  } else {
    throw new Error("price must be an amount or an object");
  }
  const currency = priceCurrency ?? (typeof input.currency === "string" ? input.currency.trim() : "");
  if (currency === "") throw new Error("currency must be supplied on price.currency or the top-level currency field");

  const rawGrant = isRecord(input.grant) ? input.grant : {};
  const cap = parseAmount(rawGrant.cap !== undefined ? rawGrant.cap : input.cap, "grant.cap");
  const period = parsePeriod(rawGrant.period !== undefined ? rawGrant.period : input.period);
  const expiresSource = rawGrant.expiresAt !== undefined ? rawGrant.expiresAt : input.expiresAt;
  const expiresAt =
    expiresSource === undefined || expiresSource === null || expiresSource === ""
      ? new Date(Date.parse(asOf) + PERIOD_SECONDS[period] * 1000).toISOString()
      : parseTimestamp(expiresSource, "grant.expiresAt");

  let issuer: Ask["issuer"];
  if (typeof input.issuer === "string") {
    const kind = input.issuer.trim().toLowerCase();
    if (kind !== "stablecoin" && kind !== "card") throw new Error('issuer.kind must be "stablecoin" or "card"');
    issuer = { kind: kind as IssuerKind, mandateEndpoint: null, credentialFlowUrl: null, label: null };
  } else if (isRecord(input.issuer)) {
    const kindRaw = typeof input.issuer.kind === "string" ? input.issuer.kind.trim().toLowerCase() : "";
    if (kindRaw !== "stablecoin" && kindRaw !== "card") throw new Error('issuer.kind must be "stablecoin" or "card"');
    issuer = {
      kind: kindRaw as IssuerKind,
      mandateEndpoint: optionalEndpoint(input.issuer.mandateEndpoint, "issuer.mandateEndpoint"),
      credentialFlowUrl: optionalEndpoint(input.issuer.credentialFlowUrl, "issuer.credentialFlowUrl"),
      label: typeof input.issuer.label === "string" && input.issuer.label.trim() !== "" ? input.issuer.label.trim() : null,
    };
  } else {
    throw new Error("issuer is required: an object with kind (stablecoin | card) or one of those strings");
  }

  let askId =
    input.askId === undefined || input.askId === null
      ? `ask_${Math.random().toString(36).slice(2, 10)}`
      : typeof input.askId === "string" && input.askId.trim() !== ""
        ? input.askId.trim()
        : (() => { throw new Error("askId must be a non-empty string when supplied"); })();

  let trust: AskTrust | null = null;
  if (input.trust !== undefined && input.trust !== null) {
    if (!isRecord(input.trust)) throw new Error("trust must be an object");
    trust = {
      verifiedPayee: input.trust.verifiedPayee === true ? true : input.trust.verifiedPayee === false ? false : null,
      denyList: denyListState(input.trust.denyList),
    };
    if (typeof input.trust.boardRow === "string" && input.trust.boardRow.trim() !== "") trust.boardRow = input.trust.boardRow.trim();
    if (typeof input.trust.checkedOn === "string" && input.trust.checkedOn.trim() !== "") trust.checkedOn = input.trust.checkedOn.trim();
    if (typeof input.trust.source === "string" && input.trust.source.trim() !== "") trust.source = input.trust.source.trim();
  }

  const sellerRowUrl =
    input.sellerRowUrl === undefined || input.sellerRowUrl === null || input.sellerRowUrl === ""
      ? null
      : typeof input.sellerRowUrl === "string"
        ? input.sellerRowUrl.trim()
        : (() => { throw new Error("sellerRowUrl must be a string"); })();
  if (askId === "") throw new Error("askId must be a non-empty string when supplied");

  return {
    askId,
    seller,
    resource,
    price: { amount: priceAmount, currency, network: priceNetwork ?? null },
    currency,
    grant: { cap, period, expiresAt },
    cap,
    period,
    expiresAt,
    issuer,
    decisionEndpoint: optionalEndpoint(input.decisionEndpoint, "decisionEndpoint"),
    sellerRowUrl,
    trust,
    as_of: asOf,
  };
}

function parseSellerRowBrowser(raw: unknown): SellerBoardRow {
  if (!isRecord(raw)) throw new Error("a seller board row must be a JSON object");
  const verifiedPayee = raw.verifiedPayee === true ? true : raw.verifiedPayee === false ? false : null;
  const row: SellerBoardRow = { verifiedPayee, denyList: denyListState(raw.denyList) };
  if (typeof raw.host === "string" && raw.host.trim() !== "") row.host = raw.host.trim().toLowerCase();
  if (typeof raw.payee === "string" && raw.payee.trim() !== "") row.payee = raw.payee.trim().toLowerCase();
  else if (raw.payee === null) row.payee = null;
  if (typeof raw.boardRowUrl === "string" && raw.boardRowUrl.trim() !== "") row.boardRowUrl = raw.boardRowUrl.trim();
  if (typeof raw.rank === "number" && Number.isFinite(raw.rank)) row.rank = raw.rank;
  if (typeof raw.settlements24h === "number" && Number.isFinite(raw.settlements24h)) row.settlements24h = raw.settlements24h;
  if (typeof raw.usd24h === "number" && Number.isFinite(raw.usd24h)) row.usd24h = raw.usd24h;
  if (typeof raw.checkedOn === "string" && raw.checkedOn.trim() !== "") row.checkedOn = raw.checkedOn.trim();
  if (typeof raw.source === "string" && raw.source.trim() !== "") row.source = raw.source.trim();
  return row;
}

function matchRow(row: SellerBoardRow, ask: Ask): { match: boolean; reason?: string } {
  if (row.host && row.host.toLowerCase() !== ask.seller.host.toLowerCase()) {
    return { match: false, reason: `board row is for ${row.host}, not ${ask.seller.host}` };
  }
  if (ask.seller.payee && row.payee && row.payee.toLowerCase() !== ask.seller.payee.toLowerCase()) {
    return { match: false, reason: `board row is for payee ${row.payee}, not ${ask.seller.payee}` };
  }
  if (!row.host && !row.payee) return { match: false, reason: "board row names neither a host nor a payee" };
  if (ask.seller.payee && row.payee === null) {
    return { match: false, reason: "board row records no payee, so it cannot confirm this ask's payee" };
  }
  return { match: true };
}

function verifiedPill(trust: AskTrust | null): string {
  if (trust === null || trust.verifiedPayee === null) {
    return `<span class="pill unknown">Verified payee: not recorded</span>`;
  }
  return trust.verifiedPayee
    ? `<span class="pill ok">Verified payee</span>`
    : `<span class="pill warn">Not on the verified-payee list</span>`;
}

function denyPill(trust: AskTrust | null): string {
  if (trust === null || trust.denyList === "unknown") {
    return `<span class="pill unknown">Deny list: unknown</span>`;
  }
  return trust.denyList === "listed"
    ? `<span class="pill bad">On the shipped deny list</span>`
    : `<span class="pill ok">Not on the shipped deny list</span>`;
}

export interface CardRenderState {
  row?: SellerBoardRow | null;
  rowStatus?: "inline" | "loading" | "loaded" | "unavailable" | "idle";
  rowReason?: string | null;
  notice?: { text: string; tone?: "info" | "error" } | null;
  busy?: boolean;
}

/** The inner markup of the card. Pure and exported so tests can assert it without a DOM. */
export function renderAskInnerHtml(ask: Ask, state: CardRenderState = {}): string {
  const rowStatus = state.rowStatus ?? (ask.trust ? "inline" : "idle");
  let trust: AskTrust | null = ask.trust;
  if (state.row) {
    const matched = state.row.host || state.row.payee ? matchRow(state.row, ask) : { match: false, reason: "board row is empty" };
    if (matched.match) {
      trust = {
        verifiedPayee: state.row.verifiedPayee,
        denyList: state.row.denyList,
        ...(ask.sellerRowUrl ?? state.row.boardRowUrl ? { boardRow: ask.sellerRowUrl ?? state.row.boardRowUrl } : {}),
        ...(state.row.checkedOn ? { checkedOn: state.row.checkedOn } : {}),
        ...(state.row.source ? { source: state.row.source } : {}),
      };
    } else {
      trust = null;
      if (rowStatus !== "unavailable") {
        state = { ...state, rowStatus: "unavailable", rowReason: matched.reason ?? "board row does not match this seller" };
      }
    }
  }

  const boardUrl = safeHref(trust?.boardRow ?? ask.sellerRowUrl ?? state.row?.boardRowUrl ?? null);
  const boardLink = boardUrl
    ? `<a href="${escapeHtml(boardUrl)}" target="_blank" rel="noopener noreferrer">Open board row →</a>`
    : "";

  let boardBody: string;
  if (state.rowStatus === "loading") {
    boardBody = `<p class="board-note">Reading the seller's board row…</p>`;
  } else if (state.rowStatus === "unavailable") {
    boardBody = `<p class="board-note board-error">Board row could not be read: ${escapeHtml(state.rowReason ?? "unavailable")}. No trust facts are shown.</p>`;
  } else {
    const meta = trust?.checkedOn || trust?.source
      ? `<p class="board-note">${escapeHtml([trust?.source, trust?.checkedOn ? `checked ${trust.checkedOn}` : null].filter(Boolean).join(" · "))}</p>`
      : "";
    boardBody = `<div class="pills">${verifiedPill(trust)}${denyPill(trust)}</div>${meta}`;
  }

  const issuerLabel = ask.issuer.label ?? (ask.issuer.kind === "card" ? "Card credential" : "Stablecoin");
  const cardNote =
    ask.issuer.kind === "card"
      ? `<p class="board-note">Card-network credential request — the issuer handles the card credential. This card never collects, stores or transmits a card number, CVV or account number.</p>`
      : `<p class="board-note">Stablecoin request — approval issues a scoped mandate; this card never takes a payment or holds a balance.</p>`;
  const periodButton = `Approve for ${periodLabel(ask.grant.period)}`;
  const disabled = state.busy ? " disabled" : "";
  const notice = state.notice
    ? `<p class="notice${state.notice.tone === "error" ? " error" : ""}" role="status" aria-live="polite">${escapeHtml(state.notice.text)}</p>`
    : `<p class="notice" role="status" aria-live="polite" hidden></p>`;

  return `
    <article class="card" role="group" aria-label="Permission request from ${escapeHtml(ask.seller.name)}">
      <header class="head">
        <span class="eyebrow">Permission request</span>
        <span class="badge${ask.issuer.kind === "card" ? " badge-card" : ""}">${escapeHtml(issuerLabel)}</span>
      </header>
      <h2>${escapeHtml(ask.seller.name)} is asking for permission</h2>
      <p class="sub">${escapeHtml(ask.seller.host)}</p>

      <div class="price-box">
        <div class="price-cell">
          <div class="label">This purchase</div>
          <div class="value">${escapeHtml(ask.price.amount)} ${escapeHtml(ask.currency)}</div>
          ${ask.price.network ? `<div class="small">${escapeHtml(ask.price.network)}</div>` : ""}
        </div>
        <div class="price-cell">
          <div class="label">Period cap</div>
          <div class="value">Up to ${escapeHtml(ask.grant.cap)} ${escapeHtml(ask.currency)}</div>
          <div class="small">per ${escapeHtml(periodLabel(ask.grant.period))} · ends ${escapeHtml(ask.grant.expiresAt.slice(0, 10))}</div>
        </div>
      </div>

      <div class="rows">
        ${ask.seller.payee ? `<div class="row"><span class="key">Payee</span><span class="val payee" title="${escapeHtml(ask.seller.payee)}" aria-label="${escapeHtml(ask.seller.payee)}">${escapeHtml(shortAddress(ask.seller.payee))}</span></div>` : ""}
        <div class="row"><span class="key">Resource</span><span class="val"><code class="url"><span class="method">${escapeHtml(ask.resource.method)}</span> ${escapeHtml(ask.resource.url)}</code></span></div>
        <div class="row"><span class="key">Expires</span><span class="val">${escapeHtml(ask.grant.expiresAt)}</span></div>
      </div>

      <section class="board" aria-label="Seller board row">
        <div class="board-title"><span>Seller's board row</span></div>
        ${boardBody}
        ${boardLink ? `<p class="board-note board-link">${boardLink}</p>` : ""}
        ${cardNote}
      </section>

      <div class="actions">
        <button type="button" class="deny" data-action="deny"${disabled}>Deny</button>
        <button type="button" data-action="approve"${disabled}>Approve once</button>
        <button type="button" class="period" data-action="approve-for-period"${disabled}>${escapeHtml(periodButton)}</button>
      </div>
      ${notice}
      <p class="foot">This card asks for permission only. It never takes a payment, holds a balance, or handles card details, and it makes no request except to the configured endpoint and the board row URL.</p>
    </article>
  `;
}

const CARD_CSS = `
:host { display:block; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color:#14181f; color-scheme:light; container-type:inline-size; }
*, *::before, *::after { box-sizing:border-box; }
.card { width:100%; max-width:520px; margin:0 auto; background:#fffdf8; border:1px solid #d9d2c4; border-radius:16px; padding:20px; box-shadow:0 10px 30px rgba(24,20,12,.07); overflow-wrap:anywhere; }
.head { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
.eyebrow { font-size:11px; font-weight:800; letter-spacing:.09em; text-transform:uppercase; color:#6b6255; }
.badge { font-size:11px; font-weight:800; letter-spacing:.04em; text-transform:uppercase; padding:4px 8px; border-radius:999px; background:#e3f1ef; color:#0b4b52; border:1px solid #9cc4c1; }
.badge.badge-card { background:#f0e6fa; color:#3b1557; border-color:#c2a2de; }
h2 { margin:10px 0 2px; font-size:20px; line-height:1.25; letter-spacing:-.01em; }
.sub { margin:0 0 12px; font-size:12.5px; line-height:1.4; color:#4a4439; }
.price-box { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin:12px 0; }
.price-cell { min-width:0; display:flex; flex-direction:column; background:#f5f1e8; border:1px solid #e1dacd; border-radius:10px; padding:12px; }
.label { font-size:10.5px; font-weight:800; letter-spacing:.07em; text-transform:uppercase; color:#6b6255; }
.value { margin-top:2px; font-size:17px; font-weight:750; line-height:1.25; }
.small { margin-top:6px; font-size:12px; line-height:1.35; color:#4a4439; }
.rows { display:grid; gap:8px; margin:12px 0; }
.row { display:grid; grid-template-columns:78px minmax(0,1fr); gap:8px; font-size:12.5px; line-height:1.4; }
.key { color:#554e43; font-weight:600; }
.val { min-width:0; overflow-wrap:anywhere; }
.payee { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:11.5px; white-space:nowrap; }
.method { font-weight:800; }
code.url { display:block; max-width:100%; padding:0; background:none; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:11px; line-height:1.45; white-space:pre-wrap; word-break:break-all; overflow-wrap:anywhere; }
.board { margin:12px 0 0; padding:12px 14px 14px; border:1px solid #d9d2c4; border-radius:10px; background:#fbf8f1; }
.board-title { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; font-size:11px; font-weight:800; letter-spacing:.07em; text-transform:uppercase; color:#6b6255; }
.board-title a { font-size:11px; font-weight:700; letter-spacing:0; text-transform:none; color:#0b5c66; text-decoration:none; }
.board-link { margin-top:8px; }
.board-title a:hover, .board-note a:hover { text-decoration:underline; }
.pills { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; }
.pill { display:inline-block; font-size:11.5px; font-weight:750; line-height:1.3; padding:3px 8px; border-radius:999px; border:1px solid transparent; }
.pill.ok { background:#eaf7ee; color:#08441e; border-color:#85c99a; }
.pill.warn { background:#fff4dd; color:#5f3a00; border-color:#e4c178; }
.pill.bad { background:#fde9e6; color:#7a140b; border-color:#e3a59b; }
.pill.unknown { background:#f1efed; color:#3f3c37; border-color:#cfcac2; }
.board-note { margin:6px 0 0; padding-left:8px; font-size:11.5px; line-height:1.5; color:#51493d; }
.board-note a { color:#0b5c66; font-weight:650; text-decoration:none; }
.board-error { color:#8a1c12; }
.actions { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:8px; margin-top:14px; }
button { display:inline-flex; align-items:center; justify-content:center; text-align:center; font:inherit; font-size:12px; font-weight:750; line-height:1.2; min-height:44px; padding:10px 6px; border-radius:10px; border:1px solid #c9c1b2; background:#fff; color:#14181f; cursor:pointer; white-space:nowrap; letter-spacing:-0.01em; }
button.period { grid-column:auto; background:#14181f; border-color:#14181f; color:#fff; }
button.deny { color:#8a1c12; border-color:#e3b9b2; }
button:disabled { opacity:.55; cursor:not-allowed; }
button:focus-visible { outline:3px solid #2b7fff; outline-offset:2px; }
.notice { margin:10px 0 0; padding:8px 10px; border-radius:8px; font-size:12.5px; line-height:1.45; background:#eef4fb; color:#173a63; border:1px solid #c9dbf0; }
.notice.error { background:#fce4e1; color:#8a1c12; border-color:#eeb6ae; }
.foot { margin:10px 0 0; font-size:11px; line-height:1.5; color:#51493d; }
@container (max-width: 430px) {
  .card { padding:16px; }
  .price-box { grid-template-columns:1fr; }
  .row { grid-template-columns:1fr; gap:1px; }
  .payee { font-size:11px; }
  .row .val { font-size:11.5px; }
  code.url { font-size:10.5px; max-width:100%; }
  .actions { grid-template-columns:1fr; }
  button { padding:10px 8px; }
  button.period { grid-column:auto; }
}
@media (max-width: 440px) {
  .price-box { grid-template-columns:1fr; }
  .row { grid-template-columns:1fr; gap:1px; }
  .payee { font-size:11px; }
  .row .val { font-size:11.5px; }
  code.url { font-size:10.5px; max-width:100%; }
  .actions { grid-template-columns:1fr; }
  button { padding:10px 8px; }
  button.period { grid-column:auto; }
}
`;

function looksLikeMandate(
  value: unknown,
): value is Record<string, unknown> & { serial: string; signature: string; principal: string; agent: string; scope: Record<string, unknown> } {
  return (
    isRecord(value) &&
    typeof value.serial === "string" &&
    typeof value.signature === "string" &&
    typeof value.principal === "string" &&
    typeof value.agent === "string" &&
    isRecord(value.scope)
  );
}

const BaseElement: typeof HTMLElement =
  typeof HTMLElement !== "undefined" ? HTMLElement : (class {} as unknown as typeof HTMLElement);

export class PaystageAskElement extends BaseElement {
  static get observedAttributes(): string[] {
    return ["ask", "endpoint", "seller-row-url"];
  }

  #shadow: ShadowRoot;
  #rawAsk: unknown = null;
  #ask: Ask | null = null;
  #endpointOverride: string | null = null;
  #sellerRowOverride: SellerBoardRow | null = null;
  #row: SellerBoardRow | null = null;
  #rowStatus: CardRenderState["rowStatus"] = "idle";
  #rowReason: string | null = null;
  #notice: CardRenderState["notice"] = null;
  #busy = false;
  #loadToken = 0;
  #connected = false;

  constructor() {
    super();
    this.#shadow = this.attachShadow({ mode: "open" });
  }

  connectedCallback(): void {
    this.#connected = true;
    this.#load();
  }

  disconnectedCallback(): void {
    this.#connected = false;
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    if (name === "ask") {
      this.#rawAsk = null;
      if (this.#connected) this.#load();
    } else if (name === "endpoint") {
      this.#endpointOverride = newValue && newValue.trim() !== "" ? newValue.trim() : null;
      if (this.#connected) this.#render();
    } else if (name === "seller-row-url") {
      if (this.#ask) {
        this.#ask = { ...this.#ask, sellerRowUrl: newValue && newValue.trim() !== "" ? newValue.trim() : null };
      }
      if (this.#connected) this.#load();
    }
  }

  set ask(value: unknown) {
    this.#rawAsk = value;
    this.#load();
  }

  get ask(): Ask | null {
    return this.#ask;
  }

  set endpoint(value: string | null) {
    this.#endpointOverride = value && value.trim() !== "" ? value.trim() : null;
    this.#render();
  }

  get endpoint(): string | null {
    return this.#endpointOverride;
  }

  set sellerRow(value: SellerBoardRow | null) {
    this.#sellerRowOverride = value;
    this.#row = value;
    this.#rowStatus = value ? "loaded" : "idle";
    this.#render();
  }

  get sellerRow(): SellerBoardRow | null {
    return this.#row;
  }

  async #load(): Promise<void> {
    const token = ++this.#loadToken;
    let input: unknown = this.#rawAsk;
    if (input === null || input === undefined) {
      const attr = this.getAttribute("ask");
      if (attr) {
        try {
          input = JSON.parse(attr);
        } catch {
          this.#ask = null;
          this.#renderError("The ask attribute is not valid JSON.");
          return;
        }
      }
    }
    if (input === null || input === undefined) {
      this.#ask = null;
      this.#renderError("No ask object was supplied to <paystage-ask>.");
      return;
    }
    let ask: Ask;
    try {
      ask = normalizeBrowserAsk(input);
    } catch (error) {
      this.#ask = null;
      this.#renderError(error instanceof Error ? error.message : "The ask object is invalid.");
      return;
    }
    this.#ask = ask;
    const attrRowUrl = this.getAttribute("seller-row-url");
    if (attrRowUrl && attrRowUrl.trim() !== "" && !ask.sellerRowUrl) {
      ask = { ...ask, sellerRowUrl: attrRowUrl.trim() };
      this.#ask = ask;
    }
    this.#notice = null;
    this.#row = this.#sellerRowOverride;
    this.#rowReason = null;
    if (this.#sellerRowOverride) {
      this.#rowStatus = "loaded";
      this.#render();
      return;
    }
    if (ask.trust) {
      this.#rowStatus = "inline";
      this.#render();
      return;
    }
    if (ask.sellerRowUrl) {
      this.#rowStatus = "loading";
      this.#render();
      void this.#fetchRow(ask, token);
      return;
    }
    this.#rowStatus = "idle";
    this.#render();
  }

  async #fetchRow(ask: Ask, token: number): Promise<void> {
    const url = ask.sellerRowUrl as string;
    let absolute = url;
    try {
      absolute = new URL(url, typeof location !== "undefined" ? location.href : undefined).toString();
    } catch {
      if (token === this.#loadToken) {
        this.#rowStatus = "unavailable";
        this.#rowReason = "sellerRowUrl is not a valid URL";
        this.#render();
      }
      return;
    }
    try {
      const response = await fetch(absolute, {
        method: "GET",
        headers: { accept: "application/json" },
        credentials: "omit",
        cache: "no-store",
      });
      if (token !== this.#loadToken) return;
      if (!response.ok) {
        this.#rowStatus = "unavailable";
        this.#rowReason = `the board row answered ${response.status}`;
        this.#render();
        return;
      }
      const body = await response.json().catch(() => null);
      if (token !== this.#loadToken) return;
      if (body === null) {
        this.#rowStatus = "unavailable";
        this.#rowReason = "the board row was not readable JSON";
        this.#render();
        return;
      }
      const row = parseSellerRowBrowser(body);
      this.#row = row;
      this.#rowStatus = "loaded";
      this.#render();
    } catch (error) {
      if (token !== this.#loadToken) return;
      this.#rowStatus = "unavailable";
      this.#rowReason = error instanceof Error ? error.message : "the board row could not be reached";
      this.#render();
    }
  }

  #renderError(message: string): void {
    this.#shadow.innerHTML = `<style>${CARD_CSS}</style><article class="card" role="alert"><span class="eyebrow">Permission request</span><p class="notice error">${escapeHtml(message)}</p></article>`;
  }

  #render(): void {
    if (!this.#ask) return;
    this.#shadow.innerHTML = `<style>${CARD_CSS}</style>${renderAskInnerHtml(this.#ask, {
      row: this.#row,
      rowStatus: this.#rowStatus,
      rowReason: this.#rowReason,
      notice: this.#notice,
      busy: this.#busy,
    })}`;
    this.#shadow.querySelectorAll<HTMLButtonElement>("button[data-action]").forEach((button) => {
      button.addEventListener("click", () => {
        const action = button.dataset.action;
        if (action === "deny") void this.#decide("deny");
        else if (action === "approve") void this.#decide("approve");
        else if (action === "approve-for-period") void this.#decide("approve-for-period");
      });
    });
  }

  async #decide(decision: AskDecision): Promise<AskResolution | null> {
    if (!this.#ask || this.#busy) return null;
    const ask = this.#ask;
    this.#busy = true;
    this.#notice = null;
    this.#render();
    const endpoint = this.#endpointOverride ?? ask.decisionEndpoint ?? ask.issuer.mandateEndpoint ?? null;
    try {
      let resolution: AskResolution;
      if (decision === "approve-for-period") {
        if (Date.parse(ask.grant.expiresAt) <= Date.now()) {
          throw new Error(`the grant expired at ${ask.grant.expiresAt}`);
        }
        if (endpoint) {
          const response = await fetch(endpoint, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json" },
            credentials: "omit",
            cache: "no-store",
            body: JSON.stringify({ askId: ask.askId, decision, grant: ask.grant, ask }),
          });
          const body = await response.json().catch(() => null);
          if (!response.ok) {
            const detail = isRecord(body) && typeof body.error === "string" ? `: ${body.error}` : "";
            throw new Error(`the issuer endpoint answered ${response.status}${detail}`);
          }
          const candidate = isRecord(body) && body.mandate !== undefined ? body.mandate : body;
          if (!looksLikeMandate(candidate)) {
            throw new Error("the issuer endpoint did not return a signed mandate");
          }
          resolution = {
            decision,
            askId: ask.askId,
            grant: ask.grant,
            mandate: candidate as unknown as AskResolution["mandate"],
            endpointResponse: body,
            at: new Date().toISOString(),
          };
        } else {
          resolution = {
            decision,
            askId: ask.askId,
            grant: ask.grant,
            at: new Date().toISOString(),
          };
        }
      } else {
        if (endpoint) {
          const response = await fetch(endpoint, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json" },
            credentials: "omit",
            cache: "no-store",
            body: JSON.stringify({ askId: ask.askId, decision, ask }),
          });
          const body = await response.json().catch(() => null);
          if (!response.ok) {
            const detail = isRecord(body) && typeof body.error === "string" ? `: ${body.error}` : "";
            throw new Error(`the decision endpoint answered ${response.status}${detail}`);
          }
          resolution = {
            decision,
            askId: ask.askId,
            endpointResponse: body,
            at: new Date().toISOString(),
          };
        } else {
          resolution = { decision, askId: ask.askId, at: new Date().toISOString() };
        }
      }
      this.#busy = false;
      this.#notice = {
        text:
          decision === "approve-for-period"
            ? resolution.mandate
              ? `Approved for the period — mandate ${String((resolution.mandate as { serial?: string }).serial ?? "issued")} issued.`
              : "Approved for the period — pass the grant to your issuer to sign the mandate."
            : decision === "approve"
              ? "Approved once — this purchase may proceed."
              : "Denied — this purchase will not proceed.",
      };
      this.#render();
      this.dispatchEvent(new CustomEvent<AskResolution>("ask-decision", { detail: resolution, bubbles: true, composed: true }));
      return resolution;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#busy = false;
      this.#notice = { text: `${message} — nothing was approved.`, tone: "error" };
      this.#render();
      this.dispatchEvent(new CustomEvent("ask-error", { detail: { decision, askId: ask.askId, message }, bubbles: true, composed: true }));
      return null;
    }
  }

  approve(): Promise<AskResolution | null> {
    return this.#decide("approve");
  }

  deny(): Promise<AskResolution | null> {
    return this.#decide("deny");
  }

  approveForPeriod(): Promise<AskResolution | null> {
    return this.#decide("approve-for-period");
  }
}

export function defineAskCard(registry: CustomElementRegistry | undefined = typeof customElements !== "undefined" ? customElements : undefined): void {
  if (!registry || registry.get(ASK_CARD_TAG)) return;
  registry.define(ASK_CARD_TAG, PaystageAskElement);
}

if (typeof HTMLElement !== "undefined" && typeof customElements !== "undefined") {
  defineAskCard();
}

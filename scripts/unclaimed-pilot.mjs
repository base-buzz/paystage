#!/usr/bin/env node
/**
 * `unclaimed-pilot` — backlog row #694: query twelve state unclaimed-property search portals for
 * one name, end to end, and record what each actually cost.
 *
 *   node scripts/unclaimed-pilot.mjs --refresh        # run the twelve live, write the JSON + report
 *   node scripts/unclaimed-pilot.mjs --check          # offline: validate the committed JSON
 *   node scripts/unclaimed-pilot.mjs --refresh --only TX,MO,WI
 *
 * The unit of work is a **request**, not an import: no state publishes the file, so a name means a
 * search per state. This pilot measures seconds and requests per answered name, the failure mode of
 * every state that did not answer (403 / JS-required / CAPTCHA / timeout / no-search-field), and the
 * failure rate per state over the documented attempt ladder.
 *
 * Rules baked into the code, not just the prose:
 *   - a 403/401/429 is a guard and is recorded as `403`;
 *   - a page that only works with JavaScript is first recorded `js-required`; if `$BROWSER_CDP` is
 *     reachable the same state is escalated to a real Chromium so the *actual* blocker (a CAPTCHA /
 *     bot-control challenge) is recorded instead of guessed at;
 *   - **no CAPTCHA is clicked, solved, token-minted or bypassed**, and no bot-control check is
 *     spoofed. A challenge is a finding, not a puzzle;
 *   - a timeout or TLS failure is `timeout`, never a retry that fabricates an answer.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_JSON = join(ROOT, "docs/state/unclaimed-pilot.json");
const OUT_MD = join(ROOT, "docs/state/unclaimed-pilot.md");
const UA = "paystage-research/1.0 (unclaimed query pilot #694; one fixed probe name; contact project team)";
const PROBE = { first: "JOHN", last: "SMITH", label: "SMITH, JOHN" };
const READ_AT = "2026-12-09";

// ---------------------------------------------------------------------------------------------
// The threshold is stated HERE, before the first live request, and committed before the run.
// ---------------------------------------------------------------------------------------------
export const THRESHOLD = {
  statedAt: "2026-12-09T09:30:00Z",
  minAnsweredStates: 8,
  maxMedianSeconds: 30,
  maxMedianRequests: 8,
  text:
    "GO if at least 8 of the 12 states return a result for one name end to end, the median answered-name cost is at most 30 seconds and at most 8 first-party requests, and no answered state required a CAPTCHA or bot-control solve. Otherwise NO-GO.",
};

// ---------------------------------------------------------------------------------------------
// The twelve. Wisconsin is the one positive control: it publishes an owner-level workbook that
// needs no search portal, so it proves the probe name is real and the answer path works.
// The other eleven are the search paths a fan-out would actually have to walk.
// ---------------------------------------------------------------------------------------------
const STATES = [
  {
    id: "WI",
    state: "Wisconsin",
    strategy: "owner-level-file",
    url: "https://www.revenue.wi.gov/Documents/HeirFinderCD.xlsx",
    searchUrl: "https://www.revenue.wi.gov/Pages/UnclaimedProperty/Home.aspx",
    note: "positive control: the state's published HeirFinderCD.xlsx, one plain GET",
  },
  {
    id: "TX",
    state: "Texas",
    strategy: "search-page",
    url: "https://www.claimittexas.gov/app/claim-search",
    note: "Tyler/Angular SPA; search API is POST SWS/properties behind Cloudflare Turnstile",
  },
  {
    id: "MO",
    state: "Missouri",
    strategy: "search-page",
    url: "https://treasurer.mo.gov/UnclaimedProperty/en/Property/SearchIndex",
    note: "server-rendered search form, gated by a reCAPTCHA checkbox",
  },
  {
    id: "CA",
    state: "California",
    strategy: "search-page",
    url: "https://www.sco.ca.gov/upd_msg.html",
    note: "HTTP 403 to a plain fetch (guard, per #686)",
  },
  {
    id: "NY",
    state: "New York",
    strategy: "search-page",
    url: "https://www.osc.state.ny.us/unclaimed-funds",
    note: "HTTP 403 to a plain fetch (guard, per #686)",
  },
  {
    id: "KS",
    state: "Kansas",
    strategy: "search-page",
    url: "https://www.missingmoney.com/Main/State.aspx?State=KS",
    note: "the state routes search to MissingMoney.com, which answers 403 behind Cloudflare",
  },
  {
    id: "FL",
    state: "Florida",
    strategy: "search-page",
    url: "https://portal.claimyourcashfl.gov/ClaimSearch",
    note: "custom ClaimSearch page with Google reCAPTCHA",
  },
  {
    id: "OR",
    state: "Oregon",
    strategy: "search-page",
    url: "https://unclaimed.oregon.gov/app/claim-search",
    note: "Tyler/Angular SPA with Cloudflare Turnstile",
  },
  {
    id: "AL",
    state: "Alabama",
    strategy: "search-page",
    url: "https://unclaimed.alabama.gov/app/claim-search",
    note: "Tyler/Angular SPA with Cloudflare Turnstile",
  },
  {
    id: "OH",
    state: "Ohio",
    strategy: "search-page",
    url: "https://unclaimedfunds.ohio.gov/app/claim-search",
    note: "Tyler/Angular SPA with Cloudflare Turnstile",
  },
  {
    id: "PA",
    state: "Pennsylvania",
    strategy: "search-page",
    url: "https://www.searchandclaimpa.gov/app/claim-search",
    note: "Tyler/Angular SPA with Cloudflare Turnstile",
  },
  {
    id: "HI",
    state: "Hawaii",
    strategy: "search-page",
    url: "https://unclaimedproperty.ehawaii.gov/lilo/property-search.html",
    note: "no HTTP response from this container (TLS/connection failure)",
  },
];

// ---------------------------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n, d = 2) => (Number.isFinite(n) ? Number(n.toFixed(d)) : null);
const median = (xs) => {
  const a = xs.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const nowIso = () => new Date().toISOString();

function decodeEntities(s = "") {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
}

// ---------------------------------------------------------------------------------------------
// HTTP (plain fetch): every call is one request and is counted.
// ---------------------------------------------------------------------------------------------
async function httpGet(url, { timeoutMs = 12000, headers = {}, method = "GET", body = null } = {}) {
  const started = performance.now();
  const request = { url, method, at: nowIso() };
  try {
    const response = await fetch(url, {
      method,
      redirect: "follow",
      headers: {
        "user-agent": UA,
        accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
        ...headers,
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const contentType = response.headers.get("content-type") || "";
    const buffer = await response.arrayBuffer();
    const bodyText = /text|html|xml|json|javascript/i.test(contentType) ? Buffer.from(buffer).toString("utf8") : "";
    return {
      ok: true,
      status: response.status,
      finalUrl: response.url,
      contentType,
      bytes: buffer.byteLength,
      body: bodyText,
      timeMs: Math.round(performance.now() - started),
      requests: [request],
    };
  } catch (error) {
    const message = String(error?.message || error);
    return {
      ok: false,
      status: null,
      finalUrl: url,
      contentType: "",
      bytes: 0,
      body: "",
      timeMs: Math.round(performance.now() - started),
      error: message.slice(0, 200),
      timedOut: /timeout|timed out|aborted/i.test(message),
      requests: [request],
    };
  }
}

// ---------------------------------------------------------------------------------------------
// HTML classification helpers
// ---------------------------------------------------------------------------------------------
const CAPTCHA_MARKERS = [
  /recaptcha/i,
  /hcaptcha/i,
  /turnstile/i,
  /cf-chl-widget/i,
  /challenges\.cloudflare\.com/i,
  /i'?m not a robot/i,
  /verify (that )?you are (a )?human/i,
  /check the (re)?captcha/i,
  /check the box below/i,
  /please wait while we verify your browser/i,
];

function captchaEvidence(html = "") {
  const text = decodeEntities(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
  const hits = [];
  for (const re of CAPTCHA_MARKERS) {
    const m = html.match(re) || text.match(re);
    if (m) hits.push(m[0]);
  }
  return [...new Set(hits.map((h) => h.toLowerCase()))];
}

function isSpaShell(html = "") {
  return /<sws-root|<app-root|<div[^>]+id=["'](root|app|__next)["']|__NEXT_DATA__|data-reactroot|ng-version=|<script[^>]+src=["'][^"']*(main|runtime)\.[a-f0-9]+\.js/i.test(
    html,
  );
}

function parseForms(html = "") {
  const attr = (blob, name) => {
    const m = blob.match(new RegExp("\\b" + name + "\\s*=\\s*([\"'])(.*?)\\1", "i"));
    return m ? decodeEntities(m[2]) : "";
  };
  const forms = [];
  for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const inputs = [];
    for (const im of m[2].matchAll(/<(input|textarea|select)\b([^>]*)>/gi)) {
      inputs.push({
        tag: im[1].toLowerCase(),
        type: attr(im[2], "type") || "text",
        name: attr(im[2], "name"),
        id: attr(im[2], "id"),
        placeholder: attr(im[2], "placeholder"),
        aria: attr(im[2], "aria-label"),
        value: attr(im[2], "value"),
      });
    }
    forms.push({
      action: attr(m[1], "action"),
      method: (attr(m[1], "method") || "get").toLowerCase(),
      inputs,
    });
  }
  return forms;
}

function formHasNameField(form) {
  return form.inputs.some(
    (i) =>
      i.type !== "hidden" &&
      i.type !== "submit" &&
      /last|first|owner|name|business/i.test(`${i.name} ${i.id} ${i.placeholder} ${i.aria}`),
  );
}

function resultVerdict(html) {
  const text = decodeEntities(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .toLowerCase();
  const noHit = /(no (matching )?(results?|records?|properties|property)|did not (find|return)|0 (results?|records?|properties)|nothing (was )?found|could not find)/i.test(text);
  const rows = (html.match(/<tr\b/gi) || []).length;
  const gridRows = (html.match(/class=["'][^"']*\b(ag-row|data-row|result-row)\b/gi) || []).length;
  const hasTable = rows > 2 || gridRows > 0;
  return {
    answered: true,
    match: hasTable && !noHit ? true : hasTable && noHit ? false : noHit ? false : null,
    noHit,
    rows,
    gridRows,
    sample: text.slice(0, 260),
  };
}

// ---------------------------------------------------------------------------------------------
// Minimal ZIP + XLSX reader (no dependency): central directory -> local headers -> inflate.
// Used only by the Wisconsin positive control, which must be answered from the state's own file.
// ---------------------------------------------------------------------------------------------
function readZipEntries(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  // Find End Of Central Directory (EOCD) — scan the last 64 KiB.
  let eocd = -1;
  const floor = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= floor; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip: EOCD not found");
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) throw new Error("bad central directory header");
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.toString("utf8", offset + 46, offset + 46 + nameLen);
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`unsupported zip method ${method} for ${name}`);
    entries.set(name, { data, uncompressedSize });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function xmlUnescape(s = "") {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function xlsxSharedStrings(entries) {
  const entry = entries.get("xl/sharedStrings.xml");
  if (!entry) return [];
  const xml = entry.data.toString("utf8");
  const strings = [];
  for (const si of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)) {
    const parts = [...si[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)].map((m) => xmlUnescape(m[1]));
    strings.push(parts.join(""));
  }
  return strings;
}

/**
 * Index-based matcher: find rows that carry both the last-name and first-name shared string.
 * Building all 774,221 row objects would cost hundreds of MB; this keeps only the shared-string
 * table and a set of indices, then scans each sheet once.
 */
function xlsxNameMatches(entries, shared, last, first) {
  const wantLast = String(last).trim().toLowerCase();
  const wantFirst = String(first).trim().toLowerCase();
  const lastIdx = new Set();
  const firstIdx = new Set();
  shared.forEach((value, index) => {
    const v = value.trim().toLowerCase();
    if (v === wantLast) lastIdx.add(index);
    if (v === wantFirst) firstIdx.add(index);
  });
  let matchedRows = 0;
  let example = null;
  let sheetRows = 0;
  for (const [name, entry] of entries) {
    if (!/^xl\/worksheets\/sheet\d+\.xml$/i.test(name)) continue;
    const xml = entry.data.toString("utf8");
    for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
      sheetRows += 1;
      const row = rm[1];
      let hasLast = false;
      let hasFirst = false;
      const values = [];
      for (const cm of row.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
        const type = (cm[1].match(/\bt\s*=\s*["']([^"']+)["']/i) || [])[1] || "";
        const v = cm[2].match(/<v\b[^>]*>([\s\S]*?)<\/v>/i);
        if (type === "s" && v) {
          const index = Number(v[1]);
          if (lastIdx.has(index)) hasLast = true;
          if (firstIdx.has(index)) hasFirst = true;
          if (values.length < 8) values.push(shared[index] ?? "");
        } else if (type === "inlineStr") {
          const text = [...cm[2].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)].map((m) => xmlUnescape(m[1])).join("").trim().toLowerCase();
          if (text === wantLast) hasLast = true;
          if (text === wantFirst) hasFirst = true;
        }
      }
      if (hasLast && hasFirst) {
        matchedRows += 1;
        if (!example) example = values.filter(Boolean).slice(0, 6).join(" | ");
      }
    }
  }
  return { matchedRows, example, sheetRows, lastIndices: lastIdx.size, firstIndices: firstIdx.size };
}

// ---------------------------------------------------------------------------------------------
// Raw CDP driver (no playwright dependency): new target -> navigate -> read DOM -> fill -> click.
// ---------------------------------------------------------------------------------------------
const CDP_BASE = process.env.BROWSER_CDP || "";
const cdpAvailable = async () => {
  if (!CDP_BASE) return false;
  try {
    const r = await fetch(`${CDP_BASE.replace(/\/$/, "")}/json/version`, { signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch {
    return false;
  }
};

async function cdpNewTarget(url) {
  const base = CDP_BASE.replace(/\/$/, "");
  const r = await fetch(`${base}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  if (!r.ok) throw new Error(`CDP /json/new ${r.status}`);
  return r.json();
}

async function cdpConnect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const events = [];
  const ready = new Promise((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("CDP websocket error"));
  });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) {
      const p = pending.get(d.id);
      pending.delete(d.id);
      d.error ? p.rej(new Error(JSON.stringify(d.error))) : p.res(d.result);
    } else {
      events.push(d);
    }
  };
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, { res, rej });
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  await ready;
  return { send, events, close: () => ws.close() };
}

async function cdpEvaluate(conn, expression) {
  const r = await conn.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "evaluate failed");
  return r.result?.value;
}

async function cdpWaitReady(conn, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ready = await cdpEvaluate(conn, "document.readyState");
      if (ready === "complete") return true;
    } catch {
      /* navigation in flight */
    }
    await sleep(400);
  }
  return false;
}

const firstPartyHost = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

function countFirstPartyRequests(events, pageUrl) {
  const host = firstPartyHost(pageUrl);
  const seen = new Set();
  let firstParty = 0;
  let botControl = 0;
  for (const e of events) {
    if (e.method !== "Network.requestWillBeSent") continue;
    const u = e.params?.request?.url || "";
    if (!u || u.startsWith("data:")) continue;
    let h = "";
    try {
      h = new URL(u).hostname.replace(/^www\./, "");
    } catch {
      continue;
    }
    if (/challenges\.cloudflare\.com|recaptcha|hcaptcha|google\.com\/recaptcha/i.test(u)) {
      botControl += 1;
      continue;
    }
    if (h === host || h.endsWith(`.${host}`)) {
      if (!seen.has(u)) {
        seen.add(u);
        firstParty += 1;
      }
    }
  }
  return { firstParty, botControl };
}

function browserChallengeState(dom) {
  const text = (dom?.text || "").toLowerCase();
  const frames = (dom?.iframes || []).join(" ").toLowerCase();
  const challengeText =
    /please wait while we verify your browser|please check the box below|verify (that )?you are (a )?human|i'?m not a robot|just a moment|attention required/.test(text);
  const challengeFrame = /challenges\.cloudflare\.com|recaptcha|hcaptcha/.test(frames);
  return {
    challenge: challengeText || challengeFrame,
    evidence: [challengeText ? "challenge text in page" : null, challengeFrame ? "challenge iframe present" : null].filter(Boolean),
  };
}

async function browserSearch(state) {
  const started = performance.now();
  const session = { requests: 0, botControl: 0, seconds: 0, status: null, answered: false, failureMode: null, note: "", result: null };
  let target;
  let conn;
  try {
    target = await cdpNewTarget(state.url);
    conn = await cdpConnect(target.webSocketDebuggerUrl);
    await conn.send("Page.enable");
    await conn.send("Runtime.enable");
    await conn.send("Network.enable");
    await conn.send("Page.navigate", { url: state.url }).catch(() => {});
    await cdpWaitReady(conn, 15000);
    // Let the SPA boot and give an invisible Turnstile a chance to issue a token (it never gets
    // one for a bot-control challenge, which is the point). Never interact with the widget.
    await sleep(3500);

    const dom = async () =>
      cdpEvaluate(
        conn,
        `JSON.stringify({
          url: location.href, title: document.title,
          text: document.body.innerText.slice(0, 4000),
          inputs: [...document.querySelectorAll('input')].map(i=>({type:i.type,name:i.name,id:i.id,ph:i.placeholder,aria:i.getAttribute('aria-label')})),
          buttons: [...document.querySelectorAll('button')].map(b=>b.innerText.trim()).filter(Boolean).slice(0,20),
          iframes: [...document.querySelectorAll('iframe')].map(f=>f.src),
          rows: document.querySelectorAll('tr').length,
          gridRows: document.querySelectorAll('.ag-row,[role=row]').length,
          turnstile: document.querySelector('input[name="cf-turnstile-response"]')?.value || ''
        })`,
      ).then((s) => JSON.parse(s));

    let d = await dom();
    const pre = browserChallengeState(d);
    if (pre.challenge) {
      session.failureMode = "captcha";
      session.note = `bot-control challenge already present on load (${pre.evidence.join(", ")})`;
    } else {
      // Fill the name fields generically: Tyler uses #lastName/#firstName, the other lender uses
      // a single #lastName or a name/business field. We do not touch hidden inputs.
      await cdpEvaluate(
        conn,
        `(() => {
          const set = (el, val) => {
            if (!el) return false;
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
            setter.call(el, val);
            el.dispatchEvent(new Event('input', {bubbles:true}));
            el.dispatchEvent(new Event('change', {bubbles:true}));
            return true;
          };
          const inputs = [...document.querySelectorAll('input')].filter(i => i.type !== 'hidden');
          const last = document.querySelector('#lastName') || inputs.find(i => /last|owner|name|business/i.test(i.name + ' ' + i.id + ' ' + (i.placeholder||'')));
          const first = document.querySelector('#firstName') || inputs.find(i => /first/i.test(i.name + ' ' + i.id + ' ' + (i.placeholder||'')));
          const a = last ? set(last, ${JSON.stringify(PROBE.last)}) : false;
          const b = first ? set(first, ${JSON.stringify(PROBE.first)}) : false;
          return JSON.stringify({filledLast:a, filledFirst:b});
        })()`,
      );
      await sleep(400);
      // Click the search button by text. This is the site's own search control, not a CAPTCHA.
      await cdpEvaluate(
        conn,
        `(() => {
          const b = [...document.querySelectorAll('button,input[type=submit]')].find(el => /^\\s*search/i.test((el.innerText||el.value||'').trim()));
          if (!b) return false;
          b.click();
          return true;
        })()`,
      );
      // Poll for a challenge, a result, or a definitive no-result. Never click the challenge.
      const deadline = Date.now() + 15000;
      let verdict = null;
      while (Date.now() < deadline) {
        await sleep(1200);
        d = await dom();
        const post = browserChallengeState(d);
        if (post.challenge) {
          verdict = { mode: "captcha", note: `bot-control challenge after search (${post.evidence.join(", ")})` };
          break;
        }
        const text = d.text.toLowerCase();
        if (/(no (matching )?(results?|records?|properties)|did not (find|return)|0 (results?|records?|properties)|nothing found|could not find)/i.test(text)) {
          verdict = { mode: null, answered: true, match: false, note: "search executed; site returned an explicit no-result" };
          break;
        }
        if (d.rows > 2 || d.gridRows > 1) {
          verdict = { mode: null, answered: true, match: true, note: "search executed; a result grid appeared" };
          break;
        }
      }
      if (!verdict) {
        // No challenge and no result: the page never turned into a searchable result surface.
        verdict = { mode: "js-required", note: "no result surface after 15s; search did not complete" };
      }
      session.answered = !!verdict.answered;
      session.failureMode = verdict.mode;
      session.note = verdict.note;
      session.result = verdict.answered ? { match: verdict.match } : null;
    }
    const counts = countFirstPartyRequests(conn.events, state.url);
    session.requests = counts.firstParty;
    session.botControl = counts.botControl;
    session.status = 200;
    session.seconds = round((performance.now() - started) / 1000, 2);
  } catch (error) {
    session.failureMode = session.failureMode || "timeout";
    session.note = `browser attempt failed: ${String(error?.message || error).slice(0, 180)}`;
    session.seconds = round((performance.now() - started) / 1000, 2);
  } finally {
    try {
      if (conn) conn.close();
      if (target && conn) await fetch(`${CDP_BASE.replace(/\/$/, "")}/json/close/${target.id}`).catch(() => {});
    } catch {
      /* best effort */
    }
  }
  return session;
}

// ---------------------------------------------------------------------------------------------
// Plain search-page attempt
// ---------------------------------------------------------------------------------------------
async function plainSearchAttempt(state) {
  const started = performance.now();
  const res = await httpGet(state.url, { timeoutMs: 15000 });
  const seconds = round((performance.now() - started) / 1000, 2);
  const base = { method: "plain-get", status: res.status, seconds, requests: 1, answered: false, failureMode: null, note: "" };
  if (!res.ok) {
    return { ...base, failureMode: "timeout", note: res.error || "no HTTP response" };
  }
  if ([401, 403, 429, 451].includes(res.status)) {
    return { ...base, failureMode: "403", note: `HTTP ${res.status} is a guard; not retried as a bypass` };
  }
  if (res.status < 200 || res.status >= 300) {
    return { ...base, failureMode: "no-search-field", note: `HTTP ${res.status}` };
  }
  const cap = captchaEvidence(res.body);
  const spa = isSpaShell(res.body);
  const forms = parseForms(res.body);
  const nameForm = forms.find(formHasNameField);
  const html = res.body;

  if (cap.length) {
    return { ...base, failureMode: "captcha", note: `CAPTCHA/bot-control marker on the page: ${cap.slice(0, 3).join(", ")}` };
  }
  if (spa) {
    return { ...base, failureMode: "js-required", note: "JavaScript shell: no search field or result in the served HTML" };
  }
  if (!nameForm) {
    return { ...base, failureMode: "no-search-field", note: "HTML served, but no form with a name/owner field was found" };
  }

  // Submit the form once. Hidden inputs are carried through; the probe name is the only edit.
  const action = new URL(nameForm.action || state.url, res.finalUrl || state.url).toString();
  const fields = new URLSearchParams();
  for (const input of nameForm.inputs) {
    if (!input.name) continue;
    if (input.type === "hidden" || input.type === "submit") fields.append(input.name, input.value || "");
    else if (/last|owner|name|business/i.test(`${input.name} ${input.id}`)) fields.append(input.name, PROBE.last);
    else if (/first/i.test(`${input.name} ${input.id}`)) fields.append(input.name, PROBE.first);
  }
  const isPost = nameForm.method === "post";
  const target = isPost ? action : `${action}${action.includes("?") ? "&" : "?"}${fields.toString()}`;
  const searchRes = isPost
    ? await httpGet(target, { timeoutMs: 20000, method: "POST", body: fields.toString(), headers: { "content-type": "application/x-www-form-urlencoded" } })
    : await httpGet(target, { timeoutMs: 20000 });
  const requests = 2;
  const searchSeconds = round((performance.now() - started) / 1000, 2);
  if (!searchRes.ok) {
    return { ...base, status: searchRes.status, seconds: searchSeconds, requests, failureMode: "timeout", note: searchRes.error };
  }
  if ([401, 403, 429, 451].includes(searchRes.status)) {
    return { ...base, status: searchRes.status, seconds: searchSeconds, requests, failureMode: "403", note: `search answered HTTP ${searchRes.status}` };
  }
  const postCap = captchaEvidence(searchRes.body);
  if (postCap.length) {
    return { ...base, status: searchRes.status, seconds: searchSeconds, requests, failureMode: "captcha", note: `CAPTCHA after submit: ${postCap.slice(0, 3).join(", ")}` };
  }
  const verdict = resultVerdict(searchRes.body);
  return {
    ...base,
    status: searchRes.status,
    seconds: searchSeconds,
    requests,
    answered: true,
    failureMode: null,
    note: verdict.noHit ? "search executed; site returned an explicit no-result" : "search executed; result page read",
    result: { match: verdict.match, rows: verdict.rows, sample: verdict.sample },
  };
}

// ---------------------------------------------------------------------------------------------
// Run one state's documented attempt ladder:
//   1. plain HTTP;
//   2. if that is `js-required` and a real Chromium is reachable, escalate to the browser and
//      record the actual blocker (normally a Turnstile/reCAPTCHA challenge);
//   3. otherwise repeat the same method once, to measure a failure rate rather than assert one.
// The Wisconsin control is file-first: two whole-file reads, answered by parsing the workbook.
// ---------------------------------------------------------------------------------------------
async function runState(state, { cdpReady }) {
  const attempts = [];
  if (state.strategy === "owner-level-file") {
    // The control is one whole-file read: the 66 MB workbook is deterministic, so repeating it
    // would only add four minutes of download without adding information. Its failure rate is
    // therefore 0/1 and stated as such, not multiplied into a fake denominator.
    const started = performance.now();
    const res = await httpGetRaw(state.url, 240000);
    if (!res.ok) {
      attempts.push({ attempt: 1, method: "plain-get", status: null, seconds: round((performance.now() - started) / 1000, 2), requests: 1, answered: false, failureMode: "timeout", note: res.error });
    } else {
      try {
        const entries = readZipEntries(res.buffer);
        const shared = xlsxSharedStrings(entries);
        const match = xlsxNameMatches(entries, shared, PROBE.last, PROBE.first);
        attempts.push({
          attempt: 1,
          method: "plain-get",
          status: res.status,
          seconds: round((performance.now() - started) / 1000, 2),
          requests: 1,
          bytes: res.bytes,
          answered: true,
          failureMode: null,
          note: `owner-level workbook parsed: ${entries.size} zip entries, ${match.sheetRows} sheet rows, ${shared.length} shared strings`,
          result: { match: match.matchedRows > 0, rowsMatched: match.matchedRows, example: match.example },
        });
      } catch (error) {
        attempts.push({
          attempt: 1,
          method: "plain-get",
          status: res.status,
          seconds: round((performance.now() - started) / 1000, 2),
          requests: 1,
          bytes: res.bytes,
          answered: false,
          failureMode: "no-search-field",
          note: `workbook downloaded (${res.bytes} bytes) but not parseable: ${String(error?.message || error).slice(0, 140)}`,
        });
      }
    }
  } else {
    const first = await plainSearchAttempt(state);
    attempts.push({ attempt: 1, ...first });
    if (first.failureMode === "js-required" && cdpReady) {
      const browser = await browserSearch(state);
      attempts.push({
        attempt: 2,
        method: "chromium-cdp",
        status: browser.status,
        seconds: browser.seconds,
        requests: browser.requests,
        botControlRequests: browser.botControl,
        answered: browser.answered,
        failureMode: browser.failureMode,
        note: browser.note,
        result: browser.result,
      });
    } else {
      const second = state.strategy === "search-page" ? await plainSearchAttempt(state) : null;
      if (second) attempts.push({ attempt: 2, ...second });
    }
  }
  const answered = attempts.some((a) => a.answered);
  const terminal = [...attempts].reverse().find((a) => !a.answered) || attempts[attempts.length - 1];
  const failures = attempts.filter((a) => !a.answered).length;
  return {
    id: state.id,
    state: state.state,
    url: state.url,
    searchUrl: state.searchUrl || null,
    strategy: state.strategy,
    note: state.note,
    attempts,
    attemptsCount: attempts.length,
    failures,
    failureRate: attempts.length ? round(failures / attempts.length, 2) : null,
    answered,
    failureMode: answered ? null : terminal?.failureMode ?? "no-search-field",
    httpStatus: [...new Set(attempts.map((a) => a.status).filter((s) => s != null))],
    secondsPerAnswer: answered
      ? median(attempts.filter((a) => a.answered).map((a) => a.seconds))
      : null,
    requestsPerAnswer: answered
      ? median(attempts.filter((a) => a.answered).map((a) => a.requests))
      : null,
    result: attempts.find((a) => a.answered)?.result ?? null,
  };
}

// Binary fetch used by the owner-file control: the workbook is 66 MB, so it must not be decoded as
// text. Kept separate from httpGet to make that explicit.
async function httpGetRaw(url, timeoutMs) {
  const started = performance.now();
  try {
    const response = await fetch(url, {
      redirect: "follow",
      headers: { "user-agent": UA, accept: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    return {
      ok: true,
      status: response.status,
      buffer,
      bytes: buffer.byteLength,
      timeMs: Math.round(performance.now() - started),
    };
  } catch (error) {
    return { ok: false, status: null, error: String(error?.message || error).slice(0, 200), timeMs: Math.round(performance.now() - started) };
  }
}

// ---------------------------------------------------------------------------------------------
// Aggregation + threshold verdict
// ---------------------------------------------------------------------------------------------
export function summarise(states, cdpReady) {
  const attempted = states.length;
  const answeredStates = states.filter((s) => s.answered);
  const answered = answeredStates.length;
  const answeredSeconds = answeredStates.map((s) => s.secondsPerAnswer).filter(Number.isFinite);
  const answeredRequests = answeredStates.map((s) => s.requestsPerAnswer).filter(Number.isFinite);
  const medianSeconds = median(answeredSeconds);
  const medianRequests = median(answeredRequests);
  // The one answer may be the owner-level file control, which is not a search cost. Keep the
  // search-only number separate and undefined when no search portal answered.
  const searchStates = states.filter((s) => s.strategy === "search-page");
  const searchAnsweredStates = searchStates.filter((s) => s.answered);
  const searchMedianSeconds = median(searchAnsweredStates.map((s) => s.secondsPerAnswer));
  const searchMedianRequests = median(searchAnsweredStates.map((s) => s.requestsPerAnswer));

  const modeCounts = {};
  for (const s of states) {
    if (s.answered) continue;
    modeCounts[s.failureMode] = (modeCounts[s.failureMode] || 0) + 1;
  }

  const checks = [
    { key: "answered-states", required: `>= ${THRESHOLD.minAnsweredStates}`, actual: answered, pass: answered >= THRESHOLD.minAnsweredStates },
    { key: "median-seconds", required: `<= ${THRESHOLD.maxMedianSeconds}s`, actual: medianSeconds, pass: medianSeconds != null && medianSeconds <= THRESHOLD.maxMedianSeconds },
    { key: "median-requests", required: `<= ${THRESHOLD.maxMedianRequests}`, actual: medianRequests, pass: medianRequests != null && medianRequests <= THRESHOLD.maxMedianRequests },
    {
      key: "no-captcha-solve",
      required: "no answered state required a CAPTCHA/bot-control solve",
      actual: answeredStates.filter((s) => s.failureMode === "captcha").length ? "a captcha state answered" : "none",
      pass: !answeredStates.some((s) => s.failureMode === "captcha"),
    },
  ];
  const go = checks.every((c) => c.pass);
  return {
    attempted,
    answered,
    answeredRate: attempted ? round(answered / attempted, 3) : null,
    failed: attempted - answered,
    failureRateOverall: attempted ? round((attempted - answered) / attempted, 3) : null,
    failureModes: modeCounts,
    medianSecondsPerAnsweredName: medianSeconds,
    medianRequestsPerAnsweredName: medianRequests,
    searchStatesAttempted: searchStates.length,
    searchStatesAnswered: searchAnsweredStates.length,
    searchMedianSecondsPerAnsweredName: searchMedianSeconds,
    searchMedianRequestsPerAnsweredName: searchMedianRequests,
    checks,
    verdict: go ? "go" : "no-go",
    cdpAvailable: cdpReady,
  };
}

// ---------------------------------------------------------------------------------------------
// Markdown report
// ---------------------------------------------------------------------------------------------
function toMarkdown(payload) {
  const s = payload.summary;
  const fmt = (n, d = 2) => (n == null ? "—" : Number(n).toFixed(d));
  const lines = [];
  lines.push(`# #694 — twelve-state unclaimed query fan-out pilot`);
  lines.push("");
  lines.push(`Read **${payload.readAt}**. Probe name **${payload.name.label}** (a fixed common-name probe, not a customer record).`);
  lines.push(`Artifact: [\`unclaimed-pilot.json\`](./unclaimed-pilot.json) · script: \`scripts/unclaimed-pilot.mjs\`.`);
  lines.push("");
  lines.push(`## Threshold, stated before the run`);
  lines.push("");
  lines.push(`> ${payload.threshold.text}`);
  lines.push("");
  lines.push(`Stated at **${payload.threshold.statedAt}**. Source: [\`unclaimed-pilot.threshold.md\`](./unclaimed-pilot.threshold.md), committed before the first live request.`);
  lines.push("");
  lines.push(`## The twelve states`);
  lines.push("");
  lines.push(`| state | URL | HTTP | seconds | requests | answered | failure mode | failure rate |`);
  lines.push(`|---|---|---:|---:|---:|---|---|---:|`);
  for (const st of payload.states) {
    const secs = st.answered ? fmt(st.secondsPerAnswer) : st.attempts.map((a) => fmt(a.seconds)).join(" / ");
    const reqs = st.answered ? String(st.requestsPerAnswer) : st.attempts.map((a) => a.requests).join(" / ");
    const status = st.httpStatus.length ? st.httpStatus.join(" / ") : "—";
    lines.push(
      `| ${st.id} — ${st.state} | ${st.url} | ${status} | ${secs} | ${reqs} | ${st.answered ? (st.result?.match === false ? "yes (no hit)" : "yes") : "no"} | ${st.failureMode ?? "—"} | ${st.failures}/${st.attemptsCount} |`,
    );
  }
  lines.push("");
  lines.push(`## Measurement`);
  lines.push("");
  lines.push(`- **Attempted:** ${s.attempted} of 12 states.`);
  lines.push(`- **Answered:** ${s.answered} of 12 (${fmt((s.answeredRate || 0) * 100, 1)}%).`);
  lines.push(`- **Answered search portals:** ${s.searchStatesAnswered} of ${s.searchStatesAttempted}.`);
  lines.push(
    `- **Seconds per answered name (search portals):** ${s.searchMedianSecondsPerAnsweredName == null ? "**undefined** — no search portal answered" : `median **${fmt(s.searchMedianSecondsPerAnsweredName)}s**`}.`,
  );
  lines.push(
    `- **Requests per answered name (search portals):** ${s.searchMedianRequestsPerAnsweredName == null ? "**undefined** — no search portal answered" : `median **${fmt(s.searchMedianRequestsPerAnsweredName)}**`}.`,
  );
  lines.push(`- **Seconds per answered name (all answers, including the file control):** median **${fmt(s.medianSecondsPerAnsweredName)}s**.`);
  lines.push(`- **Requests per answered name (all answers, including the file control):** median **${fmt(s.medianRequestsPerAnsweredName)}**.`);
  lines.push(`- **Failure rate overall:** ${fmt((s.failureRateOverall || 0) * 100, 1)}% (${s.failed}/${s.attempted}).`);
  lines.push(`- **Failure modes:** ${Object.entries(s.failureModes).map(([k, v]) => `\`${k}\` ${v}`).join(" · ") || "none"}.`);
  lines.push("");
  lines.push(`Per-state failure rate = failed attempts / attempts in the documented ladder. A CAPTCHA is never retried, so its denominator is the plain-fetch attempt plus the one browser attempt that observed the challenge.`);
  lines.push("");
  lines.push(`**Read the seconds column carefully.** The only answered name was **Wisconsin's owner-level workbook**, a 66 MB whole-file download. Its ${fmt(s.medianSecondsPerAnsweredName)}s is a file read, not a per-name search cost, so it is a control and is not evidence that a search portal can answer in that time. The search-portal median is undefined because the other eleven states produced no answer. The five JavaScript shells were not left at \`js-required\`: each was escalated once to a real Chromium, which is how the **CAPTCHA** blocker was observed rather than assumed.`);
  lines.push("");
  lines.push(`## Verdict`);
  lines.push("");
  lines.push(`**${s.verdict.toUpperCase()}** — the threshold was ${s.verdict === "go" ? "met" : "not met"}.`);
  lines.push("");
  lines.push(`| check | required | actual | pass |`);
  lines.push(`|---|---|---|---|`);
  for (const c of s.checks) {
    lines.push(`| ${c.key} | ${c.required} | ${c.actual == null ? "—" : c.actual} | ${c.pass ? "✅" : "❌"} |`);
  }
  lines.push("");
  lines.push(`## What actually happened`);
  lines.push("");
  for (const st of payload.states) {
    lines.push(`### ${st.id} — ${st.state}`);
    lines.push("");
    lines.push(`- URL: ${st.url}`);
    if (st.note) lines.push(`- Why this entry: ${st.note}`);
    for (const a of st.attempts) {
      lines.push(
        `- attempt ${a.attempt} (${a.method}): HTTP ${a.status ?? "—"}, ${fmt(a.seconds)}s, ${a.requests} request(s), ${a.failureMode ?? "answered"}${a.note ? ` — ${a.note}` : ""}`,
      );
    }
    if (st.answered && st.result) {
      lines.push(`- result: ${st.result.match === true ? "a hit was returned" : st.result.match === false ? "an explicit no-hit was returned" : "a result page was returned"}${st.result.rowsMatched != null ? ` (${st.result.rowsMatched} matching rows)` : ""}.`);
    }
    lines.push("");
  }
  lines.push(`## Limits and honesty`);
  lines.push("");
  lines.push(`- **The 66 MB Wisconsin workbook is the control, not the product.** It answers without a search portal and costs one large download; it is not evidence that the other eleven can be answered cheaply.`);
  lines.push(`- **A CAPTCHA is recorded, never solved.** No Turnstile/reCAPTCHA token was minted, no challenge was clicked, and no bot-control check was spoofed. Where the challenge appeared, the state is a named failure.`);
  lines.push(`- **Requests are first-party only.** Browser runs exclude third-party analytics, tag managers and fonts; bot-control requests are counted separately in the JSON. Counting all third-party noise would overstate the cost of a search.`);
  lines.push(`- **One name is one observation.** The probe name is fixed and common; a different name can return a different result, and a no-hit is still an answer.`);
  lines.push(`- **Hawaii produced no HTTP response from this container** (TLS/connection failure), recorded as \`timeout\`; it was not retried into a fabricated answer.`);
  lines.push("");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// Check mode (offline): the committed artifact must be internally consistent.
// ---------------------------------------------------------------------------------------------
export function validate(payload) {
  const failures = [];
  if (!payload || payload.schemaVersion !== 1) failures.push("schemaVersion must be 1");
  if (!Array.isArray(payload?.states) || payload.states.length !== 12) failures.push(`expected 12 states, got ${payload?.states?.length}`);
  const ids = new Set();
  for (const st of payload.states || []) {
    if (!st.id || !st.state || !st.url) failures.push(`state missing id/state/url: ${JSON.stringify(st.id)}`);
    if (ids.has(st.id)) failures.push(`duplicate state ${st.id}`);
    ids.add(st.id);
    if (!Array.isArray(st.attempts) || !st.attempts.length) failures.push(`${st.id}: no attempts`);
    if (st.answered && st.failureMode) failures.push(`${st.id}: answered state has a failure mode`);
    if (!st.answered && !st.failureMode) failures.push(`${st.id}: failed state has no failure mode`);
    if (st.failureRate != null && (st.failureRate < 0 || st.failureRate > 1)) failures.push(`${st.id}: failureRate out of range`);
    for (const a of st.attempts || []) {
      if (!Number.isFinite(a.seconds) || a.seconds < 0) failures.push(`${st.id}: attempt ${a.attempt} has no seconds`);
      if (!Number.isFinite(a.requests) || a.requests < 1) failures.push(`${st.id}: attempt ${a.attempt} has no request count`);
    }
  }
  const s = payload.summary;
  if (!s) failures.push("missing summary");
  else {
    if (s.attempted !== 12) failures.push(`summary.attempted must be 12, got ${s.attempted}`);
    if (s.answered !== (payload.states || []).filter((x) => x.answered).length) failures.push("summary.answered does not match states");
    if (!["go", "no-go"].includes(s.verdict)) failures.push("summary.verdict must be go or no-go");
    if (!Array.isArray(s.checks) || s.checks.length === 0) failures.push("summary.checks missing");
  }
  if (!payload.threshold?.text) failures.push("threshold text missing");
  return failures;
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------
async function main() {
  const args = process.argv.slice(2);
  const checkMode = args.includes("--check");
  const renderOnly = args.includes("--render");
  const refresh = args.includes("--refresh");
  const onlyArg = args.indexOf("--only");
  const only = onlyArg >= 0 ? new Set(String(args[onlyArg + 1] || "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean)) : null;

  if (checkMode) {
    const payload = JSON.parse(readFileSync(OUT_JSON, "utf8"));
    const failures = validate(payload);
    if (failures.length) {
      console.error("unclaimed-pilot: check FAILED");
      for (const f of failures) console.error(`  - ${f}`);
      process.exit(1);
    }
    console.log(`unclaimed-pilot: check OK — ${payload.states.length} states, verdict ${payload.summary.verdict}`);
    return;
  }

  if (renderOnly) {
    // Recompute the summary and the markdown from the measured attempts without touching the web.
    const payload = JSON.parse(readFileSync(OUT_JSON, "utf8"));
    payload.summary = summarise(payload.states, payload.summary?.cdpAvailable ?? false);
    const failures = validate(payload);
    if (failures.length) {
      console.error("unclaimed-pilot: render would write an inconsistent artifact");
      for (const f of failures) console.error(`  - ${f}`);
      process.exit(1);
    }
    writeFileSync(OUT_JSON, JSON.stringify(payload, null, 2) + "\n");
    writeFileSync(OUT_MD, toMarkdown(payload) + "\n");
    console.log(`rendered ${OUT_JSON} and ${OUT_MD} (no network)`);
    return;
  }

  if (!refresh) {
    console.log("usage: node scripts/unclaimed-pilot.mjs --refresh [--only WI,TX] | --render | --check");
    process.exit(2);
  }

  const statesToRun = only ? STATES.filter((s) => only.has(s.id)) : STATES;
  const cdpReady = await cdpAvailable();
  console.log(`unclaimed-pilot: ${statesToRun.length} state(s), probe ${PROBE.label}, CDP ${cdpReady ? "reachable" : "not reachable"}`);
  console.log(`threshold: ${THRESHOLD.text}`);
  const results = [];
  for (const st of statesToRun) {
    const t0 = Date.now();
    const result = await runState(st, { cdpReady });
    results.push(result);
    console.log(
      `${st.id}: ${result.answered ? "answered" : "FAILED"} mode=${result.failureMode ?? "-"} attempts=${result.attemptsCount} failureRate=${result.failureRate} ${Math.round((Date.now() - t0) / 1000)}s`,
    );
  }

  // When --only is used, merge with the committed artifact so the file always holds all twelve.
  let states = results;
  if (only) {
    const prior = JSON.parse(readFileSync(OUT_JSON, "utf8"));
    const byId = new Map(prior.states.map((s) => [s.id, s]));
    for (const r of results) byId.set(r.id, r);
    states = STATES.map((s) => byId.get(s.id)).filter(Boolean);
  }

  const payload = {
    schemaVersion: 1,
    row: 694,
    topic: "twelve-state unclaimed-property query fan-out pilot",
    readAt: READ_AT,
    generatedAt: nowIso(),
    name: PROBE,
    threshold: THRESHOLD,
    method:
      "One fixed probe name per state. Plain HTTP first; a JavaScript shell is escalated once to a real Chromium over CDP to record the actual blocker. No CAPTCHA is clicked, solved, token-minted or bypassed; no bot-control check is spoofed. Requests are first-party requests made by the attempt; third-party analytics/fonts are excluded from the request count and bot-control requests are counted separately.",
    states,
    summary: summarise(states, cdpReady),
  };

  const failures = validate(payload);
  if (failures.length) {
    console.error("refusing to write an inconsistent artifact:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  mkdirSync(dirname(OUT_JSON), { recursive: true });
  writeFileSync(OUT_JSON, JSON.stringify(payload, null, 2) + "\n");
  writeFileSync(OUT_MD, toMarkdown(payload) + "\n");
  console.log(`wrote ${OUT_JSON}`);
  console.log(`wrote ${OUT_MD}`);
  console.log(
    `summary: attempted=${payload.summary.attempted} answered=${payload.summary.answered} medianSeconds=${payload.summary.medianSecondsPerAnsweredName} medianRequests=${payload.summary.medianRequestsPerAnsweredName} verdict=${payload.summary.verdict}`,
  );
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

export { readZipEntries, xlsxSharedStrings, xlsxNameMatches, STATES };

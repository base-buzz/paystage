import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const page = readFileSync(new URL("../../landing/get-key.html", import.meta.url), "utf8");

test("get-key.html asks for an email, runs Turnstile, and calls the trial endpoint", () => {
  assert.match(page, /id="email"[^>]*type="email"/);
  assert.match(page, /name="recordseal-turnstile-site-key"/);
  assert.match(page, /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/);
  assert.match(page, /window\.turnstile\.render\(/);
  assert.match(page, /https:\/\/api\.recordseal\.app\/v1\/keys\/trial/);
  assert.match(page, /turnstile_token:/);
  // The submit button cannot be used until email and Turnstile both pass.
  assert.match(page, /submitBtn\.disabled = submitting \|\| !turnstileToken \|\| !emailLooksValid\(\)/);
});

test("get-key.html states 50 trial credits and shows the key once with copy and quick-start snippets", () => {
  assert.match(page, /50 trial credits/);
  assert.match(page, /50-credit/);
  assert.match(page, /id="api-key"/);
  assert.match(page, /id="copy-key-btn"/);
  assert.match(page, /data-copy-target="snippet-curl"/);
  assert.match(page, /data-copy-target="snippet-mcp"/);
  assert.match(page, /id="snippet-curl"[\s\S]*curl -s/);
  assert.match(page, /id="snippet-mcp"[\s\S]*npx @recordseal\/mcp-server/);
  assert.match(page, /id="result-panel"[^>]*class="hidden[\s"]/);
  assert.match(page, /requestPanel\.classList\.add\('hidden'\)/);
  assert.match(page, /resultPanel\.classList\.remove\('hidden'\)/);
});

test("get-key.html never logs, stores or puts the issued key in the URL", () => {
  assert.doesNotMatch(page, /console\.(log|info|debug|warn|error)\s*\(/);
  assert.doesNotMatch(page, /localStorage|sessionStorage|document\.cookie/);
  assert.doesNotMatch(page, /history\.(push|replace)State/);
  assert.doesNotMatch(page, /searchParams|URLSearchParams/);
  assert.doesNotMatch(page, /innerHTML\s*=/);
  // The key reaches the DOM only through textContent on the dedicated element.
  assert.match(page, /keyEl\.textContent = data\.api_key;/);
});

test("get-key.html keeps the headline phrase together and the footer copy legible", () => {
  // The desktop headline wraps between "RecordSeal" and "API key", never leaving "key" orphaned.
  assert.match(page, /<h1[^>]*>[\s\S]*Get your RecordSeal <span class="whitespace-nowrap text-emerald-300">API key<\/span>/);
  // Footer secondary copy is slate-300 on the dark page, not the lower-contrast slate-400.
  const footer = page.slice(page.indexOf("<footer"), page.indexOf("</footer>"));
  assert.doesNotMatch(footer, /text-slate-400/);
});

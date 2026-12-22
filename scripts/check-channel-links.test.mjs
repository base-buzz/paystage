#!/usr/bin/env node
/**
 * Negative fixture for `check-channel-links.mjs` (#1152).
 *
 * The rule is that a link we publish carries `?channel=`; a guard that has only ever passed is an assumption. These
 * cases load the real copy, prove the baseline is green, then remove or corrupt one channel token at a time and
 * assert the failure names the file and the URL.
 *
 *   node --test scripts/check-channel-links.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  CHANNEL_TOKEN_RE,
  evaluateChannelLinks,
  isChannelLink,
  loadCopyFiles,
  urlsInFile,
} from "./check-channel-links.mjs";

test("the real copy passes, and links were actually found", () => {
  const files = loadCopyFiles(new URL("..", import.meta.url).pathname);
  const { problems, checked } = evaluateChannelLinks(files);
  assert.deepEqual(problems, []);
  assert.ok(checked > 10, `expected the scan to find channel links, found ${checked}`);
});

test("removing ?channel= from a README listing link fails and names the file and URL", () => {
  const files = loadCopyFiles(new URL("..", import.meta.url).pathname);
  const before = files.get("README.md");
  assert.match(before, /glama\.ai\/mcp\/servers\/base-buzz\/paystage\?channel=glama/);
  files.set(
    "README.md",
    before.replace("https://glama.ai/mcp/servers/base-buzz/paystage?channel=glama", "https://glama.ai/mcp/servers/base-buzz/paystage"),
  );
  const { problems } = evaluateChannelLinks(files);
  assert.match(problems.join("\n"), /README\.md: link has no \?channel=/);
  assert.match(problems.join("\n"), /glama\.ai\/mcp\/servers\/base-buzz\/paystage/);
});

test("a legacy ?from= link with no ?channel= is red rather than silently accepted", () => {
  const files = loadCopyFiles(new URL("..", import.meta.url).pathname);
  const before = files.get("README.md");
  files.set(
    "README.md",
    before.replace(
      "https://glama.ai/mcp/servers/base-buzz/paystage?channel=glama",
      "https://glama.ai/mcp/servers/base-buzz/paystage?from=glama",
    ),
  );
  const { problems } = evaluateChannelLinks(files);
  assert.match(problems.join("\n"), /legacy \?from=glama but no \?channel=/);
});

test("an invalid channel token is red", () => {
  const files = loadCopyFiles(new URL("..", import.meta.url).pathname);
  const before = files.get("README.md");
  files.set(
    "README.md",
    before.replace(
      "https://glama.ai/mcp/servers/base-buzz/paystage?channel=glama",
      "https://glama.ai/mcp/servers/base-buzz/paystage?channel=Glama!",
    ),
  );
  const { problems } = evaluateChannelLinks(files);
  assert.match(problems.join("\n"), /is not a valid token/);
});

test("a link to our own property in the landing component needs a channel", () => {
  const files = loadCopyFiles(new URL("..", import.meta.url).pathname);
  const before = files.get("apps/console/src/components/LogoBanner.tsx");
  files.set(
    "apps/console/src/components/LogoBanner.tsx",
    before.replace(
      "https://glama.ai/mcp/servers/base-buzz/paystage?channel=glama",
      "https://glama.ai/mcp/servers/base-buzz/paystage",
    ),
  );
  const { problems } = evaluateChannelLinks(files);
  assert.match(problems.join("\n"), /LogoBanner\.tsx: link has no \?channel=/);
});

test("third-party reference links are not channel links", () => {
  assert.equal(isChannelLink("https://base.org"), false);
  assert.equal(isChannelLink("https://github.com/x402-foundation/x402/blob/main/TSC.md"), false);
  assert.equal(isChannelLink("https://github.com/base-buzz/paystage/blob/main/SECURITY.md"), false);
  assert.equal(isChannelLink("https://paystage.xyz/try"), true);
  assert.equal(isChannelLink("https://api.paystage.xyz/mcp"), true);
  assert.equal(isChannelLink("https://www.npmjs.com/package/@paystage/mcp"), true);
});

test("code blocks and inline code are not links, but prose URLs are", () => {
  const urls = urlsInFile(
    "README.md",
    [
      "```sh",
      "curl https://api.paystage.xyz/v1/evaluate_mcp_payment",
      "```",
      "Use `https://paystage.xyz/llms.txt` from a prompt.",
      "[site](https://paystage.xyz)",
      "Website: https://paystage.xyz/try",
    ].join("\n"),
  );
  assert.deepEqual(urls, ["https://paystage.xyz", "https://paystage.xyz/try"]);
  assert.equal(CHANNEL_TOKEN_RE.test("mcp-registry"), true);
  assert.equal(CHANNEL_TOKEN_RE.test("MCP Registry"), false);
});

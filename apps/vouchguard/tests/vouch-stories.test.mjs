import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { NO_ACCOUNT_RULE, VOUCH_STORIES, storyHref } from "../src/lib/vouch-stories.ts";

/**
 * The six stories (#424) are pages, so the test enforces what a render would otherwise be trusted to show: every
 * story has its own page, the page states the same status as the index, a story that is not built says so, and the
 * index and the two machine-readable page lists name all six.
 *
 * It also pins the one rule we keep. If a future edit drops the no-account sentence, the six stories become a feature
 * list with no boundary, which is the failure this row exists to avoid.
 */
const SITE = join(import.meta.dirname, "..");
const read = (...parts) => readFileSync(join(SITE, ...parts), "utf8");

const INDEX = read("src/app/stories/page.tsx");
const SITEMAP = read("src/app/sitemap.ts");
const LLMS = read("src/app/llms.txt/route.ts");

const pagePath = (story) => join("src/app/stories", story.slug, "page.tsx");

test("exactly six stories, numbered and uniquely routable", () => {
  assert.equal(VOUCH_STORIES.length, 6);
  assert.deepEqual(
    VOUCH_STORIES.map((story) => story.n),
    [1, 2, 3, 4, 5, 6],
  );
  assert.equal(new Set(VOUCH_STORIES.map((story) => story.slug)).size, 6);
  assert.equal(new Set(VOUCH_STORIES.map(storyHref)).size, 6);
});

test("each story has its own page that names its actor and status", () => {
  for (const story of VOUCH_STORIES) {
    const path = pagePath(story);
    assert.ok(existsSync(join(SITE, path)), `${path} exists`);
    const page = read(path);
    // JSX escapes apostrophes and quotes; the assertion is about the sentence, not the entity.
    const text = page.replaceAll("&apos;", "'").replaceAll("&ldquo;", '"').replaceAll("&rdquo;", '"');

    assert.ok(page.includes(story.title), `${story.slug} renders its title`);
    assert.ok(text.includes(`Actor: ${story.actor}.`), `${story.slug} names its actor`);
    assert.ok(page.includes(`Status: ${story.status}`), `${story.slug} states its status`);
    assert.ok(page.includes(story.statusNote), `${story.slug} states why the status is what it is`);
    assert.ok(page.includes("What this page does not claim"), `${story.slug} states its limit`);
  }
});

test("a story that is not built wears that badge and never claims to be live", () => {
  const unbuilt = VOUCH_STORIES.filter((story) => story.status === "not built");
  assert.ok(unbuilt.length > 0, "the list is not all live, which would be the failure mode");

  for (const story of unbuilt) {
    const page = read(pagePath(story));
    assert.match(page, /<Badge variant="unknown">not built<\/Badge>/, `${story.slug} carries the not-built badge`);
    assert.doesNotMatch(page, /Status: live\b/, `${story.slug} does not claim a live status`);
  }

  for (const story of VOUCH_STORIES.filter((entry) => entry.status === "live")) {
    const page = read(pagePath(story));
    assert.match(page, /<Badge variant="active">live<\/Badge>/, `${story.slug} carries the live badge`);
  }
});

test("the index lists every story and keeps the no-account rule verbatim", () => {
  assert.ok(INDEX.includes("VOUCH_STORIES.map"), "the index renders from the shared list");
  assert.ok(INDEX.includes("NO_ACCOUNT_RULE"), "the index cites the rule constant");
  assert.equal(
    NO_ACCOUNT_RULE,
    "No account layer: no email, no signup, and no index of the mandates you issued. A seller checks a serial, not a session.",
  );
  assert.ok(INDEX.includes(NO_ACCOUNT_RULE) === false, "the constant is rendered through JSX, not pasted beside it");
  assert.match(INDEX, /\{NO_ACCOUNT_RULE\}/);
  assert.ok(INDEX.includes("storyHref(story)"), "the index links each story by route");
  assert.ok(INDEX.includes("VOUCH_STORIES.map"), "the index has one card per story");
});

test("the six surviving stories are in the sitemap and the llms page list", () => {
  for (const story of VOUCH_STORIES) {
    assert.ok(SITEMAP.includes(`\${base}${storyHref(story)}`), `sitemap lists ${storyHref(story)}`);
    assert.ok(LLMS.includes(`\${site}${storyHref(story)}`), `llms.txt lists ${storyHref(story)}`);
  }
  assert.ok(SITEMAP.includes("${base}/stories`"), "sitemap lists the index");
  assert.ok(LLMS.includes("${site}/stories —"), "llms.txt describes the index");
});

test("every story's rule says what it blocks, not only what it allows", () => {
  for (const story of VOUCH_STORIES) {
    assert.ok(story.rule.length > 40, `${story.slug} has a rule sentence`);
    assert.match(story.rule, /blocks|needs|bounds|must|refus|outrank|cannot|not /i, `${story.slug} states a constraint`);
    assert.ok(["real", "self-imposed", "mixed"].includes(story.block), `${story.slug} labels the block`);
  }
});

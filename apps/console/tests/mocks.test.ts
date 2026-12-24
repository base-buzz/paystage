import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SetupStoryPage from "@/app/(admin)/mocks/1-setup/page";
import WorksStoryPage from "@/app/(admin)/mocks/2-works/page";
import AdjustStoryPage from "@/app/(admin)/mocks/3-adjust/page";
import StopsStoryPage from "@/app/(admin)/mocks/4-stops/page";
import ChecksStoryPage from "@/app/(admin)/mocks/5-checks/page";
import FailsStoryPage from "@/app/(admin)/mocks/6-fails/page";
import MocksIndexPage from "@/app/(admin)/mocks/page";
import { STORIES, storyHref, type MockStatus } from "@/lib/mocks";

/**
 * `/mocks` (#480) — six stories, and a chip on every card and every frame.
 *
 * The point of the page is that a reader can tell a drawing from a promise without clicking anything. That only holds
 * if the chip actually renders, so these tests render the real pages rather than trusting the data file:
 *
 *  1. the index has one card per story, and every card carries a chip whose status is the story's status;
 *  2. every frame on every story page carries a chip whose status is the frame's status;
 *  3. an image only appears where a drawing exists — no `not built` frame gets a picture.
 *
 * `scripts/check-mocks-index.mjs` already checks the data and `index.json`; this covers the markup it cannot render.
 */

const STORY_PAGES: Record<number, ComponentType> = {
  1: SetupStoryPage,
  2: WorksStoryPage,
  3: AdjustStoryPage,
  4: StopsStoryPage,
  5: ChecksStoryPage,
  6: FailsStoryPage,
};

const LABEL: Record<MockStatus, string> = {
  drawn: "drawn",
  live: "live",
  "not built": "not built",
};

/** One `<a class="mocks-card" …>…</a>`; a card contains no nested anchor, so the lazy close is exact. */
function cards(markup: string): { href: string; html: string }[] {
  return [...markup.matchAll(/<a[^>]*class="mocks-card"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((match) => ({
    href: match[1],
    html: match[2],
  }));
}

function frames(markup: string): { id: string; html: string }[] {
  return [...markup.matchAll(/<section class="mocks-frame" id="([^"]+)">([\s\S]*?)<\/section>/g)].map((match) => ({
    id: match[1],
    html: match[2],
  }));
}

describe("/mocks index", () => {
  const markup = renderToStaticMarkup(createElement(MocksIndexPage));
  const rendered = cards(markup);

  it("serves one card per story", () => {
    expect(STORIES).toHaveLength(6);
    expect(rendered).toHaveLength(STORIES.length);
    expect(new Set(rendered.map((card) => card.href))).toEqual(new Set(STORIES.map(storyHref)));
  });

  it("puts a status chip on every card", () => {
    for (const story of STORIES) {
      const card = rendered.find((candidate) => candidate.href === storyHref(story));
      expect(card, `no card for ${storyHref(story)}`).toBeDefined();
      expect(card!.html, `card ${storyHref(story)} has no chip`).toContain('class="mocks-chip ');
      expect(card!.html).toContain(`data-status="${story.status}"`);
      expect(card!.html).toContain(`>${LABEL[story.status]}</span>`);
    }
  });

  it("never renders a card without a chip, even for a story with no frames", () => {
    // Every card in the markup, not only the ones we can name from STORIES, carries exactly one chip.
    for (const card of rendered) {
      expect(card.html.match(/class="mocks-chip /g) ?? []).toHaveLength(1);
    }
  });
});

describe("/mocks story pages", () => {
  for (const story of STORIES) {
    const Page = STORY_PAGES[story.n];
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a missing route is a test failure, not a type error
    if (!Page) throw new Error(`no test page wired for story ${story.n}`);

    it(`story ${story.n} (${story.slug}) renders every frame with its chip`, () => {
      const markup = renderToStaticMarkup(createElement(Page));
      const renderedFrames = frames(markup);

      expect(renderedFrames).toHaveLength(story.frames.length);
      expect(renderedFrames.map((frame) => frame.id)).toEqual(story.frames.map((frame) => frame.id));

      story.frames.forEach((frame, index) => {
        expect(renderedFrames[index].html).toContain(`data-status="${frame.status}"`);
        expect(renderedFrames[index].html).toContain(`>${LABEL[frame.status]}</span>`);
      });
    });

    it(`story ${story.n} (${story.slug}) only shows images a drawing owns`, () => {
      const renderedFrames = frames(renderToStaticMarkup(createElement(Page)));

      story.frames.forEach((frame, index) => {
        const html = renderedFrames[index].html;
        if (frame.status === "not built") {
          expect(html, `${frame.id} is not built but rendered an image`).not.toContain("<img");
        } else if (frame.status === "drawn") {
          expect(html, `${frame.id} is drawn but rendered no image`).toContain("<img");
        }
      });
    });
  }
});

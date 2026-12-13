"use client";

import { useEffect, useRef } from "react";

/**
 * Filters the standings and seller rows by host as you type (#670), and shows a keyboard hint that actually works.
 *
 * A client component on purpose: the page is server-rendered data, and making the whole panels file `"use client"` to get
 * one input would ship every standing to the browser as well as render it. This touches only the DOM nodes already on
 * screen — no fetch, no state that could disagree with the server render, and a row hidden here is still in the markup
 * for a crawler or a no-JS reader.
 *
 * The `⌘K` / `Ctrl-K` hint is wired to focus this field. A keyboard hint that does nothing is the same lie as a dead nav
 * item, so it is either real or absent.
 */
export function ArenaSearch() {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
      if (event.key === "Escape" && document.activeElement === input.current) {
        input.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <form className="arena-deck-search arena-appbar-search" role="search" onSubmit={(event) => event.preventDefault()}>
      <label className="arena-visually-hidden" htmlFor="arena-search">
        Filter sellers and rows
      </label>
      <span className="arena-search-icon" aria-hidden="true">
        ⌕
      </span>
      <input
        id="arena-search"
        ref={input}
        type="search"
        placeholder="Search anything — sellers, rows"
        autoComplete="off"
        onChange={(event) => {
          const q = event.target.value.trim().toLowerCase();
          for (const selector of [".arena-standings", ".arena-card-list"]) {
            const list = document.querySelector(selector);
            if (!list) continue;
            for (const li of list.querySelectorAll<HTMLElement>(".arena-standing, .arena-card")) {
              const host = (li.querySelector(".arena-standing-host, .arena-card-host")?.textContent ?? "").toLowerCase();
              li.hidden = q.length > 0 && !host.includes(q);
            }
          }
        }}
      />
      <kbd className="arena-search-kbd" aria-hidden="true">
        ⌘K
      </kbd>
    </form>
  );
}

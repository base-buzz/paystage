"use client";

/**
 * Filters the standings list by host as you type (#670).
 *
 * A client component on purpose: the page is server-rendered data, and making the whole panels file `"use client"` to get one input
 * would ship every standing to the browser as well as render it. This touches only the DOM nodes already on screen — no fetch, no
 * state that could disagree with the server render, and a row hidden here is still in the markup for a crawler or a no-JS reader.
 */
export function ArenaSearch() {
  return (
    <form className="arena-appbar-search" role="search" onSubmit={(event) => event.preventDefault()}>
      <label className="arena-visually-hidden" htmlFor="arena-search">
        Filter sellers
      </label>
      <input
        id="arena-search"
        type="search"
        placeholder="filter sellers…"
        autoComplete="off"
        onChange={(event) => {
          const q = event.target.value.trim().toLowerCase();
          const list = document.querySelector(".arena-standings");
          if (!list) return;
          for (const li of list.querySelectorAll(".arena-standing")) {
            const host = (li.querySelector(".arena-standing-host")?.textContent ?? "").toLowerCase();
            (li as HTMLElement).hidden = q.length > 0 && !host.includes(q);
          }
        }}
      />
    </form>
  );
}

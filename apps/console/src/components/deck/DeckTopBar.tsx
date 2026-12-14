"use client";

import { useEffect, useRef } from "react";

/**
 * the402pump top bar — 64px, our 402 mark + wordmark, the season chip, the new-vocabulary nav,
 * a 320px search that ⌘K focuses, the Mint link and the green Sign in pill.
 *
 * No pump.fun images, fonts or icons are used: the mark is our own SVG in
 * `apps/console/public/brand/402-mark.svg` and the wordmark is text.
 */
export function DeckTopBar() {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <header className="deck-topbar" aria-label="the402pump top bar">
      <a className="deck-brand" href="/" aria-label="the402pump home">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="deck-logo" src="/brand/402-mark.svg" width={32} height={32} alt="" />
        <span className="deck-wordmark">the402pump</span>
      </a>
      <span className="deck-season-chip">season 1</span>
      <nav className="deck-nav" aria-label="Deck navigation">
        <a className="deck-nav-link" href="/">
          Home
        </a>
        <a className="deck-nav-link" href="#sellers">
          Sellers
        </a>
        <a className="deck-nav-link" href="#leaderboard">
          Leaderboard
        </a>
        <a className="deck-nav-link" href="/arena/tape" title="the settlement tape">
          Ledger
        </a>
        <button type="button" className="deck-nav-link" aria-haspopup="menu" title="More">
          More <span aria-hidden="true">⌄</span>
        </button>
      </nav>
      <form className="deck-search" role="search" onSubmit={(event) => event.preventDefault()}>
        <label className="deck-sr-only" htmlFor="deck-search-input">
          Search sellers, tools, agents
        </label>
        <input
          ref={input}
          id="deck-search-input"
          type="search"
          placeholder="Search sellers, tools, agents"
          autoComplete="off"
          aria-keyshortcuts="Meta+K Control+K"
        />
        <span className="deck-kbd" aria-hidden="true">
          ⌘K
        </span>
      </form>
      <div className="deck-actions">
        <a className="deck-mint" href="https://mint402.xyz" target="_blank" rel="noopener noreferrer">
          <span aria-hidden="true">+</span> Mint
        </a>
        <a className="deck-signin" href="/signin">
          Sign in
        </a>
      </div>
    </header>
  );
}

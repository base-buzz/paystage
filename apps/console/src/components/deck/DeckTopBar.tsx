"use client";

import { useEffect, useRef } from "react";

import { bindSearchShortcut } from "./search-shortcut";

/**
 * The deck's 64px top bar.
 *
 * Every slot is the reference's, with our words: our 402 mark and `the402pump` wordmark, the `season 1` chip, five
 * destinations we actually serve, a 320px search whose `⌘K` chip is bound, the green `Sign in` pill and `Mint +`.
 * The logo is our own SVG and the wordmark is text, not an image, so it stays crisp and translatable.
 */
export function DeckTopBar() {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => bindSearchShortcut(window, input.current), []);

  return (
    <header className="deck-topbar" data-deck-topbar>
      <a className="deck-logo" href="/" aria-label="the402pump home">
        {/* eslint-disable-next-line @next/next/no-img-element -- a 32px static SVG, not an optimised photo */}
        <img className="deck-mark" src="/brand/402-mark.svg" width={32} height={32} alt="" />
        <span className="deck-wordmark">the402pump</span>
      </a>

      <span className="deck-season">season 1</span>

      <nav className="deck-nav" aria-label="Primary">
        <a href="/">Home</a>
        <a href="#sellers">Sellers</a>
        <a href="#leaderboard">Leaderboard</a>
        <a href="#ledger">Ledger</a>
        <details className="deck-more">
          <summary>
            More <span className="deck-more-chevron" aria-hidden="true">⌄</span>
          </summary>
          <div className="deck-more-menu" role="menu">
            <a href="#callouts" role="menuitem">
              Callouts
            </a>
            <a href="/terms" role="menuitem">
              Terms
            </a>
            <a href="https://402board.com" role="menuitem">
              402board
            </a>
          </div>
        </details>
      </nav>

      <form className="deck-search" role="search" onSubmit={(event) => event.preventDefault()}>
        <label className="deck-sr-only" htmlFor="deck-search">
          Search sellers, tools, agents
        </label>
        <span className="deck-search-icon" aria-hidden="true">
          ⌕
        </span>
        <input
          id="deck-search"
          ref={input}
          type="search"
          placeholder="Search sellers, tools, agents"
          autoComplete="off"
        />
        <kbd className="deck-kbd" aria-hidden="true">
          ⌘K
        </kbd>
      </form>

      <a
        className="deck-mint"
        href="https://mint402.xyz"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Mint — open mint402.xyz"
      >
        Mint <span aria-hidden="true">+</span>
      </a>
      <a className="deck-signin" href="#join">
        Sign in
      </a>
    </header>
  );
}

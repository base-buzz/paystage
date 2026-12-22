"use client";

import { useEffect, useRef } from "react";

import { bindSearchShortcut } from "./search-shortcut";
import { CreateKeyButton } from "@/components/CreateKeyButton";

/**
 * The deck's 64px top bar.
 *
 * Every slot is the reference's, with our words: the fingerprint mark alone, the `season 1` chip, five destinations we
 * actually serve, a 320px search whose `⌘K` chip is bound, the icon-only mint button and the green `Sign in` pill.
 * The logo is an inline SVG, so there is no asset to drift and no wordmark to translate.
 */
export function DeckTopBar() {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => bindSearchShortcut(window, input.current), []);

  return (
    <header className="deck-topbar" data-deck-topbar>
      <a className="deck-logo" href="/" aria-label="the402pump">
        {/* Drawn inline rather than added as a package: lucide is not a dependency, and one glyph does not justify one. */}
        <svg
          className="deck-logo-icon"
          width={32}
          height={32}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.61-.26 4.14" />
          <path d="M14 13.12c0 2.38 0 4.38-.5 6.38" />
          <path d="M17.29 21.02c.12-.6.43-2.3.5-3.02" />
          <path d="M2 12a10 10 0 0 1 18-6" />
          <path d="M2 16h.01" />
          <path d="M21.8 16c.2-2 .131-5.354 0-6" />
          <path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2" />
          <path d="M8.65 22c.21-.66.45-1.32.57-2" />
          <path d="M9 6.8a6 6 0 0 1 9 5.2v2" />
        </svg>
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
        aria-label="Mint an endpoint"
      >
        <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} aria-hidden="true">
          <path d="M8 3v10M3 8h10" strokeLinecap="round" />
        </svg>
        <span className="deck-tooltip" role="tooltip" aria-hidden="true">
          Mint an endpoint
        </span>
      </a>
      <a className="deck-signin" href="#join">
        Sign in
      </a>
      <CreateKeyButton property="the402pump.fun" variant="deck" />
    </header>
  );
}

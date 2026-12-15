"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { WalletChip } from "@/components/WalletChip";
import { SITE_NAV } from "@/lib/site-nav";
import type { SiteProperty } from "@/lib/host-map";

/**
 * One header, chosen explicitly by the host that opts in (#1259).
 *
 * There is no default property. The root layout passes the property only for hosts in `SITE_NAV_OPT_IN`, so a
 * property that serves this build cannot inherit another brand's nav by omission. The brand and the links come
 * from `SITE_NAV`; the component is shared, and a property supplies its own four destinations or its eight.
 *
 * Three controls on PayStage, and only three:
 *   ⋯      theme, language, docs — the things a visitor changes once
 *   wallet the only identity this product has; a chip, not a profile picture, because there is no account
 *
 * mint402 gets its brand, four links that stay on its host, and one explicit PayStage attribution link.
 */
type Theme = "system" | "light" | "dark";

const THEME_KEY = "paystage.theme";

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private mode: the choice lasts for this page, which is still better than ignoring it.
  }
}

export function SiteHeader({ property }: { property: SiteProperty }) {
  // Language comes from the route, not a prop: the header renders once, in the root layout, and a nested layout that
  // rendered a second one would put two headers on /zh.
  const pathname = usePathname();
  const lang: "en" | "zh" = pathname?.startsWith("/zh") ? "zh" : "en";
  /**
   * #670: the arena carries its own 56 px app bar, so the umbrella header (150 px, and it wraps) does not render there.
   * The row asked for the app bar to *replace* the umbrella nav, not to sit under it — two bars stacked is the state the row
   * exists to end. Hooks above run unconditionally, so the rule-of-hooks order is unchanged.
   */
  const isArena = pathname?.startsWith("/arena") ?? false;
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>("system");
  const [scrolled, setScrolled] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const stored = (localStorage.getItem(THEME_KEY) as Theme | null) ?? "system";
    setTheme(stored);
    applyTheme(stored);
  }, []);

  // Transparent over the hero, solid once content slides under it — otherwise the links sit on top of body copy.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Escape closes the menu; clicking outside does too. A menu that traps focus without a way out is worse than no menu.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [menuOpen]);

  /**
   * `/board` is 402board (#553) — a separate product on its own domain, served from this build so it reuses the
   * settlement query and the committed probe snapshot instead of standing up a second data path. PayStage's site nav
   * belongs to paystage.xyz; rendering it above a board that disclaims every seller would blur which brand is
   * speaking. Placed after every hook, so both branches keep the same hook order.
   */
  if (pathname?.startsWith("/board")) return null;

  /**
   * `/arena` is the402pump — a different property on its own host, and a full-bleed board that owns the whole viewport.
   * PayStage's nav above it would blur which brand is speaking, and a centred header on a page whose entire spec is "no
   * centred container" is the exact thing the reference measured pump.fun not doing. Host-scoped in `middleware.ts`;
   * hidden here so the localhost build renders the same page the game's host does.
   */
  if (pathname?.startsWith("/arena")) return null;

  /**
   * `/mobile` is the deck promo bar's landing page: it carries the deck's own colours and type, not the marketing
   * header. The game host hides this header in the root layout already; this rule covers the same page on localhost
   * and on any host that is not the game's.
   */
  if (pathname === "/mobile") return null;

  if (isArena) return null;

  const config = SITE_NAV[property];
  const mint = property === "mint402";
  const home = lang === "zh" ? (config.homeZh ?? config.home) : config.home;
  const hrefFor = (link: { href: string; hrefZh?: string }) => (lang === "zh" ? link.hrefZh ?? link.href : link.href);

  return (
    <header className="site-header" data-property={property} data-scrolled={scrolled ? "true" : "false"}>
      <div className="site-header-inner">
        <Link className="site-brand" href={home} aria-label={config.brand}>
          {/* The lockup is the generated asset, not a second drawing: the header cannot drift from the favicon.
              It is painted with `currentColor` as a mask, so the same file is ink on paper in light mode and paper
              on ink in dark mode — including /console, which never imports the landing palette. */}
          {mint ? (
            <span className="site-brand-text">mint402</span>
          ) : (
            <span className="site-brand-lockup" aria-hidden="true" />
          )}
        </Link>

        <nav className="site-nav" aria-label={lang === "zh" ? "主导航" : "Primary"}>
          {config.links.map((link) => (
            <Link key={link.href} href={hrefFor(link)}>
              {lang === "zh" ? link.labelZh : link.label}
            </Link>
          ))}
        </nav>

        <div className="site-actions" ref={menuRef}>
          {!mint && (
            <>
              <button
                type="button"
                className="site-icon-button"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={lang === "zh" ? "更多" : "More"}
                onClick={() => setMenuOpen((v) => !v)}
              >
                ⋯
              </button>

              {menuOpen && (
                <div className="site-menu" role="menu">
                  <div className="site-menu-group">
                    <span className="site-menu-label">{lang === "zh" ? "主题" : "Theme"}</span>
                    {(["system", "light", "dark"] as Theme[]).map((option) => (
                      <button
                        key={option}
                        role="menuitemradio"
                        aria-checked={theme === option}
                        className={theme === option ? "is-active" : undefined}
                        onClick={() => {
                          setTheme(option);
                          applyTheme(option);
                        }}
                      >
                        {option === "system" ? (lang === "zh" ? "跟随系统" : "System") : option === "light" ? (lang === "zh" ? "浅色" : "Light") : lang === "zh" ? "深色" : "Dark"}
                      </button>
                    ))}
                  </div>

                  <div className="site-menu-group">
                    <span className="site-menu-label">{lang === "zh" ? "语言" : "Language"}</span>
                    <Link role="menuitemradio" aria-checked={lang === "en"} href="/" className={lang === "en" ? "is-active" : undefined}>
                      English
                    </Link>
                    {/* A real route, not a relabelled page: /zh exists and is translated. */}
                    <Link role="menuitemradio" aria-checked={lang === "zh"} href="/zh" className={lang === "zh" ? "is-active" : undefined}>
                      简体中文
                    </Link>
                  </div>

                  <div className="site-menu-group site-menu-mobile-nav">
                    <span className="site-menu-label">{lang === "zh" ? "导航" : "Navigate"}</span>
                    {config.links.map((link) => (
                      <Link key={link.href} href={hrefFor(link)}>
                        {lang === "zh" ? link.labelZh : link.label}
                      </Link>
                    ))}
                  </div>

                  <div className="site-menu-group">
                    <span className="site-menu-label">{lang === "zh" ? "文档" : "Docs"}</span>
                    <Link href="/privacy">{lang === "zh" ? "隐私" : "Privacy"}</Link>
                    <Link href="/terms">{lang === "zh" ? "条款" : "Terms"}</Link>
                    <Link href="/support">{lang === "zh" ? "支持" : "Support"}</Link>
                    <Link href="/contact">{lang === "zh" ? "联系" : "Contact"}</Link>
                    <Link href="/lists">{lang === "zh" ? "名单" : "Lists"}</Link>
                    <Link href="/glossary">{lang === "zh" ? "术语表" : "Glossary"}</Link>
                    <a href="https://github.com/base-buzz/paystage/blob/main/LIMITS.md">LIMITS.md</a>
                    <a href="https://github.com/base-buzz/paystage">GitHub</a>
                    <a href="https://www.npmjs.com/package/@paystage/mcp">npm</a>
                  </div>
                </div>
              )}

              <WalletChip />
            </>
          )}

          {config.attribution && (
            <span className="site-attribution-line">
              <span aria-hidden="true">by </span>
              <a
                className="site-attribution"
                data-attribution={config.attribution.marker}
                href={config.attribution.href}
                aria-label={`${config.attribution.label} — the maker of ${config.brand}`}
              >
                {config.attribution.label}
              </a>
            </span>
          )}
        </div>
      </div>
    </header>
  );
}

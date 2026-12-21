"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { WalletChip } from "@/components/WalletChip";
import { CreateKeyButton } from "@/components/CreateKeyButton";
import { navForProperty, type PropertyId } from "@/lib/properties";

/**
 * One header, only for properties that explicitly opt in.
 *
 * #1259 inverted this component's default. It used to render the PayStage marketing nav on every host and let each
 * property opt out with a hand-written `return null` — 402board and the402pump.fun had one, mint402 never did, so the
 * funnel wore the parent's nav and every link left the host. `src/lib/properties.json` now maps each host to a
 * property and an explicit `sharedNav` opt-in; the root layout passes the resolved property, and no property means no
 * header. One component still serves every property, driven by its config: a brand and its own nav links.
 *
 * Three controls, and only three on PayStage:
 *   ⋯      theme, language, docs — the things a visitor changes once
 *   wallet the only identity this product has; a chip, not a profile picture, because there is no account
 *
 * mint402 gets its brand, four links that stay on its host, and one explicit "by PayStage" attribution link.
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

export function SiteHeader({ property }: { property?: PropertyId | null }) {
  // Language comes from the route, not a prop: the header renders once, in the root layout, and a nested layout that
  // rendered a second one would put two headers on /zh.
  const pathname = usePathname();
  const lang: "en" | "zh" = pathname?.startsWith("/zh") ? "zh" : "en";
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
   * `/mobile` is the deck promo bar's landing page: it carries the deck's own colours and type, not the marketing
   * header. The game host has no opt-in and never gets a header anyway; this covers the same page on paystage.xyz.
   * Placed after every hook, so every branch keeps the same hook order.
   */
  if (pathname === "/mobile") return null;

  /**
   * Default-deny: no property means no shared header. The host map decides, not this component and not a pathname.
   */
  if (!property) return null;
  const config = navForProperty(property);
  if (!config) return null;

  const langHref = (en: string, zh?: string) => (lang === "zh" && zh ? zh : en);
  const langLabel = (en: string, zh?: string) => (lang === "zh" && zh ? zh : en);

  return (
    <header className="site-header" data-scrolled={scrolled ? "true" : "false"} data-property={property}>
      <div className="site-header-inner">
        <Link
          className="site-brand"
          href={langHref(config.brand.href, config.brand.hrefZh)}
          aria-label={langLabel(config.brand.label, config.brand.labelZh)}
        >
          {/* The lockup is the generated asset, not a second drawing: the header cannot drift from the favicon.
              It is painted with `currentColor` as a mask, so the same file is ink on paper in light mode and paper
              on ink in dark mode — including /console, which never imports the landing palette. */}
          {property === "paystage" ? (
            <span className="site-brand-lockup" aria-hidden="true" />
          ) : (
            <span className="site-brand-text">{langLabel(config.brand.label, config.brand.labelZh)}</span>
          )}
        </Link>

        <nav className="site-nav" aria-label={lang === "zh" ? "主导航" : "Primary"}>
          {config.nav.map((item) => (
            <Link key={item.href} href={langHref(item.href, item.hrefZh)}>
              {langLabel(item.label, item.labelZh)}
            </Link>
          ))}
        </nav>

        <div className="site-actions" ref={menuRef}>
          {config.menu ? (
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

                  {property === "paystage" ? (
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
                  ) : null}

                  {/* The bar hides its primary nav under 720px; the menu carries the property's own destinations. */}
                  <div className="site-menu-group site-menu-mobile-nav">
                    <span className="site-menu-label">{lang === "zh" ? "导航" : "Navigate"}</span>
                    {config.nav.map((item) => (
                      <Link key={item.href} href={langHref(item.href, item.hrefZh)}>
                        {langLabel(item.label, item.labelZh)}
                      </Link>
                    ))}
                  </div>

                  {property === "paystage" ? (
                    <div className="site-menu-group">
                      <span className="site-menu-label">{lang === "zh" ? "文档" : "Docs"}</span>
                      <Link href="/privacy">{lang === "zh" ? "隐私" : "Privacy"}</Link>
                      <Link href="/terms">{lang === "zh" ? "条款" : "Terms"}</Link>
                      <Link href="/support">{lang === "zh" ? "支持" : "Support"}</Link>
                      <Link href="/contact">{lang === "zh" ? "联系" : "Contact"}</Link>
                      <Link href="/lists">{lang === "zh" ? "名单" : "Lists"}</Link>
                      <Link href="/glossary">{lang === "zh" ? "术语表" : "Glossary"}</Link>
                      <Link href="/wallet">{lang === "zh" ? "钱包" : "Wallet"}</Link>
                      <a href="https://github.com/base-buzz/paystage/blob/main/LIMITS.md">LIMITS.md</a>
                      <a href="https://github.com/base-buzz/paystage">GitHub</a>
                      <a href="https://www.npmjs.com/package/@paystage/mcp">npm</a>
                    </div>
                  ) : null}
                </div>
              )}
            </>
          ) : null}

          {config.attribution ? (
            <span className="site-attribution-line">
              <span aria-hidden="true">by </span>
              <a
                className="site-attribution"
                data-attribution={config.attribution.marker}
                href={config.attribution.href}
                rel="noopener noreferrer"
                aria-label={`${config.attribution.label} — the maker of ${config.brand.label}`}
              >
                {config.attribution.label}
              </a>
            </span>
          ) : null}

          {config.wallet ? <WalletChip /> : null}
          <CreateKeyButton property={property === "mint402" ? "mint402.xyz" : "paystage.xyz"} variant="site" />
        </div>
      </div>
    </header>
  );
}

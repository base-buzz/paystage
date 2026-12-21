"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { WalletChip } from "@/components/WalletChip";
import { CreateKeyButton } from "@/components/CreateKeyButton";

/**
 * One header for every route.
 *
 * It used to live inside the landing page, so `/privacy`, `/glossary` and `/try` had no navigation at all. Anchors are
 * now absolute (`/#how`) because the same nav renders on pages that have no such section.
 *
 * Three controls, and only three:
 *   ⋯      theme, language, docs — the things a visitor changes once
 *   wallet the only identity this product has; a chip, not a profile picture, because there is no account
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

export function SiteHeader({ property = "paystage" }: { property?: "paystage" | "mint402" }) {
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

  /**
   * On mint402.xyz the marketing header stays, but its links belong to the marketing site. A relative `/#how` on the
   * funnel host would point at the funnel's own root, where the section does not exist — the header would look fine
   * and navigate nowhere. The brand links home to the funnel; every other link is absolute.
   */
  const mint = property === "mint402";
  const navHref = (path: string) => (mint ? `https://paystage.xyz${path}` : path);

  return (
    <header className="site-header" data-scrolled={scrolled ? "true" : "false"}>
      <div className="site-header-inner">
        <Link className="site-brand" href={mint ? "/" : lang === "zh" ? "/zh" : "/"} aria-label={mint ? "mint402" : "PayStage"}>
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
          <Link href={navHref(lang === "zh" ? "/zh#how" : "/#how")}>{lang === "zh" ? "工作原理" : "How it works"}</Link>
          <Link href={navHref(lang === "zh" ? "/zh#why" : "/#why")}>{lang === "zh" ? "为什么现在" : "Why now"}</Link>
          <Link href={navHref(lang === "zh" ? "/zh#agents" : "/#agents")}>{lang === "zh" ? "面向智能体" : "For agents"}</Link>
          <Link href={navHref("/lists")}>{lang === "zh" ? "名单" : "Lists"}</Link>
          <Link href={navHref("/glossary")}>{lang === "zh" ? "术语表" : "Glossary"}</Link>
          <Link href={navHref("/console")}>{lang === "zh" ? "控制台" : "Console"}</Link>
          <Link href={navHref("/status")}>{lang === "zh" ? "状态" : "Status"}</Link>
          <Link href={navHref("/developers")}>{lang === "zh" ? "开发者" : "Developers"}</Link>
          <Link href={navHref("/verify")}>{lang === "zh" ? "验证" : "Verify"}</Link>
        </nav>

        <div className="site-actions" ref={menuRef}>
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
                <Link role="menuitemradio" aria-checked={lang === "en"} href={navHref("/")} className={lang === "en" ? "is-active" : undefined}>
                  English
                </Link>
                {/* A real route, not a relabelled page: /zh exists and is translated. */}
                <Link role="menuitemradio" aria-checked={lang === "zh"} href={navHref("/zh")} className={lang === "zh" ? "is-active" : undefined}>
                  简体中文
                </Link>
              </div>

              <div className="site-menu-group site-menu-mobile-nav">
                <span className="site-menu-label">{lang === "zh" ? "导航" : "Navigate"}</span>
                <Link href={navHref(lang === "zh" ? "/zh#how" : "/#how")}>{lang === "zh" ? "工作原理" : "How it works"}</Link>
                <Link href={navHref(lang === "zh" ? "/zh#why" : "/#why")}>{lang === "zh" ? "为什么现在" : "Why now"}</Link>
                <Link href={navHref(lang === "zh" ? "/zh#agents" : "/#agents")}>{lang === "zh" ? "面向智能体" : "For agents"}</Link>
                <Link href={navHref("/console")}>{lang === "zh" ? "控制台" : "Console"}</Link>
                <Link href={navHref("/status")}>{lang === "zh" ? "状态" : "Status"}</Link>
                <Link href={navHref("/developers")}>{lang === "zh" ? "开发者" : "Developers"}</Link>
                <Link href={navHref("/verify")}>{lang === "zh" ? "验证" : "Verify"}</Link>
              </div>

              <div className="site-menu-group">
                <span className="site-menu-label">{lang === "zh" ? "文档" : "Docs"}</span>
                <Link href={navHref("/privacy")}>{lang === "zh" ? "隐私" : "Privacy"}</Link>
                <Link href={navHref("/terms")}>{lang === "zh" ? "条款" : "Terms"}</Link>
                <Link href={navHref("/support")}>{lang === "zh" ? "支持" : "Support"}</Link>
                <Link href={navHref("/contact")}>{lang === "zh" ? "联系" : "Contact"}</Link>
                <Link href={navHref("/lists")}>{lang === "zh" ? "名单" : "Lists"}</Link>
                <Link href={navHref("/glossary")}>{lang === "zh" ? "术语表" : "Glossary"}</Link>
                <Link href={navHref("/wallet")}>{lang === "zh" ? "钱包" : "Wallet"}</Link>
                <a href="https://github.com/base-buzz/paystage/blob/main/docs/LIMITS.md">docs/LIMITS.md</a>
              </div>
            </div>
          )}

          <WalletChip />
          <CreateKeyButton property={mint ? "mint402.xyz" : "paystage.xyz"} variant="site" />
        </div>
      </div>
    </header>
  );
}

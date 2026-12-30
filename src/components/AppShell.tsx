"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { BrandMark, IconArrowRight, IconClose, IconMenu } from "@/components/icons";
import { SessionProvider } from "@/components/session";
import { SITE_URL, VOTE_URL } from "@/lib/site-links";

const NAV_LINKS = [
  { href: "/fund", label: "Fund & Issue" },
  { href: "/card", label: "Virtual Card" },
  { href: "/guard", label: "Spend Guard" },
  { href: "/sandbox", label: "Sandbox" },
  { href: "/benchmarks", label: "Benchmarks" },
  { href: "/mcp", label: "Agents / MCP" },
];

const SHARE_TEXT =
  "The Solana virtual card that freezes itself. Fund it from 8 chains in one transfer; it freezes automatically on card-testing charges, unknown merchants, rapid bursts or overspending.";
const GITHUB_URL = "https://github.com/drizzy765/StackCard";

function Chrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const pathShareUrl =
    pathname && pathname !== "/" ? `${SITE_URL}${pathname}` : `${SITE_URL}/`;
  const [shareUrl, setShareUrl] = useState(pathShareUrl);
  const isSandbox = Boolean(pathname?.startsWith("/sandbox"));
  const voteUrl = process.env.NEXT_PUBLIC_VOTE_URL?.trim() || VOTE_URL;

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    try {
      setShareUrl(window.location.href || pathShareUrl);
    } catch {
      setShareUrl(pathShareUrl);
    }
  }, [pathname, pathShareUrl]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  function isActive(href: string): boolean {
    if (href === "/") return pathname === "/";
    if (href === "/fund") return pathname === "/fund";
    return Boolean(pathname?.startsWith(href));
  }

  return (
    <div className="site-shell">
      <header className="site-header">
        <div className="nav-inner">
          <Link href="/" className="brand" aria-label="StackCard home">
            <BrandMark className="brand-mark" />
            <span className="brand-word">StackCard</span>
          </Link>

          <nav className="nav-center" aria-label="Primary">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="nav-link"
                aria-current={isActive(link.href) ? "page" : undefined}
              >
                {link.label}
              </Link>
            ))}
          </nav>

          <div className="nav-actions">
            <a
              href={voteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-outline btn-nav nav-vote-link"
            >
              Vote for StackCard
            </a>
            {isSandbox ? (
              <span className="sandbox-badge">
                <span className="status-dot status-dot-amber" aria-hidden="true" />
                Sandbox · simulated
              </span>
            ) : (
              <>
                <span className="network-pill">
                  <span className="status-dot status-dot-emerald" aria-hidden="true" />
                  Relay quotes live · Vibed sandbox
                </span>
                <Link href="/fund" className="btn btn-gold btn-nav">
                  Issue Virtual Card
                  <IconArrowRight width={14} height={14} />
                </Link>
              </>
            )}
            <button
              type="button"
              className="menu-toggle"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
              aria-controls="mobile-nav-drawer"
              onClick={() => setMenuOpen((open) => !open)}
            >
              {menuOpen ? <IconClose width={20} height={20} /> : <IconMenu width={20} height={20} />}
            </button>
          </div>
        </div>

        {menuOpen ? (
          <>
            <button
              type="button"
              className="drawer-scrim"
              aria-label="Close menu"
              onClick={() => setMenuOpen(false)}
            />
            <div id="mobile-nav-drawer" className="mobile-drawer">
              <nav className="mobile-nav" aria-label="Mobile">
                {NAV_LINKS.map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    className="mobile-nav-link"
                    aria-current={isActive(link.href) ? "page" : undefined}
                    onClick={() => setMenuOpen(false)}
                  >
                    {link.label}
                    <IconArrowRight width={15} height={15} />
                  </Link>
                ))}
              </nav>
              {isSandbox ? (
                <span className="sandbox-badge sandbox-badge-drawer">
                  <span className="status-dot status-dot-amber" aria-hidden="true" />
                  Sandbox · simulated
                </span>
              ) : (
                <>
                  <span className="network-pill sandbox-badge-drawer">
                    <span className="status-dot status-dot-emerald" aria-hidden="true" />
                    Relay quotes live · Vibed sandbox
                  </span>
                  <Link
                    href="/fund"
                    className="btn btn-gold btn-block"
                    onClick={() => setMenuOpen(false)}
                  >
                    Issue Virtual Card
                    <IconArrowRight width={14} height={14} />
                  </Link>
                </>
              )}
              <a
                href={voteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-outline btn-block"
                onClick={() => setMenuOpen(false)}
              >
                Vote for StackCard
              </a>
            </div>
          </>
        ) : null}
      </header>

      <main className="site-main">
        <div className="container">{children}</div>
      </main>

      <footer className="site-footer">
        <div className="container site-footer-inner">
          <span>StackCard · Solana virtual cards issued through Vibed</span>
          <span className="site-footer-links">
            <Link href="/fund">Fund &amp; Issue</Link>
            <Link href="/card">Virtual Card</Link>
            <Link href="/guard">Spend Guard</Link>
            <Link href="/sandbox">Sandbox</Link>
            <Link href="/benchmarks">Benchmarks</Link>
            <Link href="/mcp">Agents / MCP</Link>
            <a
              href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(SHARE_TEXT)}&url=${encodeURIComponent(shareUrl)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Share on X
            </a>
            {voteUrl ? (
              <a href={voteUrl} target="_blank" rel="noopener noreferrer">
                Vote for StackCard
              </a>
            ) : null}
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <Chrome>{children}</Chrome>
    </SessionProvider>
  );
}

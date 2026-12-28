"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { SessionProvider, useSession } from "@/components/session";
import { BrandMark } from "@/components/icons";

const TABS = [
  { href: "/", label: "Issue virtual card" },
  { href: "/card", label: "Virtual card control" },
  { href: "/guard", label: "Spend Guard" },
];

function Chrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { mode, setMode, ready } = useSession();

  return (
    <div className="app-shell">
      <div className="app-ambient" aria-hidden="true" />
      <header className="topbar">
        <Link href="/" className="brand" aria-label="StackCard home">
          <BrandMark className="brand-mark" />
          <span>StackCard</span>
        </Link>

        <nav className="nav-tabs" aria-label="Primary">
          {TABS.map((tab) => {
            const active =
              tab.href === "/" ? pathname === "/" : pathname?.startsWith(tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className="nav-tab"
                aria-current={active ? "page" : undefined}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>

        <div className="topbar-right">
          <div
            className="mode-toggle"
            role="group"
            aria-label="Vibed API mode"
            title="Sandbox uses vbd_test_ keys and costs $0. Live uses vbd_live_ keys and real funds."
          >
            <button
              type="button"
              className={`mode-btn sandbox ${mode === "sandbox" ? "is-active" : ""}`}
              aria-pressed={mode === "sandbox"}
              onClick={() => setMode("sandbox")}
              disabled={!ready}
            >
              Sandbox
            </button>
            <button
              type="button"
              className={`mode-btn live ${mode === "live" ? "is-active" : ""}`}
              aria-pressed={mode === "live"}
              onClick={() => setMode("live")}
              disabled={!ready}
            >
              Live
            </button>
          </div>
        </div>
      </header>

      <main className="app-main">{children}</main>

      <footer className="app-footer">
        <span>
          StackCard routes stablecoins from any chain into Solana USDC and issues a
          Vibed-powered virtual card.
        </span>
        <Link href="/sandbox" className="footer-link">
          30-second sandbox demo
        </Link>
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

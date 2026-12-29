"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { PricingResponse, PricingTier, StatsResponse } from "@/lib/api-types";
import { landingVerifiedStats } from "@/lib/benchmarks-view";
import { apiErrorMessage, stackcardApi } from "@/lib/client/api";
import { formatUsd } from "@/lib/display";
import { standardFirstLoadLabel } from "@/lib/pricing-rules";
import { HERO_PROOF_STATS, SAMPLE_AUDIT_ROWS, landingLiveStats, relayEtaLabel } from "@/lib/site-stats";
import { VirtualCard } from "@/components/VirtualCard";
import {
  IconArrowRight,
  IconBolt,
  IconCheck,
  IconRefresh,
  IconShield,
} from "@/components/icons";

const FUNDING_CHAINS = [
  "Base",
  "Arbitrum",
  "Polygon",
  "Ethereum",
  "TRON",
  "BNB",
  "Gnosis",
  "Hyperliquid",
];

export function LandingView() {
  const [pricing, setPricing] = useState<PricingResponse | null>(null);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [pricingLoading, setPricingLoading] = useState(true);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [demoOpen, setDemoOpen] = useState(false);

  const loadPricing = useCallback(() => {
    setPricingLoading(true);
    setPricingError(null);
    stackcardApi
      .getPricing()
      .then((result) => {
        setPricing(result);
      })
      .catch((error) => {
        setPricingError(apiErrorMessage(error));
      })
      .finally(() => {
        setPricingLoading(false);
      });
  }, []);

  useEffect(() => {
    loadPricing();
  }, [loadPricing]);

  useEffect(() => {
    let cancelled = false;
    stackcardApi
      .getStats()
      .then((result) => {
        if (!cancelled) setStats(result);
      })
      .catch(() => {
        // Leave the live strip hidden when counts cannot be loaded.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!demoOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDemoOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [demoOpen]);

  const online: PricingTier | null = pricing?.tiers.online ?? null;
  const standard: PricingTier | null = pricing?.tiers.standard ?? null;
  const liveStatItems = stats ? landingLiveStats(stats) : [];

  return (
    <div className="landing">
      <section className="hero">
        <div className="hero-copy">
          <span className="hero-eyebrow">
            <span className="status-dot status-dot-gold" aria-hidden="true" />
            Solana USDC settlement · Vibed virtual cards
          </span>
          <h1 className="hero-title">
            The Solana virtual card that{" "}
            <span className="gold-accent">freezes itself.</span>
          </h1>
          <p className="hero-sub">
            Fund it from 8 chains in one transfer, and it freezes automatically on card-testing
            charges, unknown merchants, rapid bursts or overspending.
          </p>
          <div className="hero-actions">
            <Link href="/fund" className="btn btn-gold btn-lg">
              Issue Virtual Card
              <IconArrowRight width={16} height={16} />
            </Link>
            <button
              type="button"
              className="btn btn-outline btn-lg"
              onClick={() => setDemoOpen(true)}
            >
              Watch the 50s demo
            </button>
            <Link href="/sandbox" className="btn btn-ghost btn-lg">
              Try Zero-Cost Sandbox
            </Link>
          </div>
          <dl className="proof-metrics" aria-label="Proof metrics">
            {HERO_PROOF_STATS.map((stat) => (
              <div className="proof-metric" key={stat.label}>
                <dt>{stat.label}</dt>
                <dd className="mono">{stat.value}</dd>
                <span className="proof-metric-source mono">{stat.source}</span>
              </div>
            ))}
          </dl>
        </div>

        <div className="hero-visual">
          <div className="hero-visual-glow" aria-hidden="true" />
          <span className="sample-chip sample-chip-hero">Sample card</span>
          <span className="telemetry-pill telemetry-pill-top">
            <span className="status-dot status-dot-emerald" aria-hidden="true" />
            {`Relay quote ETA ${relayEtaLabel}`}
          </span>
          <VirtualCard showBalance={false} />
          <span className="telemetry-pill telemetry-pill-bottom">
            <IconShield width={14} height={14} />
            Spend Guard · HMAC-SHA256
          </span>
        </div>
      </section>

      <section className="chains-strip" aria-label="Supported funding chains">
        <span className="chains-label">FUND FROM</span>
        <div className="chains-list">
          {FUNDING_CHAINS.map((chain) => (
            <span key={chain} className="chain-name">
              {chain}
            </span>
          ))}
        </div>
        <span className="chains-arrow">
          <IconArrowRight width={14} height={14} />
          Solana settlement
        </span>
      </section>

      {stats ? (
        <section className="live-stats-strip" aria-label="Live Postgres stats">
          {liveStatItems.length === 0 ? (
            <Link href="/fund" className="live-stats-empty">
              Be the first — fund a virtual card →
            </Link>
          ) : (
            <>
              <span className="live-stats-label">Live from Postgres</span>
              <dl className="live-stats-list">
                {liveStatItems.map((item) => (
                  <div className="live-stats-item" key={item.key}>
                    <dt>{item.label}</dt>
                    <dd className="mono">{item.value}</dd>
                    <span className="live-stats-source">live from Postgres</span>
                  </div>
                ))}
              </dl>
            </>
          )}
        </section>
      ) : null}

      <section className="verified-strip" aria-label="Verified benchmarks">
        <div className="verified-strip-main">
          <div className="verified-strip-head">
            <span className="verified-badge">
              <IconCheck width={13} height={13} />
              Verified
            </span>
            <span className="verified-strip-note">
              Headline numbers from <code className="mono">benchmarks/latest.json</code>
            </span>
          </div>
          <dl className="verified-stats">
            {landingVerifiedStats.map((stat) => (
              <div className="verified-stat" key={stat.label}>
                <dt>{stat.label}</dt>
                <dd className="mono">{stat.value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <Link href="/benchmarks" className="btn btn-outline verified-strip-link">
          View full benchmarks
          <IconArrowRight width={14} height={14} />
        </Link>
      </section>

      <section className="landing-section" id="tiers">
        <div className="section-head">
          <span className="section-kicker">Two tiers · Live prices</span>
          <h2>Choose your virtual card tier.</h2>
          <p>
            Prices come live from Vibed&apos;s pricing endpoint. No KYC for either virtual card;
            both settle from exact Solana USDC.
          </p>
        </div>

        {pricingError ? (
          <div className="inline-error" role="alert">
            <span>Live pricing unavailable: {pricingError}</span>
            <button type="button" className="btn btn-sm" onClick={loadPricing}>
              <IconRefresh width={13} height={13} />
              Retry
            </button>
          </div>
        ) : null}

        <div className="tiers-grid">
          <article className="tier-panel">
            <div className="tier-panel-head">
              <div>
                <span className="tier-tag">Online</span>
                <h3>Online Virtual Card</h3>
              </div>
              <span className="pill pill-neutral">No-KYC</span>
            </div>
            <div className="tier-price-block">
              <span className="tier-price mono">
                {online ? formatUsd(online.card_issue_usd) : "—"}
              </span>
              <span className="tier-price-note">one-time issue</span>
            </div>
            <ul className="feature-list">
              <li>
                <IconCheck width={15} height={15} />
                No KYC or phone number
              </li>
              <li>
                <IconCheck width={15} height={15} />
                Top-up fee{" "}
                {online
                  ? `${online.topup_fee_percent}% + ${formatUsd(online.topup_fixed_fee_usd)}`
                  : "—"}
              </li>
              <li>
                <IconCheck width={15} height={15} />
                Minimum load {online ? formatUsd(online.topup_min_usd) : "—"}
              </li>
              <li>
                <IconCheck width={15} height={15} />
                Online checkout only
              </li>
            </ul>
            <Link href="/fund?tier=online" className="btn btn-outline btn-block">
              Issue Online Virtual Card
              <IconArrowRight width={14} height={14} />
            </Link>
          </article>

          <article className="tier-panel tier-panel-featured">
            <div className="tier-panel-head">
              <div>
                <span className="tier-tag">Standard</span>
                <h3>Standard Virtual Card</h3>
              </div>
              <span className="pill pill-gold">Apple Pay &amp; Google Pay</span>
            </div>
            <div className="tier-price-block">
              <span className="tier-price mono">
                {standard ? formatUsd(standard.card_issue_usd) : "—"}
              </span>
              <span className="tier-price-note">one-time issue</span>
            </div>
            <ul className="feature-list">
              <li>
                <IconCheck width={15} height={15} />
                No KYC; E.164 mobile number only
              </li>
              <li>
                <IconCheck width={15} height={15} />
                Apple Pay &amp; Google Pay ready
              </li>
              <li>
                <IconCheck width={15} height={15} />
                Top-up fee {standard ? `${standard.topup_fee_percent}%` : "—"}
              </li>
              <li>
                <IconCheck width={15} height={15} />
                {standard
                  ? standardFirstLoadLabel(standard.topup_min_usd)
                  : "First load minimum —"}
              </li>
            </ul>
            <Link href="/fund?tier=standard" className="btn btn-gold btn-block">
              Issue Standard Virtual Card
              <IconArrowRight width={14} height={14} />
            </Link>
          </article>
        </div>

        <p className="pricing-caption">
          {pricing
            ? `Live Vibed pricing · ${pricing.cached ? "cached briefly" : "fetched now"}${
                pricing.stale ? " · stale fallback" : ""
              }`
            : pricingLoading
              ? "Fetching live Vibed pricing…"
              : "Live pricing unavailable."}
        </p>
      </section>

      <section className="landing-section" id="spend-guard">
        <div className="section-head">
          <span className="section-kicker">Spend Guard</span>
          <h2>Runaway spend stops at the virtual card.</h2>
          <p>
            Signed Vibed webhooks are verified with HMAC-SHA256 before caps and merchant rules
            run. A tripped rule freezes the virtual card automatically.
          </p>
        </div>

        <div className="bento-grid">
          <article className="bento-panel">
            <span className="bento-icon">
              <IconShield width={19} height={19} />
            </span>
            <h3>Spending Caps</h3>
            <p>Per-transaction, daily, and lifetime limits with deterministic cent-based math.</p>
            <div className="bento-preview">
              <div className="bento-row">
                <span>Per-transaction cap</span>
                <span className="mono">Custom</span>
              </div>
              <div className="bento-row">
                <span>Daily cap</span>
                <span className="mono">Custom</span>
              </div>
              <div className="bento-row">
                <span>Lifetime cap</span>
                <span className="mono">Custom</span>
              </div>
            </div>
          </article>

          <article className="bento-panel">
            <span className="bento-icon">
              <IconBolt width={19} height={19} />
            </span>
            <h3>Merchant Allow/Blocklists</h3>
            <p>Case-insensitive merchant and category rules decide what passes before a charge settles.</p>
            <div className="bento-chips">
              <span className="chip chip-allow">OpenAI</span>
              <span className="chip chip-allow">Anthropic</span>
              <span className="chip chip-allow">Cursor</span>
              <span className="chip chip-block">Stake</span>
              <span className="chip chip-block">Gambling</span>
            </div>
            <Link href="/guard" className="text-link">
              Tune Spend Guard
              <IconArrowRight width={13} height={13} />
            </Link>
          </article>

          <article className="bento-panel bento-panel-audit">
            <span className="bento-icon">
              <IconShield width={19} height={19} />
            </span>
            <h3>Signed HMAC-SHA256 Webhook Audit</h3>
            <p>Every delivery verified, timed, and recorded with its guard decision.</p>
            <div className="audit-preview">
              {SAMPLE_AUDIT_ROWS.map((row, index) => (
                <div className="audit-preview-row" key={`${row.event}-${index}`}>
                  <span className="mono">{row.event}</span>
                  <span className="hmac-badge hmac-ok">Verified</span>
                  <span className="sample-chip" title={row.source}>
                    Example
                  </span>
                  <span className="mono" title={row.source}>
                    {row.latency}
                  </span>
                </div>
              ))}
            </div>
            <Link href="/guard" className="text-link">
              Open live audit log
              <IconArrowRight width={13} height={13} />
            </Link>
          </article>
        </div>
      </section>

      <section className="landing-section" id="agents" aria-label="Agents / MCP">
        <div className="surface-panel mcp-cta-panel">
          <div className="mcp-cta-copy">
            <span className="section-kicker">Agents / MCP</span>
            <h2 className="panel-title panel-title-lg">
              Bounded virtual cards for zero-trust agents.
            </h2>
            <p className="mcp-cta-lead">
              stackcard-mcp lets Claude Code, Cursor, and Hermes request bounded virtual cards
              with explicit caps and a merchant allowlist. Micro-probe protection and the
              velocity burst breaker are forced on, and raw PAN/CVV is never returned.
            </p>
          </div>
          <Link href="/mcp" className="btn btn-gold btn-lg">
            Agents can use StackCard via MCP
            <IconArrowRight width={15} height={15} />
          </Link>
        </div>
      </section>

      <div
        className={`modal-backdrop${demoOpen ? "" : " hidden"}`}
        hidden={!demoOpen}
        onClick={(event) => {
          if (event.target === event.currentTarget) setDemoOpen(false);
        }}
      >
        <div
          className="modal demo-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="demo-video-title"
        >
          <div className="modal-head">
            <div>
              <span className="section-kicker">Demo</span>
              <h2 id="demo-video-title" className="modal-title">
                Watch the 50s demo
              </h2>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => setDemoOpen(false)}
              aria-label="Close demo video"
            >
              Close
            </button>
          </div>
          <video
            className="demo-video"
            controls
            preload="none"
            playsInline
            src="/stackcard-ad.mp4"
          >
            Your browser does not support the video tag.
          </video>
        </div>
      </div>
    </div>
  );
}

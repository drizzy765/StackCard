"use client";

import Link from "next/link";
import { useState } from "react";
import { IconArrowRight, IconCheck, IconRefresh, IconShield } from "@/components/icons";
import { Alert, Spinner } from "@/components/ui";
import {
  SANDBOX_SCENARIOS,
  type SandboxChargeResult,
  type SandboxScenarioId,
} from "@/lib/sandbox-scenarios";
import type { GuardReason, GuardRules } from "@/lib/guard/engine";
import { SITE_URL, VOTE_URL } from "@/lib/site-links";

type DemoDecision = {
  action: string;
  reasons: GuardReason[];
  chargeUsd?: number;
  projectedCumulativeUsd?: number;
  projectedDailyUsd?: number;
};

export type DemoResult = {
  scenario?: SandboxScenarioId;
  demo?: string;
  title?: string;
  frozen?: boolean;
  charge_usd?: number;
  limits?: { perChargeCapUsd?: number; lifetimeCapUsd?: number };
  rules?: Partial<GuardRules>;
  decision?: DemoDecision;
  charges?: SandboxChargeResult[];
  note?: string;
  mode?: string;
  livemode?: boolean;
  storage?: string;
};

const SANDBOX_SHARE_URL = `${SITE_URL}/sandbox`;

function formatWholeUsd(value: number): string {
  return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`;
}

export function sandboxVerdict(result: DemoResult): string | null {
  if (!result.frozen || !result.decision) return null;
  const reasons = result.decision.reasons ?? [];
  const charges = result.charges ?? [];
  const frozenCharge = charges.find((charge) => charge.frozen) ?? charges[charges.length - 1];
  const charge = formatWholeUsd(
    result.charge_usd ?? frozenCharge?.amount_usd ?? result.decision.chargeUsd ?? 0,
  );
  const merchant = frozenCharge?.merchant;

  if (reasons.includes("MERCHANT_LOCK_VIOLATION")) {
    const firstAllowed = charges.find((charge) => !charge.frozen);
    const firstText = firstAllowed
      ? `The ${formatWholeUsd(firstAllowed.amount_usd)} charge at ${firstAllowed.merchant} was allowed, then `
      : "";
    const where = merchant ? ` at ${merchant}` : "";
    const lock = result.rules?.singleMerchantLock;
    const lockText = lock
      ? `the ${lock} single-merchant lock`
      : "the single-merchant lock";
    return `${firstText}the ${charge} charge${where} broke ${lockText}, so the virtual card was frozen.`;
  }

  if (reasons.includes("VELOCITY_BURST")) {
    const count = charges.length || 1;
    const maxTx = result.rules?.velocityMaxTx ?? 3;
    const windowSec = result.rules?.velocityWindowSec ?? 60;
    const where = merchant ? ` at ${merchant}` : "";
    return `${charge} charge${where} pushed the virtual card to ${count} charges inside ${windowSec} seconds, above the ${maxTx}-transaction velocity limit, so the virtual card was frozen.`;
  }

  if (reasons.includes("MICRO_PROBE_DETECTED")) {
    const threshold = result.rules?.microProbeThresholdUsd ?? 2;
    const where = merchant ? ` at ${merchant}` : "";
    const ordinal = frozenCharge?.index === 2 ? "second " : "";
    const withinWindow = frozenCharge?.index === 2 ? " within 10 minutes" : "";
    return `${ordinal}${charge} charge${where}${withinWindow} is at or below the ${formatWholeUsd(threshold)} micro-probe threshold, so the virtual card was frozen.`;
  }

  const parts: string[] = [];
  if (
    reasons.includes("PER_TX_CAP_EXCEEDED") &&
    typeof result.limits?.perChargeCapUsd === "number"
  ) {
    parts.push(`your ${formatWholeUsd(result.limits.perChargeCapUsd)} per-charge cap`);
  }
  if (
    reasons.includes("LIFETIME_CAP_EXCEEDED") &&
    typeof result.limits?.lifetimeCapUsd === "number"
  ) {
    parts.push(`your ${formatWholeUsd(result.limits.lifetimeCapUsd)} lifetime cap`);
  }
  if (parts.length === 0) {
    const reasonText = reasons.length > 0 ? ` (${reasons.join(", ")})` : "";
    return `${charge} charge tripped Spend Guard${reasonText}, so the virtual card was frozen.`;
  }
  return `${charge} charge is above ${parts.join(" and ")}, so the virtual card was frozen.`;
}

export function sandboxShareText(result: DemoResult, verdict: string | null): string {
  const option = SANDBOX_SCENARIOS.find((item) => item.id === result.scenario);
  const label = option?.title ?? result.title ?? "Spend Guard";
  const detail = verdict ?? "Spend Guard evaluated the charges.";
  return `StackCard sandbox · ${label}: ${detail} ${SANDBOX_SHARE_URL}`;
}

export function sandboxShareUrl(result: DemoResult, verdict: string | null): string {
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(
    sandboxShareText(result, verdict),
  )}`;
}

export default function SandboxPage() {
  const [scenario, setScenario] = useState<SandboxScenarioId>("overage");
  const [result, setResult] = useState<DemoResult | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedScenario =
    SANDBOX_SCENARIOS.find((item) => item.id === scenario) ?? SANDBOX_SCENARIOS[0]!;
  const verdict = result ? sandboxVerdict(result) : null;

  async function runDemo() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/sandbox/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario }),
      });
      if (!response.ok) throw new Error(`Sandbox demo failed with ${response.status}`);
      const json = (await response.json()) as DemoResult;
      setResult(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sandbox demo failed.");
    } finally {
      setPending(false);
    }
  }

  function resetDemo() {
    setResult(null);
    setError(null);
    setPending(false);
    setScenario("overage");
  }

  return (
    <div className="sandbox-page">
      <header className="page-head">
        <span className="eyebrow eyebrow-amber">Sandbox · simulated · $0</span>
        <h1 className="page-title">Zero-cost virtual card guard demo.</h1>
        <p className="page-lead">
          This route is isolated from live keys. Pick a scenario and watch the real Spend Guard
          engine evaluate a fixed sequence of charges and decide whether to freeze the virtual
          card.
        </p>
      </header>

      <div className="sandbox-grid">
        <section className="surface-panel sandbox-panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Choose a Spend Guard scenario</h2>
              <p className="panel-sub">Local Spend Guard evaluation · zero funds move</p>
            </div>
            <span className="sandbox-badge">
              <span className="status-dot status-dot-amber" aria-hidden="true" />
              Sandbox · simulated
            </span>
          </div>

          <div className="sandbox-scenarios" role="group" aria-label="Sandbox scenarios">
            {SANDBOX_SCENARIOS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`sandbox-scenario${scenario === option.id ? " sandbox-scenario-active" : ""}`}
                aria-pressed={scenario === option.id}
                onClick={() => {
                  setScenario(option.id);
                  setResult(null);
                  setError(null);
                }}
              >
                <span className="sandbox-scenario-title">{option.title}</span>
                <span className="sandbox-scenario-copy">{option.plainEnglish}</span>
              </button>
            ))}
          </div>

          <div className="sandbox-actions">
            <button
              type="button"
              onClick={runDemo}
              disabled={pending}
              className="btn btn-gold btn-lg"
            >
              {pending ? <Spinner /> : <IconShield width={16} height={16} />}
              {pending ? "Running Spend Guard…" : selectedScenario.buttonLabel}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-lg"
              onClick={resetDemo}
            >
              <IconRefresh width={15} height={15} />
              Reset
            </button>
          </div>

          {error ? <Alert tone="danger">{error}</Alert> : null}

          {result ? (
            <div className="sandbox-result">
              <div className="sandbox-result-head">
                <span
                  className={`hmac-badge ${result.frozen ? "hmac-bad" : "hmac-ok"}`}
                >
                  {result.frozen ? "Virtual card frozen" : "Allowed"}
                </span>
                <div className="sandbox-result-actions">
                  <a
                    className="btn btn-sm btn-outline"
                    href={sandboxShareUrl(result, verdict)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Share this freeze on X
                  </a>
                  <a
                    className="btn btn-sm btn-outline"
                    href={VOTE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Vote for StackCard
                  </a>
                </div>
              </div>
              <p className="field-hint sandbox-vote-note">
                Sign in, find StackCard, tap vote
              </p>

              {verdict ? <p className="sandbox-verdict">{verdict}</p> : null}

              {result.charges && result.charges.length > 0 ? (
                <ol className="sandbox-charge-list" aria-label="Sequence of charges">
                  {result.charges.map((charge, index) => (
                    <li
                      key={`${charge.index}-${charge.timestamp ?? index}`}
                      className={`sandbox-charge${charge.frozen ? " sandbox-charge-frozen" : ""}`}
                    >
                      <span className="step-index mono">
                        {String(charge.index ?? index + 1).padStart(2, "0")}
                      </span>
                      <div className="sandbox-charge-copy">
                        <span className="sandbox-charge-title">
                          <strong>{formatWholeUsd(charge.amount_usd)}</strong> at {charge.merchant}
                        </span>
                        <span className="field-hint mono">
                          {charge.timestamp
                            ? `${charge.timestamp.slice(11, 19)} UTC · `
                            : ""}
                          {(charge.reasons ?? charge.decision.reasons).join(" · ") || "allowed"}
                        </span>
                      </div>
                      <span
                        className={`hmac-badge ${charge.frozen ? "hmac-bad" : "hmac-ok"}`}
                      >
                        {charge.frozen ? "Frozen" : "Allowed"}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : null}

              {result.note ? <p className="field-hint">{result.note}</p> : null}
            </div>
          ) : null}
        </section>

        <aside className="sandbox-side">
          <section className="surface-panel sandbox-info-panel">
            <h2 className="panel-title">What this proves</h2>
            <ul className="feature-list">
              <li>
                <IconCheck width={15} height={15} />
                Real Spend Guard decisions on fixed timestamps
              </li>
              <li>
                <IconCheck width={15} height={15} />
                Micro-probe, merchant-lock, velocity and cap checks on the virtual card
              </li>
              <li>
                <IconCheck width={15} height={15} />
                No live keys, no real funds, no wallet needed
              </li>
            </ul>
            <Link href="/guard" className="btn btn-outline btn-block">
              Open Spend Guard
              <IconArrowRight width={14} height={14} />
            </Link>
          </section>
          <section className="surface-panel sandbox-info-panel">
            <h2 className="panel-title">Want the live flow?</h2>
            <p className="field-hint">
              Fund a real Solana virtual card from any supported chain, then protect it with
              Spend Guard caps and merchant rules.
            </p>
            <Link href="/fund" className="btn btn-ghost btn-block">
              Go to Fund &amp; Issue
              <IconArrowRight width={14} height={14} />
            </Link>
          </section>
        </aside>
      </div>
    </div>
  );
}

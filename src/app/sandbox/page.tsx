"use client";

import Link from "next/link";
import { useState } from "react";
import { IconArrowRight, IconCheck, IconShield } from "@/components/icons";
import { Alert, Spinner } from "@/components/ui";

type DemoResult = {
  frozen?: boolean;
  decision?: { action: string; reasons: string[]; chargeUsd?: number; projectedCumulativeUsd?: number };
  note?: string;
};

export default function SandboxPage() {
  const [result, setResult] = useState<DemoResult | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runDemo() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/sandbox/demo", { method: "POST" });
      if (!response.ok) throw new Error(`Sandbox demo failed with ${response.status}`);
      const json = (await response.json()) as DemoResult;
      setResult(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sandbox demo failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="sandbox-page">
      <header className="page-head">
        <span className="eyebrow eyebrow-amber">Sandbox · simulated · $0</span>
        <h1 className="page-title">
          Zero-cost virtual card guard demo.
        </h1>
        <p className="page-lead">
          This route is isolated from live keys. Run the thirty-second demo to simulate a $120
          runaway Cursor/GPU overage and watch the Spend Guard auto-freeze the virtual card.
        </p>
      </header>

      <div className="sandbox-grid">
        <section className="surface-panel sandbox-panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Runaway spend simulation</h2>
              <p className="panel-sub">Local Spend Guard evaluation · zero funds move</p>
            </div>
            <span className="sandbox-badge">
              <span className="status-dot status-dot-amber" aria-hidden="true" />
              Sandbox · simulated
            </span>
          </div>
          <div className="sandbox-steps">
            <div className="sandbox-step">
              <span className="step-index mono">01</span>
              <span>$120 Cursor/GPU overage webhook enters the guard.</span>
            </div>
            <div className="sandbox-step">
              <span className="step-index mono">02</span>
              <span>Per-transaction and lifetime caps trip.</span>
            </div>
            <div className="sandbox-step">
              <span className="step-index mono">03</span>
              <span>The virtual card freezes automatically.</span>
            </div>
          </div>
          <button
            type="button"
            onClick={runDemo}
            disabled={pending}
            className="btn btn-gold btn-lg"
          >
            {pending ? <Spinner /> : <IconShield width={16} height={16} />}
            {pending ? "Running Spend Guard…" : "Simulate $120 Runaway Overage"}
          </button>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {result ? (
            <div className="sandbox-result">
              <div className="sandbox-result-head">
                <span
                  className={`hmac-badge ${result.frozen ? "hmac-bad" : "hmac-ok"}`}
                >
                  {result.frozen ? "Virtual card frozen" : "Allowed"}
                </span>
                <span className="field-hint mono">
                  {result.decision?.reasons?.join(" · ") || "no reasons"}
                </span>
              </div>
              <pre className="code-block">{JSON.stringify(result, null, 2)}</pre>
            </div>
          ) : null}
        </section>

        <aside className="sandbox-side">
          <section className="surface-panel sandbox-info-panel">
            <h2 className="panel-title">What this proves</h2>
            <ul className="feature-list">
              <li>
                <IconCheck width={15} height={15} />
                Deterministic cap checks in integer cents
              </li>
              <li>
                <IconCheck width={15} height={15} />
                Auto-freeze state machine for the virtual card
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

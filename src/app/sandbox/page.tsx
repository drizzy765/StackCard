"use client";

import Link from "next/link";
import { useState } from "react";

type DemoResult = {
  frozen?: boolean;
  decision?: { action: string; reasons: string[] };
  note?: string;
};

export default function SandboxPage() {
  const [result, setResult] = useState<DemoResult | null>(null);
  const [pending, setPending] = useState(false);

  async function runDemo() {
    setPending(true);
    try {
      const response = await fetch("/api/sandbox/demo", { method: "POST" });
      const json = (await response.json()) as DemoResult;
      setResult(json);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="page page-narrow">
      <header className="page-head">
        <span className="eyebrow">Sandbox · vbd_test_ · $0</span>
        <h1 className="page-title">Sandbox virtual card demo</h1>
        <p className="page-lead">
          This route is isolated from live <code className="mono">vbd_live_</code> keys. The
          30-second demo simulates a $120 runaway Cursor/GPU overage and runs the auto-freeze
          guard locally. Live Vibed sandbox charges land on Day 4.
        </p>
      </header>
      <div className="panel panel-pad stack">
        <div className="button-row">
          <button
            type="button"
            onClick={runDemo}
            disabled={pending}
            className="btn btn-primary btn-lg"
          >
            {pending ? "Running guard…" : "Simulate $120 runaway Cursor/GPU overage"}
          </button>
          <Link href="/guard" className="btn">
            Open Spend Guard
          </Link>
        </div>
        {result ? (
          <pre className="code-block">{JSON.stringify(result, null, 2)}</pre>
        ) : null}
      </div>
    </div>
  );
}

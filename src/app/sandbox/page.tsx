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
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-6 px-6 py-12">
      <Link href="/" className="text-sm text-[var(--accent)]">
        Back to StackCard
      </Link>
      <p className="text-sm uppercase tracking-[0.2em] text-[var(--accent)]">
        Sandbox · vbd_test_ · $0
      </p>
      <h1 className="text-3xl font-semibold">Sandbox virtual card demo</h1>
      <p className="text-[var(--muted)]">
        This route is isolated from live <code>vbd_live_</code> keys. The 30-second demo
        simulates a $120 runaway Cursor/GPU overage and runs the auto-freeze guard locally.
        Live Vibed sandbox charges land on Day 4.
      </p>
      <button
        type="button"
        onClick={runDemo}
        disabled={pending}
        className="w-fit rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[#062016] disabled:opacity-60"
      >
        {pending ? "Running guard…" : "Simulate $120 runaway Cursor/GPU overage"}
      </button>
      {result ? (
        <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 text-sm">
          {JSON.stringify(result, null, 2)}
        </pre>
      ) : null}
    </main>
  );
}

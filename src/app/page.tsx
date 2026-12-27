import Link from "next/link";

const PRESETS = [
  { name: "Claude Pro", amount: "$20" },
  { name: "ChatGPT Plus", amount: "$20" },
  { name: "SuperGrok", amount: "$9–$30", note: "15% Vibed cashback" },
  { name: "Cursor", amount: "$20–$100" },
  { name: "OpenRouter / RunPod / Vast.ai", amount: "$25–$50" },
];

const CHAINS = [
  "TRON TRC-20 USDT",
  "Base USDC",
  "BSC USDT",
  "Polygon USDC",
  "Arbitrum USDC",
  "Ethereum USDC",
  "Gnosis USDC",
  "Hyperliquid USDC",
  "Solana USDC direct",
];

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-10 px-6 py-12">
      <header className="flex flex-col gap-4 border-b border-[var(--line)] pb-8">
        <p className="text-sm uppercase tracking-[0.2em] text-[var(--accent)]">
          Vibed hackathon · Bring users to Solana
        </p>
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">StackCard</h1>
        <p className="max-w-3xl text-lg text-[var(--muted)]">
          Convert off-Solana stablecoins into a funded Solana virtual card in one transfer,
          with zero wallet connect and zero KYC. Built for AI and cloud billing, plus a
          runaway-spend auto-freeze guard.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/sandbox"
            className="rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[#062016]"
          >
            Open sandbox virtual card demo
          </Link>
          <a
            href="#gnosis"
            className="rounded-full border border-[var(--line)] px-5 py-2 text-sm text-[var(--foreground)]"
          >
            Migrating from Gnosis Pay?
          </a>
        </div>
      </header>

      <section className="grid gap-4 sm:grid-cols-3">
        <article className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5">
          <h2 className="text-sm uppercase tracking-wide text-[var(--muted)]">Default virtual card</h2>
          <p className="mt-2 text-2xl font-semibold">Online · $10.05</p>
          <p className="mt-2 text-sm text-[var(--muted)]">
            3.8% + $0.10 top-up, $5 minimum load, no KYC, no phone.
          </p>
        </article>
        <article className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5">
          <h2 className="text-sm uppercase tracking-wide text-[var(--muted)]">Optional virtual card</h2>
          <p className="mt-2 text-2xl font-semibold">Standard · $20.10</p>
          <p className="mt-2 text-sm text-[var(--muted)]">
            3% top-up, $10 minimum, E.164 phone only, Apple Pay / Google Pay.
          </p>
        </article>
        <article className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5">
          <h2 className="text-sm uppercase tracking-wide text-[var(--muted)]">Partner fee</h2>
          <p className="mt-2 text-2xl font-semibold">0% during hackathon</p>
          <p className="mt-2 text-sm text-[var(--muted)]">
            Users pay Vibed base cost plus the Relay network fee.
          </p>
        </article>
      </section>

      <section className="grid gap-8 lg:grid-cols-2">
        <div>
          <h2 className="text-xl font-semibold">AI and cloud presets</h2>
          <ul className="mt-4 space-y-2">
            {PRESETS.map((preset) => (
              <li
                key={preset.name}
                className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--card)] px-4 py-3"
              >
                <span>{preset.name}</span>
                <span className="text-sm text-[var(--muted)]">
                  {preset.amount}
                  {preset.note ? ` · ${preset.note}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h2 className="text-xl font-semibold">One transfer, zero wallet connect</h2>
          <p className="mt-3 text-sm text-[var(--muted)]">
            StackCard requests an exact Vibed <code>pay_amount</code> and one-time Solana USDC{" "}
            <code>pay_address</code>, then a Relay <code>EXACT_OUTPUT</code> deposit address on
            the source chain. Send from any wallet or a CEX withdrawal.
          </p>
          <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {CHAINS.map((chain) => (
              <li key={chain} className="rounded-lg border border-[var(--line)] px-3 py-2 text-sm">
                {chain}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="gnosis" className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6">
        <p className="text-sm uppercase tracking-wide text-[var(--warn)]">Preset tab</p>
        <h2 className="mt-2 text-2xl font-semibold">Migrating from Gnosis Pay (Dec 20 shutdown)?</h2>
        <p className="mt-3 max-w-3xl text-[var(--muted)]">
          Bridge Gnosis USDC to a Solana virtual card with the same one-transfer flow. This
          skeleton exposes the preset; live Relay quotes land on Day 2.
        </p>
      </section>

      <section className="rounded-2xl border border-[var(--line)] p-6">
        <h2 className="text-xl font-semibold">Metered-billing auto-freeze guard</h2>
        <p className="mt-3 max-w-3xl text-[var(--muted)]">
          Every verified <code>card.transaction</code> webhook is checked against the cumulative
          spend cap and single-charge limit. On breach, StackCard freezes the virtual card,
          writes an immutable audit event, and keeps 3DS OTP plus 1-click unfreeze available.
        </p>
      </section>

      <section className="rounded-2xl border border-dashed border-[var(--line)] p-6">
        <h2 className="text-xl font-semibold">Bridged to Solana</h2>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Public telemetry stays at zero until a real mainnet settlement exists. Solscan hashes
          and production metrics: TBD after real run.
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div>
            <dt className="text-xs uppercase text-[var(--muted)]">USD bridged</dt>
            <dd className="text-2xl font-semibold">0</dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-[var(--muted)]">Transfers</dt>
            <dd className="text-2xl font-semibold">0</dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-[var(--muted)]">Mainnet virtual card</dt>
            <dd className="text-sm">TBD after real run</dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-[var(--muted)]">Solscan proof</dt>
            <dd className="text-sm">TBD after real run</dd>
          </div>
        </dl>
      </section>
    </main>
  );
}

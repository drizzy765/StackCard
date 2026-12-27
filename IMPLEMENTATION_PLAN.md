# StackCard implementation plan

Window: **28 Dec 2026 – 7 Jan 2027**. Applications close **31 Dec 2026**. Submission deadline: **7 Jan 2027 EOD UTC**.

This repository currently contains the Day 1 skeleton. Later days stay gated on real keys and real runs. Mainnet proofs remain **TBD after real run**.

## Day 1 — 28–29 Dec — Apply, skeleton, sandbox client

- [ ] Submit the Vibed hackathon application before 31 Dec 2026.
- [ ] Create `vbd_test_` and `vbd_live_` keys; store webhook secret.
- [x] Next.js App Router + TypeScript + Tailwind skeleton.
- [x] Postgres schema for `users`, `payment_intents`, `bridge_quotes`, `cards`, `guard_rules`, `webhook_events`, `freeze_audit_logs`.
- [x] Typed Vibed client with `Idempotency-Key` on every POST and dual-mode key selection.
- [x] HMAC-SHA256 webhook verifier and `/api/webhooks/vibed`.
- [x] Unit tests for HMAC tamper rejection, replay idempotency, and guard freezes.

**Gate:** `npm run typecheck`, `npm test`, and `npx tsx scripts/benchmark-guard.ts` pass. No `.env` committed.

## Day 2 — 30 Dec — Relay exact-output deposit addresses

- [ ] Set `RELAY_API_KEY` (deposit-address quotes returned 401 without it on 27 Dec 2026).
- [ ] Execute live `POST /quote/v3` for all eight source chains into a sandbox Vibed `pay_address`.
- [ ] Poll Relay intent status and persist `bridge_quotes`.
- [ ] Keep `/quote` only as a documented deprecated fallback until 23 Feb 2027.

**Gate:** each verified source chain returns a deposit address for an `EXACT_OUTPUT` quote. Record request ids. Do not invent Solscan hashes.

## Day 3 — 31 Dec — Virtual card cockpit + guard

- [ ] Activation polling while `activation_pending` is true.
- [ ] Reveal flow for `GET /cards/{id}?reveal=true` (never log PAN/CVV).
- [ ] Freeze / unfreeze, 3DS OTP panel, Apple/Google Pay `wallet-code` for `standard` virtual cards.
- [ ] Persist guard rules and freeze audit rows in Postgres.

**Gate:** sandbox `card.transaction` over cap freezes the test virtual card and writes one audit row.

## Day 4 — 1 Jan — Interactive sandbox + telemetry

- [ ] 30-second `vbd_test_` demo: quote → simulated pay → virtual card → `$120` Cursor/GPU overage → auto-freeze, $0 real money.
- [ ] Public Bridged to Solana strip reads `telemetry_events` only.

**Gate:** judges can finish the sandbox path without a wallet. Telemetry still shows **TBD after real run** until a live settlement exists.

## Day 5 — 2 Jan — Live mainnet end-to-end

- [ ] Point live routes at `vbd_live_`; keep `/sandbox` on `vbd_test_`.
- [ ] One real transfer (TRON or Base → Solana USDC → online virtual card).
- [ ] Confirm `payment.completed`, card load, OTP, and freeze/unfreeze.

**Gate:** fill README proof slots with real Solscan hashes and card ids. Until then they stay **TBD after real run**.

## Day 6–7 — 3–5 Jan — Real users

- [ ] Issue the first real virtual cards for AI/cloud billing.
- [ ] Gnosis Pay preset outreach.
- [ ] Optional Telegram OTP / freeze alerts if the core loop is stable.

**Gate:** real usage numbers only from actual users. No fabricated counts.

## Day 8 — 6–7 Jan — Submit

- [ ] Submit live URL, repo, and product note by 6 Jan (buffer before 7 Jan EOD UTC).
- [ ] Community Choice vote ask after a completed sandbox demo or a real virtual card.

**Gate:** public live product link works. Submission assets contain no secrets.

## Deep engineering vs over-engineering

| Build (deep engineering) | Cut (over-engineering) |
|---|---|
| Relay `EXACT_OUTPUT` + deposit address into Vibed `pay_address` | Custom bridge, DEX, or settlement contracts |
| HMAC-SHA256 webhooks + Postgres event-id dedup | Tokenomics, staking, DAO contracts |
| Deterministic Auto-Freeze Guard + freeze audit + 1-click unfreeze | MCP server or browser-checkout bot |
| Dual-mode `vbd_test_` / `vbd_live_` isolation | TON, BTC L1, or dozens of unverified chains |
| Transparent fees, virtual card copy, Solscan links after a real run | Native iOS/Android app or Trading Terminal embed |

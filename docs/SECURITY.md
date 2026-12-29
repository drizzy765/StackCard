# Security

Security controls implemented in the StackCard repository, with the code locations that enforce them.

## Webhook HMAC verification

- Endpoint: `POST /api/webhooks/vibed` (`src/app/api/webhooks/vibed/route.ts`).
- The route reads the **raw request body** and the `X-Vibed-Signature` header, then passes them to `handleVibedWebhook` (`src/lib/webhooks/handler.ts`).
- `verifyVibedSignature` (`src/lib/vibed/webhook.ts`) computes HMAC-SHA256 of the raw body with `VIBED_WEBHOOK_SECRET` and compares it to the header using Node's `timingSafeEqual`. Missing or empty secrets/signatures, non-hex headers, length mismatches, and mismatched digests all return `false`.
- A failed signature never reaches event parsing or the guard: the handler writes a rejected `webhook_audit_logs` row with `reasons: ["invalid_signature"]`, `http_status: 401` and returns HTTP 401 `{ "ok": false, "error": "invalid_signature" }`.
- The event envelope (`id`, `type`, `created_at`, `data`) is parsed only after the signature is valid. Versions of the event payload are signed with the same raw-body HMAC; `test.ping` is a signed event that returns HTTP 200 `{ "ok": true, "event": "test.ping" }`.
- `VIBED_WEBHOOK_SECRET` is server-only. If it is not configured, the route returns HTTP 500 `webhook_secret_unconfigured` without processing the event.

Measured in `benchmarks/latest.json`: `spoofed_signature_rejection_percent: 100` (100 forged/tampered HMAC deliveries rejected in Part B, `rejected_401: 100`, `audit_rejected: 100`, `freeze_calls: 0`). See [BENCHMARKS.md](./BENCHMARKS.md).

## Replay deduplication

- After signature verification, the event `id` is checked with `store.hasProcessed(event.id)` and claimed atomically with `store.markProcessed(...)` in `src/lib/webhooks/handler.ts`.
- `webhook_events.event_id` has a unique index (`drizzle/0000_init.sql` and `src/lib/db/schema.ts`). `PostgresWebhookStore.markProcessed` uses `onConflictDoNothing({ target: schema.webhookEvents.eventId })` and returns `"duplicate"` when the insert did not claim the row; `MemoryWebhookStore` tracks processed ids in a set.
- A duplicate delivery writes an audit row with `decision: "duplicate"`, `reasons: ["replayed_event_id"]`, `http_status: 200` and returns HTTP 200 `{ "ok": true, "duplicate": true, "eventId": "..." }` without calling the guard or the freeze API again.
- Freeze calls use the idempotency key `freeze-${event.id}`. If Vibed's freeze call fails, the handler calls `releaseProcessed(event.id)` so a retry with the same event id can re-evaluate and retry the freeze; it returns HTTP 502 `freeze_failed`.
- Measured in `benchmarks/latest.json`: `replay_deduplication_percent: 100` (100 replayed deliveries detected, 0 duplicate freeze calls).

## Card numbers and CVV

No full virtual card numbers or CVVs are stored in Neon or returned by `stackcard-mcp`; the cardholder reveal route is the one explicit on-demand exception described below.

- **Not stored.** No table in `src/lib/db/schema.ts` / `drizzle/*.sql` has a column for a full virtual card number, expiry, or CVV. `users`, `payment_intents`, `bridge_quotes`, `cards`, `guard_rules`, `pending_card_guards`, `webhook_events`, `freeze_audit_logs`, `card_otps`, `webhook_audit_logs`, `telemetry_events`, and `sandbox_visitors` store ids, statuses, amounts, rules, timestamps, audit metadata, and 3DS OTP codes only.
- **Anonymous sandbox counter.** `sandbox_visitors` stores only a SHA-256 hash of a random first-party cookie id and a timestamp. No IP address is read or stored; a missing table or database failure never blocks the sandbox demo.
- **Card lookup is sanitized.** `sanitizeCard()` (`src/lib/vibed/format.ts`) returns only the virtual card id, status, type, `last4`, expiry, balance, wallet method, client reference, activation flag, name/email/created_at from Vibed; it does not include a full card number or CVV.
- **MCP never returns PAN/CVV.** None of the four `stackcard-mcp` tools return a card number, expiry, or CVV, and none call the reveal endpoint. See [MCP.md](./MCP.md).
- **Cardholder reveal is explicit and on demand.** `POST /api/cards/[id]/reveal` (and the `/api/sandbox/cards/[id]/reveal` mirror) proxies Vibed's card-detail reveal response to the cardholder's browser and returns `number`, `cvv`, `expiry`, and `billing_address` when Vibed provides them. The route sets `Cache-Control: no-store, no-cache, must-revalidate`, `Pragma: no-cache`, and `Referrer-Policy: no-referrer`; the code comment states the response is never cached, logged, or persisted, and the UI clears it when the modal closes. If your deployment requires that no HTTP endpoint ever returns card details, disable or gate this cardholder route; StackCard does not claim it is absent.

## Secret handling

- `.env`, `.env.local`, and `.env.*.local` are ignored by git; only `.env.example` is tracked, with `replace_me` placeholders. Never commit real values; `DATABASE_URL`, API keys, webhook secrets, and tokens are never placed in `NEXT_PUBLIC_*` variables.
- Vibed keys are split by mode: `VIBED_TEST_API_KEY` for `/sandbox` and `/api/sandbox/*`, `VIBED_LIVE_API_KEY` (or `VIBED_API_KEY`) for live routes. `assertKeyMatchesMode()` (`src/lib/vibed/client.ts`) rejects a test key on a live path or a live key on a sandbox path before any network request; keys must match the expected prefix for their mode.
- `RELAY_API_KEY` is read server-side and sent only in the `x-api-key` request header from `RelayClient` (`src/lib/relay/client.ts`); it is required for live Relay quotes and is never returned to the browser.
- `VIBED_WEBHOOK_SECRET` is read server-side by `getWebhookSecret()` (`src/lib/runtime.ts`).
- `DATABASE_URL` is read server-side by `src/lib/db/index.ts` and `src/lib/webhooks/store.ts`. With no `DATABASE_URL`, the app uses the in-memory store fallback.
- The standalone MCP/benchmark scripts load local `.env.local` and `.env` through `loadLocalEnv()` (`src/lib/server-env.ts`); existing process environment variables win, then `.env.local`, then `.env`, and values are never logged, returned by tools, or written into benchmark reports. `npm run benchmark` reports credential status only as configuration booleans/skip reasons.
- Client configs documented in the README/`docs/MCP.md` contain environment variable **names** only; keep real keys in local `.env` or a local MCP client config that is not committed.

## Gitleaks git-history scan

A git-history secret scan was run with **gitleaks 8.30.1** (default rules, redacted output) across all refs and commits:

```bash
gitleaks git --no-banner --redact --log-opts="--all"
```

Result: **0 findings**. The scan covers committed git history; the local untracked `.env` is gitignored and was not committed. Re-run the command after adding commits or CI secrets to verify the branch again.

## Reporting an issue

- Non-sensitive bugs: open a GitHub issue on `drizzy765/StackCard` (`https://github.com/drizzy765/StackCard/issues`) or contact the repository owner. Include reproduction steps, branch/commit, request or event id, error code, and expected vs actual behavior.
- Security vulnerabilities: please report privately to the repository owner (for example through GitHub's private vulnerability reporting / Security Advisory for the repository) rather than opening a public issue with exploit details.
- **Never include** `.env` contents, API keys, webhook secrets, `DATABASE_URL`, tokens, full virtual card numbers, expiry, CVV, or personal data in any issue, log, or screenshot.

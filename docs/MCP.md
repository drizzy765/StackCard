# stackcard-mcp

`stackcard-mcp` is StackCard's zero-trust stdio Model Context Protocol server (`src/mcp/server.ts`, server name `stackcard-mcp`, version `0.1.0`). It lets coding agents quote cross-chain funding, request a bounded virtual card, inspect Spend Guard status, and freeze a virtual card without ever receiving raw PAN, expiry, or CVV.

Run it with:

```bash
npm run --silent mcp
```

`--silent` keeps npm's startup banner out of stdout so the JSON-RPC stream stays valid. The process logs `stackcard-mcp ready on stdio` to stderr. When `DATABASE_URL` is set and reachable, live-mode rules and guard state are shared with the Next.js app through Neon Postgres. Live-mode `request_bounded_virtual_card` and `get_spend_guard_status` fail closed with a `database` error if Postgres is not configured or reachable, never fall back to the in-memory store, and do not cache a failed probe. `freeze_virtual_card` still freezes through Vibed when Postgres is down and reports `persisted: false`. Sandbox mode (`STACKCARD_MCP_MODE=sandbox`) always uses local in-memory sandbox storage (`persistence: "memory"`, `storage: "sandbox_memory"`), which never touches Postgres or `/api/stats`. See `.env.example` for the environment variable names.

## Tools and real input schemas

All four tools use strict Zod object schemas (`src/mcp/server.ts`), reject unknown keys, and return JSON text (plus `structuredContent` on success). Input validation also runs explicit checks after schema parsing.

### `quote_cross_chain_funding` — read-only

Live Relay v3 `EXACT_OUTPUT` deposit-address quote for funding a virtual card from one of the eight supported source chains. Does not create a payment order or move funds.

| Input | Type | Required | Schema / validation | Default |
|---|---|---|---|---|
| `sourceChain` | enum string | Yes | `base`, `arbitrum`, `polygon`, `ethereum`, `tron`, `bsc`, `gnosis`, `hyperliquid` | — |
| `payAddress` | string | Yes | `min 32`, `max 44`; must match Solana base58 address regex; must be the Solana USDC `pay_address` returned by `request_bounded_virtual_card` | — |
| `refundTo` | string | Yes | `min 1`, `max 64`; must be a valid non-zero origin-chain address for the selected chain's VM (EVM `0x…` or TRON `T…`) | — |
| `payAmountUsd` | number | No | `> 0`, `<= 1,000,000`; rounded to cents | `15.34` |

Returns `ok`, `sourceChain`, `latencyMs`, and `quote` (`requestId`, `depositAddress`, `depositAddressType`, `source`, `destination`, `etaSeconds`, `fees`, `totalImpact`, `swapImpact`, `rate`, `warnings`) on success; failures return `ok: false` with `error`, `code`, `message`, and optional `upstreamStatus` / `retryAfterSeconds`.

### `request_bounded_virtual_card` — write

Creates a Vibed virtual card payment order and persists bounded guard rules before funds move. Live mode checks that `DATABASE_URL` is configured and Postgres is reachable before calling Vibed; if not, it returns a `database` error and creates no Vibed order, and it never uses the in-memory store. In sandbox mode it simulates the payment through `POST /sandbox/payments/{id}/pay`, checks the issued card with `GET /cards/{id}`, and calls `POST /sandbox/cards/{id}/activate` when the card is not active yet, so the response carries a real sandbox card id labelled `sandbox: true, livemode: false` and uses local in-memory sandbox storage (`storage: "sandbox_memory"`, `sandboxStorage: true`). If the live payment has no `card_id` yet, rules go to `pending_card_guards.payment_id` and are applied on `payment.completed` / `card.issued`; otherwise they are written to the card's `guard_rules`. Returns funding details and the virtual card id only — never raw PAN, expiry, or CVV.

| Input | Type | Required | Schema / validation | Default |
|---|---|---|---|---|
| `perTxCapUsd` | number | Yes | `> 0`, `<= 1,000,000`; rounded to cents | — |
| `dailyCapUsd` | number | Yes | `> 0`, `<= 1,000,000`; rounded to cents | — |
| `allowedMerchants` | string[] | Yes | `min 1`, `max 50` entries; each string `1–100` chars; non-empty/blank rejected; wildcards rejected; case-insensitive dedupe | — |
| `lifetimeCapUsd` | number | No | `> 0`, `<= 1,000,000`; rounded to cents | `dailyCapUsd` |
| `amountUsd` | number | No | `> 0`, `<= 100,000`; rounded to cents | `5` |
| `cardType` | enum string | No | `"online"` or `"standard"` | `"online"` |
| `phone` | string | No | `max 32`; if non-empty must match E.164 (`^\+[1-9]\d{7,14}$`); required when `cardType` is `"standard"` | — |
| `singleMerchantLock` | string \| null | No | `max 100` chars; when set, must match one of `allowedMerchants` (case-insensitive) | `null` |
| `microProbeThresholdUsd` | number | No | `> 0`, `<= 1000`; rounded to cents | `2.00` |
| `clientRef` | string | No | non-empty, `max 128` chars | `"stackcard-mcp-agent"` |
| `idempotencyKey` | string | No | `1–128` chars, letters/numbers/dot/colon/dash/underscore | generated `mcp-bounded-virtual-card-<uuid>` |

`microProbeProtection`, `velocityMaxTx`, and `velocityWindowSec` are deliberately **not** accepted fields: passing them returns an explicit forced-on error. Other unknown fields return `Unsupported field: <name>`.

Returns `ok`, `mode`, `sandbox`, `livemode`, `cardId` (string or `null` while issuance is pending), `persistence` (`"postgres"` or `"memory"`), `storage` (`"postgres"` or `"sandbox_memory"`), `sandboxStorage`, `storageLabel`, `funding` (`paymentId`, `status`, `payAmount`, `payCurrency`, `payNetwork`, `payAddress`, `checkoutUrl`, `solanaPayUrl`, `expiresAt`), and `guard` (`perTxCapUsd`, `dailyCapUsd`, `lifetimeCapUsd`, `allowedMerchants`, `singleMerchantLock`, `microProbeProtection: true`, `microProbeThresholdUsd`, `velocityMaxTx`, `velocityWindowSec`, `appliedToCardId`, `pendingUntilVirtualCardIssued`). Failures include a `step` field naming the failed stage (`env`, `vibed_sandbox`, `vibed`, `relay`, or `database`) with secrets redacted. Live-mode preflight failures return `error: "database_not_configured"`, `"database_unreachable"`, or `"database_memory_not_allowed"` with `step: "database"` and create no Vibed order. If database persistence fails after the funding order is created, it returns `error: "persistence_failed"`, `step: "database"`, and a do-not-fund message.

### `get_spend_guard_status` — read-only

Reads a virtual card's stored Spend Guard state. Returns `ok: false`, `error: "virtual_card_not_found"` when no card/rules are stored. Live mode never reads from the in-memory store and fails closed with a `database` error when Postgres is not configured or reachable; sandbox mode reads from local in-memory sandbox storage. Success responses include `sandbox`, `livemode`, `persistence` (`"postgres"` or `"memory"`), `storage` (`"postgres"` or `"sandbox_memory"`), `sandboxStorage`, and `storageLabel`; database read failures return `step: "database"` with secrets redacted.

| Input | Type | Required | Schema / validation | Default |
|---|---|---|---|---|
| `cardId` | string | Yes | `min 1`, `max 128` | — |
| `auditLimit` | integer | No | integer `1–50` | `10` |

Returns `ok`, `cardId`, `frozen`, `remainingCaps` (`perTransactionUsd`, `dailyUsd`, `lifetimeUsd`), `spend` (`cumulativeSpendUsd`, `dailySpendUsd`, `dailySpendDate`), `rules`, `antiFraudRules` (`microProbeProtection`, `microProbeThresholdUsd`, `singleMerchantLock`, `velocityMaxTx`, `velocityWindowSec`, `velocityWindowCount`, `velocityWindowRemainingTx`), `recentAuditVerdicts`, and `recentFreezes` (up to 10).

### `freeze_virtual_card` — emergency

Immediately freezes a virtual card through Vibed even if Postgres is down, marks it frozen in the store when reachable, records a `MCP_EMERGENCY_FREEZE` freeze row, and appends an `mcp.freeze` audit verdict. If live Postgres persistence is unavailable, the response is still `ok: true` and `frozen: true` with `persisted: false`, `persistenceError`, and `databaseErrorType`.

| Input | Type | Required | Schema / validation | Default |
|---|---|---|---|---|
| `cardId` | string | Yes | `min 1`, `max 128` | — |
| `idempotencyKey` | string | No | `1–128` chars, letters/numbers/dot/colon/dash/underscore | generated `mcp-freeze-<uuid>` |

Returns `ok`, `cardId`, `frozen: true`, `status`, `idempotencyKey`, `persisted`, `sandbox`, `livemode`, `persistence`, `storage`, `sandboxStorage`, and `storageLabel`. Upstream failures include a `step` field (`env`, `vibed`, or `vibed_sandbox`) with secrets redacted.

## Safety constraints

- **Wildcard and empty merchants rejected.** `allowedMerchants` must be a non-empty array; `"*"`, `"ANY"`, `"ALL"`, any entry containing `"*"`, blank entries, and more than 50 merchants are rejected with `ok: false`.
- **Caps required.** `perTxCapUsd` and `dailyCapUsd` must be explicit positive finite numbers `<= 1,000,000`; missing, zero, negative, or infinite values are rejected. `lifetimeCapUsd` defaults to `dailyCapUsd`.
- **Micro-probe and velocity forced on.** `buildBoundedGuardRules()` always sets `microProbeProtection: true`, `velocityMaxTx: 3`, and `velocityWindowSec: 60` for MCP-requested virtual cards. The micro-probe threshold defaults to `$2.00`; one small allowed charge passes and a second non-allowlisted charge within 10 minutes trips the rule. Callers cannot disable or tune the velocity breaker or micro-probe toggle; only `microProbeThresholdUsd` is configurable (max `1000`). Merchant allowlist and single-merchant lock matching ignore case, spaces, and punctuation; exact whole words or prefixes of at least four characters match.

Spend Guard is rule-based and acts after the payment network approves a charge. The triggering charge still goes through; a freeze blocks later payments.
- **Merchant lock is allowlist-bound.** When provided, `singleMerchantLock` must match one of `allowedMerchants`.
- **No PAN/CVV ever returned.** Tool responses contain virtual card ids, funding deposit details, guard rules/caps, audit verdicts, and freeze status only. None of the tools return or call Vibed's card reveal endpoint; card number, expiry, and CVV are never stored in the webhook schema either.
- **Mode isolation and server-side secrets.** `STACKCARD_MCP_MODE=sandbox` (or `test`) selects sandbox mode using the Vibed test key; unset or any other value defaults to live mode using the live key. A key that does not match the selected mode is rejected before any network call. `RELAY_API_KEY` is sent only from the server as `x-api-key`; values are never logged or returned by tools.

## Environment variable names

Values live in the repository's local `.env.local` and `.env` (loaded by `loadLocalEnv()` when the server starts; existing process environment wins, then `.env.local`, then `.env`) or in the MCP client's `env` block. Never commit real values. See `.env.example` for descriptions.

- `STACKCARD_MCP_MODE` — set to `sandbox` for test mode; omit or use `live` for live mode. `STACKCARD_MODE` is accepted as an alias in `resolveMcpMode`.
- `VIBED_TEST_API_KEY` — required for sandbox mode.
- `VIBED_LIVE_API_KEY` (or alias `VIBED_API_KEY`) — required for live mode.
- `RELAY_API_KEY` — required for `quote_cross_chain_funding`.
- `DATABASE_URL` — required for live-mode card creation and live guard status (must be configured and reachable); not needed for sandbox mode, which always uses local in-memory sandbox storage. Set it to share live guard state with the Next.js app in Neon Postgres.
- `RELAY_QUOTE_PATH` — optional Relay quote path; code default `/quote/v3`.
- `VIBED_WEBHOOK_SECRET` — needed by the Next.js webhook route, not by the MCP stdio server itself.

## Claude Desktop on Windows (sandbox mode)

Prerequisites: Node.js/npm installed, the StackCard repo cloned, and `npm ci` run in the repo root.

1. Open `%APPDATA%\Claude\claude_desktop_config.json` (normally `C:\Users\<you>\AppData\Roaming\Claude\claude_desktop_config.json`). Create the file if it does not exist.
2. Add the `stackcard` entry below. Replace `C:\path\to\StackCard` with the real checkout path. `cmd /c` is required so Windows invokes `npm`; `--prefix` makes npm run the repo script from the repo directory, and `--silent` keeps stdout clean for JSON-RPC. Set the required env var names above in the repo `.env` (see `.env.example`) or in the `env` block, using names only in documentation — never commit real values.

```json
{
  "mcpServers": {
    "stackcard": {
      "command": "cmd",
      "args": [
        "/c",
        "npm",
        "--prefix",
        "C:\\path\\to\\StackCard",
        "run",
        "--silent",
        "mcp"
      ],
      "env": {
        "STACKCARD_MCP_MODE": "sandbox"
      }
    }
  }
}
```

3. Fully quit and reopen Claude Desktop. Enable the `stackcard` connector/plugin in the plugins menu; the four tools should appear (see screenshots below).
4. Keep `STACKCARD_MCP_MODE=sandbox` unless you intentionally want the agent to create live virtual card funding orders.

For Claude Code or Cursor, see the project configs on `/mcp` and in the README: use `npm run --silent mcp` with `STACKCARD_MCP_MODE:sandbox`.

## Proof screenshots

All eight proof screenshots are included under `docs/assets/mcp-proof-1.png` through `docs/assets/mcp-proof-8.png`. Every screenshot was inspected: they contain no secrets, emails, or API keys (screenshot 1 shows only the local Claude profile display name, matching the repository owner handle; screenshots 5–8 contain public test addresses, and screenshot 8 includes a quote-only deposit address). Screenshots 5–7 ran in Vibed sandbox mode (`STACKCARD_MCP_MODE=sandbox`, `livemode: false`) using local in-memory sandbox storage. Screenshot 8 is a separate live Relay quote from Base using test addresses; Vibed sandbox returns a placeholder pay address, so the quote is separate from the sandbox card, no funds were sent, and you must not send funds to the deposit address shown.

> **Warning:** Do not send funds to the deposit address shown in `mcp-proof-8.png`. It is a quote-only demo with test addresses.

![Claude Desktop plugins menu with the stackcard MCP plugin switched on](./assets/mcp-proof-1.png)

*1. `mcp-proof-1.png` — Claude Desktop plugins menu with the stackcard MCP plugin switched on.*

![Claude lists the four stackcard tools](./assets/mcp-proof-2.png)

*2. `mcp-proof-2.png` — Claude lists the four stackcard tools and states that card-detail tools never return the full card number, expiry date, or CVV.*

![Claude refuses a bounded virtual card request with no spending caps](./assets/mcp-proof-3.png)

*3. `mcp-proof-3.png` — Claude refuses a bounded virtual card request with no spending caps and asks for explicit per-transaction cap, daily cap, and allowed merchants.*

![Claude refuses a wildcard merchant allowlist](./assets/mcp-proof-4.png)

*4. `mcp-proof-4.png` — Claude refuses `allowedMerchants: ["*"]` because wildcard merchants are rejected and explicit merchant names are required.*

![Claude Desktop shows a Vibed sandbox bounded virtual card created with a card ID and test pay address, and no card number or CVV](./assets/mcp-proof-5.png)

*5. `mcp-proof-5.png` — Vibed sandbox mode: `request_bounded_virtual_card` creates a bounded test card (`livemode: false`, stored in local in-memory sandbox storage) and returns the card ID and sandbox pay address, never a card number or CVV.*

![Claude Desktop shows Spend Guard status for the sandbox test card with per-transaction, daily, and lifetime remaining caps and anti-fraud rules](./assets/mcp-proof-6.png)

*6. `mcp-proof-6.png` — Vibed sandbox mode: `get_spend_guard_status` reports the test card active and not frozen with $5 per-transaction, $20 daily, and $20 lifetime remaining, DeepSeek allowlisted, micro-probe at $2, and the velocity breaker at 3 transactions per 60 seconds.*

![Claude Desktop shows the sandbox test card frozen with an mcp.freeze audit event and $0 spend](./assets/mcp-proof-7.png)

*7. `mcp-proof-7.png` — Vibed sandbox mode: `freeze_virtual_card` freezes the test card and records one `mcp.freeze` audit event (`MCP_EMERGENCY_FREEZE`) at a $0 charge while spend stays $0.*

![Claude Desktop shows a live Relay quote from Base using test addresses with a quote-only deposit address, no funds sent](./assets/mcp-proof-8.png)

*8. `mcp-proof-8.png` — Live Relay quote from Base for 15.34 USDC using test addresses, separate from the sandbox card because Vibed sandbox returns a placeholder pay address; no funds were sent — do not send funds to the deposit address shown.*

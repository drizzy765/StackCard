import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import {
  SOLANA_CHAIN_ID,
  SOLANA_USDC_MINT,
  SOURCE_CHAINS,
  buildExactOutputDepositQuote,
  type SourceChainId,
} from "../src/lib/relay/client";
import { buildBridgeStatusResponse, mapRelayQuote } from "../src/lib/relay/format";
import type { RelayQuoteResponse, RelayRequest } from "../src/lib/relay/client";

/**
 * Live smoke proof:
 *   - Vibed sandbox (vbd_test_) pricing, customer payment, payment status
 *   - Live Relay POST /quote/v3 (x-api-key) for every verified source chain
 *   - Live Relay GET /requests/v3?depositAddress=...&includePendingRequests=true
 *
 * Secrets are loaded from .env (or the process environment) and are never
 * printed, returned, or included in the JSON report.
 */

const DEFAULT_RELAY_BASE = "https://api.relay.link";
const DEFAULT_VIBED_BASE = "https://vibed.cards/api/v1";
const QUOTE_CHAINS: SourceChainId[] = [
  "base",
  "arbitrum",
  "polygon",
  "ethereum",
  "tron",
  "bsc",
  "gnosis",
  "hyperliquid",
];
// Valid non-zero TRON address (base58check). Relay rejects native/zero refund addresses.
const SMOKE_TRON_REFUND_ADDRESS = "TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7";
// Valid Solana address used for Relay quotes when Vibed sandbox returns its fake pay_address.
const SMOKE_SOLANA_RECIPIENT = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

function smokeRefundAddress(chain: { vm: string; chainId: number }): string {
  if (chain.vm === "tvm") {
    return SMOKE_TRON_REFUND_ADDRESS;
  }
  return `0x${chain.chainId.toString(16).padStart(40, "0")}`;
}

function isSolanaAddress(value: string | null): value is string {
  return typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
}

function loadDotEnv(): void {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return;
  }
  try {
    const parsed = parseEnv(readFileSync(envPath, "utf8"));
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  } catch {
    // Unreadable .env is treated like a missing file; the report explains config.
  }
}

function credentialStatus(value: string | undefined): "configured" | "placeholder" | "missing" {
  const trimmed = value?.trim();
  if (!trimmed) return "missing";
  if (trimmed.includes("replace_me")) return "placeholder";
  return "configured";
}

function resolveVibedTestKey(): { key: string | null; source: "VIBED_TEST_API_KEY" | "VIBED_API_KEY" | null } {
  const candidates: Array<["VIBED_TEST_API_KEY" | "VIBED_API_KEY", string | undefined]> = [
    ["VIBED_TEST_API_KEY", process.env.VIBED_TEST_API_KEY],
    ["VIBED_API_KEY", process.env.VIBED_API_KEY],
  ];
  for (const [source, value] of candidates) {
    const trimmed = value?.trim();
    if (trimmed && !trimmed.includes("replace_me") && trimmed.startsWith("vbd_test_")) {
      return { key: trimmed, source };
    }
  }
  return { key: null, source: null };
}

function resolveRelayKey(): string | null {
  const trimmed = process.env.RELAY_API_KEY?.trim();
  if (!trimmed || trimmed.includes("replace_me")) {
    return null;
  }
  return trimmed;
}

async function fetchJson(
  url: string,
  init: RequestInit,
): Promise<{ ok: boolean; status: number; json: unknown; error?: string }> {
  try {
    const response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(25_000),
    });
    const text = await response.text();
    let json: unknown = {};
    if (text) {
      try {
        json = JSON.parse(text) as unknown;
      } catch {
        json = {};
      }
    }
    return { ok: response.ok, status: response.status, json };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      json: {},
      error: error instanceof Error ? error.message : "network_error",
    };
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function feeSummary(quote: RelayQuoteResponse): {
  total_usd: number;
  components: Record<string, { usd: number | null; amount: string | null; amount_formatted: string | null }>;
} {
  let net = 0;
  let hasFee = false;
  const components: Record<string, { usd: number | null; amount: string | null; amount_formatted: string | null }> = {};
  for (const [key, raw] of Object.entries(quote.fees ?? {})) {
    const entry = record(raw);
    if (!("usd" in entry || "amount" in entry || "amountFormatted" in entry)) {
      continue;
    }
    const usd =
      typeof entry.usd === "string" && Number.isFinite(Number(entry.usd))
        ? Number(entry.usd)
        : null;
    if (usd !== null) {
      net += usd;
      hasFee = true;
    }
    components[key] = {
      usd,
      amount: str(entry.amount),
      amount_formatted: str(entry.amountFormatted),
    };
  }
  return {
    total_usd: hasFee ? Number(Math.abs(net).toFixed(6)) : 0,
    components,
  };
}

async function main(): Promise<number> {
  loadDotEnv();

  const relayBase = (process.env.RELAY_API_BASE_URL?.trim() || DEFAULT_RELAY_BASE).replace(/\/$/, "");
  const vibedBase = (process.env.VIBED_API_BASE_URL?.trim() || DEFAULT_VIBED_BASE).replace(/\/$/, "");
  const relayKey = resolveRelayKey();
  const vibedKey = resolveVibedTestKey();

  const credentials = {
    RELAY_API_KEY: credentialStatus(process.env.RELAY_API_KEY),
    VIBED_TEST_API_KEY: credentialStatus(process.env.VIBED_TEST_API_KEY),
    VIBED_API_KEY: credentialStatus(process.env.VIBED_API_KEY),
    vibed_test_key_source: vibedKey.source,
  };

  if (!relayKey || !vibedKey.key) {
    const report = {
      ok: false,
      proof: "unverified",
      generated_at: new Date().toISOString(),
      reason: "credentials_missing_or_placeholder",
      credentials,
      required: {
        RELAY_API_KEY: "live Relay API key (server-side only)",
        VIBED_TEST_API_KEY: "Vibed sandbox key starting with vbd_test_",
      },
      note: "No live request was sent and no placeholder proof was fabricated. Fill .env with real keys and run `npx tsx scripts/smoke-sandbox.ts`.",
    };
    console.log(JSON.stringify(report, null, 2));
    return 2;
  }

  const testKey = vibedKey.key;
  const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // 1. Public Vibed pricing.
  const pricingResult = await fetchJson(`${vibedBase}/pricing`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  const pricingRecord = record(pricingResult.json);
  const onlinePricing = record(pricingRecord.online_card);
  const pricing = {
    ok: pricingResult.ok,
    status: pricingResult.status,
    card_issue_usd: num(pricingRecord.card_issue_usd),
    online_card_issue_usd: num(onlinePricing.card_issue_usd),
    online_topup_fee_percent: num(onlinePricing.topup_fee_percent),
    online_topup_min_usd: num(onlinePricing.topup_min_usd),
    error: pricingResult.error ?? null,
  };

  // 2. Vibed sandbox customer payment.
  const paymentResult = await fetchJson(`${vibedBase}/payments`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${testKey}`,
      "Idempotency-Key": `smoke-payment-${runId}`,
    },
    body: JSON.stringify({
      type: "card",
      amount_usd: 5,
      card_type: "online",
      client_ref: "stackcard_smoke_test",
    }),
  });
  const paymentRecord = record(paymentResult.json);
  const paymentId = str(paymentRecord.id);
  const payAddress = str(paymentRecord.pay_address);
  const payAmount = num(paymentRecord.pay_amount);
  const paymentErrorBody = record(paymentRecord.error);
  const payment = {
    ok: paymentResult.ok && Boolean(paymentId && payAddress && payAmount && payAmount > 0),
    status: paymentResult.status,
    livemode: typeof paymentRecord.livemode === "boolean" ? paymentRecord.livemode : null,
    sandbox_verified: paymentRecord.livemode === false,
    payment_id: paymentId,
    payment_status: str(paymentRecord.status),
    purpose: str(paymentRecord.purpose),
    card_type: str(paymentRecord.card_type),
    amount_usd: num(paymentRecord.amount_usd),
    price_usd: num(paymentRecord.price_usd),
    pay_amount: payAmount,
    pay_currency: str(paymentRecord.pay_currency),
    pay_network: str(paymentRecord.pay_network),
    pay_address: payAddress,
    checkout_url_present: Boolean(str(paymentRecord.checkout_url)),
    expires_at: str(paymentRecord.expires_at),
    error:
      paymentResult.error ??
      (paymentResult.ok
        ? null
        : {
            code: str(paymentErrorBody.code),
            message: str(paymentErrorBody.message),
          }),
  };

  let paymentPoll: {
    ok: boolean;
    status: number;
    payment_status: string | null;
    card_id: string | null;
    error?: string | null;
  } = { ok: false, status: 0, payment_status: null, card_id: null, error: "payment_not_created" };

  if (payment.ok && paymentId) {
    const pollResult = await fetchJson(
      `${vibedBase}/payments/${encodeURIComponent(paymentId)}`,
      {
        method: "GET",
        headers: { Accept: "application/json", Authorization: `Bearer ${testKey}` },
      },
    );
    const pollRecord = record(pollResult.json);
    paymentPoll = {
      ok: pollResult.ok,
      status: pollResult.status,
      payment_status: str(pollRecord.status),
      card_id: str(pollRecord.card_id),
      error: pollResult.error ?? null,
    };
  }

  // 3. Live Relay quotes for every verified source chain.
  // Vibed's sandbox returns a fake "SANDBOX-no-real-address" pay_address, which
  // Relay correctly rejects as an invalid Solana recipient. Use it when valid,
  // otherwise use a valid Solana test recipient so live quotes can be verified.
  const quoteRecipient = isSolanaAddress(payAddress) ? payAddress : SMOKE_SOLANA_RECIPIENT;
  const quoteRecipientSource = isSolanaAddress(payAddress)
    ? "vibed_pay_address"
    : "smoke_test_recipient";
  const relayQuotes: Array<Record<string, unknown>> = [];
  let firstSuccessfulQuote: {
    chain: SourceChainId;
    depositAddress: string;
    quote: RelayQuoteResponse;
    mapped: ReturnType<typeof mapRelayQuote>;
  } | null = null;

  if (payment.ok && payAddress && payAmount) {
    for (const chainId of QUOTE_CHAINS) {
      if (!(chainId in SOURCE_CHAINS)) continue;
      const chain = SOURCE_CHAINS[chainId];
      const refundTo = smokeRefundAddress(chain);
      const payload = buildExactOutputDepositQuote({
        sourceChain: chainId,
        recipient: quoteRecipient,
        payAmountUsd: payAmount,
        // Every deposit-address quote requires a valid non-zero origin-chain refundTo.
        refundTo,
      });
      const quoteResult = await fetchJson(`${relayBase}/quote/v3`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "x-api-key": relayKey,
        },
        body: JSON.stringify(payload),
      });
      const quoteJson = quoteResult.json as RelayQuoteResponse;
      const quoteRecord = record(quoteJson);
      const details = record(quoteRecord.details);
      const currencyIn = record(details.currencyIn);
      const currencyOut = record(details.currencyOut);
      const steps = Array.isArray(quoteRecord.steps) ? quoteRecord.steps : [];
      const firstStep = record(steps[0]);
      const depositAddressObj = record(firstStep.depositAddress);
      const depositAddress = str(depositAddressObj.address);
      const depositAddressType = str(depositAddressObj.type);
      const errorRecord = record(quoteRecord);
      const verified =
        quoteResult.ok &&
        Boolean(depositAddress) &&
        depositAddressType === "strict" &&
        currencyOut.amount !== undefined;

      const entry: Record<string, unknown> = {
        chain: chainId,
        name: chain.name,
        chain_id: chain.chainId,
        token: chain.currencySymbol,
        token_address: chain.currencyAddress,
        status: quoteResult.status,
        verified,
        request_id: str(quoteRecord.requestId),
        refund_to: payload.refundTo,
        user: payload.user,
        deposit_address: depositAddress,
        deposit_address_type: depositAddressType,
        send_amount_base_units: str(currencyIn.amount),
        send_amount_formatted: str(currencyIn.amountFormatted),
        send_amount_usd: str(currencyIn.amountUsd),
        exact_receive_base_units: str(currencyOut.amount),
        exact_receive_formatted: str(currencyOut.amountFormatted),
        exact_receive_usd: str(currencyOut.amountUsd),
        eta_seconds: num(details.timeEstimate),
        fees: feeSummary(quoteJson),
        error: quoteResult.error
          ? quoteResult.error
          : quoteResult.ok
            ? null
            : {
                code: str(errorRecord.errorCode),
                message: str(errorRecord.message),
                request_id: str(errorRecord.requestId),
              },
      };
      relayQuotes.push(entry);

      if (verified && !firstSuccessfulQuote) {
        let mapped: ReturnType<typeof mapRelayQuote> | null = null;
        try {
          mapped = mapRelayQuote(quoteJson, {
            sourceChain: chainId,
            payAddress: quoteRecipient,
            payAmountUsd: payAmount,
          });
        } catch {
          mapped = null;
        }
        if (mapped) {
          firstSuccessfulQuote = {
            chain: chainId,
            depositAddress: depositAddress as string,
            quote: quoteJson,
            mapped,
          };
        }
      }
    }
  }

  // 4. Live Relay request status poll for the first verified deposit address.
  let relayRequestsProof: Record<string, unknown> = {
    ok: false,
    error: "no_verified_relay_quote",
  };
  if (firstSuccessfulQuote) {
    const depositAddress = firstSuccessfulQuote.depositAddress;
    const query = new URLSearchParams({
      depositAddress,
      includePendingRequests: "true",
    });
    const requestsResult = await fetchJson(`${relayBase}/requests/v3?${query.toString()}`, {
      method: "GET",
      headers: { Accept: "application/json", "x-api-key": relayKey },
    });
    const requestsRecord = record(requestsResult.json);
    const requests = Array.isArray(requestsRecord.requests)
      ? (requestsRecord.requests as RelayRequest[])
      : [];
    const mappedStatus = buildBridgeStatusResponse(
      depositAddress,
      requests,
      new Date().toISOString(),
    );
    relayRequestsProof = {
      ok: requestsResult.ok,
      status: requestsResult.status,
      deposit_address: depositAddress,
      chain: firstSuccessfulQuote.chain,
      request_count: requests.length,
      mapped: mappedStatus,
      error: requestsResult.error ?? null,
    };
  }

  const verifiedQuotes = relayQuotes.filter((entry) => entry.verified === true).length;
  const ok =
    pricing.ok &&
    payment.ok &&
    payment.sandbox_verified &&
    paymentPoll.ok &&
    relayQuotes.length === QUOTE_CHAINS.length &&
    verifiedQuotes === QUOTE_CHAINS.length &&
    relayRequestsProof.ok === true;

  const report = {
    ok,
    proof: "relay_quote_v3_and_vibed_sandbox",
    generated_at: new Date().toISOString(),
    mode: "sandbox_vbd_test_",
    credentials,
    endpoints: {
      vibed_base: vibedBase,
      relay_quote: `${relayBase}/quote/v3`,
      relay_requests: `${relayBase}/requests/v3`,
      destination_chain_id: SOLANA_CHAIN_ID,
      destination_currency: SOLANA_USDC_MINT,
      trade_type: "EXACT_OUTPUT",
      use_deposit_address: true,
      refund_to_policy: "valid non-zero origin-chain refundTo required for all deposit-address quotes",
      relay_quote_recipient: quoteRecipient,
      relay_quote_recipient_source: quoteRecipientSource,
      ...(quoteRecipientSource === "smoke_test_recipient"
        ? {
            recipient_note:
              "Vibed sandbox returns a placeholder pay_address (SANDBOX-no-real-address); live Relay quotes use a valid Solana test recipient.",
          }
        : {}),
    },
    pricing,
    vibed_payment: payment,
    vibed_payment_poll: paymentPoll,
    relay_quotes: relayQuotes,
    relay_quote_base_api_mapping: firstSuccessfulQuote?.mapped ?? null,
    relay_requests: relayRequestsProof,
    summary: {
      relay_quotes_total: QUOTE_CHAINS.length,
      relay_quotes_verified: verifiedQuotes,
      payment_created: payment.ok,
      payment_sandbox_verified: payment.sandbox_verified,
      pricing_live: pricing.ok,
      status_poll_verified: relayRequestsProof.ok === true,
    },
  };

  const serialized = JSON.stringify(report, null, 2);
  // Defense in depth: refuse to print the report if a key value somehow leaked in.
  if (serialized.includes(relayKey) || serialized.includes(testKey)) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          proof: "redacted",
          reason: "report_contained_a_secret_and_was_blocked",
        },
        null,
        2,
      ),
    );
    return 1;
  }

  console.log(serialized);
  return ok ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.log(
      JSON.stringify(
        {
          ok: false,
          proof: "unverified",
          reason: "unexpected_smoke_error",
          message: error instanceof Error ? error.message : String(error),
        },
        null,
        2,
      ),
    );
    process.exitCode = 1;
  });

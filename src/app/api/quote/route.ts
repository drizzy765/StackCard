import { NextResponse } from "next/server";
import { isValidNonZeroAddressForVm } from "@/lib/addresses";
import { buildError, errorResponse, mapRelayError, readJsonObject } from "@/lib/http";
import {
  SOURCE_CHAINS,
  assertVerifiedOriginToken,
  isSourceChainId,
  RelayClient,
} from "@/lib/relay/client";
import { RelayApiError, RelayConfigError } from "@/lib/relay/errors";
import { mapRelayQuote } from "@/lib/relay/format";
import { getRuntimeWebhookStore } from "@/lib/webhooks/store";
import type { SourceChainId } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const parsed = await readJsonObject(request);
  if (!parsed.ok) {
    return parsed.response;
  }
  const body = parsed.body;

  const sourceChainRaw = body.sourceChain ?? body.source_chain;
  if (typeof sourceChainRaw !== "string") {
    return errorResponse(
      buildError(
        400,
        "source_chain_required",
        "Choose an origin chain: base, arbitrum, polygon, ethereum, tron, bsc, gnosis, or hyperliquid.",
      ),
    );
  }
  if (sourceChainRaw === "solana") {
    return errorResponse(
      buildError(
        400,
        "solana_direct",
        "Solana USDC pays the Vibed pay_address directly; no Relay quote is needed.",
      ),
    );
  }
  if (!isSourceChainId(sourceChainRaw)) {
    return errorResponse(
      buildError(
        400,
        "unsupported_source_chain",
        `Unsupported source chain: ${sourceChainRaw}. Supported: ${Object.keys(SOURCE_CHAINS).join(", ")}.`,
      ),
    );
  }
  const sourceChain: SourceChainId = sourceChainRaw;
  const source = SOURCE_CHAINS[sourceChain];

  const recipientRaw = body.payAddress ?? body.pay_address ?? body.recipient;
  const recipient = typeof recipientRaw === "string" ? recipientRaw.trim() : "";
  if (!recipient) {
    return errorResponse(
      buildError(
        400,
        "pay_address_required",
        "payAddress (the Solana USDC pay_address from the payment order) is required.",
      ),
    );
  }

  const amountRaw = body.payAmountUsd ?? body.pay_amount_usd ?? body.amountUsd ?? body.amount_usd;
  if (typeof amountRaw !== "number" || !Number.isFinite(amountRaw) || amountRaw <= 0) {
    return errorResponse(
      buildError(400, "invalid_amount", "payAmountUsd must be a positive number."),
    );
  }
  const payAmountUsd = amountRaw;

  const token = typeof body.token === "string" ? body.token : body.originToken;
  const originCurrency =
    typeof body.originCurrency === "string" ? body.originCurrency : body.origin_currency;
  try {
    assertVerifiedOriginToken(
      source,
      typeof token === "string" ? token : null,
      typeof originCurrency === "string" ? originCurrency : null,
    );
  } catch (error) {
    return errorResponse(
      buildError(
        400,
        "unsupported_origin_token",
        error instanceof Error ? error.message : "Unsupported origin token.",
      ),
    );
  }

  const refundToRaw = body.refundTo ?? body.refund_to;
  if (
    refundToRaw === undefined ||
    refundToRaw === null ||
    (typeof refundToRaw === "string" && refundToRaw.trim().length === 0)
  ) {
    return errorResponse(
      buildError(
        400,
        "refund_to_required",
        `A refund address (refundTo) for ${source.name} is required for deposit-address quotes.`,
      ),
    );
  }
  if (typeof refundToRaw !== "string") {
    return errorResponse(
      buildError(400, "invalid_refund_to", "refundTo must be a string address."),
    );
  }
  const refundToCandidate = refundToRaw.trim();
  if (!isValidNonZeroAddressForVm(source.vm, refundToCandidate)) {
    return errorResponse(
      buildError(
        400,
        "invalid_refund_to",
        `refundTo must be a valid non-zero ${source.name} address.`,
      ),
    );
  }
  const refundTo =
    source.vm === "tvm" ? refundToCandidate : refundToCandidate.toLowerCase();

  const userRaw = body.user;
  let user: string | undefined;
  if (userRaw !== undefined && userRaw !== null && userRaw !== "") {
    if (
      typeof userRaw !== "string" ||
      !isValidNonZeroAddressForVm(source.vm, userRaw.trim())
    ) {
      return errorResponse(
        buildError(
          400,
          "invalid_user",
          `user must be a valid non-zero ${source.name} address.`,
        ),
      );
    }
    user = userRaw.trim();
  }

  const relay = new RelayClient();
  let quote;
  try {
    quote = await relay.quoteExactOutputDeposit({
      sourceChain,
      recipient,
      payAmountUsd,
      user,
      refundTo,
    });
  } catch (error) {
    if (error instanceof RelayApiError || error instanceof RelayConfigError) {
      return errorResponse(mapRelayError(error));
    }
    return errorResponse(
      buildError(
        400,
        "invalid_quote_request",
        error instanceof Error ? error.message : "Invalid quote request.",
      ),
    );
  }

  let mapped: ReturnType<typeof mapRelayQuote>;
  try {
    mapped = mapRelayQuote(quote, { sourceChain, payAddress: recipient, payAmountUsd });
  } catch (error) {
    return errorResponse(
      buildError(
        502,
        "relay_invalid_quote",
        error instanceof Error ? error.message : "Relay returned an unusable quote.",
      ),
    );
  }

  try {
    const store = getRuntimeWebhookStore();
    const intent = await store.getPaymentIntentByPayAddress(recipient);
    if (intent) {
      await store.upsertBridgeQuote({
        paymentIntentId: intent.id,
        sourceChain,
        relayRequestId: mapped.requestId,
        depositAddress: mapped.depositAddress,
        destinationMint: mapped.destination.token.mint,
        amountBaseUnits: mapped.destination.exactReceive.baseUnits,
        status: "quoted",
        tradeType: "EXACT_OUTPUT",
        useDepositAddress: true,
      });
    }
  } catch {
    return errorResponse(
      buildError(500, "persistence_failed", "Unable to persist the bridge quote."),
    );
  }

  return NextResponse.json(
    { ok: true, quote: mapped },
    { headers: { "Cache-Control": "no-store" } },
  );
}

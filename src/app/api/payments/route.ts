import { NextResponse } from "next/server";
import { isValidNonZeroAddressForVm } from "@/lib/addresses";
import { createVibedClient, resolveVibedModeFromPath } from "@/lib/vibed/client";
import {
  SOURCE_CHAINS,
  buildExactOutputDepositQuote,
  isSourceChainId,
} from "@/lib/relay/client";

export const runtime = "nodejs";

type PaymentBody = {
  amount_usd?: number;
  card_type?: "online" | "standard";
  source_chain?: string;
  client_ref?: string;
  phone?: string;
  refundTo?: string;
};

export async function POST(request: Request) {
  const mode = resolveVibedModeFromPath(new URL(request.url).pathname);
  const idempotencyKey = request.headers.get("idempotency-key");
  if (!idempotencyKey) {
    return NextResponse.json({ error: "Idempotency-Key header is required" }, { status: 400 });
  }

  const body = (await request.json()) as PaymentBody;
  const amountUsd = body.amount_usd;
  const cardType = body.card_type ?? "online";
  if (typeof amountUsd !== "number" || amountUsd <= 0) {
    return NextResponse.json({ error: "amount_usd is required" }, { status: 400 });
  }
  if (cardType === "standard" && !body.phone) {
    return NextResponse.json({ error: "standard virtual cards require an E.164 phone" }, { status: 400 });
  }

  const sourceChain = body.source_chain ?? "solana";
  if (sourceChain !== "solana" && !isSourceChainId(sourceChain)) {
    return NextResponse.json({ error: "unsupported source chain" }, { status: 400 });
  }

  let refundTo: string | undefined;
  if (sourceChain !== "solana" && isSourceChainId(sourceChain)) {
    const source = SOURCE_CHAINS[sourceChain];
    const candidate = typeof body.refundTo === "string" ? body.refundTo.trim() : "";
    if (!candidate) {
      return NextResponse.json(
        { error: `refundTo is required for ${source.name} deposit-address quotes` },
        { status: 400 },
      );
    }
    if (!isValidNonZeroAddressForVm(source.vm, candidate)) {
      return NextResponse.json(
        { error: `refundTo must be a valid non-zero ${source.name} address` },
        { status: 400 },
      );
    }
    refundTo = candidate;
  }

  try {
    const vibed = createVibedClient(mode);
    const payment = await vibed.createPayment(
      {
        type: "card",
        amount_usd: amountUsd,
        card_type: cardType,
        client_ref: body.client_ref,
        phone: body.phone,
      },
      idempotencyKey,
    );

    if (sourceChain === "solana") {
      return NextResponse.json({
        mode,
        payment,
        settlement: "solana_direct",
        pay_address: payment.pay_address,
        pay_amount: payment.pay_amount,
      });
    }

    const quote = buildExactOutputDepositQuote({
      sourceChain,
      recipient: payment.pay_address,
      payAmountUsd: payment.pay_amount,
      refundTo: refundTo as string,
    });

    return NextResponse.json({
      mode,
      payment,
      settlement: "relay_exact_output_deposit",
      quote,
      note: "Call Relay with RELAY_API_KEY to obtain the source-chain deposit address. Live quote execution is a Day 2 gate.",
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "payment_create_failed",
        hint: "Set VIBED_TEST_API_KEY / VIBED_LIVE_API_KEY. This skeleton does not invent pay_address values.",
      },
      { status: 503 },
    );
  }
}

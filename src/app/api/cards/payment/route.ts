import { NextResponse } from "next/server";
import type { CreatePaymentResponse, PaymentStatusResponse } from "@/lib/api-types";
import { serializeClientRefCookie } from "@/lib/client-ref";
import {
  buildError,
  errorResponse,
  mapVibedError,
  readJsonObject,
  requireIdempotencyKey,
} from "@/lib/http";
import { isSourceChainId } from "@/lib/relay/client";
import {
  createVibedClient,
  resolveVibedModeFromPath,
  type CreatePaymentInput,
  type VibedCardType,
} from "@/lib/vibed/client";
import { sanitizePayment } from "@/lib/vibed/format";
import { getRuntimeWebhookStore } from "@/lib/webhooks/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const E164_RE = /^\+[1-9]\d{7,14}$/;

export async function POST(request: Request) {
  const mode = resolveVibedModeFromPath(new URL(request.url).pathname);
  const idempotencyKey = requireIdempotencyKey(request);
  if (!idempotencyKey) {
    return errorResponse(
      buildError(
        400,
        "idempotency_key_required",
        "Idempotency-Key header is required on POST requests.",
      ),
    );
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) {
    return parsed.response;
  }
  const body = parsed.body;

  const amountUsd = body.amount_usd;
  if (typeof amountUsd !== "number" || !Number.isFinite(amountUsd) || amountUsd <= 0) {
    return errorResponse(
      buildError(400, "invalid_amount", "amount_usd must be a positive number."),
    );
  }

  const cardTypeRaw = body.card_type ?? "online";
  if (cardTypeRaw !== "online" && cardTypeRaw !== "standard") {
    return errorResponse(
      buildError(400, "invalid_card_type", "card_type must be 'online' or 'standard'."),
    );
  }
  const cardType: VibedCardType = cardTypeRaw;

  const clientRef = typeof body.client_ref === "string" ? body.client_ref.trim() : "";
  if (!clientRef) {
    return errorResponse(
      buildError(
        400,
        "client_ref_required",
        "client_ref is required so payments and virtual cards are grouped per user.",
      ),
    );
  }
  if (clientRef.length > 128) {
    return errorResponse(
      buildError(400, "invalid_client_ref", "client_ref must be 128 characters or fewer."),
    );
  }

  const input: CreatePaymentInput = {
    type: "card",
    amount_usd: Math.round(amountUsd * 100) / 100,
    card_type: cardType,
    client_ref: clientRef,
  };

  if (typeof body.email === "string" && body.email.trim()) {
    input.email = body.email.trim().slice(0, 254);
  }
  if (typeof body.name === "string" && body.name.trim()) {
    const name = body.name.trim();
    if (name.length > 50) {
      return errorResponse(
        buildError(400, "invalid_name", "name must be 50 characters or fewer."),
      );
    }
    input.name = name;
  }

  if (cardType === "standard") {
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    if (!phone) {
      return errorResponse(
        buildError(
          400,
          "phone_required",
          "Standard virtual cards require an E.164 mobile number, for example +14155550123.",
        ),
      );
    }
    if (!E164_RE.test(phone)) {
      return errorResponse(
        buildError(
          400,
          "invalid_phone",
          "Enter a valid E.164 mobile number, for example +14155550123.",
        ),
      );
    }
    input.phone = phone;
  }

  const sourceChainRaw = body.source_chain;
  let settlement: CreatePaymentResponse["settlement"] = "solana_direct";
  if (typeof sourceChainRaw === "string" && sourceChainRaw !== "solana") {
    if (!isSourceChainId(sourceChainRaw)) {
      return errorResponse(
        buildError(400, "unsupported_source_chain", "Unsupported source chain."),
      );
    }
    settlement = "relay_exact_output_deposit";
  }

  try {
    const client = createVibedClient(mode);
    const payment = await client.createPayment(input, idempotencyKey);
    await getRuntimeWebhookStore().upsertPaymentIntent({
      idempotencyKey,
      vibedPaymentId: payment.id,
      mode,
      cardType,
      amountUsd: payment.amount_usd ?? input.amount_usd,
      payAmount: typeof payment.pay_amount === "number" ? payment.pay_amount : null,
      payAddress: typeof payment.pay_address === "string" ? payment.pay_address : null,
      status: typeof payment.status === "string" ? payment.status : "waiting",
      expiresAt: typeof payment.expires_at === "string" ? payment.expires_at : null,
      clientRef,
      email: typeof body.email === "string" ? body.email.trim() || null : null,
    });
    const response: CreatePaymentResponse = {
      ok: true,
      mode,
      client_ref: clientRef,
      settlement,
      payment: sanitizePayment(payment),
    };
    return NextResponse.json(response, {
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": serializeClientRefCookie(clientRef),
      },
    });
  } catch (error) {
    return errorResponse(mapVibedError(error));
  }
}

export async function GET(request: Request) {
  const mode = resolveVibedModeFromPath(new URL(request.url).pathname);
  const url = new URL(request.url);
  const paymentId = url.searchParams.get("id")?.trim() ?? "";
  if (!paymentId) {
    return errorResponse(
      buildError(400, "payment_id_required", "id query parameter is required."),
    );
  }

  try {
    const client = createVibedClient(mode);
    const payment = await client.getPayment(paymentId);
    const store = getRuntimeWebhookStore();
    await store.updatePaymentIntent({
      vibedPaymentId: payment.id,
      status: typeof payment.status === "string" ? payment.status : "unknown",
      ...(typeof payment.pay_amount === "number" ? { payAmount: payment.pay_amount } : {}),
      ...(typeof payment.pay_address === "string" ? { payAddress: payment.pay_address } : {}),
      ...(typeof payment.expires_at === "string" ? { expiresAt: payment.expires_at } : {}),
    });
    if (typeof payment.card_id === "string" && payment.card_id) {
      const intent = await store.getPaymentIntentByVibedId(payment.id);
      await store.upsertCardRecord({
        vibedCardId: payment.card_id,
        mode,
        cardType:
          payment.card_type === "online" || payment.card_type === "standard"
            ? payment.card_type
            : "unknown",
        status: "active",
        clientRef: intent?.clientRef ?? undefined,
      });
      try {
        const pending = await store.getPendingGuardRules(payment.id);
        if (pending) {
          await store.setRules(payment.card_id, pending);
          await store.deletePendingGuardRules(payment.id);
        }
      } catch {
        // Pending rules are best-effort and never block payment status polling.
      }
    }
    const response: PaymentStatusResponse = {
      ok: true,
      mode,
      payment: sanitizePayment(payment),
    };
    return NextResponse.json(response, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(mapVibedError(error));
  }
}

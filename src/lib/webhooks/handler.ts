import { createHash } from "node:crypto";
import { evaluateSpendGuard } from "@/lib/guard/engine";
import {
  isApprovedTransaction,
  parseVibedWebhookEvent,
  readCardId,
  readMerchant,
  readTransactionSpendUsd,
  verifyVibedSignature,
} from "@/lib/vibed/webhook";
import type { WebhookStore } from "@/lib/webhooks/store";

export type FreezeCardFn = (cardId: string, idempotencyKey: string) => Promise<void>;

export type HandleWebhookInput = {
  rawBody: string;
  signature: string | null;
  secret: string;
  store: WebhookStore;
  freezeCard: FreezeCardFn;
};

export type HandleWebhookResult = {
  status: number;
  body: {
    ok: boolean;
    duplicate?: boolean;
    frozen?: boolean;
    eventId?: string;
    error?: string;
  };
};

function payloadHash(rawBody: string): string {
  return createHash("sha256").update(rawBody).digest("hex");
}

export async function handleVibedWebhook(
  input: HandleWebhookInput,
): Promise<HandleWebhookResult> {
  if (!verifyVibedSignature(input.rawBody, input.signature, input.secret)) {
    return { status: 401, body: { ok: false, error: "invalid_signature" } };
  }

  let event;
  try {
    event = parseVibedWebhookEvent(input.rawBody);
  } catch (error) {
    return {
      status: 400,
      body: { ok: false, error: error instanceof Error ? error.message : "invalid_event" },
    };
  }

  if (await input.store.hasProcessed(event.id)) {
    return { status: 200, body: { ok: true, duplicate: true, eventId: event.id } };
  }

  const claimed = await input.store.markProcessed({
    eventId: event.id,
    eventType: event.type,
    payloadHash: payloadHash(input.rawBody),
    processedAt: new Date().toISOString(),
  });
  if (claimed === "duplicate") {
    return { status: 200, body: { ok: true, duplicate: true, eventId: event.id } };
  }

  let frozen = false;

  if (event.type === "card.transaction") {
    const cardId = readCardId(event.data);
    const chargeUsd = readTransactionSpendUsd(event.data);
    if (cardId && chargeUsd > 0 && isApprovedTransaction(event.data)) {
      const card = await input.store.getCard(cardId);
      if (card) {
        const decision = evaluateSpendGuard({
          rules: card.rules,
          priorCumulativeSpendUsd: card.cumulativeSpendUsd,
          chargeUsd,
          merchant: readMerchant(event.data),
        });
        await input.store.addSpend(cardId, decision.chargeUsd);
        if (decision.action === "freeze") {
          await input.freezeCard(cardId, `freeze-${event.id}`);
          await input.store.markFrozen(cardId);
          await input.store.recordFreeze({
            cardId,
            eventId: event.id,
            reason: decision.reasons.join(","),
            chargeUsd: decision.chargeUsd,
            projectedCumulativeUsd: decision.projectedCumulativeUsd,
            createdAt: new Date().toISOString(),
          });
          frozen = true;
        }
      }
    }
  }

  if (event.type === "card.otp") {
    const cardId = readCardId(event.data);
    const code = typeof event.data.code === "string" ? event.data.code : null;
    const kind = typeof event.data.kind === "string" ? event.data.kind : "payment_3ds";
    if (cardId && code) {
      await input.store.recordOtp(cardId, code, kind);
    }
  }

  return {
    status: 200,
    body: { ok: true, duplicate: false, frozen, eventId: event.id },
  };
}

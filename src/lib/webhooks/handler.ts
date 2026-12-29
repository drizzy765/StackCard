import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { WebhookAuditEntry } from "@/lib/api-types";
import { evaluateSpendGuard, isMerchantAllowed } from "@/lib/guard/engine";
import { DEFAULT_GUARD_RULES } from "@/lib/guard/rules";
import {
  isApprovedTransaction,
  parseVibedWebhookEvent,
  readCardId,
  readCategory,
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
  /** Deterministic evaluation clock (epoch ms); defaults to Date.now(). */
  nowMs?: number;
};

export type GuardSummary = {
  action: "allow" | "freeze" | "ignored";
  reasons: string[];
  chargeUsd: number;
  projectedCumulativeUsd?: number;
  projectedDailyUsd?: number;
};

export type HandleWebhookResult = {
  status: number;
  body: {
    ok: boolean;
    duplicate?: boolean;
    frozen?: boolean;
    eventId?: string;
    event?: string;
    error?: string;
    guard?: GuardSummary | null;
  };
};

function payloadHash(rawBody: string): string {
  return createHash("sha256").update(rawBody).digest("hex");
}

function roundMs(ms: number): number {
  return Math.round(ms * 10000) / 10000;
}

function readPaymentId(data: Record<string, unknown>): string | null {
  if (typeof data.payment_id === "string" && data.payment_id.length > 0) {
    return data.payment_id;
  }
  const payment = data.payment;
  if (payment && typeof payment === "object" && !Array.isArray(payment)) {
    const id = (payment as Record<string, unknown>).id;
    if (typeof id === "string" && id.length > 0) {
      return id;
    }
  }
  return null;
}

function readPaymentAmount(data: Record<string, unknown>): number | undefined {
  const payment = data.payment && typeof data.payment === "object" && !Array.isArray(data.payment)
    ? data.payment as Record<string, unknown>
    : null;
  const amount = data.amount_usd ?? payment?.amount_usd;
  return typeof amount === "number" && Number.isFinite(amount) && amount > 0 ? amount : undefined;
}

function defaultsForLoadedAmount(amountUsd: number | undefined) {
  if (typeof amountUsd !== "number" || !Number.isFinite(amountUsd) || amountUsd <= 0) {
    return DEFAULT_GUARD_RULES;
  }
  const cap = Math.round(amountUsd * 100) / 100;
  return {
    ...DEFAULT_GUARD_RULES,
    cumulativeCapUsd: Math.max(DEFAULT_GUARD_RULES.cumulativeCapUsd, cap),
    singleChargeLimitUsd: cap,
    dailyCapUsd: cap,
  };
}

export async function applyCardGuardRules(
  store: WebhookStore,
  paymentId: string | null,
  cardId: string,
  amountUsd?: number,
): Promise<void> {
  const pending = paymentId ? await store.getPendingGuardRules(paymentId) : null;
  const loadedAmountKnown = typeof amountUsd === "number" && Number.isFinite(amountUsd) && amountUsd > 0;
  await store.applyIssuedRules(cardId, pending ?? defaultsForLoadedAmount(amountUsd), {
    isDefault: pending === null,
    replaceDefault: pending !== null || loadedAmountKnown,
  });
  if (pending && paymentId) await store.deletePendingGuardRules(paymentId);
}

export async function handleVibedWebhook(
  input: HandleWebhookInput,
): Promise<HandleWebhookResult> {
  const nowMs =
    typeof input.nowMs === "number" && Number.isFinite(input.nowMs)
      ? input.nowMs
      : Date.now();
  const receivedAt = new Date(nowMs).toISOString();
  const hmacStart = performance.now();
  const signatureValid = verifyVibedSignature(input.rawBody, input.signature, input.secret);
  const hmacVerifyMs = roundMs(performance.now() - hmacStart);

  const auditBase = {
    id: randomUUID(),
    receivedAt,
    eventId: null as string | null,
    eventType: null as string | null,
    cardId: null as string | null,
    livemode: null as boolean | null,
    signatureValid,
    hmacVerifyMs,
    guardDecisionMs: 0,
    chargeUsd: 0,
    merchant: null as string | null,
    category: null as string | null,
  };

  if (!signatureValid) {
    await input.store.recordAudit({
      ...auditBase,
      decision: "rejected",
      reasons: ["invalid_signature"],
      httpStatus: 401,
    });
    return { status: 401, body: { ok: false, error: "invalid_signature" } };
  }

  let event;
  try {
    event = parseVibedWebhookEvent(input.rawBody);
  } catch (error) {
    await input.store.recordAudit({
      ...auditBase,
      decision: "error",
      reasons: ["invalid_event"],
      httpStatus: 400,
    });
    return {
      status: 400,
      body: { ok: false, error: error instanceof Error ? error.message : "invalid_event" },
    };
  }

  if (event.type === "test.ping") {
    await input.store.recordAudit({
      ...auditBase,
      eventId: event.id,
      eventType: event.type,
      livemode: event.livemode ?? null,
      decision: "ignored",
      reasons: ["test_ping"],
      httpStatus: 200,
    });
    return { status: 200, body: { ok: true, event: "test.ping" } };
  }

  if (await input.store.hasProcessed(event.id)) {
    await input.store.recordAudit({
      ...auditBase,
      eventId: event.id,
      eventType: event.type,
      cardId: readCardId(event.data),
      livemode: event.livemode ?? null,
      decision: "duplicate",
      reasons: ["replayed_event_id"],
      httpStatus: 200,
    });
    return { status: 200, body: { ok: true, duplicate: true, eventId: event.id } };
  }

  const claimed = await input.store.markProcessed({
    eventId: event.id,
    eventType: event.type,
    payloadHash: payloadHash(input.rawBody),
    processedAt: new Date().toISOString(),
  });
  if (claimed === "duplicate") {
    await input.store.recordAudit({
      ...auditBase,
      eventId: event.id,
      eventType: event.type,
      cardId: readCardId(event.data),
      livemode: event.livemode ?? null,
      decision: "duplicate",
      reasons: ["replayed_event_id"],
      httpStatus: 200,
    });
    return { status: 200, body: { ok: true, duplicate: true, eventId: event.id } };
  }

  let frozen = false;
  let guardSummary: GuardSummary | null = null;
  let auditDecision: WebhookAuditEntry["decision"] = "ignored";
  let auditReasons: string[] = [];
  let auditChargeUsd = 0;
  let auditMerchant: string | null = null;
  let auditCategory: string | null = null;
  let guardDecisionMs = 0;
  const cardId = readCardId(event.data);

  if (event.type === "card.transaction") {
    const chargeUsd = readTransactionSpendUsd(event.data);
    const merchant = readMerchant(event.data);
    const category = readCategory(event.data);
    auditChargeUsd = chargeUsd;
    auditMerchant = merchant;
    auditCategory = category;

    if (cardId && chargeUsd > 0 && isApprovedTransaction(event.data)) {
      const card = await input.store.getCard(cardId);
      if (card && card.frozen) {
        auditDecision = "ignored";
        auditReasons = ["card_already_frozen"];
        guardSummary = {
          action: "ignored",
          reasons: ["card_already_frozen"],
          chargeUsd,
        };
      } else if (card) {
        const guardStart = performance.now();
        const decision = evaluateSpendGuard({
          rules: card.rules,
          priorCumulativeSpendUsd: card.cumulativeSpendUsd,
          priorDailySpendUsd: card.dailySpendUsd,
          chargeUsd,
          merchant,
          category,
          recentTransactionTimestamps: card.recentTransactionTimestamps,
          recentMicroProbeTimestamps: card.recentMicroProbeTimestamps,
          nowMs,
        });
        guardDecisionMs = roundMs(performance.now() - guardStart);
        const rawProbeThreshold = card.rules.microProbeThresholdUsd;
        const probeThreshold = typeof rawProbeThreshold === "number" &&
          Number.isFinite(rawProbeThreshold) && rawProbeThreshold > 0 ? rawProbeThreshold : 2;
        const isMicroProbeCandidate = card.rules.microProbeProtection !== false &&
          decision.chargeUsd <= probeThreshold &&
          !isMerchantAllowed(merchant, card.rules.merchantAllowlist);

        if (decision.action === "freeze") {
          try {
            await input.freezeCard(cardId, `freeze-${event.id}`);
          } catch {
            // Release the claim so Vibed's retry with the same event id
            // evaluates the guard again and retries the freeze.
            await input.store.releaseProcessed(event.id);
            await input.store.recordAudit({
              ...auditBase,
              eventId: event.id,
              eventType: event.type,
              cardId,
              livemode: event.livemode ?? null,
              guardDecisionMs,
              decision: "error",
              reasons: ["freeze_failed", ...decision.reasons],
              chargeUsd: decision.chargeUsd,
              merchant,
              category,
              httpStatus: 502,
            });
            return {
              status: 502,
              body: {
                ok: false,
                error: "freeze_failed",
                frozen: false,
                eventId: event.id,
                guard: {
                  action: "freeze",
                  reasons: decision.reasons,
                  chargeUsd: decision.chargeUsd,
                  projectedCumulativeUsd: decision.projectedCumulativeUsd,
                  projectedDailyUsd: decision.projectedDailyUsd,
                },
              },
            };
          }

          await input.store.addSpend(cardId, decision.chargeUsd);
          await input.store.recordTransactionTimestamp(cardId, nowMs);
          if (isMicroProbeCandidate) await input.store.recordMicroProbeTimestamp(cardId, nowMs);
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
          auditDecision = "freeze";
          auditReasons = decision.reasons;
          guardSummary = {
            action: "freeze",
            reasons: decision.reasons,
            chargeUsd: decision.chargeUsd,
            projectedCumulativeUsd: decision.projectedCumulativeUsd,
            projectedDailyUsd: decision.projectedDailyUsd,
          };
        } else {
          await input.store.addSpend(cardId, decision.chargeUsd);
          await input.store.recordTransactionTimestamp(cardId, nowMs);
          if (isMicroProbeCandidate) await input.store.recordMicroProbeTimestamp(cardId, nowMs);
          auditDecision = "allow";
          auditReasons = [];
          guardSummary = {
            action: "allow",
            reasons: [],
            chargeUsd: decision.chargeUsd,
            projectedCumulativeUsd: decision.projectedCumulativeUsd,
            projectedDailyUsd: decision.projectedDailyUsd,
          };
        }
      } else {
        auditReasons = ["no_guard_rules"];
        guardSummary = {
          action: "ignored",
          reasons: ["no_guard_rules"],
          chargeUsd,
        };
      }
    } else if (!isApprovedTransaction(event.data)) {
      auditReasons = ["declined_transaction"];
      guardSummary = { action: "ignored", reasons: auditReasons, chargeUsd };
    } else if (chargeUsd <= 0) {
      auditReasons = ["no_debit"];
    } else {
      auditReasons = ["missing_card_id"];
    }
  } else if (event.type === "card.otp") {
    const code = typeof event.data.code === "string" ? event.data.code : null;
    const kind = typeof event.data.kind === "string" ? event.data.kind : "payment_3ds";
    if (cardId && code) {
      await input.store.recordOtp(cardId, code, kind);
      auditReasons = ["otp_stored"];
    } else {
      auditReasons = ["otp_incomplete"];
    }
  } else if (event.type === "payment.completed") {
    if (cardId) {
      const paymentObject =
        event.data.payment &&
        typeof event.data.payment === "object" &&
        !Array.isArray(event.data.payment)
          ? (event.data.payment as Record<string, unknown>)
          : null;
      const cardTypeRaw = event.data.card_type ?? paymentObject?.card_type;
      const paymentId = readPaymentId(event.data);
      try {
        const intent = paymentId ? await input.store.getPaymentIntentByVibedId(paymentId) : null;
        await input.store.upsertCardRecord({
          vibedCardId: cardId,
          mode: event.livemode === false ? "sandbox" : "live",
          cardType: typeof cardTypeRaw === "string" ? cardTypeRaw : "unknown",
          status: "active",
          clientRef: intent?.clientRef ?? undefined,
        });
        await applyCardGuardRules(input.store, paymentId, cardId, intent?.amountUsd ?? readPaymentAmount(event.data));
      } catch {
        await input.store.releaseProcessed(event.id);
        return { status: 502, body: { ok: false, error: "guard_rules_apply_failed", eventId: event.id } };
      }
    }
    auditReasons = ["payment_completed"];
  } else if (event.type === "card.issued") {
    if (cardId) {
      const paymentId = readPaymentId(event.data);
      try {
        const intent = paymentId ? await input.store.getPaymentIntentByVibedId(paymentId) : null;
        await input.store.upsertCardRecord({
          vibedCardId: cardId,
          mode: event.livemode === false ? "sandbox" : "live",
          cardType:
            typeof event.data.card_type === "string" ? event.data.card_type : "unknown",
          status:
            typeof event.data.status === "string" ? event.data.status : "active",
          clientRef: intent?.clientRef ?? undefined,
        });
        await applyCardGuardRules(input.store, paymentId, cardId, intent?.amountUsd ?? readPaymentAmount(event.data));
      } catch {
        await input.store.releaseProcessed(event.id);
        return { status: 502, body: { ok: false, error: "guard_rules_apply_failed", eventId: event.id } };
      }
    }
    auditReasons = ["virtual_card_issued"];
  } else if (event.type === "card.failed") {
    auditReasons = ["virtual_card_failed"];
  }

  await input.store.recordAudit({
    ...auditBase,
    eventId: event.id,
    eventType: event.type,
    cardId,
    livemode: event.livemode ?? null,
    guardDecisionMs,
    decision: auditDecision,
    reasons: auditReasons,
    chargeUsd: auditChargeUsd,
    merchant: auditMerchant,
    category: auditCategory,
    httpStatus: 200,
  });

  return {
    status: 200,
    body: { ok: true, duplicate: false, frozen, eventId: event.id, guard: guardSummary },
  };
}

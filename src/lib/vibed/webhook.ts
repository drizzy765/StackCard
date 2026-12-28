import { createHmac, timingSafeEqual } from "node:crypto";

export const VIBED_SIGNATURE_HEADER = "x-vibed-signature";
export const VIBED_EVENT_HEADER = "x-vibed-event";
export const VIBED_TEST_HEADER = "x-vibed-test";

export const VIBED_EVENT_TYPES = [
  "payment.completed",
  "payment.failed",
  "payment.expired",
  "payment.underpaid",
  "card.issued",
  "card.failed",
  "card.transaction",
  "card.otp",
  "topup.completed",
  "topup.failed",
  "balance.low",
  "test.ping",
] as const;

export type VibedEventType = (typeof VIBED_EVENT_TYPES)[number] | string;

export type VibedWebhookEvent = {
  id: string;
  type: VibedEventType;
  created_at: string;
  livemode?: boolean;
  data: Record<string, unknown>;
};

export function signVibedPayload(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

/**
 * Constant-time HMAC-SHA256 verification of X-Vibed-Signature.
 * Returns false for missing, truncated, or non-hex signatures instead of throwing.
 */
export function verifyVibedSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
): boolean {
  if (!secret || !signatureHeader) {
    return false;
  }

  const provided = signatureHeader.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(provided)) {
    return false;
  }

  const expected = signVibedPayload(rawBody, secret);
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, providedBuf);
}

export function parseVibedWebhookEvent(rawBody: string): VibedWebhookEvent {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody) as unknown;
  } catch {
    throw new Error("Invalid webhook JSON");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid webhook envelope");
  }

  const event = parsed as Record<string, unknown>;
  if (typeof event.id !== "string" || event.id.length === 0) {
    throw new Error("Webhook event is missing id");
  }
  if (typeof event.type !== "string" || event.type.length === 0) {
    throw new Error("Webhook event is missing type");
  }
  if (typeof event.created_at !== "string" || event.created_at.length === 0) {
    throw new Error("Webhook event is missing created_at");
  }
  if (!event.data || typeof event.data !== "object" || Array.isArray(event.data)) {
    throw new Error("Webhook event is missing data");
  }

  return {
    id: event.id,
    type: event.type,
    created_at: event.created_at,
    livemode: typeof event.livemode === "boolean" ? event.livemode : undefined,
    data: event.data as Record<string, unknown>,
  };
}

export function readCardId(data: Record<string, unknown>): string | null {
  if (typeof data.card_id === "string" && data.card_id.length > 0) {
    return data.card_id;
  }
  const payment = data.payment;
  if (payment && typeof payment === "object" && !Array.isArray(payment)) {
    const cardId = (payment as Record<string, unknown>).card_id;
    if (typeof cardId === "string" && cardId.length > 0) {
      return cardId;
    }
  }
  return null;
}

export function readTransactionSpendUsd(data: Record<string, unknown>): number {
  const raw = data.amount_usd;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return 0;
  }
  // Vibed reports purchases as negative amounts.
  return raw < 0 ? Math.abs(raw) : 0;
}

export function readMerchant(data: Record<string, unknown>): string | null {
  if (typeof data.merchant === "string") return data.merchant;
  if (typeof data.description === "string") return data.description;
  return null;
}

export function readCategory(data: Record<string, unknown>): string | null {
  if (typeof data.category === "string" && data.category.trim().length > 0) {
    return data.category;
  }
  if (typeof data.merchant_category === "string" && data.merchant_category.trim().length > 0) {
    return data.merchant_category;
  }
  return null;
}

export function isApprovedTransaction(data: Record<string, unknown>): boolean {
  if (typeof data.status === "string") {
    const status = data.status.toLowerCase();
    if (status === "declined" || status === "failed") {
      return false;
    }
  }
  if (typeof data.outcome === "string" && data.outcome.toLowerCase() === "declined") {
    return false;
  }
  return true;
}

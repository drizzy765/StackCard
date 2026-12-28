import type { PaymentSummary, SanitizedCard } from "@/lib/api-types";
import type { VibedCard, VibedPayment } from "@/lib/vibed/client";

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Whitelist payment fields returned to the browser. */
export function sanitizePayment(payment: VibedPayment): PaymentSummary {
  return {
    id: payment.id,
    status: typeof payment.status === "string" ? payment.status : "unknown",
    purpose: stringOrNull(payment.purpose),
    card_type:
      payment.card_type === "online" || payment.card_type === "standard"
        ? payment.card_type
        : null,
    card_id: stringOrNull(payment.card_id),
    amount_usd: numberOrNull(payment.amount_usd) ?? 0,
    price_usd: numberOrNull(payment.price_usd),
    fee_usd: numberOrNull(payment.fee_usd),
    pay_amount: numberOrNull(payment.pay_amount) ?? 0,
    pay_currency: typeof payment.pay_currency === "string" ? payment.pay_currency : "USDC",
    pay_network: typeof payment.pay_network === "string" ? payment.pay_network : "solana",
    pay_address: typeof payment.pay_address === "string" ? payment.pay_address : "",
    checkout_url: stringOrNull(payment.checkout_url),
    solana_pay_url: stringOrNull(payment.solana_pay_url),
    expires_at: stringOrNull(payment.expires_at),
    livemode: typeof payment.livemode === "boolean" ? payment.livemode : null,
    received_usdc: numberOrNull(payment.received_usdc),
    error: stringOrNull(payment.error),
  };
}

/**
 * Whitelist virtual card fields returned to the browser. Never forwards
 * number, cvv, billing_address, or details_url.
 */
export function sanitizeCard(card: VibedCard): SanitizedCard {
  return {
    id: card.id,
    status: typeof card.status === "string" ? card.status : "unknown",
    type: typeof card.type === "string" ? card.type : null,
    last4: stringOrNull(card.last4),
    expiry: stringOrNull(card.expiry),
    balance_usd: numberOrNull(card.balance_usd),
    balance_as_of: stringOrNull(card.balance_as_of),
    frozen: card.frozen === true,
    wallet_method: stringOrNull(card.wallet_method),
    client_ref: stringOrNull(card.client_ref),
    activation_pending: card.activation_pending === true,
    first_topup_min_usd: numberOrNull(card.first_topup_min_usd),
    name: stringOrNull(card.name),
    email: stringOrNull(card.email),
    created_at: stringOrNull(card.created_at),
  };
}

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatUsd(
  value: number | null | undefined,
  options?: { precise?: boolean },
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  if (options?.precise && value !== 0 && Math.abs(value) < 0.01) {
    return `$${value.toFixed(4)}`;
  }
  return usdFormatter.format(value);
}

export function shorten(value: string, head = 6, tail = 4): string {
  if (!value) return "";
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) {
    return "—";
  }
  if (seconds < 60) {
    return `~${Math.max(1, Math.round(seconds))} sec`;
  }
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.round(seconds % 60);
  return remainder ? `~${minutes} min ${remainder} sec` : `~${minutes} min`;
}

export function parseListInput(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function formatList(list: string[] | null | undefined): string {
  return (list ?? []).join(", ");
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function relativeTime(iso: string, nowMs: number): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const diffSeconds = Math.max(0, Math.round((nowMs - then) / 1000));
  if (diffSeconds < 5) return "just now";
  if (diffSeconds < 60) return `${diffSeconds}s ago`;
  const minutes = Math.floor(diffSeconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ago`;
}

export function formatCodeKind(kind: string): string {
  if (kind.toLowerCase() === "payment_3ds") {
    return "3-D Secure payment check";
  }
  return kind
    .replace(/_/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function paymentStatusLabel(status: string): string {
  switch (status) {
    case "waiting":
      return "Waiting for payment";
    case "paid":
      return "Payment received";
    case "processing":
      return "Loading virtual card";
    case "completed":
      return "Virtual card issued";
    case "failed":
      return "Payment failed";
    case "expired":
      return "Payment expired";
    case "underpaid":
      return "Underpaid";
    default:
      return status;
  }
}

export function isPaymentTerminal(status: string): boolean {
  return ["completed", "failed", "expired", "underpaid"].includes(status);
}

export function guardReasonLabel(reason: string): string {
  switch (reason) {
    case "PER_TX_CAP_EXCEEDED":
    case "single_charge_limit":
      return "Per-transaction cap";
    case "LIFETIME_CAP_EXCEEDED":
    case "cumulative_cap":
      return "Lifetime cap";
    case "DAILY_CAP_EXCEEDED":
    case "daily_cap":
      return "Daily cap";
    case "MERCHANT_BLOCKED":
    case "merchant_blocked":
      return "Merchant blocked";
    case "MICRO_PROBE_DETECTED":
      return "Micro-probe / card-testing";
    case "MERCHANT_LOCK_VIOLATION":
      return "Single-merchant lock";
    case "VELOCITY_BURST":
      return "Velocity burst";
    case "merchant_not_allowed":
      return "Merchant not on allowlist";
    case "category_not_allowed":
      return "Category not on allowlist";
    case "category_blocked":
      return "Category blocked";
    case "invalid_signature":
      return "Invalid HMAC signature";
    case "replayed_event_id":
      return "Duplicate event";
    case "no_guard_rules":
      return "No Spend Guard rules";
    case "declined_transaction":
      return "Declined charge";
    case "no_debit":
      return "No charge amount";
    case "missing_card_id":
      return "Missing virtual card id";
    case "freeze_failed":
      return "Vibed freeze failed";
    case "card_already_frozen":
      return "Virtual card already frozen";
    case "invalid_event":
      return "Malformed event";
    case "otp_stored":
      return "Verification code stored";
    case "otp_incomplete":
      return "Incomplete verification code";
    case "payment_completed":
      return "Payment completed";
    case "virtual_card_issued":
      return "Virtual card issued";
    case "virtual_card_failed":
      return "Virtual card failed";
    case "test_ping":
      return "Test ping";
    case "MCP_EMERGENCY_FREEZE":
      return "Emergency freeze";
    default:
      return reason.replace(/_/g, " ");
  }
}

/** True for the canonical uppercase trigger codes surfaced in audit tables. */
export function isCanonicalGuardReason(reason: string): boolean {
  return (
    reason === "PER_TX_CAP_EXCEEDED" ||
    reason === "LIFETIME_CAP_EXCEEDED" ||
    reason === "DAILY_CAP_EXCEEDED" ||
    reason === "MERCHANT_BLOCKED" ||
    reason === "MICRO_PROBE_DETECTED" ||
    reason === "MERCHANT_LOCK_VIOLATION" ||
    reason === "VELOCITY_BURST"
  );
}

export function guardDecisionLabel(decision: string): string {
  switch (decision) {
    case "allow":
      return "Allowed";
    case "freeze":
      return "Auto-frozen";
    case "ignored":
      return "Ignored";
    case "duplicate":
      return "Duplicate";
    case "rejected":
      return "Rejected";
    case "error":
      return "Freeze failed";
    default:
      return decision;
  }
}

export function newIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

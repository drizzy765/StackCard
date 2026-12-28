import type {
  PricingExample,
  PricingResponse,
  PricingTier,
  VibedPricingRaw,
} from "@/lib/api-types";
import { VIBED_API_BASE_URL } from "@/lib/vibed/client";

export const PRICING_CACHE_TTL_MS = 60_000;
export const VIBED_PRICING_URL = `${VIBED_API_BASE_URL}/pricing`;

type PricingSnapshot = Omit<PricingResponse, "cached" | "stale">;

type PricingCacheEntry = {
  snapshot: PricingSnapshot;
  fetchedAtMs: number;
};

const globalCache = globalThis as typeof globalThis & {
  __stackcardPricingCache?: PricingCacheEntry;
  __stackcardPricingInFlight?: Promise<PricingSnapshot>;
};

export function clearPricingCache(): void {
  delete globalCache.__stackcardPricingCache;
  delete globalCache.__stackcardPricingInFlight;
}

function examples(value: unknown): PricingExample[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      amount_usd: Number(item.amount_usd),
      you_pay_usd: Number(item.you_pay_usd),
    }))
    .filter(
      (item) => Number.isFinite(item.amount_usd) && Number.isFinite(item.you_pay_usd),
    );
}

function finiteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return value;
}

function validatePricing(raw: unknown): VibedPricingRaw {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Vibed pricing response is malformed");
  }
  const record = raw as Record<string, unknown>;
  const online = record.online_card;
  if (!online || typeof online !== "object" || Array.isArray(online)) {
    throw new Error("Vibed pricing response is missing online_card");
  }
  const onlineRecord = online as Record<string, unknown>;
  const requiredStandard = [
    "card_issue_usd",
    "topup_fee_percent",
    "topup_fixed_fee_usd",
    "topup_min_usd",
  ];
  const requiredOnline = [
    "card_issue_usd",
    "topup_fee_percent",
    "topup_fixed_fee_usd",
    "topup_min_usd",
  ];
  for (const key of requiredStandard) {
    if (finiteNumber(record[key]) === null) {
      throw new Error(`Vibed pricing is missing ${key}`);
    }
  }
  for (const key of requiredOnline) {
    if (finiteNumber(onlineRecord[key]) === null) {
      throw new Error(`Vibed pricing is missing online_card.${key}`);
    }
  }
  return raw as VibedPricingRaw;
}

function buildTiers(raw: VibedPricingRaw): PricingResponse["tiers"] {
  const online: PricingTier = {
    card_type: "online",
    label: "Online virtual card",
    description:
      "Pays online only. No KYC, no phone number, and no Apple Pay or Google Pay.",
    card_issue_usd: raw.online_card.card_issue_usd,
    topup_fee_percent: raw.online_card.topup_fee_percent,
    topup_fixed_fee_usd: raw.online_card.topup_fixed_fee_usd,
    topup_min_usd: raw.online_card.topup_min_usd,
    topup_max_usd: null,
    examples: examples(raw.online_card.examples),
    kyc_required: false,
    phone_required: false,
    wallet_method: "online_checkout",
    wallets: [],
  };
  const standard: PricingTier = {
    card_type: "standard",
    label: "Standard virtual card",
    description:
      "Adds to Apple Pay and Google Pay. No KYC; an E.164 mobile number is required.",
    card_issue_usd: raw.card_issue_usd,
    topup_fee_percent: raw.topup_fee_percent,
    topup_fixed_fee_usd: raw.topup_fixed_fee_usd,
    topup_min_usd: raw.topup_min_usd,
    topup_max_usd: raw.topup_max_usd ?? null,
    examples: examples(raw.examples),
    kyc_required: false,
    phone_required: true,
    wallet_method: "link",
    wallets: ["Apple Pay", "Google Pay"],
  };
  return { online, standard };
}

function buildSnapshot(raw: VibedPricingRaw, fetchedAtMs: number): PricingSnapshot {
  return {
    ok: true,
    source: VIBED_PRICING_URL,
    fetched_at: new Date(fetchedAtMs).toISOString(),
    currency: typeof raw.currency === "string" ? raw.currency : "USD",
    tiers: buildTiers(raw),
    raw,
  };
}

async function fetchUpstream(
  fetchImpl: typeof fetch,
  nowMs: number,
): Promise<PricingSnapshot> {
  let response: Response;
  try {
    response = await fetchImpl(VIBED_PRICING_URL, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
  } catch {
    throw new Error("Vibed pricing is unreachable");
  }
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = text ? (JSON.parse(text) as unknown) : {};
  } catch {
    throw new Error("Vibed pricing returned malformed JSON");
  }
  if (!response.ok) {
    throw new Error(`Vibed pricing failed with ${response.status}`);
  }
  return buildSnapshot(validatePricing(parsed), nowMs);
}

/**
 * Fetch live Vibed pricing with a short in-memory cache and in-flight
 * request coalescing. On upstream failure, a stale cached snapshot is served
 * if one exists.
 */
export async function getVibedPricing(options?: {
  fetchImpl?: typeof fetch;
  now?: () => number;
}): Promise<PricingResponse> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const nowMs = options?.now?.() ?? Date.now();
  const cached = globalCache.__stackcardPricingCache;

  if (cached && nowMs - cached.fetchedAtMs < PRICING_CACHE_TTL_MS) {
    return { ...cached.snapshot, cached: true, stale: false };
  }

  try {
    if (!globalCache.__stackcardPricingInFlight) {
      globalCache.__stackcardPricingInFlight = fetchUpstream(fetchImpl, nowMs);
    }
    const snapshot = await globalCache.__stackcardPricingInFlight;
    globalCache.__stackcardPricingCache = { snapshot, fetchedAtMs: nowMs };
    return { ...snapshot, cached: false, stale: false };
  } catch (error) {
    if (cached) {
      return { ...cached.snapshot, cached: true, stale: true };
    }
    throw error;
  } finally {
    delete globalCache.__stackcardPricingInFlight;
  }
}

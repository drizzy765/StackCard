import type { GuardRulesPayload } from "@/lib/api-types";
import type { GuardRules } from "@/lib/guard/engine";

export const DEFAULT_GUARD_RULES: GuardRulesPayload = {
  cumulativeCapUsd: 200,
  singleChargeLimitUsd: 25,
  dailyCapUsd: 50,
  merchantAllowlist: [],
  merchantBlocklist: [],
  categoryAllowlist: [],
  categoryBlocklist: [],
};

const MAX_LIST_ITEMS = 50;
const MAX_ITEM_LENGTH = 100;

function parseCap(
  value: unknown,
  field: string,
  options: { optional: boolean },
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (value === undefined || value === null || value === "") {
    if (options.optional) {
      return { ok: true, value: null };
    }
    return { ok: false, error: `${field} is required` };
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return { ok: false, error: `${field} must be a positive number` };
  }
  if (value > 10_000_000) {
    return { ok: false, error: `${field} is too large` };
  }
  return { ok: true, value: Math.round(value * 100) / 100 };
}

function parseList(
  value: unknown,
  field: string,
): { ok: true; value: string[] } | { ok: false; error: string } {
  if (value === undefined || value === null) {
    return { ok: true, value: [] };
  }
  let entries: unknown[];
  if (typeof value === "string") {
    entries = value.split(/[\n,]/);
  } else if (Array.isArray(value)) {
    entries = value;
  } else {
    return { ok: false, error: `${field} must be an array of strings` };
  }
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const entry of entries) {
    if (typeof entry !== "string") {
      return { ok: false, error: `${field} must contain only strings` };
    }
    const trimmed = entry.trim();
    if (!trimmed) {
      continue;
    }
    if (trimmed.length > MAX_ITEM_LENGTH) {
      return { ok: false, error: `${field} entries must be ${MAX_ITEM_LENGTH} characters or fewer` };
    }
    const key = trimmed.toUpperCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    cleaned.push(trimmed);
  }
  if (cleaned.length > MAX_LIST_ITEMS) {
    return { ok: false, error: `${field} supports at most ${MAX_LIST_ITEMS} entries` };
  }
  return { ok: true, value: cleaned };
}

export function parseGuardRulesInput(
  input: unknown,
): { ok: true; rules: GuardRulesPayload } | { ok: false; error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "Guard rules must be a JSON object" };
  }
  const record = input as Record<string, unknown>;

  const single = parseCap(record.singleChargeLimitUsd, "singleChargeLimitUsd", {
    optional: false,
  });
  if (!single.ok) return single;

  const daily = parseCap(record.dailyCapUsd, "dailyCapUsd", { optional: true });
  if (!daily.ok) return daily;

  const cumulativeInput =
    record.cumulativeCapUsd === undefined
      ? DEFAULT_GUARD_RULES.cumulativeCapUsd
      : record.cumulativeCapUsd;
  const cumulative = parseCap(cumulativeInput, "cumulativeCapUsd", {
    optional: false,
  });
  if (!cumulative.ok) return cumulative;

  const merchantAllowlist = parseList(record.merchantAllowlist, "merchantAllowlist");
  if (!merchantAllowlist.ok) return merchantAllowlist;
  const merchantBlocklist = parseList(record.merchantBlocklist, "merchantBlocklist");
  if (!merchantBlocklist.ok) return merchantBlocklist;
  const categoryAllowlist = parseList(record.categoryAllowlist, "categoryAllowlist");
  if (!categoryAllowlist.ok) return categoryAllowlist;
  const categoryBlocklist = parseList(record.categoryBlocklist, "categoryBlocklist");
  if (!categoryBlocklist.ok) return categoryBlocklist;

  const autoFreeze =
    typeof record.autoFreeze === "boolean" ? record.autoFreeze : undefined;

  return {
    ok: true,
    rules: {
      cumulativeCapUsd: cumulative.value as number,
      singleChargeLimitUsd: single.value as number,
      dailyCapUsd: daily.value,
      merchantAllowlist: merchantAllowlist.value,
      merchantBlocklist: merchantBlocklist.value,
      categoryAllowlist: categoryAllowlist.value,
      categoryBlocklist: categoryBlocklist.value,
      ...(autoFreeze === undefined ? {} : { autoFreeze }),
    },
  };
}

export function toGuardRulesPayload(rules: GuardRules): GuardRulesPayload {
  return {
    cumulativeCapUsd: rules.cumulativeCapUsd,
    singleChargeLimitUsd: rules.singleChargeLimitUsd,
    dailyCapUsd: rules.dailyCapUsd ?? null,
    merchantAllowlist: rules.merchantAllowlist ?? [],
    merchantBlocklist: rules.merchantBlocklist ?? [],
    categoryAllowlist: rules.categoryAllowlist ?? [],
    categoryBlocklist: rules.categoryBlocklist ?? [],
  };
}

export function toEngineRules(payload: GuardRulesPayload): GuardRules {
  return {
    cumulativeCapUsd: payload.cumulativeCapUsd,
    singleChargeLimitUsd: payload.singleChargeLimitUsd,
    dailyCapUsd: payload.dailyCapUsd,
    merchantAllowlist: payload.merchantAllowlist,
    merchantBlocklist: payload.merchantBlocklist,
    categoryAllowlist: payload.categoryAllowlist,
    categoryBlocklist: payload.categoryBlocklist,
    ...(payload.autoFreeze === undefined ? {} : { autoFreeze: payload.autoFreeze }),
  };
}

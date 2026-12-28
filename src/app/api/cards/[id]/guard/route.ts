import { NextResponse } from "next/server";
import type { GuardStateResponse } from "@/lib/api-types";
import { resolveCardForClient } from "@/lib/cards/ownership";
import { readClientRefCookie } from "@/lib/client-ref";
import {
  DEFAULT_GUARD_RULES,
  parseGuardRulesInput,
  toEngineRules,
  toGuardRulesPayload,
} from "@/lib/guard/rules";
import { buildError, errorResponse, readJsonObject } from "@/lib/http";
import { getRuntimeWebhookStore, utcDateKey } from "@/lib/webhooks/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function defaultState(cardId: string): GuardStateResponse {
  return {
    ok: true,
    cardId,
    persisted: false,
    rules: {
      ...DEFAULT_GUARD_RULES,
      merchantAllowlist: [],
      merchantBlocklist: [],
      categoryAllowlist: [],
      categoryBlocklist: [],
    },
    spend: {
      cumulativeSpendUsd: 0,
      dailySpendUsd: 0,
      dailySpendDate: utcDateKey(),
      frozen: false,
    },
  };
}

function unauthorizedResponse() {
  return errorResponse(
    buildError(
      401,
      "unauthorized",
      "A virtual card client reference cookie is required.",
    ),
  );
}

function cardNotFoundResponse() {
  return errorResponse(
    buildError(404, "card_not_found", "Virtual card not found."),
  );
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const cardId = typeof id === "string" ? id.trim() : "";
  if (!cardId) {
    return errorResponse(
      buildError(400, "virtual_card_id_required", "Virtual card id is required."),
    );
  }

  const clientRef = readClientRefCookie(request);
  if (!clientRef) {
    return unauthorizedResponse();
  }
  const resolved = await resolveCardForClient(cardId, clientRef);
  if (!resolved) {
    return cardNotFoundResponse();
  }

  const card = resolved.state;
  const response = card
    ? {
        ok: true as const,
        cardId,
        persisted: true,
        rules: toGuardRulesPayload(card.rules),
        spend: {
          cumulativeSpendUsd: card.cumulativeSpendUsd,
          dailySpendUsd: card.dailySpendUsd,
          dailySpendDate: card.dailySpendDate,
          frozen: card.frozen,
        },
      }
    : defaultState(cardId);

  return NextResponse.json(response, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const cardId = typeof id === "string" ? id.trim() : "";
  if (!cardId) {
    return errorResponse(
      buildError(400, "virtual_card_id_required", "Virtual card id is required."),
    );
  }

  const clientRef = readClientRefCookie(request);
  if (!clientRef) {
    return unauthorizedResponse();
  }
  const resolved = await resolveCardForClient(cardId, clientRef);
  if (!resolved) {
    return cardNotFoundResponse();
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) {
    return parsed.response;
  }

  const validated = parseGuardRulesInput(parsed.body);
  if (!validated.ok) {
    return errorResponse(
      buildError(400, "invalid_guard_rules", validated.error),
    );
  }

  const card = await getRuntimeWebhookStore().setRules(
    cardId,
    toEngineRules(validated.rules),
  );
  const response: GuardStateResponse = {
    ok: true,
    cardId,
    persisted: true,
    rules: toGuardRulesPayload(card.rules),
    spend: {
      cumulativeSpendUsd: card.cumulativeSpendUsd,
      dailySpendUsd: card.dailySpendUsd,
      dailySpendDate: card.dailySpendDate,
      frozen: card.frozen,
    },
  };
  return NextResponse.json(response, {
    headers: { "Cache-Control": "no-store" },
  });
}

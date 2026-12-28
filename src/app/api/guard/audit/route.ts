import { NextResponse } from "next/server";
import type { WebhookAuditResponse } from "@/lib/api-types";
import { resolveCardForClient } from "@/lib/cards/ownership";
import { readClientRefCookie } from "@/lib/client-ref";
import { buildError, errorResponse } from "@/lib/http";
import { getRuntimeWebhookStore } from "@/lib/webhooks/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const cardId = url.searchParams.get("cardId")?.trim() || undefined;
  const limitRaw = Number(url.searchParams.get("limit") ?? "100");
  const limit = Number.isFinite(limitRaw)
    ? Math.min(Math.max(Math.trunc(limitRaw), 1), 250)
    : 100;

  const clientRef = readClientRefCookie(request);
  if (!clientRef) {
    return errorResponse(
      buildError(
        401,
        "unauthorized",
        "A virtual card client reference cookie is required.",
      ),
    );
  }

  if (cardId) {
    const resolved = await resolveCardForClient(cardId, clientRef);
    if (!resolved) {
      return errorResponse(
        buildError(404, "card_not_found", "Virtual card not found."),
      );
    }
  }

  const entries = await getRuntimeWebhookStore().listAudit({ cardId, limit });

  const guardLatencies = entries
    .filter((entry) => entry.signatureValid && entry.eventType === "card.transaction")
    .map((entry) => entry.guardDecisionMs);
  const avgGuard =
    guardLatencies.length > 0
      ? Math.round(
          (guardLatencies.reduce((sum, value) => sum + value, 0) / guardLatencies.length) *
            10000,
        ) / 10000
      : 0;
  const maxGuard = guardLatencies.length > 0 ? Math.max(...guardLatencies) : 0;

  const response: WebhookAuditResponse = {
    ok: true,
    entries,
    summary: {
      total: entries.length,
      verified: entries.filter((entry) => entry.signatureValid).length,
      rejected: entries.filter((entry) => !entry.signatureValid).length,
      allowed: entries.filter((entry) => entry.decision === "allow").length,
      frozen: entries.filter((entry) => entry.decision === "freeze").length,
      duplicates: entries.filter((entry) => entry.decision === "duplicate").length,
      avg_guard_ms: avgGuard,
      max_guard_ms: maxGuard,
    },
    polledAt: new Date().toISOString(),
  };

  return NextResponse.json(response, {
    headers: { "Cache-Control": "no-store" },
  });
}

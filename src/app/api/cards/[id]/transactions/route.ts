import { NextResponse } from "next/server";
import type {
  CardTransactionsResponse,
  VirtualCardTransaction,
} from "@/lib/api-types";
import { buildError, errorResponse, mapVibedError } from "@/lib/http";
import { createVibedClient, resolveVibedModeFromPath } from "@/lib/vibed/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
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

  try {
    const mode = resolveVibedModeFromPath(new URL(request.url).pathname);
    const client = createVibedClient(mode);
    const result = await client.getCardTransactions(cardId);
    const rows = Array.isArray(result.data) ? result.data : [];
    const transactions: VirtualCardTransaction[] = rows
      .filter((row) => Boolean(row) && typeof row === "object")
      .map((row, index) => ({
        id: stringOrNull(row.id) ?? `tx_${index}`,
        description:
          stringOrNull(row.description) ??
          stringOrNull(row.merchant) ??
          "Virtual card transaction",
        amountUsd:
          typeof row.amount_usd === "number" && Number.isFinite(row.amount_usd)
            ? row.amount_usd
            : 0,
        status: stringOrNull(row.status) ?? "unknown",
        declineReason: stringOrNull(row.decline_reason),
        date: stringOrNull(row.date),
      }));

    const response: CardTransactionsResponse = {
      ok: true,
      mode,
      transactions,
      stale: result.stale === true,
      asOf: stringOrNull(result.as_of),
    };
    return NextResponse.json(response, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(mapVibedError(error));
  }
}

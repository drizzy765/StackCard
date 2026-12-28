import { NextResponse } from "next/server";
import type { CardResponse } from "@/lib/api-types";
import { readClientRefCookie } from "@/lib/client-ref";
import { buildError, errorResponse, mapVibedError } from "@/lib/http";
import { createVibedClient, resolveVibedModeFromPath } from "@/lib/vibed/client";
import { sanitizeCard } from "@/lib/vibed/format";
import { getRuntimeWebhookStore } from "@/lib/webhooks/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  const mode = resolveVibedModeFromPath(new URL(request.url).pathname);
  const clientRef = readClientRefCookie(request);
  try {
    const client = createVibedClient(mode);
    const card = sanitizeCard(await client.getCard(cardId));
    await getRuntimeWebhookStore().upsertCardRecord({
      vibedCardId: card.id,
      mode,
      cardType: card.type ?? "unknown",
      status: card.status,
      frozen: card.frozen,
      clientRef: clientRef ?? undefined,
    });
    const response: CardResponse = {
      ok: true,
      mode,
      card,
      activation_label: card.activation_pending ? "Switching on…" : null,
    };
    return NextResponse.json(response, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(mapVibedError(error));
  }
}

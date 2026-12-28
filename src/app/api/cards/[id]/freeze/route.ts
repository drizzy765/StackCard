import { NextResponse } from "next/server";
import type { CardActionResponse } from "@/lib/api-types";
import {
  buildError,
  errorResponse,
  mapVibedError,
  requireIdempotencyKey,
} from "@/lib/http";
import { createVibedClient, resolveVibedModeFromPath } from "@/lib/vibed/client";
import { getRuntimeWebhookStore } from "@/lib/webhooks/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const cardId = typeof id === "string" ? id.trim() : "";
  const idempotencyKey = requireIdempotencyKey(request);
  if (!idempotencyKey) {
    return errorResponse(
      buildError(
        400,
        "idempotency_key_required",
        "Idempotency-Key header is required on POST requests.",
      ),
    );
  }
  if (!cardId) {
    return errorResponse(
      buildError(400, "virtual_card_id_required", "Virtual card id is required."),
    );
  }

  try {
    const mode = resolveVibedModeFromPath(new URL(request.url).pathname);
    const client = createVibedClient(mode);
    const result = await client.freezeCard(cardId, idempotencyKey);
    await getRuntimeWebhookStore().setFrozen(cardId, true);
    const response: CardActionResponse = {
      ok: true,
      mode,
      id: typeof result.id === "string" && result.id ? result.id : cardId,
      status: typeof result.status === "string" && result.status ? result.status : "frozen",
      frozen: true,
    };
    return NextResponse.json(response, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(mapVibedError(error));
  }
}

import { NextResponse } from "next/server";
import type { CardRevealResponse } from "@/lib/api-types";
import { buildError, errorResponse, mapVibedError } from "@/lib/http";
import { createVibedClient, resolveVibedModeFromPath } from "@/lib/vibed/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Reveal virtual card details on demand. The response is never cached, logged,
 * or persisted; the browser clears it when the modal closes.
 */
export async function POST(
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
    const result = await client.getCardReveal(cardId);
    const response: CardRevealResponse = {
      ok: true,
      mode,
      id: typeof result.id === "string" && result.id ? result.id : cardId,
      last4: stringOrNull(result.last4),
      expiry: stringOrNull(result.expiry),
      number: stringOrNull(result.number),
      cvv: stringOrNull(result.cvv),
      billing_address: stringOrNull(result.billing_address),
      details_url: stringOrNull(result.details_url),
    };
    return NextResponse.json(response, {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
        Pragma: "no-cache",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    return errorResponse(mapVibedError(error));
  }
}

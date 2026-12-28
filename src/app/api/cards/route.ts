import { NextResponse } from "next/server";
import type { CardsListResponse } from "@/lib/api-types";
import { normalizeClientRef, serializeClientRefCookie } from "@/lib/client-ref";
import { errorResponse, mapVibedError } from "@/lib/http";
import { createVibedClient, resolveVibedModeFromPath } from "@/lib/vibed/client";
import { sanitizeCard } from "@/lib/vibed/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const mode = resolveVibedModeFromPath(new URL(request.url).pathname);
  const clientRef =
    normalizeClientRef(new URL(request.url).searchParams.get("client_ref")) ?? undefined;

  try {
    const client = createVibedClient(mode);
    const result = await client.listCards(clientRef);
    const cards = Array.isArray(result.data) ? result.data.map(sanitizeCard) : [];
    const response: CardsListResponse = { ok: true, mode, cards };
    return NextResponse.json(response, {
      headers: {
        "Cache-Control": "no-store",
        ...(clientRef ? { "Set-Cookie": serializeClientRefCookie(clientRef) } : {}),
      },
    });
  } catch (error) {
    return errorResponse(mapVibedError(error));
  }
}

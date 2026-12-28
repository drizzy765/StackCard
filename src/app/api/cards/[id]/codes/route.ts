import { NextResponse } from "next/server";
import type { CodesResponse, VerificationCode } from "@/lib/api-types";
import { buildError, errorResponse, mapVibedError } from "@/lib/http";
import { createVibedClient, resolveVibedModeFromPath } from "@/lib/vibed/client";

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

  try {
    const mode = resolveVibedModeFromPath(new URL(request.url).pathname);
    const client = createVibedClient(mode);
    const result = await client.getCodes(cardId);
    const codes: VerificationCode[] = Array.isArray(result.codes)
      ? result.codes
          .filter(
            (entry) =>
              entry &&
              typeof entry.code === "string" &&
              typeof entry.kind === "string" &&
              typeof entry.received_at === "string",
          )
          .map((entry) => ({
            code: entry.code,
            kind: entry.kind,
            received_at: entry.received_at,
          }))
      : [];
    const response: CodesResponse = {
      ok: true,
      mode,
      codes,
      wallet_code_status:
        typeof result.wallet_code_status === "string"
          ? result.wallet_code_status
          : null,
    };
    return NextResponse.json(response, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(mapVibedError(error));
  }
}

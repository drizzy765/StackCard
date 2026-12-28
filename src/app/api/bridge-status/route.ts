import { NextResponse } from "next/server";
import { buildError, errorResponse, mapRelayError } from "@/lib/http";
import { RelayClient } from "@/lib/relay/client";
import { buildBridgeStatusResponse } from "@/lib/relay/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const depositAddress = url.searchParams.get("depositAddress")?.trim() ?? "";
  if (!depositAddress) {
    return errorResponse(
      buildError(
        400,
        "deposit_address_required",
        "depositAddress query parameter is required.",
      ),
    );
  }

  const relay = new RelayClient();
  try {
    const requests = await relay.getRequestsByDepositAddress(depositAddress);
    const status = buildBridgeStatusResponse(
      depositAddress,
      requests,
      new Date().toISOString(),
    );
    return NextResponse.json(status, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(mapRelayError(error));
  }
}

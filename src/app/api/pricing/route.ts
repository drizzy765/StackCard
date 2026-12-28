import { NextResponse } from "next/server";
import { buildError, errorResponse } from "@/lib/http";
import { getVibedPricing } from "@/lib/vibed/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const pricing = await getVibedPricing();
    return NextResponse.json(pricing, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(
      buildError(
        502,
        "pricing_unavailable",
        error instanceof Error ? error.message : "Vibed pricing is unavailable.",
      ),
    );
  }
}

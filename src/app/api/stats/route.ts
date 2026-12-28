import { NextResponse } from "next/server";
import { getSiteStats } from "@/lib/db/stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const stats = await getSiteStats();
  return NextResponse.json(stats, {
    headers: { "Cache-Control": "no-store" },
  });
}

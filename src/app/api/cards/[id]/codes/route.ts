import { NextResponse } from "next/server";
import { createVibedClient, resolveVibedModeFromPath } from "@/lib/vibed/client";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  try {
    const mode = resolveVibedModeFromPath(new URL(request.url).pathname);
    const client = createVibedClient(mode);
    const result = await client.getCodes(id);
    return NextResponse.json({ mode, result });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "codes_failed" },
      { status: 503 },
    );
  }
}

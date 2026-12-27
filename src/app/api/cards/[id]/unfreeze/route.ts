import { NextResponse } from "next/server";
import { createVibedClient, resolveVibedModeFromPath } from "@/lib/vibed/client";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const idempotencyKey = request.headers.get("idempotency-key");
  if (!idempotencyKey) {
    return NextResponse.json({ error: "Idempotency-Key header is required" }, { status: 400 });
  }
  try {
    const mode = resolveVibedModeFromPath(new URL(request.url).pathname);
    const client = createVibedClient(mode);
    const result = await client.unfreezeCard(id, idempotencyKey);
    return NextResponse.json({ mode, result });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "unfreeze_failed" },
      { status: 503 },
    );
  }
}

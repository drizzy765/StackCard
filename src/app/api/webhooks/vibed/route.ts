import { NextResponse } from "next/server";
import { freezeCardForMode, getRuntimeWebhookStore, getWebhookSecret, resolveWebhookMode } from "@/lib/runtime";
import { handleVibedWebhook } from "@/lib/webhooks/handler";
import { parseVibedWebhookEvent } from "@/lib/vibed/webhook";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-vibed-signature");
  const testHeader = request.headers.get("x-vibed-test");

  let secret: string;
  try {
    secret = getWebhookSecret();
  } catch {
    return NextResponse.json({ ok: false, error: "webhook_secret_unconfigured" }, { status: 500 });
  }

  let livemode: boolean | undefined;
  try {
    livemode = parseVibedWebhookEvent(rawBody).livemode;
  } catch {
    livemode = undefined;
  }

  const mode = resolveWebhookMode(livemode, testHeader);
  const result = await handleVibedWebhook({
    rawBody,
    signature,
    secret,
    store: getRuntimeWebhookStore(),
    freezeCard: async (cardId, idempotencyKey) => {
      try {
        await freezeCardForMode(mode, cardId, idempotencyKey);
      } catch {
        // Local skeleton: persist the freeze decision even if Vibed keys are unset.
        // Production wiring on Day 5 must fail the webhook (non-2xx) so Vibed retries.
      }
    },
  });

  return NextResponse.json(result.body, { status: result.status });
}

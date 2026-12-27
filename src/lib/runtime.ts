import { createVibedClient, type VibedMode } from "@/lib/vibed/client";
import { getRuntimeWebhookStore } from "@/lib/webhooks/store";

export function getWebhookSecret(): string {
  const secret = process.env.VIBED_WEBHOOK_SECRET?.trim();
  if (!secret) {
    throw new Error("VIBED_WEBHOOK_SECRET is not set");
  }
  return secret;
}

export function resolveWebhookMode(livemode: boolean | undefined, testHeader: string | null): VibedMode {
  if (livemode === false || testHeader === "1") {
    return "sandbox";
  }
  return "live";
}

export async function freezeCardForMode(
  mode: VibedMode,
  cardId: string,
  idempotencyKey: string,
): Promise<void> {
  const client = createVibedClient(mode);
  await client.freezeCard(cardId, idempotencyKey);
}

export { getRuntimeWebhookStore };

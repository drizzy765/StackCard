import { normalizeClientRef } from "@/lib/client-ref";
import {
  getRuntimeWebhookStore,
  type CardGuardState,
  type WebhookStore,
} from "@/lib/webhooks/store";

export type ResolvedClientCard = {
  cardId: string;
  ownerClientRef: string;
  state: CardGuardState | null;
};

/**
 * Verify that a virtual card exists in the cards table and is owned by the
 * caller's client_ref cookie. Returns null for missing or unowned cards.
 */
export async function resolveCardForClient(
  cardId: string,
  clientRef: string | null | undefined,
  store: WebhookStore = getRuntimeWebhookStore(),
): Promise<ResolvedClientCard | null> {
  const normalizedRef = normalizeClientRef(clientRef);
  if (!normalizedRef) return null;
  const trimmedCardId = cardId.trim();
  if (!trimmedCardId) return null;

  const owner = await store.getCardOwner(trimmedCardId);
  if (!owner || owner !== normalizedRef) {
    return null;
  }
  const state = await store.getCard(trimmedCardId);
  return { cardId: trimmedCardId, ownerClientRef: owner, state };
}

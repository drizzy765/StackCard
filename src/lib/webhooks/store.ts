import type { GuardRules } from "@/lib/guard/engine";

export type CardGuardState = {
  cardId: string;
  cumulativeSpendUsd: number;
  frozen: boolean;
  rules: GuardRules;
};

export type FreezeAuditRecord = {
  cardId: string;
  eventId: string;
  reason: string;
  chargeUsd: number;
  projectedCumulativeUsd: number;
  createdAt: string;
};

export type ProcessedWebhookRecord = {
  eventId: string;
  eventType: string;
  payloadHash: string;
  processedAt: string;
};

export interface WebhookStore {
  hasProcessed(eventId: string): Promise<boolean>;
  markProcessed(record: ProcessedWebhookRecord): Promise<"inserted" | "duplicate">;
  getCard(cardId: string): Promise<CardGuardState | null>;
  addSpend(cardId: string, chargeUsd: number): Promise<number>;
  markFrozen(cardId: string): Promise<void>;
  recordFreeze(audit: FreezeAuditRecord): Promise<void>;
  recordOtp(cardId: string, code: string, kind: string): Promise<void>;
}

export class MemoryWebhookStore implements WebhookStore {
  private readonly processed = new Map<string, ProcessedWebhookRecord>();
  private readonly cards = new Map<string, CardGuardState>();
  readonly auditLog: FreezeAuditRecord[] = [];
  readonly otps: Array<{ cardId: string; code: string; kind: string }> = [];

  get processedCount(): number {
    return this.processed.size;
  }

  seedCard(state: CardGuardState): void {
    this.cards.set(state.cardId, { ...state, rules: { ...state.rules } });
  }

  async hasProcessed(eventId: string): Promise<boolean> {
    return this.processed.has(eventId);
  }

  async markProcessed(record: ProcessedWebhookRecord): Promise<"inserted" | "duplicate"> {
    if (this.processed.has(record.eventId)) {
      return "duplicate";
    }
    this.processed.set(record.eventId, record);
    return "inserted";
  }

  async getCard(cardId: string): Promise<CardGuardState | null> {
    const card = this.cards.get(cardId);
    return card ? { ...card, rules: { ...card.rules } } : null;
  }

  async addSpend(cardId: string, chargeUsd: number): Promise<number> {
    const card = this.cards.get(cardId);
    if (!card) {
      throw new Error(`Unknown card ${cardId}`);
    }
    card.cumulativeSpendUsd = Math.round((card.cumulativeSpendUsd + chargeUsd) * 100) / 100;
    return card.cumulativeSpendUsd;
  }

  async markFrozen(cardId: string): Promise<void> {
    const card = this.cards.get(cardId);
    if (card) {
      card.frozen = true;
    }
  }

  async recordFreeze(audit: FreezeAuditRecord): Promise<void> {
    this.auditLog.push(audit);
  }

  async recordOtp(cardId: string, code: string, kind: string): Promise<void> {
    this.otps.push({ cardId, code, kind });
  }
}

const globalStore = globalThis as typeof globalThis & {
  __stackcardWebhookStore?: MemoryWebhookStore;
};

export function getRuntimeWebhookStore(): MemoryWebhookStore {
  if (!globalStore.__stackcardWebhookStore) {
    globalStore.__stackcardWebhookStore = new MemoryWebhookStore();
  }
  return globalStore.__stackcardWebhookStore;
}

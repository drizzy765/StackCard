import type { WebhookAuditEntry } from "@/lib/api-types";
import type { GuardRules } from "@/lib/guard/engine";

export type CardGuardState = {
  cardId: string;
  cumulativeSpendUsd: number;
  dailySpendUsd: number;
  dailySpendDate: string;
  frozen: boolean;
  rules: GuardRules;
};

export type CardGuardStateSeed = {
  cardId: string;
  cumulativeSpendUsd: number;
  frozen: boolean;
  rules: GuardRules;
  dailySpendUsd?: number;
  dailySpendDate?: string;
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

export type AuditFilter = {
  cardId?: string | null;
  limit?: number;
};

export interface WebhookStore {
  hasProcessed(eventId: string): Promise<boolean>;
  markProcessed(record: ProcessedWebhookRecord): Promise<"inserted" | "duplicate">;
  releaseProcessed(eventId: string): Promise<void>;
  getCard(cardId: string): Promise<CardGuardState | null>;
  setRules(cardId: string, rules: GuardRules): Promise<CardGuardState>;
  listCards(): Promise<CardGuardState[]>;
  addSpend(cardId: string, chargeUsd: number): Promise<number>;
  markFrozen(cardId: string): Promise<void>;
  setFrozen(cardId: string, frozen: boolean): Promise<void>;
  recordFreeze(audit: FreezeAuditRecord): Promise<void>;
  recordOtp(cardId: string, code: string, kind: string): Promise<void>;
  recordAudit(entry: WebhookAuditEntry): Promise<void>;
  listAudit(filter?: AuditFilter): Promise<WebhookAuditEntry[]>;
}

const MAX_AUDIT_ENTRIES = 250;

export function utcDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function cloneRules(rules: GuardRules): GuardRules {
  return {
    ...rules,
    merchantAllowlist: rules.merchantAllowlist ? [...rules.merchantAllowlist] : rules.merchantAllowlist,
    merchantBlocklist: rules.merchantBlocklist ? [...rules.merchantBlocklist] : rules.merchantBlocklist,
    categoryAllowlist: rules.categoryAllowlist ? [...rules.categoryAllowlist] : rules.categoryAllowlist,
    categoryBlocklist: rules.categoryBlocklist ? [...rules.categoryBlocklist] : rules.categoryBlocklist,
  };
}

export class MemoryWebhookStore implements WebhookStore {
  private readonly processed = new Map<string, ProcessedWebhookRecord>();
  private readonly cards = new Map<string, CardGuardState>();
  private readonly webhookAudit: WebhookAuditEntry[] = [];
  readonly auditLog: FreezeAuditRecord[] = [];
  readonly otps: Array<{ cardId: string; code: string; kind: string }> = [];

  get processedCount(): number {
    return this.processed.size;
  }

  get auditCount(): number {
    return this.webhookAudit.length;
  }

  seedCard(state: CardGuardStateSeed): void {
    const today = utcDateKey();
    this.cards.set(state.cardId, {
      cardId: state.cardId,
      cumulativeSpendUsd: state.cumulativeSpendUsd,
      dailySpendUsd: state.dailySpendUsd ?? 0,
      dailySpendDate: state.dailySpendDate ?? today,
      frozen: state.frozen,
      rules: cloneRules(state.rules),
    });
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

  async releaseProcessed(eventId: string): Promise<void> {
    this.processed.delete(eventId);
  }

  async getCard(cardId: string): Promise<CardGuardState | null> {
    const card = this.cards.get(cardId);
    if (!card) {
      return null;
    }
    const today = utcDateKey();
    const dailySpendDate = card.dailySpendDate === today ? card.dailySpendDate : today;
    const dailySpendUsd = card.dailySpendDate === today ? card.dailySpendUsd : 0;
    return {
      cardId: card.cardId,
      cumulativeSpendUsd: card.cumulativeSpendUsd,
      dailySpendUsd,
      dailySpendDate,
      frozen: card.frozen,
      rules: cloneRules(card.rules),
    };
  }

  async setRules(cardId: string, rules: GuardRules): Promise<CardGuardState> {
    const existing = await this.getCard(cardId);
    const next: CardGuardState = existing
      ? { ...existing, rules: cloneRules(rules) }
      : {
          cardId,
          cumulativeSpendUsd: 0,
          dailySpendUsd: 0,
          dailySpendDate: utcDateKey(),
          frozen: false,
          rules: cloneRules(rules),
        };
    this.cards.set(cardId, next);
    return { ...next, rules: cloneRules(next.rules) };
  }

  async listCards(): Promise<CardGuardState[]> {
    const result: CardGuardState[] = [];
    for (const cardId of this.cards.keys()) {
      const card = await this.getCard(cardId);
      if (card) {
        result.push(card);
      }
    }
    return result;
  }

  async addSpend(cardId: string, chargeUsd: number): Promise<number> {
    const card = this.cards.get(cardId);
    if (!card) {
      throw new Error(`Unknown card ${cardId}`);
    }
    const today = utcDateKey();
    if (card.dailySpendDate !== today) {
      card.dailySpendDate = today;
      card.dailySpendUsd = 0;
    }
    card.cumulativeSpendUsd = Math.round((card.cumulativeSpendUsd + chargeUsd) * 100) / 100;
    card.dailySpendUsd = Math.round((card.dailySpendUsd + chargeUsd) * 100) / 100;
    return card.cumulativeSpendUsd;
  }

  async markFrozen(cardId: string): Promise<void> {
    const card = this.cards.get(cardId);
    if (card) {
      card.frozen = true;
    }
  }

  async setFrozen(cardId: string, frozen: boolean): Promise<void> {
    const card = this.cards.get(cardId);
    if (card) {
      card.frozen = frozen;
    }
  }

  async recordFreeze(audit: FreezeAuditRecord): Promise<void> {
    this.auditLog.push(audit);
  }

  async recordOtp(cardId: string, code: string, kind: string): Promise<void> {
    this.otps.push({ cardId, code, kind });
    if (this.otps.length > 50) {
      this.otps.splice(0, this.otps.length - 50);
    }
  }

  async recordAudit(entry: WebhookAuditEntry): Promise<void> {
    this.webhookAudit.push(entry);
    if (this.webhookAudit.length > MAX_AUDIT_ENTRIES) {
      this.webhookAudit.splice(0, this.webhookAudit.length - MAX_AUDIT_ENTRIES);
    }
  }

  async listAudit(filter?: AuditFilter): Promise<WebhookAuditEntry[]> {
    const cardId = filter?.cardId;
    const limit = Math.min(Math.max(filter?.limit ?? 100, 1), MAX_AUDIT_ENTRIES);
    const entries = cardId
      ? this.webhookAudit.filter((entry) => entry.cardId === cardId)
      : this.webhookAudit;
    return [...entries].reverse().slice(0, limit);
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

/** Test/harness helper to clear the in-memory runtime store. */
export function resetRuntimeWebhookStore(): MemoryWebhookStore {
  globalStore.__stackcardWebhookStore = new MemoryWebhookStore();
  return globalStore.__stackcardWebhookStore;
}

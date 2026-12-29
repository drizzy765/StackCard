import { randomUUID } from "node:crypto";
import type { WebhookAuditEntry } from "@/lib/api-types";
import type { GuardRules } from "@/lib/guard/engine";
import { PostgresWebhookStore } from "@/lib/webhooks/postgres-store";

export { PostgresWebhookStore };

export type CardGuardState = {
  cardId: string;
  cumulativeSpendUsd: number;
  dailySpendUsd: number;
  dailySpendDate: string;
  frozen: boolean;
  rules: GuardRules;
  guardRulesIsDefault: boolean;
  recentTransactionTimestamps: number[];
  recentMicroProbeTimestamps: number[];
};

export type CardGuardStateSeed = {
  cardId: string;
  cumulativeSpendUsd: number;
  frozen: boolean;
  rules: GuardRules;
  dailySpendUsd?: number;
  dailySpendDate?: string;
  recentTransactionTimestamps?: number[];
  recentMicroProbeTimestamps?: number[];
  clientRef?: string | null;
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

export type UpsertPaymentIntentInput = {
  idempotencyKey: string;
  vibedPaymentId: string;
  mode: string;
  cardType: string;
  amountUsd: number;
  payAmount: number | null;
  payAddress: string | null;
  status: string;
  expiresAt: string | null;
  clientRef?: string | null;
  email?: string | null;
};

export type PaymentIntentRecord = {
  id: string;
  idempotencyKey: string;
  vibedPaymentId: string;
  mode: string;
  cardType: string;
  amountUsd: number;
  payAmount: number | null;
  payAddress: string | null;
  status: string;
  expiresAt: string | null;
  createdAt: string;
  clientRef: string | null;
};

export type UpdatePaymentIntentInput = {
  vibedPaymentId?: string;
  idempotencyKey?: string;
  status: string;
  payAmount?: number | null;
  payAddress?: string | null;
  expiresAt?: string | null;
};

export type UpsertCardRecordInput = {
  vibedCardId: string;
  mode: string;
  cardType: string;
  status?: string;
  frozen?: boolean;
  clientRef?: string | null;
};

export type UpsertBridgeQuoteInput = {
  paymentIntentId: string;
  sourceChain: string;
  relayRequestId?: string | null;
  depositAddress?: string | null;
  tradeType?: string;
  useDepositAddress?: boolean;
  destinationMint: string;
  amountBaseUnits: string;
  status?: string;
  solanaTxSignature?: string | null;
};

export type BridgeQuoteRecord = {
  id: string;
  paymentIntentId: string;
  sourceChain: string;
  relayRequestId: string | null;
  depositAddress: string | null;
  tradeType: string;
  useDepositAddress: boolean;
  destinationMint: string;
  amountBaseUnits: string;
  status: string;
  solanaTxSignature: string | null;
  createdAt: string;
};

export type BridgeQuoteStatusUpdate = {
  status: string;
  solanaTxSignature?: string | null;
};

export interface WebhookStore {
  hasProcessed(eventId: string): Promise<boolean>;
  markProcessed(record: ProcessedWebhookRecord): Promise<"inserted" | "duplicate">;
  releaseProcessed(eventId: string): Promise<void>;
  getCard(cardId: string): Promise<CardGuardState | null>;
  getCardOwner(cardId: string): Promise<string | null>;
  setRules(cardId: string, rules: GuardRules): Promise<CardGuardState>;
  applyIssuedRules(
    cardId: string,
    rules: GuardRules,
    options: { isDefault: boolean; replaceDefault: boolean },
  ): Promise<CardGuardState>;
  listCards(): Promise<CardGuardState[]>;
  addSpend(cardId: string, chargeUsd: number): Promise<number>;
  recordTransactionTimestamp(cardId: string, atMs: number): Promise<void>;
  recordMicroProbeTimestamp(cardId: string, atMs: number): Promise<void>;
  markFrozen(cardId: string): Promise<void>;
  setFrozen(cardId: string, frozen: boolean): Promise<void>;
  recordFreeze(audit: FreezeAuditRecord): Promise<void>;
  listFreezeAudit(cardId?: string): Promise<FreezeAuditRecord[]>;
  recordOtp(cardId: string, code: string, kind: string): Promise<void>;
  recordAudit(entry: WebhookAuditEntry): Promise<void>;
  listAudit(filter?: AuditFilter): Promise<WebhookAuditEntry[]>;
  seedCard(state: CardGuardStateSeed): void | Promise<void>;
  upsertPaymentIntent(input: UpsertPaymentIntentInput): Promise<PaymentIntentRecord>;
  getPaymentIntentByVibedId(vibedPaymentId: string): Promise<PaymentIntentRecord | null>;
  getPaymentIntentByPayAddress(payAddress: string): Promise<PaymentIntentRecord | null>;
  updatePaymentIntent(input: UpdatePaymentIntentInput): Promise<void>;
  upsertCardRecord(input: UpsertCardRecordInput): Promise<void>;
  upsertBridgeQuote(input: UpsertBridgeQuoteInput): Promise<BridgeQuoteRecord>;
  getBridgeQuoteByPaymentIntentId(
    paymentIntentId: string,
  ): Promise<BridgeQuoteRecord | null>;
  updateBridgeQuoteStatusByDepositAddress(
    depositAddress: string,
    update: BridgeQuoteStatusUpdate,
  ): Promise<void>;
  setPendingGuardRules(paymentId: string, rules: GuardRules): Promise<void>;
  getPendingGuardRules(paymentId: string): Promise<GuardRules | null>;
  deletePendingGuardRules(paymentId: string): Promise<void>;
}

/** Retain velocity timestamps for 24h; the longest allowed velocity window is 24h. */
export const TRANSACTION_TIMESTAMP_RETENTION_MS = 24 * 60 * 60 * 1000;
const MAX_RECENT_TRANSACTION_TIMESTAMPS = 1000;

function sanitizeTimestamps(
  timestamps: unknown,
  atMs?: number,
): number[] {
  if (!Array.isArray(timestamps)) {
    return [];
  }
  const cutoff =
    typeof atMs === "number" && Number.isFinite(atMs)
      ? atMs - TRANSACTION_TIMESTAMP_RETENTION_MS
      : -Infinity;
  const cleaned = timestamps
    .map((value) => (typeof value === "number" ? value : Number(value)))
    .filter(
      (value) =>
        typeof value === "number" && Number.isFinite(value) && value >= cutoff,
    )
    .sort((a, b) => a - b);
  return cleaned.slice(-MAX_RECENT_TRANSACTION_TIMESTAMPS);
}

export const MAX_AUDIT_ENTRIES = 250;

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
  private readonly paymentIntents = new Map<string, PaymentIntentRecord>();
  private readonly bridgeQuotes = new Map<string, BridgeQuoteRecord>();
  private readonly cardRecords = new Map<string, UpsertCardRecordInput>();
  private readonly pendingGuards = new Map<string, GuardRules>();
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
      guardRulesIsDefault: false,
      recentTransactionTimestamps: sanitizeTimestamps(
        state.recentTransactionTimestamps ?? [],
      ),
      recentMicroProbeTimestamps: sanitizeTimestamps(
        state.recentMicroProbeTimestamps ?? [],
      ),
    });
    this.cardRecords.set(state.cardId, {
      vibedCardId: state.cardId,
      mode: this.cardRecords.get(state.cardId)?.mode ?? "unknown",
      cardType: this.cardRecords.get(state.cardId)?.cardType ?? "unknown",
      status: "active",
      frozen: state.frozen,
      clientRef: state.clientRef ?? this.cardRecords.get(state.cardId)?.clientRef ?? null,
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
      guardRulesIsDefault: card.guardRulesIsDefault,
      recentTransactionTimestamps: sanitizeTimestamps(card.recentTransactionTimestamps),
      recentMicroProbeTimestamps: sanitizeTimestamps(card.recentMicroProbeTimestamps),
    };
  }

  async getCardOwner(cardId: string): Promise<string | null> {
    return this.cardRecords.get(cardId)?.clientRef ?? null;
  }

  async setRules(cardId: string, rules: GuardRules): Promise<CardGuardState> {
    const existing = await this.getCard(cardId);
    const next: CardGuardState = existing
      ? { ...existing, rules: cloneRules(rules), guardRulesIsDefault: false }
      : {
          cardId,
          cumulativeSpendUsd: 0,
          dailySpendUsd: 0,
          dailySpendDate: utcDateKey(),
          frozen: this.cardRecords.get(cardId)?.frozen ?? false,
          rules: cloneRules(rules),
          guardRulesIsDefault: false,
          recentTransactionTimestamps: [],
          recentMicroProbeTimestamps: [],
        };
    this.cards.set(cardId, next);
    if (!this.cardRecords.has(cardId)) {
      this.cardRecords.set(cardId, {
        vibedCardId: cardId,
        mode: "unknown",
        cardType: "unknown",
        status: "active",
        frozen: next.frozen,
      });
    }
    return { ...next, rules: cloneRules(next.rules) };
  }

  async applyIssuedRules(
    cardId: string,
    rules: GuardRules,
    options: { isDefault: boolean; replaceDefault: boolean },
  ): Promise<CardGuardState> {
    const existing = this.cards.get(cardId);
    if (existing && (!existing.guardRulesIsDefault || !options.replaceDefault)) {
      return { ...existing, rules: cloneRules(existing.rules) };
    }
    if (existing) {
      existing.rules = cloneRules(rules);
      existing.guardRulesIsDefault = options.isDefault;
      return { ...existing, rules: cloneRules(existing.rules) };
    }
    const next: CardGuardState = {
      cardId,
      cumulativeSpendUsd: 0,
      dailySpendUsd: 0,
      dailySpendDate: utcDateKey(),
      frozen: this.cardRecords.get(cardId)?.frozen ?? false,
      rules: cloneRules(rules),
      guardRulesIsDefault: options.isDefault,
      recentTransactionTimestamps: [],
      recentMicroProbeTimestamps: [],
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

  async recordTransactionTimestamp(cardId: string, atMs: number): Promise<void> {
    if (typeof atMs !== "number" || !Number.isFinite(atMs)) return;
    const card = this.cards.get(cardId);
    if (!card) return;
    card.recentTransactionTimestamps = sanitizeTimestamps(
      [...card.recentTransactionTimestamps, atMs],
      atMs,
    );
  }

  async recordMicroProbeTimestamp(cardId: string, atMs: number): Promise<void> {
    if (typeof atMs !== "number" || !Number.isFinite(atMs)) return;
    const card = this.cards.get(cardId);
    if (!card) return;
    card.recentMicroProbeTimestamps = sanitizeTimestamps(
      [...card.recentMicroProbeTimestamps, atMs], atMs,
    );
  }

  async markFrozen(cardId: string): Promise<void> {
    await this.setFrozen(cardId, true);
  }

  async setFrozen(cardId: string, frozen: boolean): Promise<void> {
    const card = this.cards.get(cardId);
    if (card) {
      card.frozen = frozen;
    }
    const record = this.cardRecords.get(cardId);
    if (record) {
      record.frozen = frozen;
    }
  }

  async recordFreeze(audit: FreezeAuditRecord): Promise<void> {
    if (this.auditLog.some((entry) => entry.eventId === audit.eventId)) {
      return;
    }
    this.auditLog.push(audit);
  }

  async listFreezeAudit(cardId?: string): Promise<FreezeAuditRecord[]> {
    const entries = cardId
      ? this.auditLog.filter((entry) => entry.cardId === cardId)
      : this.auditLog;
    return [...entries].reverse();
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

  async upsertPaymentIntent(input: UpsertPaymentIntentInput): Promise<PaymentIntentRecord> {
    const existing = [...this.paymentIntents.values()].find(
      (record) =>
        record.idempotencyKey === input.idempotencyKey ||
        record.vibedPaymentId === input.vibedPaymentId,
    );
    const record: PaymentIntentRecord = existing
      ? {
          ...existing,
          vibedPaymentId: input.vibedPaymentId,
          mode: input.mode,
          cardType: input.cardType,
          amountUsd: input.amountUsd,
          payAmount: input.payAmount,
          payAddress: input.payAddress,
          status: input.status,
          expiresAt: input.expiresAt,
          clientRef: input.clientRef ?? existing.clientRef,
        }
      : {
          id: randomUUID(),
          idempotencyKey: input.idempotencyKey,
          vibedPaymentId: input.vibedPaymentId,
          mode: input.mode,
          cardType: input.cardType,
          amountUsd: input.amountUsd,
          payAmount: input.payAmount,
          payAddress: input.payAddress,
          status: input.status,
          expiresAt: input.expiresAt,
          createdAt: new Date().toISOString(),
          clientRef: input.clientRef ?? null,
        };
    this.paymentIntents.set(record.idempotencyKey, record);
    return { ...record };
  }

  async getPaymentIntentByVibedId(
    vibedPaymentId: string,
  ): Promise<PaymentIntentRecord | null> {
    const found = [...this.paymentIntents.values()].find(
      (record) => record.vibedPaymentId === vibedPaymentId,
    );
    return found ? { ...found } : null;
  }

  async getPaymentIntentByPayAddress(
    payAddress: string,
  ): Promise<PaymentIntentRecord | null> {
    const found = [...this.paymentIntents.values()]
      .filter((record) => record.payAddress === payAddress)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
    return found ? { ...found } : null;
  }

  async updatePaymentIntent(input: UpdatePaymentIntentInput): Promise<void> {
    const record = [...this.paymentIntents.values()].find(
      (entry) =>
        (input.vibedPaymentId && entry.vibedPaymentId === input.vibedPaymentId) ||
        (input.idempotencyKey && entry.idempotencyKey === input.idempotencyKey),
    );
    if (!record) return;
    record.status = input.status;
    if (input.payAmount !== undefined) record.payAmount = input.payAmount;
    if (input.payAddress !== undefined) record.payAddress = input.payAddress;
    if (input.expiresAt !== undefined) record.expiresAt = input.expiresAt;
  }

  async upsertCardRecord(input: UpsertCardRecordInput): Promise<void> {
    const existing = this.cardRecords.get(input.vibedCardId);
    this.cardRecords.set(input.vibedCardId, {
      ...existing,
      ...input,
      status: input.status ?? existing?.status ?? "active",
      frozen: input.frozen ?? existing?.frozen ?? false,
      clientRef: input.clientRef ?? existing?.clientRef ?? null,
    });
    const guardCard = this.cards.get(input.vibedCardId);
    if (guardCard && input.frozen !== undefined) {
      guardCard.frozen = input.frozen;
    }
  }

  async upsertBridgeQuote(input: UpsertBridgeQuoteInput): Promise<BridgeQuoteRecord> {
    const existing = this.bridgeQuotes.get(input.paymentIntentId);
    const record: BridgeQuoteRecord = existing
      ? {
          ...existing,
          sourceChain: input.sourceChain,
          relayRequestId: input.relayRequestId ?? existing.relayRequestId,
          depositAddress: input.depositAddress ?? existing.depositAddress,
          tradeType: input.tradeType ?? existing.tradeType,
          useDepositAddress: input.useDepositAddress ?? existing.useDepositAddress,
          destinationMint: input.destinationMint,
          amountBaseUnits: input.amountBaseUnits,
          status: input.status ?? existing.status,
          solanaTxSignature:
            input.solanaTxSignature === undefined
              ? existing.solanaTxSignature
              : input.solanaTxSignature,
        }
      : {
          id: randomUUID(),
          paymentIntentId: input.paymentIntentId,
          sourceChain: input.sourceChain,
          relayRequestId: input.relayRequestId ?? null,
          depositAddress: input.depositAddress ?? null,
          tradeType: input.tradeType ?? "EXACT_OUTPUT",
          useDepositAddress: input.useDepositAddress ?? true,
          destinationMint: input.destinationMint,
          amountBaseUnits: input.amountBaseUnits,
          status: input.status ?? "quoted",
          solanaTxSignature: input.solanaTxSignature ?? null,
          createdAt: new Date().toISOString(),
        };
    this.bridgeQuotes.set(input.paymentIntentId, record);
    return { ...record };
  }

  async getBridgeQuoteByPaymentIntentId(
    paymentIntentId: string,
  ): Promise<BridgeQuoteRecord | null> {
    const found = this.bridgeQuotes.get(paymentIntentId);
    return found ? { ...found } : null;
  }

  async updateBridgeQuoteStatusByDepositAddress(
    depositAddress: string,
    update: BridgeQuoteStatusUpdate,
  ): Promise<void> {
    for (const quote of this.bridgeQuotes.values()) {
      if (quote.depositAddress === depositAddress) {
        quote.status = update.status;
        if (update.solanaTxSignature !== undefined) {
          quote.solanaTxSignature = update.solanaTxSignature;
        }
      }
    }
  }

  async setPendingGuardRules(paymentId: string, rules: GuardRules): Promise<void> {
    this.pendingGuards.set(paymentId, cloneRules(rules));
  }

  async getPendingGuardRules(paymentId: string): Promise<GuardRules | null> {
    const rules = this.pendingGuards.get(paymentId);
    return rules ? cloneRules(rules) : null;
  }

  async deletePendingGuardRules(paymentId: string): Promise<void> {
    this.pendingGuards.delete(paymentId);
  }
}

type RuntimeStoreEntry = {
  key: string;
  store: WebhookStore;
};

const globalStore = globalThis as typeof globalThis & {
  __stackcardWebhookStore?: RuntimeStoreEntry;
};

/** Choose Postgres when DATABASE_URL is set, otherwise the in-memory fallback. */
export function createWebhookStore(env?: { DATABASE_URL?: string }): WebhookStore {
  const source = env ?? process.env;
  const url = source.DATABASE_URL?.trim();
  if (url) {
    return new PostgresWebhookStore(url);
  }
  return new MemoryWebhookStore();
}

export function getRuntimeWebhookStore(): WebhookStore {
  const url = process.env.DATABASE_URL?.trim() ?? "";
  const key = url ? `postgres:${url}` : "memory";
  const existing = globalStore.__stackcardWebhookStore;
  if (!existing || existing.key !== key) {
    const entry: RuntimeStoreEntry = { key, store: createWebhookStore() };
    globalStore.__stackcardWebhookStore = entry;
    return entry.store;
  }
  return existing.store;
}

/** Test/harness helper to clear the in-memory runtime store. */
export function resetRuntimeWebhookStore(): MemoryWebhookStore {
  const store = new MemoryWebhookStore();
  globalStore.__stackcardWebhookStore = { key: "memory", store };
  return store;
}

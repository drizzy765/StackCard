import { sql } from "drizzle-orm";
import {
  boolean,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { GuardRules } from "@/lib/guard/engine";

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientRef: text("client_ref").notNull(),
    email: text("email"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("users_client_ref_uidx").on(table.clientRef)],
);

export const paymentIntents = pgTable(
  "payment_intents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id),
    vibedPaymentId: text("vibed_payment_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    mode: text("mode").notNull(),
    cardType: text("card_type").notNull(),
    amountUsd: numeric("amount_usd", { precision: 18, scale: 2 }).notNull(),
    payAmount: numeric("pay_amount", { precision: 18, scale: 6 }),
    payAddress: text("pay_address"),
    status: text("status").notNull().default("waiting"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("payment_intents_idempotency_uidx").on(table.idempotencyKey),
    uniqueIndex("payment_intents_vibed_payment_uidx").on(table.vibedPaymentId),
  ],
);

export const bridgeQuotes = pgTable(
  "bridge_quotes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    paymentIntentId: uuid("payment_intent_id")
      .references(() => paymentIntents.id)
      .notNull(),
    sourceChain: text("source_chain").notNull(),
    relayRequestId: text("relay_request_id"),
    depositAddress: text("deposit_address"),
    tradeType: text("trade_type").notNull().default("EXACT_OUTPUT"),
    useDepositAddress: boolean("use_deposit_address").notNull().default(true),
    destinationMint: text("destination_mint").notNull(),
    amountBaseUnits: text("amount_base_units").notNull(),
    status: text("status").notNull().default("quoted"),
    solanaTxSignature: text("solana_tx_signature"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("bridge_quotes_payment_intent_uidx").on(table.paymentIntentId)],
);

export const cards = pgTable(
  "cards",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id),
    vibedCardId: text("vibed_card_id").notNull(),
    mode: text("mode").notNull(),
    cardType: text("card_type").notNull(),
    status: text("status").notNull().default("active"),
    frozen: boolean("frozen").notNull().default(false),
    cumulativeSpendUsd: numeric("cumulative_spend_usd", { precision: 18, scale: 2 })
      .notNull()
      .default("0"),
    dailySpendUsd: numeric("daily_spend_usd", { precision: 18, scale: 2 })
      .notNull()
      .default("0"),
    dailySpendDate: text("daily_spend_date"),
    recentTxTimestamps: jsonb("recent_tx_timestamps")
      .$type<number[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    recentMicroProbeTimestamps: jsonb("recent_micro_probe_timestamps")
      .$type<number[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("cards_vibed_card_id_uidx").on(table.vibedCardId)],
);

export const guardRules = pgTable(
  "guard_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cardId: uuid("card_id")
      .references(() => cards.id)
      .notNull(),
    cumulativeCapUsd: numeric("cumulative_cap_usd", { precision: 18, scale: 2 }).notNull(),
    singleChargeLimitUsd: numeric("single_charge_limit_usd", { precision: 18, scale: 2 }).notNull(),
    dailyCapUsd: numeric("daily_cap_usd", { precision: 18, scale: 2 }),
    merchantAllowlist: jsonb("merchant_allowlist").$type<string[] | null>(),
    merchantBlocklist: jsonb("merchant_blocklist").$type<string[] | null>(),
    categoryAllowlist: jsonb("category_allowlist").$type<string[] | null>(),
    categoryBlocklist: jsonb("category_blocklist").$type<string[] | null>(),
    autoFreeze: boolean("auto_freeze").notNull().default(true),
    microProbeProtection: boolean("micro_probe_protection").notNull().default(true),
    microProbeThresholdUsd: numeric("micro_probe_threshold_usd", {
      precision: 18,
      scale: 2,
    })
      .notNull()
      .default("2.00"),
    singleMerchantLock: text("single_merchant_lock"),
    velocityMaxTx: integer("velocity_max_tx").notNull().default(3),
    velocityWindowSec: integer("velocity_window_sec").notNull().default(60),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("guard_rules_card_id_uidx").on(table.cardId)],
);

export const pendingCardGuards = pgTable("pending_card_guards", {
  paymentId: text("payment_id").primaryKey(),
  rules: jsonb("rules").$type<GuardRules>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    livemode: boolean("livemode"),
    payloadHash: text("payload_hash").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("webhook_events_event_id_uidx").on(table.eventId)],
);

export const freezeAuditLogs = pgTable(
  "freeze_audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cardId: uuid("card_id").references(() => cards.id),
    vibedCardId: text("vibed_card_id").notNull(),
    eventId: text("event_id").notNull(),
    reason: text("reason").notNull(),
    chargeUsd: numeric("charge_usd", { precision: 18, scale: 2 }).notNull(),
    projectedCumulativeUsd: numeric("projected_cumulative_usd", { precision: 18, scale: 2 }).notNull(),
    freezeIdempotencyKey: text("freeze_idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("freeze_audit_logs_event_id_uidx").on(table.eventId)],
);

export const cardOtps = pgTable(
  "card_otps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    vibedCardId: text("vibed_card_id").notNull(),
    code: text("code").notNull(),
    kind: text("kind").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("card_otps_card_id_received_idx").on(table.vibedCardId, table.receivedAt)],
);

export const webhookAuditLogs = pgTable(
  "webhook_audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    auditId: text("audit_id").notNull(),
    eventId: text("event_id"),
    eventType: text("event_type"),
    cardId: text("card_id"),
    livemode: boolean("livemode"),
    signatureValid: boolean("signature_valid").notNull(),
    hmacVerifyMs: real("hmac_verify_ms").notNull(),
    guardDecisionMs: real("guard_decision_ms").notNull(),
    decision: text("decision").notNull(),
    reasons: jsonb("reasons").$type<string[]>().notNull(),
    chargeUsd: numeric("charge_usd", { precision: 18, scale: 2 }).notNull().default("0"),
    merchant: text("merchant"),
    category: text("category"),
    httpStatus: integer("http_status").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("webhook_audit_logs_audit_id_uidx").on(table.auditId)],
);

export const telemetryEvents = pgTable("telemetry_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  sourceChain: text("source_chain").notNull(),
  amountUsd: numeric("amount_usd", { precision: 18, scale: 2 }).notNull(),
  solanaTxSignature: text("solana_tx_signature"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Anonymous sandbox usage counter: hashed random cookie id + timestamp only. */
export const sandboxVisitors = pgTable("sandbox_visitors", {
  visitorHash: text("visitor_hash").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

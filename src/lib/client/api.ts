import type {
  ApiErrorBody,
  BridgeStatusResponse,
  CardActionResponse,
  CardResponse,
  CardRevealResponse,
  CardsListResponse,
  CardTransactionsResponse,
  CodesResponse,
  CreatePaymentResponse,
  GuardRulesPayload,
  GuardStateResponse,
  PaymentStatusResponse,
  PricingResponse,
  QuoteResponse,
  SourceChainId,
  StatsResponse,
  WalletCodeResponse,
  WebhookAuditResponse,
} from "@/lib/api-types";

export class ClientApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;
  readonly details?: unknown;

  constructor(init: {
    status: number;
    code: string;
    message: string;
    retryAfterSeconds?: number;
    details?: unknown;
  }) {
    super(init.message);
    this.name = "ClientApiError";
    this.status = init.status;
    this.code = init.code;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.details = init.details;
  }
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: "no-store" });
  } catch {
    throw new ClientApiError({
      status: 0,
      code: "network_error",
      message: "Network error — check your connection and try again.",
    });
  }

  const text = await response.text();
  let body: unknown = {};
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = {};
    }
  }

  if (!response.ok) {
    const error = body as Partial<ApiErrorBody>;
    throw new ClientApiError({
      status: response.status,
      code: typeof error.error === "string" ? error.error : `http_${response.status}`,
      message:
        typeof error.message === "string"
          ? error.message
          : `Request failed with ${response.status}.`,
      retryAfterSeconds:
        typeof error.retryAfterSeconds === "number" ? error.retryAfterSeconds : undefined,
      details: error.details,
    });
  }

  return body as T;
}

export function apiErrorMessage(error: unknown): string {
  if (error instanceof ClientApiError) {
    return error.message;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "Something went wrong. Try again.";
}

export function isClientApiError(error: unknown, code?: string): error is ClientApiError {
  return error instanceof ClientApiError && (!code || error.code === code);
}

export const stackcardApi = {
  getPricing(): Promise<PricingResponse> {
    return apiFetch<PricingResponse>("/api/pricing");
  },

  getStats(): Promise<StatsResponse> {
    return apiFetch<StatsResponse>("/api/stats");
  },

  getQuote(input: {
    sourceChain: SourceChainId;
    token?: string;
    payAddress: string;
    payAmountUsd: number;
    refundTo: string;
  }): Promise<QuoteResponse> {
    return apiFetch<QuoteResponse>("/api/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceChain: input.sourceChain,
        token: input.token,
        payAddress: input.payAddress,
        payAmountUsd: input.payAmountUsd,
        refundTo: input.refundTo,
      }),
    });
  },

  getBridgeStatus(depositAddress: string): Promise<BridgeStatusResponse> {
    return apiFetch<BridgeStatusResponse>(
      `/api/bridge-status?depositAddress=${encodeURIComponent(depositAddress)}`,
    );
  },

  createPayment(
    apiBase: string,
    input: {
      amount_usd: number;
      card_type: "online" | "standard";
      client_ref: string;
      email?: string;
      phone?: string;
      source_chain?: string;
    },
    idempotencyKey: string,
  ): Promise<CreatePaymentResponse> {
    return apiFetch<CreatePaymentResponse>(`${apiBase}/cards/payment`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(input),
    });
  },

  getPayment(apiBase: string, paymentId: string): Promise<PaymentStatusResponse> {
    return apiFetch<PaymentStatusResponse>(
      `${apiBase}/cards/payment?id=${encodeURIComponent(paymentId)}`,
    );
  },

  getCard(apiBase: string, cardId: string): Promise<CardResponse> {
    return apiFetch<CardResponse>(`${apiBase}/cards/${encodeURIComponent(cardId)}`);
  },

  revealCard(apiBase: string, cardId: string): Promise<CardRevealResponse> {
    return apiFetch<CardRevealResponse>(
      `${apiBase}/cards/${encodeURIComponent(cardId)}/reveal`,
      { method: "POST" },
    );
  },

  getCardTransactions(
    apiBase: string,
    cardId: string,
  ): Promise<CardTransactionsResponse> {
    return apiFetch<CardTransactionsResponse>(
      `${apiBase}/cards/${encodeURIComponent(cardId)}/transactions`,
    );
  },

  listCards(apiBase: string, clientRef?: string): Promise<CardsListResponse> {
    const query = clientRef ? `?client_ref=${encodeURIComponent(clientRef)}` : "";
    return apiFetch<CardsListResponse>(`${apiBase}/cards${query}`);
  },

  freezeCard(
    apiBase: string,
    cardId: string,
    idempotencyKey: string,
  ): Promise<CardActionResponse> {
    return apiFetch<CardActionResponse>(
      `${apiBase}/cards/${encodeURIComponent(cardId)}/freeze`,
      {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
      },
    );
  },

  unfreezeCard(
    apiBase: string,
    cardId: string,
    idempotencyKey: string,
  ): Promise<CardActionResponse> {
    return apiFetch<CardActionResponse>(
      `${apiBase}/cards/${encodeURIComponent(cardId)}/unfreeze`,
      {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
      },
    );
  },

  getCodes(apiBase: string, cardId: string): Promise<CodesResponse> {
    return apiFetch<CodesResponse>(
      `${apiBase}/cards/${encodeURIComponent(cardId)}/codes`,
    );
  },

  createWalletCode(
    apiBase: string,
    cardId: string,
    idempotencyKey: string,
  ): Promise<WalletCodeResponse> {
    return apiFetch<WalletCodeResponse>(
      `${apiBase}/cards/${encodeURIComponent(cardId)}/wallet-code`,
      {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
      },
    );
  },

  getGuard(apiBase: string, cardId: string): Promise<GuardStateResponse> {
    return apiFetch<GuardStateResponse>(
      `${apiBase}/cards/${encodeURIComponent(cardId)}/guard`,
    );
  },

  saveGuard(
    apiBase: string,
    cardId: string,
    rules: GuardRulesPayload,
  ): Promise<GuardStateResponse> {
    return apiFetch<GuardStateResponse>(
      `${apiBase}/cards/${encodeURIComponent(cardId)}/guard`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(rules),
      },
    );
  },

  getAudit(
    apiBase: string,
    cardId?: string | null,
    limit = 100,
  ): Promise<WebhookAuditResponse> {
    const params = new URLSearchParams();
    if (cardId) params.set("cardId", cardId);
    params.set("limit", String(limit));
    return apiFetch<WebhookAuditResponse>(`${apiBase}/guard/audit?${params.toString()}`);
  },
};

import {
  VibedApiError,
  VibedConfigError,
  parseRetryAfterSeconds,
  parseVibedErrorBody,
} from "@/lib/vibed/errors";

export type VibedMode = "sandbox" | "live";

export type VibedEnv = {
  VIBED_TEST_API_KEY?: string;
  VIBED_LIVE_API_KEY?: string;
  VIBED_API_KEY?: string;
  [key: string]: string | undefined;
};

export type VibedCardType = "online" | "standard";

export type CreatePaymentInput = {
  type?: "card" | "topup";
  amount_usd: number;
  card_type?: VibedCardType;
  card_id?: string;
  client_ref?: string;
  email?: string;
  name?: string;
  phone?: string;
};

export type VibedPayment = {
  id: string;
  object?: string;
  status: string;
  purpose?: string | null;
  card_type?: VibedCardType | null;
  card_id?: string | null;
  amount_usd: number;
  price_usd?: number;
  fee_usd?: number;
  pay_amount: number;
  pay_currency: string;
  pay_network: string;
  pay_address: string;
  checkout_url?: string;
  solana_pay_url?: string;
  expires_at?: string;
  livemode?: boolean;
  received_usdc?: number;
  error?: string | null;
};

export type VibedCard = {
  id: string;
  status: string;
  type?: VibedCardType | string;
  last4?: string | null;
  expiry?: string | null;
  balance_usd?: number | null;
  balance_as_of?: string | null;
  frozen?: boolean;
  wallet_method?: "link" | "none" | string;
  client_ref?: string | null;
  activation_pending?: boolean;
  first_topup_min_usd?: number | null;
  name?: string | null;
  email?: string | null;
  created_at?: string;
  livemode?: boolean;
  [key: string]: unknown;
};

export type VibedCardList = {
  data?: VibedCard[];
};

export type VibedCardReveal = {
  id: string;
  status?: string;
  last4?: string | null;
  expiry?: string | null;
  number?: string;
  cvv?: string;
  billing_address?: string;
  details_url?: string;
  activation_pending?: boolean;
  [key: string]: unknown;
};

export type VibedCardTransaction = {
  id?: string;
  description?: string;
  merchant?: string;
  amount_usd?: number;
  status?: string;
  decline_reason?: string | null;
  date?: string;
  [key: string]: unknown;
};

export type VibedCardTransactionsResponse = {
  data?: VibedCardTransaction[];
  stale?: boolean;
  as_of?: string | null;
};

export type VibedWalletCode = {
  id: string;
  status: "link" | "manual" | string;
  wallet_link?: string;
};

export type VibedCode = {
  code: string;
  kind: string;
  received_at: string;
};

export type VibedCodesResult = {
  codes: VibedCode[];
  wallet_code_status?: string;
};

export type VibedClientOptions = {
  mode: VibedMode;
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

export const VIBED_API_BASE_URL = "https://vibed.cards/api/v1";

export function resolveVibedModeFromPath(pathname: string): VibedMode {
  const path = pathname.split("?")[0] ?? pathname;
  if (path === "/sandbox" || path.startsWith("/sandbox/") || path.startsWith("/api/sandbox")) {
    return "sandbox";
  }
  return "live";
}

export function selectVibedApiKey(mode: VibedMode, env: VibedEnv = process.env): string {
  const primary =
    mode === "sandbox"
      ? env.VIBED_TEST_API_KEY?.trim()
      : env.VIBED_LIVE_API_KEY?.trim();
  const fallback = env.VIBED_API_KEY?.trim();
  const usablePrimary = primary && !primary.includes("replace_me") ? primary : undefined;
  const usableFallback = fallback && !fallback.includes("replace_me") ? fallback : undefined;
  const key = usablePrimary || usableFallback || primary || fallback;
  if (!key) {
    throw new VibedConfigError(
      mode === "sandbox"
        ? "VIBED_TEST_API_KEY is required for sandbox routes"
        : "VIBED_LIVE_API_KEY (or VIBED_API_KEY) is required for live routes",
    );
  }
  if (key.includes("replace_me")) {
    throw new VibedConfigError(
      mode === "sandbox"
        ? "VIBED_TEST_API_KEY is still a placeholder"
        : "VIBED_LIVE_API_KEY is still a placeholder",
    );
  }
  assertKeyMatchesMode(key, mode);
  return key;
}

export function assertKeyMatchesMode(apiKey: string, mode: VibedMode): void {
  if (mode === "sandbox" && !apiKey.startsWith("vbd_test_")) {
    throw new VibedConfigError("Sandbox mode requires a vbd_test_ API key");
  }
  if (mode === "live" && !apiKey.startsWith("vbd_live_")) {
    throw new VibedConfigError("Live mode requires a vbd_live_ API key");
  }
}

export function createVibedClient(mode: VibedMode, env: VibedEnv = process.env): VibedClient {
  return new VibedClient({
    mode,
    apiKey: selectVibedApiKey(mode, env),
  });
}

function defaultErrorMessage(method: string, path: string, status: number): string {
  if (status === 401) {
    return "Vibed rejected the server API key";
  }
  if (status === 402) {
    return "Vibed API balance is too low";
  }
  if (status === 409) {
    return "Vibed virtual card is not ready for this operation";
  }
  if (status === 503) {
    return "Vibed is briefly unavailable";
  }
  if (status === 502) {
    return "Vibed upstream request failed";
  }
  return `Vibed ${method} ${path} failed with ${status}`;
}

export class VibedClient {
  readonly mode: VibedMode;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: VibedClientOptions) {
    assertKeyMatchesMode(options.apiKey, options.mode);
    this.mode = options.mode;
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? VIBED_API_BASE_URL).replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async get<T>(path: string): Promise<T> {
    return this.request<T>("GET", path);
  }

  async post<T>(path: string, body: unknown, idempotencyKey: string): Promise<T> {
    if (!idempotencyKey || idempotencyKey.trim().length === 0) {
      throw new Error("Idempotency-Key is required on every Vibed POST");
    }
    return this.request<T>("POST", path, body, idempotencyKey);
  }

  createPayment(input: CreatePaymentInput, idempotencyKey: string): Promise<VibedPayment> {
    return this.post<VibedPayment>("/payments", input, idempotencyKey);
  }

  getPayment(paymentId: string): Promise<VibedPayment> {
    return this.get<VibedPayment>(`/payments/${encodeURIComponent(paymentId)}`);
  }

  listPayments(limit?: number): Promise<{ data?: VibedPayment[] }> {
    const query = limit ? `?limit=${encodeURIComponent(String(limit))}` : "";
    return this.get(`/payments${query}`);
  }

  getCard(cardId: string): Promise<VibedCard> {
    return this.get<VibedCard>(`/cards/${encodeURIComponent(cardId)}`);
  }

  getCardReveal(cardId: string): Promise<VibedCardReveal> {
    return this.get<VibedCardReveal>(`/cards/${encodeURIComponent(cardId)}?reveal=true`);
  }

  getCardTransactions(cardId: string): Promise<VibedCardTransactionsResponse> {
    return this.get<VibedCardTransactionsResponse>(
      `/cards/${encodeURIComponent(cardId)}/transactions`,
    );
  }

  listCards(clientRef?: string): Promise<VibedCardList> {
    const query = clientRef ? `?client_ref=${encodeURIComponent(clientRef)}` : "";
    return this.get<VibedCardList>(`/cards${query}`);
  }

  freezeCard(cardId: string, idempotencyKey: string): Promise<{ id: string; status: string }> {
    return this.post(`/cards/${encodeURIComponent(cardId)}/freeze`, {}, idempotencyKey);
  }

  unfreezeCard(cardId: string, idempotencyKey: string): Promise<{ id: string; status: string }> {
    return this.post(`/cards/${encodeURIComponent(cardId)}/unfreeze`, {}, idempotencyKey);
  }

  createWalletCode(
    cardId: string,
    idempotencyKey: string,
  ): Promise<VibedWalletCode> {
    return this.post(
      `/cards/${encodeURIComponent(cardId)}/wallet-code`,
      {},
      idempotencyKey,
    );
  }

  getCodes(cardId: string): Promise<VibedCodesResult> {
    return this.get(`/cards/${encodeURIComponent(cardId)}/codes`);
  }

  simulateSandboxTransaction(
    cardId: string,
    input: { amount_usd: number; merchant: string; outcome?: "approved" | "declined" },
    idempotencyKey: string,
  ): Promise<unknown> {
    if (this.mode !== "sandbox") {
      throw new Error("Sandbox simulation endpoints require vbd_test_ mode");
    }
    return this.post(
      `/sandbox/cards/${encodeURIComponent(cardId)}/transactions`,
      input,
      idempotencyKey,
    );
  }

  async paySandboxPayment(
    paymentId: string,
    idempotencyKey: string,
  ): Promise<VibedPayment> {
    if (this.mode !== "sandbox") {
      throw new Error("Sandbox simulation endpoints require vbd_test_ mode");
    }
    return this.post<VibedPayment>(
      `/sandbox/payments/${encodeURIComponent(paymentId)}/pay`,
      {},
      idempotencyKey,
    );
  }

  async activateSandboxCard(
    cardId: string,
    idempotencyKey: string,
  ): Promise<VibedCard> {
    if (this.mode !== "sandbox") {
      throw new Error("Sandbox simulation endpoints require vbd_test_ mode");
    }
    return this.post<VibedCard>(
      `/sandbox/cards/${encodeURIComponent(cardId)}/activate`,
      {},
      idempotencyKey,
    );
  }

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: "application/json",
    };
    if (method === "POST") {
      headers["Content-Type"] = "application/json";
      headers["Idempotency-Key"] = idempotencyKey ?? "";
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
      });
    } catch {
      throw new VibedApiError({
        status: 0,
        code: "network_error",
        message: "Vibed API is unreachable",
      });
    }

    const text = await response.text();
    let json: unknown = {};
    if (text) {
      try {
        json = JSON.parse(text) as unknown;
      } catch {
        if (response.ok) {
          throw new VibedApiError({
            status: response.status,
            code: "invalid_response",
            message: "Vibed returned a malformed JSON response",
          });
        }
      }
    }

    if (!response.ok) {
      const parsed = parseVibedErrorBody(json);
      const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("retry-after"));
      const requestId =
        parsed.requestId ?? response.headers.get("x-request-id") ?? undefined;
      throw new VibedApiError({
        status: response.status,
        code: parsed.code ?? `http_${response.status}`,
        message: parsed.message ?? defaultErrorMessage(method, path, response.status),
        upstreamMessage: parsed.message,
        retryAfterSeconds,
        requestId,
        details: parsed.details,
      });
    }

    return json as T;
  }
}

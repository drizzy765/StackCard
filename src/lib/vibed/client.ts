export type VibedMode = "sandbox" | "live";

export type VibedEnv = {
  VIBED_TEST_API_KEY?: string;
  VIBED_LIVE_API_KEY?: string;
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
  purpose?: string;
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
};

export type VibedClientOptions = {
  mode: VibedMode;
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

const DEFAULT_BASE_URL = "https://vibed.cards/api/v1";

export function resolveVibedModeFromPath(pathname: string): VibedMode {
  const path = pathname.split("?")[0] ?? pathname;
  if (path === "/sandbox" || path.startsWith("/sandbox/") || path.startsWith("/api/sandbox")) {
    return "sandbox";
  }
  return "live";
}

export function selectVibedApiKey(mode: VibedMode, env: VibedEnv = process.env): string {
  const key = mode === "sandbox" ? env.VIBED_TEST_API_KEY : env.VIBED_LIVE_API_KEY;
  if (!key) {
    throw new Error(
      mode === "sandbox"
        ? "VIBED_TEST_API_KEY is required for sandbox routes"
        : "VIBED_LIVE_API_KEY is required for live routes",
    );
  }
  assertKeyMatchesMode(key, mode);
  return key;
}

export function assertKeyMatchesMode(apiKey: string, mode: VibedMode): void {
  if (mode === "sandbox" && !apiKey.startsWith("vbd_test_")) {
    throw new Error("Sandbox mode requires a vbd_test_ API key");
  }
  if (mode === "live" && !apiKey.startsWith("vbd_live_")) {
    throw new Error("Live mode requires a vbd_live_ API key");
  }
}

export function createVibedClient(mode: VibedMode, env: VibedEnv = process.env): VibedClient {
  return new VibedClient({
    mode,
    apiKey: selectVibedApiKey(mode, env),
  });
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
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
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

  freezeCard(cardId: string, idempotencyKey: string): Promise<{ id: string; status: string }> {
    return this.post(`/cards/${encodeURIComponent(cardId)}/freeze`, {}, idempotencyKey);
  }

  unfreezeCard(cardId: string, idempotencyKey: string): Promise<{ id: string; status: string }> {
    return this.post(`/cards/${encodeURIComponent(cardId)}/unfreeze`, {}, idempotencyKey);
  }

  getCodes(cardId: string): Promise<{ codes: Array<{ code: string; kind: string; received_at: string }> }> {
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

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
    });

    const text = await response.text();
    const json = text ? (JSON.parse(text) as T) : ({} as T);
    if (!response.ok) {
      throw new Error(`Vibed ${method} ${path} failed with ${response.status}`);
    }
    return json;
  }
}

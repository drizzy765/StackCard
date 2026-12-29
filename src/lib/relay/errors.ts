export class RelayConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RelayConfigError";
  }
}

export const STRICT_DEPOSIT_QUOTE_ERROR_MESSAGE =
  "Relay could not build a quote for that refund address. Try another refund address you control or another chain, or pay Solana USDC directly to the Vibed payment address.";

export const RELAY_QUOTE_RETRY_MESSAGE =
  "Relay could not build a quote for this route right now. Try another refund address you control, another chain, or pay Solana USDC directly to the Vibed payment address.";

export function isStrictDepositAddressError(message?: string | null): boolean {
  return (
    typeof message === "string" &&
    /EXACT_OUTPUT is only supported for strict deposit addresses/i.test(message)
  );
}

/** Map raw Relay/quote failure text to a plain user-facing message, if it is a Relay error. */
export function relayQuoteErrorMessage(input: {
  code?: string | null;
  message?: string | null;
}): string | null {
  if (
    input.code === "relay_strict_deposit_required" ||
    isStrictDepositAddressError(input.message)
  ) {
    return STRICT_DEPOSIT_QUOTE_ERROR_MESSAGE;
  }
  const code = typeof input.code === "string" ? input.code : "";
  if (code.startsWith("relay_")) {
    return RELAY_QUOTE_RETRY_MESSAGE;
  }
  if (typeof input.message === "string" && /^\s*Relay\b/.test(input.message)) {
    return RELAY_QUOTE_RETRY_MESSAGE;
  }
  return null;
}

export type RelayApiErrorInit = {
  status: number;
  code: string;
  message: string;
  upstreamMessage?: string;
  retryAfterSeconds?: number;
  requestId?: string;
};

/** Typed error for Relay quote/requests failures. Never contains API keys. */
export class RelayApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly upstreamMessage?: string;
  readonly retryAfterSeconds?: number;
  readonly requestId?: string;

  constructor(init: RelayApiErrorInit) {
    super(init.message);
    this.name = "RelayApiError";
    this.status = init.status;
    this.code = init.code;
    this.upstreamMessage = init.upstreamMessage;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.requestId = init.requestId;
  }
}

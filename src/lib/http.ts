import { NextResponse } from "next/server";
import type { ApiErrorBody } from "@/lib/api-types";
import {
  RelayApiError,
  RelayConfigError,
  RELAY_QUOTE_RETRY_MESSAGE,
  STRICT_DEPOSIT_QUOTE_ERROR_MESSAGE,
  isStrictDepositAddressError,
} from "@/lib/relay/errors";
import { VibedApiError, VibedConfigError } from "@/lib/vibed/errors";

export type ErrorMapping = {
  status: number;
  body: ApiErrorBody;
  headers?: Record<string, string>;
};

export function buildError(
  status: number,
  error: string,
  message: string,
  extra: Omit<Partial<ApiErrorBody>, "ok" | "error" | "message"> = {},
  headers?: Record<string, string>,
): ErrorMapping {
  return {
    status,
    body: {
      ok: false,
      error,
      message,
      ...extra,
    },
    headers,
  };
}

export function errorResponse(mapping: ErrorMapping): NextResponse {
  return NextResponse.json(mapping.body, {
    status: mapping.status,
    headers: {
      "Cache-Control": "no-store",
      ...(mapping.headers ?? {}),
    },
  });
}

export function retryAfterHeaders(retryAfterSeconds?: number): Record<string, string> | undefined {
  if (retryAfterSeconds === undefined) {
    return undefined;
  }
  return { "Retry-After": String(Math.max(0, Math.round(retryAfterSeconds))) };
}

const VIBED_4XX_MESSAGES: Record<string, string> = {
  PHONE_REQUIRED: "Standard virtual cards require an E.164 mobile number.",
  BAD_PHONE: "Enter a valid E.164 mobile number, for example +14155550123.",
  BAD_CARDHOLDER: "Check the details for this virtual card and try again.",
  CARDHOLDER_REJECTED: "The virtual card issuer refused those details; nothing was charged.",
  BAD_AMOUNT: "That amount is below the minimum load for this virtual card tier.",
  BAD_REQUEST: "Vibed rejected the request body.",
  BAD_JSON: "Vibed could not parse the request body.",
};

const VIBED_409_MESSAGES: Record<string, { error: string; message: string }> = {
  CARD_NOT_ACTIVE: {
    error: "virtual_card_switching_on",
    message: "This virtual card is still switching on. Try again shortly.",
  },
  CARD_NOT_READY: {
    error: "virtual_card_not_ready",
    message: "This virtual card is not ready yet. Try again shortly.",
  },
  WALLET_NOT_SUPPORTED: {
    error: "wallet_not_supported",
    message: "Online virtual cards can't be added to Apple Pay or Google Pay.",
  },
  CARD_RETIRED: {
    error: "virtual_card_retired",
    message: "This virtual card can't be topped up. Issue a new virtual card.",
  },
};

/** Map a Vibed client/config error to a clean StackCard HTTP response. */
export function mapVibedError(error: unknown): ErrorMapping {
  if (error instanceof VibedConfigError) {
    return buildError(
      503,
      "vibed_unconfigured",
      `${error.message}. Configure Vibed server credentials and try again.`,
    );
  }

  if (error instanceof VibedApiError) {
    const upstreamCode = error.code;
    const retryHeaders = retryAfterHeaders(error.retryAfterSeconds);
    const extra = {
      upstreamStatus: error.status || undefined,
      upstreamCode,
      retryAfterSeconds: error.retryAfterSeconds,
      requestId: error.requestId,
    };

    if (error.status === 0) {
      return buildError(502, "vibed_unreachable", "Vibed API is unreachable. Try again shortly.");
    }
    if (error.status === 400) {
      return buildError(
        400,
        "vibed_bad_request",
        VIBED_4XX_MESSAGES[upstreamCode] ?? "Vibed rejected the request.",
        extra,
      );
    }
    if (error.status === 401) {
      return buildError(
        502,
        "vibed_auth_failed",
        "Vibed rejected the server API key. Check VIBED_LIVE_API_KEY / VIBED_TEST_API_KEY.",
        extra,
      );
    }
    if (error.status === 402) {
      return buildError(
        402,
        "vibed_insufficient_balance",
        "Vibed API balance is too low. Add funds in the Vibed developer dashboard.",
        extra,
      );
    }
    if (error.status === 403) {
      return buildError(
        403,
        "vibed_account_paused",
        "The Vibed API account is paused.",
        extra,
      );
    }
    if (error.status === 404) {
      return buildError(
        404,
        "vibed_not_found",
        "Vibed could not find that virtual card or payment.",
        extra,
      );
    }
    if (error.status === 409) {
      const mapped = VIBED_409_MESSAGES[upstreamCode] ?? {
        error: "vibed_conflict",
        message: "The virtual card is not ready for this operation yet.",
      };
      return buildError(409, mapped.error, mapped.message, extra);
    }
    if (error.status === 429) {
      return buildError(
        429,
        "vibed_rate_limited",
        "Too many requests to Vibed. Try again shortly.",
        extra,
        retryHeaders,
      );
    }
    if (error.status === 502) {
      return buildError(
        502,
        "vibed_upstream_failed",
        "Vibed's virtual card issuer failed the request; nothing was charged. Retry later.",
        extra,
      );
    }
    if (error.status === 503) {
      const providerBusy = upstreamCode === "PROVIDER_BUSY" || upstreamCode === "UNAVAILABLE";
      return buildError(
        503,
        providerBusy ? "vibed_provider_busy" : "vibed_unavailable",
        error.retryAfterSeconds !== undefined
          ? `Vibed is briefly busy. Retry in ${error.retryAfterSeconds}s.`
          : "Vibed is briefly busy. Retry shortly.",
        extra,
        retryHeaders,
      );
    }
    return buildError(
      502,
      "vibed_internal_error",
      "Vibed had an internal error; retry with the same Idempotency-Key.",
      extra,
    );
  }

  return buildError(500, "internal_error", "Unexpected server error.");
}

const RELAY_4XX_MESSAGES: Record<string, string> = {
  AMOUNT_TOO_HIGH: "That amount is above Relay's current quote limit.",
  BLOCKED_WALLET_ADDRESS: "Relay blocked one of the addresses in this quote.",
};

/** Map a Relay client/config error to a clean StackCard HTTP response. */
export function mapRelayError(error: unknown): ErrorMapping {
  if (error instanceof RelayConfigError) {
    return buildError(
      503,
      "relay_unconfigured",
      `${error.message}. Set RELAY_API_KEY on the server.`,
    );
  }

  if (error instanceof RelayApiError) {
    const retryHeaders = retryAfterHeaders(error.retryAfterSeconds);
    const extra = {
      upstreamStatus: error.status || undefined,
      upstreamCode: error.code,
      retryAfterSeconds: error.retryAfterSeconds,
      requestId: error.requestId,
    };
    if (error.status === 0) {
      return buildError(502, "relay_unreachable", "Relay API is unreachable. Try again shortly.");
    }
    if (error.status === 400) {
      if (isStrictDepositAddressError(error.upstreamMessage)) {
        return buildError(
          400,
          "relay_strict_deposit_required",
          STRICT_DEPOSIT_QUOTE_ERROR_MESSAGE,
          extra,
        );
      }
      return buildError(
        400,
        "relay_bad_request",
        RELAY_4XX_MESSAGES[error.code] ?? RELAY_QUOTE_RETRY_MESSAGE,
        extra,
      );
    }
    if (error.status === 401) {
      return buildError(
        502,
        "relay_auth_failed",
        "Relay rejected the server API key. Check RELAY_API_KEY.",
        extra,
      );
    }
    if (error.status === 403) {
      return buildError(
        502,
        "relay_forbidden",
        RELAY_QUOTE_RETRY_MESSAGE,
        extra,
      );
    }
    if (error.status === 429) {
      return buildError(
        429,
        "relay_rate_limited",
        "Relay rate limit reached. Try again shortly.",
        extra,
        retryHeaders,
      );
    }
    if (error.status === 503) {
      return buildError(
        503,
        "relay_unavailable",
        "Relay is briefly unavailable. Try again shortly.",
        extra,
        retryHeaders,
      );
    }
    return buildError(
      502,
      "relay_upstream_failed",
      "Relay request failed. Try again shortly.",
      extra,
    );
  }

  return buildError(500, "internal_error", "Unexpected server error.");
}

export async function readJsonObject(
  request: Request,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: NextResponse }> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return { ok: false, response: errorResponse(buildError(400, "invalid_json", "Request body must be valid JSON.")) };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, response: errorResponse(buildError(400, "invalid_body", "Request body must be a JSON object.")) };
  }
  return { ok: true, body: parsed as Record<string, unknown> };
}

export function requireIdempotencyKey(request: Request): string | null {
  const key = request.headers.get("idempotency-key")?.trim();
  return key && key.length > 0 ? key : null;
}

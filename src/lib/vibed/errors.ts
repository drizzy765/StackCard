export { parseRetryAfterSeconds } from "@/lib/retry-after";

export class VibedConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VibedConfigError";
  }
}

export type VibedApiErrorInit = {
  status: number;
  code: string;
  message: string;
  upstreamMessage?: string;
  retryAfterSeconds?: number;
  requestId?: string;
  details?: unknown;
};

/**
 * Typed error for Vibed Cards API failures. Keeps the upstream status,
 * machine code, Retry-After hint, and request id so routes can map errors
 * precisely without ever exposing API keys.
 */
export class VibedApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly upstreamMessage?: string;
  readonly retryAfterSeconds?: number;
  readonly requestId?: string;
  readonly details?: unknown;

  constructor(init: VibedApiErrorInit) {
    super(init.message);
    this.name = "VibedApiError";
    this.status = init.status;
    this.code = init.code;
    this.upstreamMessage = init.upstreamMessage;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.requestId = init.requestId;
    this.details = init.details;
  }
}

export function parseVibedErrorBody(body: unknown): {
  code?: string;
  message?: string;
  requestId?: string;
  details?: unknown;
} {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {};
  }
  const record = body as Record<string, unknown>;
  const error = record.error;
  if (error && typeof error === "object" && !Array.isArray(error)) {
    const err = error as Record<string, unknown>;
    return {
      code: typeof err.code === "string" ? err.code : undefined,
      message: typeof err.message === "string" ? err.message : undefined,
      requestId: typeof err.request_id === "string" ? err.request_id : undefined,
      details: err.details,
    };
  }
  return {
    code: typeof record.code === "string" ? record.code : undefined,
    message: typeof record.message === "string" ? record.message : undefined,
    requestId: typeof record.request_id === "string" ? record.request_id : undefined,
    details: record.details,
  };
}

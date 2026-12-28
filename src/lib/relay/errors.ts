export class RelayConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RelayConfigError";
  }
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

import { vi } from "vitest";

export function jsonResponse(
  data: unknown,
  init?: { status?: number; headers?: Record<string, string> },
): Response {
  return new Response(JSON.stringify(data), {
    status: init?.status ?? 200,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

export function textResponse(text: string, status = 200): Response {
  return new Response(text, {
    status,
    headers: { "Content-Type": "text/plain" },
  });
}

export type RecordedFetchCall = {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
};

export function installFetchMock(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
): {
  fetchMock: ReturnType<typeof vi.fn>;
  calls: RecordedFetchCall[];
} {
  const calls: RecordedFetchCall[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    let body: unknown;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ url, method, headers, body });
    return handler(url, init ?? {});
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

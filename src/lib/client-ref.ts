export const CLIENT_REF_COOKIE = "stackcard_client_ref";
const CLIENT_REF_COOKIE_ALIASES = [
  CLIENT_REF_COOKIE,
  "client_ref",
  "stackcard.clientRef",
] as const;
const MAX_CLIENT_REF_LENGTH = 128;
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

function parseCookieHeader(header: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    const rawValue = part.slice(separator + 1).trim();
    if (!name) continue;
    try {
      cookies.set(name, decodeURIComponent(rawValue));
    } catch {
      cookies.set(name, rawValue);
    }
  }
  return cookies;
}

export function normalizeClientRef(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.length > MAX_CLIENT_REF_LENGTH) return null;
  if (/[;\r\n]/.test(trimmed)) return null;
  return trimmed;
}

/** Read the client reference cookie used to scope virtual card guard access. */
export function readClientRefCookie(request: Request): string | null {
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  for (const name of CLIENT_REF_COOKIE_ALIASES) {
    const value = normalizeClientRef(cookies.get(name));
    if (value) return value;
  }
  return null;
}

export function serializeClientRefCookie(clientRef: string): string {
  const normalized = normalizeClientRef(clientRef);
  if (!normalized) {
    throw new Error("Invalid client reference");
  }
  return `${CLIENT_REF_COOKIE}=${encodeURIComponent(normalized)}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax`;
}

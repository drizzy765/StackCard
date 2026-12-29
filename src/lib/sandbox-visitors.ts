import { createHash, randomUUID } from "node:crypto";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import * as schema from "@/lib/db/schema";

export const SANDBOX_VISITOR_COOKIE = "stackcard_sandbox_visitor";
export const SANDBOX_VISITOR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
const VISITOR_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const VISITOR_RECORD_TIMEOUT_MS = 2000;

function readCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    const key = part.slice(0, separator).trim();
    if (key !== name) continue;
    const raw = part.slice(separator + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

/** Read or mint a random first-party sandbox visitor cookie. Never uses IPs. */
export function getSandboxVisitorId(request?: Request): {
  visitorId: string;
  isNew: boolean;
} {
  const existing = request
    ? readCookieValue(request.headers.get("cookie"), SANDBOX_VISITOR_COOKIE)
    : null;
  if (existing && VISITOR_ID_RE.test(existing)) {
    return { visitorId: existing, isNew: false };
  }
  return { visitorId: randomUUID(), isNew: true };
}

export function hashSandboxVisitorId(visitorId: string): string {
  return createHash("sha256").update(visitorId).digest("hex");
}

/**
 * Record one anonymous visitor row keyed by the cookie hash. Failures are
 * swallowed so the sandbox demo keeps working without the table or database.
 */
export async function recordSandboxVisitor(visitorId: string): Promise<boolean> {
  if (!isDatabaseConfigured()) {
    return false;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const insert = Promise.resolve()
      .then(() =>
        getDb()
          .insert(schema.sandboxVisitors)
          .values({ visitorHash: hashSandboxVisitorId(visitorId) })
          .onConflictDoNothing({ target: schema.sandboxVisitors.visitorHash }),
      )
      .then(() => true);
    const outcome = await Promise.race([
      insert,
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), VISITOR_RECORD_TIMEOUT_MS);
        if (typeof timer === "object" && "unref" in timer) {
          timer.unref();
        }
      }),
    ]);
    return outcome;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function sandboxVisitorCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: SANDBOX_VISITOR_COOKIE_MAX_AGE,
  };
}

import { neon } from "@neondatabase/serverless";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "@/lib/db/schema";

function makeDb(url: string) {
  const client = neon(url);
  return drizzle(client, { schema });
}

export type Database = ReturnType<typeof makeDb>;

const globalDb = globalThis as typeof globalThis & {
  __stackcardDb?: { url: string; db: Database };
};

export function getDbForUrl(url: string): Database {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error("DATABASE_URL is not set");
  }
  if (!globalDb.__stackcardDb || globalDb.__stackcardDb.url !== trimmed) {
    globalDb.__stackcardDb = { url: trimmed, db: makeDb(trimmed) };
  }
  return globalDb.__stackcardDb.db;
}

export function getDb(): Database {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error("DATABASE_URL is not set");
  }
  return getDbForUrl(url);
}

export function isDatabaseConfigured(env?: { DATABASE_URL?: string }): boolean {
  const source = env ?? process.env;
  return Boolean(source.DATABASE_URL?.trim());
}

export type DatabaseProbeErrorType =
  | "not_configured"
  | "timeout"
  | "bad_url"
  | "auth"
  | "network"
  | "unknown";

export type DatabaseProbeResult = {
  ok: boolean;
  configured: boolean;
  errorType?: DatabaseProbeErrorType;
  message?: string;
  elapsedMs: number;
};

/** Allow Neon cold starts more time before treating a probe as unreachable. */
export const DATABASE_PROBE_TIMEOUT_MS = 15_000;

function collectErrorText(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current && !seen.has(current); depth += 1) {
    seen.add(current);
    if (current instanceof Error) {
      parts.push(current.name, current.message);
      current = (current as Error & { cause?: unknown }).cause;
      continue;
    }
    if (typeof current === "object") {
      const record = current as Record<string, unknown>;
      if (typeof record.code === "string") parts.push(record.code);
      if (typeof record.message === "string") parts.push(record.message);
      if (typeof record.status === "number") parts.push(String(record.status));
      current = record.cause;
      continue;
    }
    parts.push(String(current));
    break;
  }
  return parts.join(" ").trim();
}

function redactDatabaseErrorText(input: string): string {
  let output = input;
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value !== "string" || value.length < 4) continue;
    if (/(KEY|SECRET|TOKEN|PASSWORD|PASS|DATABASE_URL|URL)/i.test(key)) {
      output = output.split(value).join("[redacted]");
    }
  }
  output = output
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[redacted-database-url]")
    .replace(/https?:\/\/[^\s"']+/gi, "[redacted-url]");
  return output.length > 300 ? `${output.slice(0, 297)}...` : output;
}

export function classifyDatabaseError(error: unknown): DatabaseProbeErrorType {
  const text = collectErrorText(error);
  if (/timed out|timeout/i.test(text)) return "timeout";
  if (/failed to parse url|invalid url|err_invalid_url|invalid connection string/i.test(text)) {
    return "bad_url";
  }
  if (/password authentication failed|28p01|authentication failed|unauthorized|invalid api key|\b401\b|\b403\b/i.test(text)) {
    return "auth";
  }
  if (/econnrefused|enotfound|eai_again|etimedout|fetch failed|network|unreachable/i.test(text)) {
    return "network";
  }
  return "unknown";
}

/** Connectivity probe with timeout and a redacted error classification. Never throws. */
export async function probeDatabaseConnection(
  timeoutMs: number = DATABASE_PROBE_TIMEOUT_MS,
): Promise<DatabaseProbeResult> {
  if (!isDatabaseConfigured()) {
    return {
      ok: false,
      configured: false,
      errorType: "not_configured",
      message: "DATABASE_URL is not configured",
      elapsedMs: 0,
    };
  }
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const outcome = await Promise.race([
      getDb()
        .execute(sql`SELECT 1`)
        .then(() => "ok" as const),
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), timeoutMs);
        if (typeof timer === "object" && "unref" in timer) {
          timer.unref();
        }
      }),
    ]);
    const elapsedMs = Date.now() - startedAt;
    if (outcome === "timeout") {
      return {
        ok: false,
        configured: true,
        errorType: "timeout",
        message: `Database probe timed out after ${timeoutMs}ms`,
        elapsedMs,
      };
    }
    return { ok: true, configured: true, elapsedMs };
  } catch (error) {
    return {
      ok: false,
      configured: true,
      errorType: classifyDatabaseError(error),
      message: redactDatabaseErrorText(collectErrorText(error) || "Database probe failed"),
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Lightweight connectivity probe for /api/health. Never throws. */
export async function checkDatabaseConnection(): Promise<boolean> {
  return (await probeDatabaseConnection()).ok;
}

export function resetDbForTests(): void {
  delete globalDb.__stackcardDb;
}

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

/** Lightweight connectivity probe for /api/health. Never throws. */
export async function checkDatabaseConnection(): Promise<boolean> {
  if (!isDatabaseConfigured()) {
    return false;
  }
  try {
    await getDb().execute(sql`SELECT 1`);
    return true;
  } catch {
    return false;
  }
}

export function resetDbForTests(): void {
  delete globalDb.__stackcardDb;
}

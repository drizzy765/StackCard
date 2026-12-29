import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

function applyEnvFile(envPath: string): void {
  if (!existsSync(envPath)) {
    return;
  }
  try {
    const parsed = parseEnv(readFileSync(envPath, "utf8"));
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  } catch {
    // An unreadable file is treated like a missing one; callers report config status.
  }
}

/**
 * Load local `.env` values into process.env for standalone Node scripts
 * (benchmark and MCP stdio server). Existing environment variables win, then
 * `.env.local` (as used by the README Quickstart and Next.js), then `.env`.
 * Values are never logged, returned, or written to reports.
 */
export function loadLocalEnv(envPath?: string, cwd: string = process.cwd()): void {
  if (envPath) {
    applyEnvFile(envPath);
    return;
  }
  applyEnvFile(path.resolve(cwd, ".env.local"));
  applyEnvFile(path.resolve(cwd, ".env"));
}

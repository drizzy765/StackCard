import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/server-env";

const KEYS = [
  "STACKCARD_TEST_ENV_LOCAL_ONLY",
  "STACKCARD_TEST_ENV_BASE_ONLY",
  "STACKCARD_TEST_ENV_PRECEDENCE",
  "STACKCARD_TEST_ENV_PROCESS_WINS",
];

let tempDir: string | null = null;

afterEach(() => {
  for (const key of KEYS) {
    delete process.env[key];
  }
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe("loadLocalEnv", () => {
  it("loads .env.local and .env, with process environment winning", () => {
    tempDir = mkdtempSync(path.join(tmpdir(), "stackcard-env-"));
    writeFileSync(
      path.join(tempDir, ".env"),
      [
        "STACKCARD_TEST_ENV_BASE_ONLY=from-env",
        "STACKCARD_TEST_ENV_PRECEDENCE=from-env",
        "STACKCARD_TEST_ENV_PROCESS_WINS=from-env",
      ].join("\n"),
    );
    writeFileSync(
      path.join(tempDir, ".env.local"),
      [
        "STACKCARD_TEST_ENV_LOCAL_ONLY=from-env-local",
        "STACKCARD_TEST_ENV_PRECEDENCE=from-env-local",
        "STACKCARD_TEST_ENV_PROCESS_WINS=from-env-local",
      ].join("\n"),
    );
    process.env.STACKCARD_TEST_ENV_PROCESS_WINS = "from-process";

    loadLocalEnv(undefined, tempDir);

    expect(process.env.STACKCARD_TEST_ENV_LOCAL_ONLY).toBe("from-env-local");
    expect(process.env.STACKCARD_TEST_ENV_BASE_ONLY).toBe("from-env");
    expect(process.env.STACKCARD_TEST_ENV_PRECEDENCE).toBe("from-env-local");
    expect(process.env.STACKCARD_TEST_ENV_PROCESS_WINS).toBe("from-process");
  });

  it("treats missing env files as no-ops", () => {
    tempDir = mkdtempSync(path.join(tmpdir(), "stackcard-env-"));
    expect(() => loadLocalEnv(undefined, tempDir as string)).not.toThrow();
  });
});

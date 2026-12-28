import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vitestEntry = path.join(root, "node_modules", "vitest", "vitest.mjs");
const resultsPath = path.join(root, ".vitest-results.json");

if (existsSync(resultsPath)) {
  rmSync(resultsPath);
}

const result = spawnSync(
  process.execPath,
  [
    vitestEntry,
    "run",
    "--reporter=default",
    "--reporter=json",
    `--outputFile.json=${resultsPath}`,
  ],
  { cwd: root, stdio: "inherit" },
);

if (result.status === 0 && existsSync(resultsPath)) {
  try {
    const report = JSON.parse(readFileSync(resultsPath, "utf8"));
    const count =
      typeof report.numTotalTests === "number" && report.numTotalTests > 0
        ? report.numTotalTests
        : null;
    if (count !== null) {
      const testsJson = {
        count,
        command: "npm test",
        date: new Date().toISOString().slice(0, 10),
      };
      writeFileSync(
        path.join(root, "tests.json"),
        `${JSON.stringify(testsJson, null, 2)}\n`,
        "utf8",
      );
    }
  } catch {
    // Leave any previous tests.json in place when the report cannot be parsed.
  }
}

if (existsSync(resultsPath)) {
  rmSync(resultsPath);
}

process.exit(result.status ?? 1);

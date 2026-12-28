import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const COPY_EXTENSIONS = new Set([".ts", ".tsx", ".css", ".svg", ".json", ".md"]);
const FORBIDDEN_RE = /\b(debit|credit)\b/i;

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = path.join(dir, entry);
    const stats = statSync(fullPath);
    if (stats.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else if (COPY_EXTENSIONS.has(path.extname(entry))) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("StackCard copy rule", () => {
  it("contains zero debit or credit references in user-facing src/ copy", () => {
    const srcRoot = path.join(process.cwd(), "src");
    const files = walkFiles(srcRoot);
    expect(files.length).toBeGreaterThan(0);

    const offenders: Array<{ file: string; line: number; text: string }> = [];
    for (const file of files) {
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, index) => {
        if (FORBIDDEN_RE.test(line)) {
          offenders.push({
            file: path.relative(process.cwd(), file),
            line: index + 1,
            text: line.trim().slice(0, 120),
          });
        }
      });
    }

    expect(offenders).toEqual([]);
  }, 20_000);
});

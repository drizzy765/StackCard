import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { neon } from "@neondatabase/serverless";

export function splitSqlStatements(sqlText: string): string[] {
  const withoutComments = sqlText.replace(/--[^\r\n]*/g, "");
  const statements: string[] = [];
  let current = "";
  let inSingleQuote = false;

  for (let index = 0; index < withoutComments.length; index += 1) {
    const char = withoutComments[index];
    if (char === "'") {
      if (inSingleQuote && withoutComments[index + 1] === "'") {
        current += "''";
        index += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      current += char;
      continue;
    }
    if (char === ";" && !inSingleQuote) {
      const statement = current.trim();
      if (statement) statements.push(statement);
      current = "";
      continue;
    }
    current += char;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error("DATABASE_URL is not set; refusing to run migrations.");
    process.exitCode = 1;
    return;
  }

  const migrationsDir = path.resolve(process.cwd(), "drizzle");
  const files = readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  if (files.length === 0) {
    console.error("No SQL migrations found in drizzle/.");
    process.exitCode = 1;
    return;
  }

  const sql = neon(url);
  for (const file of files) {
    const sqlText = readFileSync(path.join(migrationsDir, file), "utf8");
    const statements = splitSqlStatements(sqlText);
    for (const statement of statements) {
      await sql.query(statement);
    }
    console.log(`applied ${file} (${statements.length} statement${statements.length === 1 ? "" : "s"})`);
  }
  console.log(`migrations complete: ${files.length} files`);
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((error) => {
    console.error(
      "migration failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    process.exitCode = 1;
  });
}

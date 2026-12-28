import { NextResponse } from "next/server";
import { checkDatabaseConnection, isDatabaseConfigured } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function hasConfiguredValue(value: string | undefined): boolean {
  const trimmed = value?.trim();
  return Boolean(trimmed) && !trimmed!.includes("replace_me");
}

export async function GET() {
  const usePostgres = isDatabaseConfigured();
  const dbConnected = usePostgres ? await checkDatabaseConnection() : false;
  const vibedConfigured = [
    process.env.VIBED_LIVE_API_KEY,
    process.env.VIBED_API_KEY,
    process.env.VIBED_TEST_API_KEY,
  ].some(hasConfiguredValue);
  const relayConfigured = hasConfiguredValue(process.env.RELAY_API_KEY);
  const webhookSecretConfigured = hasConfiguredValue(process.env.VIBED_WEBHOOK_SECRET);

  return NextResponse.json(
    {
      ok: true,
      storage: usePostgres ? "postgres" : "memory",
      dbConnected,
      vibedConfigured,
      relayConfigured,
      webhookSecretConfigured,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

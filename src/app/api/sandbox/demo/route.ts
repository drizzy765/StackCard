import { NextResponse } from "next/server";
import {
  SANDBOX_SCENARIO_IDS,
  evaluateSandboxScenario,
  isSandboxScenarioId,
  type SandboxScenarioId,
} from "@/lib/sandbox-scenarios";
import {
  SANDBOX_VISITOR_COOKIE,
  getSandboxVisitorId,
  recordSandboxVisitor,
  sandboxVisitorCookieOptions,
} from "@/lib/sandbox-visitors";

export const runtime = "nodejs";

const SANDBOX_NOTE = "Sandbox run · simulated locally · no live keys · no funds moved.";

async function readScenario(
  request?: Request,
): Promise<
  | { ok: true; scenario: SandboxScenarioId }
  | { ok: false; response: NextResponse }
> {
  if (!request) {
    return { ok: true, scenario: "overage" };
  }
  let text = "";
  try {
    text = await request.text();
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "invalid_body", message: "Request body could not be read." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }
  if (!text.trim()) {
    return { ok: true, scenario: "overage" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "invalid_json", message: "Request body must be valid JSON." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "invalid_body", message: "Request body must be a JSON object." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }

  const raw = (parsed as Record<string, unknown>).scenario;
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, scenario: "overage" };
  }
  if (typeof raw !== "string" || !isSandboxScenarioId(raw)) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error: "unknown_scenario",
          message: `Unknown sandbox scenario. Choose one of: ${SANDBOX_SCENARIO_IDS.join(", ")}.`,
        },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }
  return { ok: true, scenario: raw };
}

/**
 * Local sandbox demo helper. Uses in-memory state only and never touches
 * live credentials, Postgres guard data, or funds. Only an anonymous hashed
 * visitor cookie id is recorded when the database is available.
 */
export async function POST(request?: Request) {
  const parsed = await readScenario(request);
  if (!parsed.ok) {
    return parsed.response;
  }

  const result = evaluateSandboxScenario(parsed.scenario);
  const visitor = getSandboxVisitorId(request);
  await recordSandboxVisitor(visitor.visitorId);

  const response = NextResponse.json(
    {
      mode: "sandbox",
      livemode: false,
      storage: "sandbox_memory",
      ...result,
      note: SANDBOX_NOTE,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
  response.cookies.set(
    SANDBOX_VISITOR_COOKIE,
    visitor.visitorId,
    sandboxVisitorCookieOptions(),
  );
  return response;
}

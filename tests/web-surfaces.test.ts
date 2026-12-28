import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SessionProvider } from "@/components/session";
import { LandingView } from "@/components/views/LandingView";
import { SpendGuardView } from "@/components/views/SpendGuardView";
import latest from "../benchmarks/latest.json";

function stripMarkup(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

describe("/guard active anti-fraud rules when no virtual card is loaded", () => {
  it("shows the read-only defaults, reason codes, and the edit prompt", () => {
    const html = renderToStaticMarkup(
      createElement(SessionProvider, null, createElement(SpendGuardView)),
    );
    const text = stripMarkup(html);

    expect(text).toContain("Load a virtual card to edit rules");
    expect(text).toContain("Active anti-fraud rules");
    expect(text).toContain("Micro-probe threshold");
    expect(text).toContain("$2.00");
    expect(text).toContain("Single-merchant lock");
    expect(text).toContain("Velocity burst breaker");
    expect(text).toContain("3 tx / 60s");
    for (const code of [
      "MICRO_PROBE_DETECTED",
      "MERCHANT_LOCK_VIOLATION",
      "VELOCITY_BURST",
      "PER_TX_CAP_EXCEEDED",
      "DAILY_CAP_EXCEEDED",
      "LIFETIME_CAP_EXCEEDED",
      "MERCHANT_BLOCKED",
    ]) {
      expect(text).toContain(code);
    }
  });
});

describe("landing verified strip and MCP CTA", () => {
  it("renders headline stats from benchmarks/latest.json and links to /benchmarks and /mcp", () => {
    const html = renderToStaticMarkup(createElement(LandingView));
    const text = stripMarkup(html);

    expect(html).toContain('href="/benchmarks"');
    expect(html).toContain('href="/mcp"');
    expect(text).toContain("Verified");
    expect(text).toContain("Agents can use StackCard via MCP");

    const partA = latest.part_a;
    const partB = latest.part_b;
    expect(text).toContain(
      `${partA.summary.chains_verified}/${partA.summary.chains_total}`,
    );
    expect(text).toContain(`${partB.metrics.fraud_auto_freeze_rate_percent}%`);
    expect(text).toContain(`${partB.metrics.benign_false_freeze_rate_percent}%`);
    expect(text).toContain(`${partB.metrics.decision_latency_ms.p50_ms} ms`);
  });
});

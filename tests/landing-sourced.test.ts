import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LandingView } from "@/components/views/LandingView";
import { AppShell } from "@/components/AppShell";
import { HERO_PROOF_LINE, HERO_PROOF_STATS, landingLiveStats } from "@/lib/site-stats";
import { SITE_URL, VOTE_URL } from "@/lib/site-links";
import latest from "../benchmarks/latest.json";
import testsJson from "../tests.json";

vi.mock("next/navigation", () => ({
  usePathname: () => "/fund",
}));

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

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("landing sourced hero stats and samples", () => {
  it("renders the new hero, sourced stats, video modal, and sample audit rows", () => {
    const html = renderToStaticMarkup(createElement(LandingView));
    const text = stripMarkup(html);

    expect(text).toContain("The virtual card that freezes itself.");
    expect(text).toContain("Solana USDC · fund from 8 chains");
    expect(text).toContain(
      "Pay with USDC or USDT from the chain you already hold. If a charge looks like card testing, a stranger, a burst or overspending, Spend Guard freezes the card and tells you why.",
    );
    expect(text).toContain("Get a virtual card");
    expect(text).toContain("Watch it freeze in 50 seconds");
    expect(text).toContain("Try it free — no card, no money");
    expect(html).toContain('href="/fund"');
    expect(html).toContain('href="/sandbox"');

    const fraudCategories = ["micro_probe", "merchant_drift", "velocity_burst", "cap_breaches"];
    const category = (id: string) =>
      latest.part_b.categories.find((item) => item.id === id)!;
    const fraudFrozen = fraudCategories.reduce(
      (sum, id) => sum + category(id).success_count,
      0,
    );
    const fraudTotal = fraudCategories.reduce(
      (sum, id) => sum + category(id).labeled_cases,
      0,
    );
    const benign = category("benign");
    const benignObserved = benign.observed as unknown as Record<string, number>;
    const expectedProofLine = `Spend Guard froze ${fraudFrozen}/${fraudTotal} simulated fraud charges and ${benignObserved.false_freezes}/${benign.labeled_cases} normal ones · ${latest.part_a.summary.chains_verified}/${latest.part_a.summary.chains_total} chains quote live · AI agents get capped cards through MCP without seeing the card number.`;
    expect(HERO_PROOF_LINE).toBe(expectedProofLine);
    expect(text).toContain(expectedProofLine);

    expect(html).toContain('src="/stackcard-ad-web.mp4"');
    expect(html).toContain('poster="/stackcard-ad-poster.jpg"');
    expect(html).toMatch(/<video[^>]*controls/);
    expect(html).toMatch(/<video[^>]*preload="none"/);
    expect(html).not.toMatch(/<video[^>]*autoplay/);

    const etas = [...new Set(latest.part_a.chains.map((chain) => chain.eta_seconds))];
    expect(text).toContain(`~${etas[0]} s`);
    expect(text).toContain(
      `${latest.part_b.metrics.guard_engine_latency_ms.p99_ms} ms`,
    );
    expect(text).toContain(`${testsJson.count} tests`);
    expect(text).toContain(`tests.json · ${testsJson.date}`);
    expect(text).not.toContain(`${testsJson.count} tests passing`);
    expect(text).toContain("benchmarks/latest.json");
    expect(text).toContain("tests.json");

    const testsStat = HERO_PROOF_STATS.find((stat) => stat.label === "Automated tests");
    expect(testsStat).toEqual({
      label: "Automated tests",
      value: `${testsJson.count} tests`,
      source: `tests.json · ${testsJson.date}`,
    });

    expect(text).toContain("Sample card");
    expect(text.match(/\bExample\b/g)?.length).toBeGreaterThanOrEqual(3);
    expect(text).not.toContain("Webhook events");

    expect(text).not.toContain("$25.00");
    expect(text).not.toContain("$50.00");
    expect(text).not.toContain("$200.00");
    expect(text).not.toContain("~1s");
    expect(text).not.toContain("<1ms");
  });

  it("shows live counters only when above zero", () => {
    expect(
      landingLiveStats({ cardsIssued: 0, autoFreezes: 0, sandboxVisitors: 0 }),
    ).toEqual([]);
    expect(
      landingLiveStats({ cardsIssued: 0, autoFreezes: 0, sandboxVisitors: 2 }),
    ).toEqual([
      {
        key: "sandboxVisitors",
        label: "Sandbox tries",
        value: 2,
      },
    ]);
    expect(
      landingLiveStats({ cardsIssued: 3, autoFreezes: 1, sandboxVisitors: 0 }),
    ).toEqual([
      { key: "cardsIssued", label: "Virtual cards issued", value: 3 },
      { key: "autoFreezes", label: "Auto-freezes", value: 1 },
    ]);
  });
});

describe("site footer", () => {
  it("shows Share on X, GitHub, and Vote links on every route", () => {
    const html = renderToStaticMarkup(
      createElement(AppShell, null, createElement("div", null, "content")),
    );
    const decoded = html
      .replace(/&amp;/g, "&")
      .replace(/&#x27;/g, "'")
      .replace(/&quot;/g, '"');
    expect(decoded).toContain("Share on X");
    expect(decoded).toContain("https://twitter.com/intent/tweet?text=");
    expect(decoded).toContain("https%3A%2F%2Fstackcard-one.vercel.app%2Ffund");
    expect(decoded).toContain(
      "The%20Solana%20virtual%20card%20that%20freezes%20itself.",
    );
    expect(decoded).not.toContain(["@", "stackcard"].join(""));
    expect(decoded).not.toContain("%40stackcard");
    expect(decoded).toContain("https://github.com/drizzy765/StackCard");
    expect(decoded).toContain("GitHub");
    expect(decoded).toContain("Relay quotes live · Vibed sandbox");
    expect(decoded).not.toContain("Solana Mainnet");
    expect(decoded).toContain("Vote for StackCard");
    expect(decoded).toContain(VOTE_URL);

    vi.stubEnv("NEXT_PUBLIC_VOTE_URL", "https://example.com/vote");
    const withVote = renderToStaticMarkup(
      createElement(AppShell, null, createElement("div", null, "content")),
    );
    expect(withVote).toContain("https://example.com/vote");
    expect(withVote).toContain("Vote for StackCard");
    expect(withVote).not.toContain(VOTE_URL);
    expect(SITE_URL).toBe("https://stackcard-one.vercel.app");
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LandingView } from "@/components/views/LandingView";
import { AppShell } from "@/components/AppShell";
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
  it("renders only values sourced from latest.json, tests.json, or pricing", () => {
    const html = renderToStaticMarkup(createElement(LandingView));
    const text = stripMarkup(html);

    const etas = [...new Set(latest.part_a.chains.map((chain) => chain.eta_seconds))];
    expect(text).toContain(`~${etas[0]} s`);
    expect(text).toContain(
      `${latest.part_b.metrics.guard_engine_latency_ms.p99_ms} ms`,
    );
    expect(text).toContain(
      `${testsJson.count} tests passing · ${testsJson.command} · ${testsJson.date}`,
    );
    expect(text).toContain("benchmarks/latest.json");
    expect(text).toContain("tests.json");

    expect(text).toContain("Sample card");
    expect(text.match(/\bExample\b/g)?.length).toBeGreaterThanOrEqual(3);

    expect(text).not.toContain("$25.00");
    expect(text).not.toContain("$50.00");
    expect(text).not.toContain("$200.00");
    expect(text).not.toContain("~1s");
    expect(text).not.toContain("<1ms");
  });
});

describe("site footer", () => {
  it("shows Share on X and GitHub links on every route, and Vote only when configured", () => {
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
      "Fund%20a%20Solana%20virtual%20card%20from%20any%20chain",
    );
    expect(decoded).not.toContain(["@", "stackcard"].join(""));
    expect(decoded).not.toContain("%40stackcard");
    expect(decoded).toContain("https://github.com/drizzy765/StackCard");
    expect(decoded).toContain("GitHub");
    expect(decoded).not.toContain("Vote for StackCard");

    vi.stubEnv("NEXT_PUBLIC_VOTE_URL", "https://example.com/vote");
    const withVote = renderToStaticMarkup(
      createElement(AppShell, null, createElement("div", null, "content")),
    );
    expect(withVote).toContain("https://example.com/vote");
    expect(withVote).toContain("Vote for StackCard");
  });
});

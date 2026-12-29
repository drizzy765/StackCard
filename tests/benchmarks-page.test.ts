import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import BenchmarksPage from "@/app/benchmarks/page";
import latest from "../benchmarks/latest.json";

function renderPage(): string {
  return renderToStaticMarkup(createElement(BenchmarksPage));
}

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

describe("/benchmarks page", () => {
  it("renders run metadata, latency stats, and every value from benchmarks/latest.json", () => {
    const html = renderPage();
    const text = stripMarkup(html);

    // Run metadata and reproduction command come from the JSON file.
    expect(text).toContain(latest.generated_at);
    expect(text).toContain(`Reproduce: ${latest.reproduce}`);
    expect(latest.reproduce).toBe("node --import tsx scripts/benchmark.ts --part-b");
    expect(text).toContain(
      `${latest.environment.node} · ${latest.environment.platform}/${latest.environment.arch}`,
    );

    // Part A summary values.
    expect(text).toContain(
      `${latest.part_a.summary.chains_verified}/${latest.part_a.summary.chains_total}`,
    );
    expect(text).toContain(
      `${latest.part_a.summary.quote_samples_ok}/${latest.part_a.summary.quote_samples_attempted}`,
    );
    expect(html).toContain(
      `<span class="benchmark-stat-value mono">${latest.part_a.summary.rate_limited_samples}</span>`,
    );
    expect(text).toContain(`${latest.part_a.summary.quote_latency_ms.p50_ms} ms`);
    expect(text).toContain(`${latest.part_a.summary.quote_latency_ms.p95_ms} ms`);

    // Per-chain rows: every value comes from the JSON and rows are sorted by fee.
    const sorted = [...latest.part_a.chains].sort(
      (left, right) =>
        left.effective_bridge_fee_percent - right.effective_bridge_fee_percent,
    );
    const rowPositions = sorted.map((chain) =>
      html.indexOf(`<strong>${chain.name}</strong>`),
    );
    expect(rowPositions.every((position) => position >= 0)).toBe(true);
    expect(rowPositions).toEqual([...rowPositions].sort((a, b) => a - b));

    for (const chain of latest.part_a.chains) {
      expect(text).toContain(`${chain.effective_bridge_fee_percent}%`);
      expect(text).toContain(
        `${chain.source_amount.formatted} ${chain.source_amount.symbol}`,
      );
      expect(text).toContain(`${chain.eta_seconds} s`);
    }

    // Cheapest routes are labelled Recommended.
    const recommendedCount = sorted
      .slice(0, 3)
      .filter((chain) => chain.effective_bridge_fee_percent < 1).length;
    expect(recommendedCount).toBe(3);
    for (const chain of sorted.slice(0, 3)) {
      const rowStart = html.indexOf(`<strong>${chain.name}</strong>`);
      const nextRowStart = html.indexOf("<tr>", rowStart);
      const rowHtml = html.slice(rowStart, nextRowStart === -1 ? undefined : nextRowStart);
      expect(rowHtml).toContain("Recommended");
    }
    expect(html.match(/pill pill-gold">Recommended<\/span>/g)?.length).toBe(3);
    expect(text).toContain("some routes cost more");

    // Part B headline stats and x/y counts.
    expect(text).toContain(
      `${latest.part_b.labeled_cases_total.toLocaleString("en-US")}-case adversarial anti-fraud benchmark`,
    );
    expect(html).toContain(
      `<span class="benchmark-stat-value benchmark-stat-value-gold mono">${latest.part_b.metrics.fraud_auto_freeze_rate_percent}%</span>`,
    );
    expect(text).toContain(`${latest.part_b.metrics.benign_false_freeze_rate_percent}%`);
    expect(text).toContain(`${latest.part_b.metrics.spoofed_signature_rejection_percent}%`);
    expect(text).toContain(`${latest.part_b.metrics.replay_deduplication_percent}%`);

    const category = (id: string) =>
      latest.part_b.categories.find((item) => item.id === id)!;
    const fraudCategories = ["micro_probe", "merchant_drift", "velocity_burst", "cap_breaches"];
    const fraudFrozen = fraudCategories.reduce(
      (sum, id) => sum + category(id).success_count,
      0,
    );
    const fraudTotal = fraudCategories.reduce(
      (sum, id) => sum + category(id).labeled_cases,
      0,
    );
    expect(text).toContain(`${fraudFrozen}/${fraudTotal}`);
    const observed = (id: string) =>
      category(id).observed as unknown as Record<string, number>;
    expect(text).toContain(
      `${observed("benign").false_freezes}/${category("benign").labeled_cases}`,
    );
    expect(text).toContain(
      `${observed("forged_hmac").rejected_401}/${category("forged_hmac").labeled_cases}`,
    );
    expect(text).toContain(
      `${observed("replay").duplicates_detected}/${observed("replay").replay_attempts}`,
    );

    // Latency rows: end-to-end, Spend Guard engine, and HMAC verify.
    for (const metric of [
      latest.part_b.metrics.decision_latency_ms,
      latest.part_b.metrics.guard_engine_latency_ms,
      latest.part_b.metrics.hmac_verify_latency_ms,
    ]) {
      expect(text).toContain(`${metric.p50_ms} ms`);
      expect(text).toContain(`${metric.p95_ms} ms`);
      expect(text).toContain(`${metric.p99_ms} ms`);
    }
    expect(html).toContain(`>${latest.part_b.metrics.decision_latency_ms.n}</td>`);
    expect(html).toContain(`>${latest.part_b.metrics.guard_engine_latency_ms.n}</td>`);
    expect(html).toContain(`>${latest.part_b.metrics.hmac_verify_latency_ms.n}</td>`);

    // All scenario categories render with their JSON counts.
    for (const item of latest.part_b.categories) {
      expect(text).toContain(item.label);
      expect(text).toContain(`${item.labeled_cases}`);
      expect(html).toContain(`${item.success_count}/${item.labeled_cases}`);
    }

    // Invariants badge and the why-this-exists line.
    expect(html).toContain(
      `<span class="pill pill-accent">All invariants: ${latest.part_b.invariants.pass ? "PASS" : "FAIL"}</span>`,
    );
    expect(text).toContain("Why this exists");
    expect(text).toContain("$0.62");
    expect(text).toContain("$2.20 DeepSeek");
  });
});

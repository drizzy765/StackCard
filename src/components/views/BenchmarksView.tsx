import { IconShield } from "@/components/icons";
import {
  benchmarkData,
  benignFalseFreezeCounts,
  chainsByFee,
  formatCount,
  fraudAutoFreezeCounts,
  latencyRows,
  partA,
  partB,
  recommendedChainIds,
  replayDeduplicationCounts,
  spoofedSignatureCounts,
} from "@/lib/benchmarks-view";

function formatFee(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? `${value}%` : "—";
}

function formatMs(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? `${value} ms` : "—";
}

function formatEta(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? `${value} s` : "—";
}

export function BenchmarksView() {
  const cheapestChain = chainsByFee[0];
  const priciestChain = chainsByFee[chainsByFee.length - 1];

  return (
    <div className="benchmarks-page">
      <header className="page-head">
        <span className="eyebrow">Verified benchmarks</span>
        <h1 className="page-title">
          Measured in the open. <span className="gold-accent">No invented numbers.</span>
        </h1>
        <p className="page-lead">
          {`Every benchmark value on this page is rendered at build time from `}
          <code className="mono">benchmarks/latest.json</code>
          {`. Part A queries live Relay v3 quotes across all ${partA.summary.chains_total} supported source chains. Part B runs ${partB.labeled_cases_total.toLocaleString("en-US")} adversarial and benign webhook cases through the real HMAC-SHA256 verifier and Spend Guard engine.`}
        </p>
      </header>

      <section className="surface-panel benchmark-meta-bar" aria-label="Benchmark run metadata">
        <div>
          <span className="meta-label">Last measured run</span>
          <time className="mono benchmark-timestamp" dateTime={benchmarkData.generated_at}>
            {benchmarkData.generated_at}
          </time>
        </div>
        <div>
          <span className="meta-label">Reproduce</span>
          <code className="mono">{`Reproduce: ${benchmarkData.reproduce}`}</code>
        </div>
        <div>
          <span className="meta-label">Environment</span>
          <span className="mono benchmark-timestamp">
            {`${benchmarkData.environment.node} · ${benchmarkData.environment.platform}/${benchmarkData.environment.arch}`}
          </span>
        </div>
      </section>

      <section className="surface-panel benchmark-why" aria-label="Why this exists">
        <span className="benchmark-why-icon" aria-hidden="true">
          <IconShield width={18} height={18} />
        </span>
        <p>
          <strong>Why this exists:</strong> card-testing micro-charges — like a surprise $0.62
          charge after a $2.20 DeepSeek payment — trip the micro-probe and merchant-lock
          detectors, so the virtual card is frozen before a full drain.
        </p>
      </section>

      <section className="surface-panel benchmark-card" id="part-a" aria-labelledby="part-a-title">
        <div className="panel-head">
          <div className="benchmark-section-label">
            <span className="section-kicker">Part A · Live network</span>
            <h2 className="panel-title panel-title-lg" id="part-a-title">
              {`Live ${partA.summary.chains_total}-chain Relay v3 onboarding`}
            </h2>
            <p className="panel-sub">{partA.description}</p>
          </div>
          <span
            className={`pill ${partA.status === "ok" ? "pill-accent" : "pill-warn"}`}
          >
            {partA.status}
          </span>
        </div>

        <div className="benchmark-stat-grid">
          <div className="benchmark-stat">
            <span className="meta-label">Chains verified</span>
            <span className="benchmark-stat-value mono">
              {`${partA.summary.chains_verified}/${partA.summary.chains_total}`}
            </span>
            <span className="field-hint">Live Relay v3 quotes</span>
          </div>
          <div className="benchmark-stat">
            <span className="meta-label">Samples</span>
            <span className="benchmark-stat-value mono">
              {`${partA.summary.quote_samples_ok}/${partA.summary.quote_samples_attempted}`}
            </span>
            <span className="field-hint">Successful / attempted</span>
          </div>
          <div className="benchmark-stat">
            <span className="meta-label">Rate-limited samples</span>
            <span className="benchmark-stat-value mono">
              {partA.summary.rate_limited_samples}
            </span>
            <span className="field-hint">HTTP 429 responses</span>
          </div>
          <div className="benchmark-stat">
            <span className="meta-label">Quote latency p50</span>
            <span className="benchmark-stat-value mono">
              {formatMs(partA.summary.quote_latency_ms.p50_ms)}
            </span>
            <span className="field-hint">
              {`n=${partA.summary.quote_latency_ms.n} live quotes`}
            </span>
          </div>
          <div className="benchmark-stat">
            <span className="meta-label">Quote latency p95</span>
            <span className="benchmark-stat-value mono">
              {formatMs(partA.summary.quote_latency_ms.p95_ms)}
            </span>
            <span className="field-hint">
              {`n=${partA.summary.quote_latency_ms.n} live quotes`}
            </span>
          </div>
        </div>

        {cheapestChain && priciestChain ? (
          <p className="field-hint benchmark-fee-note">
            {`Sorted by effective bridge fee, lowest first. Fees vary by origin chain: ${cheapestChain.name} costs ${formatFee(cheapestChain.effective_bridge_fee_percent)} while ${priciestChain.name} costs ${formatFee(priciestChain.effective_bridge_fee_percent)}, so some routes cost more than others. The ${recommendedChainIds.size} cheapest routes are labelled Recommended.`}
          </p>
        ) : null}

        <div className="audit-table-wrap">
          <table className="audit-table benchmark-table">
            <thead>
              <tr>
                <th scope="col">Chain</th>
                <th scope="col">Route</th>
                <th scope="col" className="align-right">
                  Effective bridge fee %
                </th>
                <th scope="col">Source amount</th>
                <th scope="col" className="align-right">
                  ETA
                </th>
              </tr>
            </thead>
            <tbody>
              {chainsByFee.map((chain) => (
                <tr key={chain.chain}>
                  <td data-label="Chain">
                    <strong>{chain.name}</strong>
                    <div className="field-hint mono">{chain.chain}</div>
                  </td>
                  <td data-label="Route">
                    {recommendedChainIds.has(chain.chain) ? (
                      <span className="pill pill-gold">Recommended</span>
                    ) : (
                      <span className="field-hint">Standard route</span>
                    )}
                  </td>
                  <td data-label="Effective bridge fee %" className="mono align-right">
                    {formatFee(chain.effective_bridge_fee_percent)}
                  </td>
                  <td data-label="Source amount" className="mono">
                    {`${chain.source_amount.formatted} ${chain.source_amount.symbol}`}
                  </td>
                  <td data-label="ETA" className="mono align-right">
                    {formatEta(chain.eta_seconds)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="field-hint">{partA.fee_methodology}</p>
        {partA.skip_reason ? <p className="field-hint">{partA.skip_reason}</p> : null}
      </section>

      <section className="surface-panel benchmark-card" id="part-b" aria-labelledby="part-b-title">
        <div className="panel-head">
          <div className="benchmark-section-label">
            <span className="section-kicker">Part B · Local CPU benchmark</span>
            <h2 className="panel-title panel-title-lg" id="part-b-title">
              {`${partB.labeled_cases_total.toLocaleString("en-US")}-case adversarial anti-fraud benchmark`}
            </h2>
            <p className="panel-sub">{partB.description}</p>
          </div>
          <span
            className={`pill ${partB.invariants.pass ? "pill-accent" : "pill-danger"}`}
          >
            {`All invariants: ${partB.invariants.pass ? "PASS" : "FAIL"}`}
          </span>
        </div>

        <div className="benchmark-stat-grid benchmark-stat-grid-4">
          <div className="benchmark-stat">
            <span className="meta-label">Fraud auto-freeze rate</span>
            <span className="benchmark-stat-value benchmark-stat-value-gold mono">
              {`${partB.metrics.fraud_auto_freeze_rate_percent}%`}
            </span>
            <span className="benchmark-stat-count mono">
              {formatCount(fraudAutoFreezeCounts.frozen, fraudAutoFreezeCounts.total)}
            </span>
            <span className="field-hint">Frozen / fraud scenarios</span>
          </div>
          <div className="benchmark-stat">
            <span className="meta-label">Benign false-freeze rate</span>
            <span className="benchmark-stat-value mono">
              {`${partB.metrics.benign_false_freeze_rate_percent}%`}
            </span>
            <span className="benchmark-stat-count mono">
              {formatCount(benignFalseFreezeCounts.falseFreezes, benignFalseFreezeCounts.total)}
            </span>
            <span className="field-hint">False freezes / benign charges</span>
          </div>
          <div className="benchmark-stat">
            <span className="meta-label">Spoofed signature rejection</span>
            <span className="benchmark-stat-value mono">
              {`${partB.metrics.spoofed_signature_rejection_percent}%`}
            </span>
            <span className="benchmark-stat-count mono">
              {formatCount(spoofedSignatureCounts.rejected, spoofedSignatureCounts.total)}
            </span>
            <span className="field-hint">Rejected / forged HMACs</span>
          </div>
          <div className="benchmark-stat">
            <span className="meta-label">Replay deduplication</span>
            <span className="benchmark-stat-value mono">
              {`${partB.metrics.replay_deduplication_percent}%`}
            </span>
            <span className="benchmark-stat-count mono">
              {formatCount(
                replayDeduplicationCounts.deduplicated,
                replayDeduplicationCounts.total,
              )}
            </span>
            <span className="field-hint">Deduplicated / replay attempts</span>
          </div>
        </div>

        <p className="field-hint">
          {`${partB.labeled_cases_total.toLocaleString("en-US")} labeled cases · ${partB.webhook_deliveries_total.toLocaleString("en-US")} webhook deliveries · ${partB.freeze_calls_total} freeze calls · store: ${partB.store}`}
        </p>

        <div>
          <h3 className="benchmark-inline-heading">Decision latency</h3>
          <div className="audit-table-wrap">
            <table className="audit-table benchmark-table">
              <thead>
                <tr>
                  <th scope="col">Stage</th>
                  <th scope="col" className="align-right">
                    p50
                  </th>
                  <th scope="col" className="align-right">
                    p95
                  </th>
                  <th scope="col" className="align-right">
                    p99
                  </th>
                  <th scope="col" className="align-right">
                    n
                  </th>
                </tr>
              </thead>
              <tbody>
                {latencyRows.map((row) => (
                  <tr key={row.key}>
                    <td data-label="Stage">{row.label}</td>
                    <td data-label="p50" className="mono align-right">
                      {formatMs(row.metric.p50_ms)}
                    </td>
                    <td data-label="p95" className="mono align-right">
                      {formatMs(row.metric.p95_ms)}
                    </td>
                    <td data-label="p99" className="mono align-right">
                      {formatMs(row.metric.p99_ms)}
                    </td>
                    <td data-label="n" className="mono align-right">
                      {row.metric.n}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <h3 className="benchmark-inline-heading">Scenario breakdown</h3>
          <div className="audit-table-wrap">
            <table className="audit-table benchmark-table">
              <thead>
                <tr>
                  <th scope="col">Scenario</th>
                  <th scope="col" className="align-right">
                    Labeled cases
                  </th>
                  <th scope="col" className="align-right">
                    Deliveries
                  </th>
                  <th scope="col">Expected</th>
                  <th scope="col" className="align-right">
                    Result
                  </th>
                  <th scope="col" className="align-right">
                    Rate
                  </th>
                </tr>
              </thead>
              <tbody>
                {partB.categories.map((category) => (
                  <tr key={category.id}>
                    <td data-label="Scenario">
                      <div className="benchmark-category-label">
                        <strong>{category.label}</strong>
                        <span className="field-hint">{category.notes}</span>
                      </div>
                    </td>
                    <td data-label="Labeled cases" className="mono align-right">
                      {category.labeled_cases}
                    </td>
                    <td data-label="Deliveries" className="mono align-right">
                      {category.deliveries}
                    </td>
                    <td data-label="Expected">{category.expected}</td>
                    <td data-label="Result" className="mono align-right">
                      {formatCount(category.success_count, category.labeled_cases)}
                    </td>
                    <td data-label="Rate" className="mono align-right">
                      {`${category.rate_percent}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <p className="field-hint">{partB.methodology}</p>
      </section>

      <footer className="benchmark-footer">
        <a
          href="https://github.com/drizzy765/StackCard"
          className="text-link"
          target="_blank"
          rel="noopener noreferrer"
        >
          Source on GitHub · drizzy765/StackCard
        </a>
      </footer>
    </div>
  );
}

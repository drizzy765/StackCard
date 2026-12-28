"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  GuardRulesPayload,
  GuardStateResponse,
  WebhookAuditEntry,
  WebhookAuditResponse,
} from "@/lib/api-types";
import { apiErrorMessage, stackcardApi } from "@/lib/client/api";
import {
  formatList,
  formatTime,
  formatUsd,
  guardDecisionLabel,
  guardReasonLabel,
  parseListInput,
  relativeTime,
  shorten,
} from "@/lib/display";
import { Alert, Pill, Spinner, type PillTone } from "@/components/ui";
import { IconRefresh, IconShield } from "@/components/icons";
import { useSession } from "@/components/session";

function decisionTone(decision: WebhookAuditEntry["decision"]): PillTone {
  switch (decision) {
    case "allow":
      return "accent";
    case "freeze":
      return "danger";
    case "error":
      return "warn";
    case "duplicate":
      return "info";
    case "rejected":
      return "danger";
    default:
      return "neutral";
  }
}

function formatLatency(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0.00 ms";
  if (ms < 0.01) return `${ms.toFixed(4)} ms`;
  return `${ms.toFixed(2)} ms`;
}

export function SpendGuardView() {
  const { ready, apiBase, activeCardId, setActiveCardId } = useSession();

  const [cardIdInput, setCardIdInput] = useState("");
  const [guardState, setGuardState] = useState<GuardStateResponse | null>(null);
  const [guardLoading, setGuardLoading] = useState(false);
  const [guardError, setGuardError] = useState<string | null>(null);

  const [perTransactionCap, setPerTransactionCap] = useState("25");
  const [dailyCap, setDailyCap] = useState("50");
  const [lifetimeCap, setLifetimeCap] = useState("200");
  const [merchantAllowlist, setMerchantAllowlist] = useState("");
  const [merchantBlocklist, setMerchantBlocklist] = useState("");
  const [categoryAllowlist, setCategoryAllowlist] = useState("");
  const [categoryBlocklist, setCategoryBlocklist] = useState("");

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const [audit, setAudit] = useState<WebhookAuditResponse | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (activeCardId) {
      setCardIdInput(activeCardId);
    }
  }, [activeCardId]);

  const applyGuardState = useCallback((state: GuardStateResponse) => {
    setGuardState(state);
    setPerTransactionCap(String(state.rules.singleChargeLimitUsd));
    setDailyCap(state.rules.dailyCapUsd === null ? "" : String(state.rules.dailyCapUsd));
    setLifetimeCap(String(state.rules.cumulativeCapUsd));
    setMerchantAllowlist(formatList(state.rules.merchantAllowlist));
    setMerchantBlocklist(formatList(state.rules.merchantBlocklist));
    setCategoryAllowlist(formatList(state.rules.categoryAllowlist));
    setCategoryBlocklist(formatList(state.rules.categoryBlocklist));
  }, []);

  const loadGuard = useCallback(
    async (cardId: string) => {
      const id = cardId.trim();
      if (!id) return;
      setGuardLoading(true);
      setGuardError(null);
      setSaveMessage(null);
      try {
        const state = await stackcardApi.getGuard(apiBase, id);
        applyGuardState(state);
      } catch (error) {
        setGuardError(apiErrorMessage(error));
      } finally {
        setGuardLoading(false);
      }
    },
    [apiBase, applyGuardState],
  );

  useEffect(() => {
    if (!ready || !activeCardId) {
      setGuardState(null);
      return;
    }
    void loadGuard(activeCardId);
  }, [ready, activeCardId, loadGuard]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    async function poll() {
      try {
        const result = await stackcardApi.getAudit(apiBase, activeCardId ?? undefined);
        if (cancelled) return;
        setAudit(result);
        setAuditError(null);
      } catch (error) {
        if (cancelled) return;
        setAuditError(apiErrorMessage(error));
      }
    }
    void poll();
    const timer = setInterval(poll, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [ready, apiBase, activeCardId]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 10000);
    return () => clearInterval(timer);
  }, []);

  function handleCardLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = cardIdInput.trim();
    if (!id) return;
    setSaveMessage(null);
    setSaveError(null);
    setActiveCardId(id);
    if (id === activeCardId) {
      void loadGuard(id);
    }
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeCardId || saving) return;
    const perTx = Number(perTransactionCap);
    const daily = dailyCap.trim() === "" ? null : Number(dailyCap);
    const lifetime = Number(lifetimeCap);

    if (!Number.isFinite(perTx) || perTx <= 0) {
      setSaveError("Per-transaction cap must be a positive number.");
      setSaveMessage(null);
      return;
    }
    if (daily !== null && (!Number.isFinite(daily) || daily <= 0)) {
      setSaveError("Daily cap must be a positive number, or leave it blank to disable it.");
      setSaveMessage(null);
      return;
    }
    if (!Number.isFinite(lifetime) || lifetime <= 0) {
      setSaveError("Lifetime cap must be a positive number.");
      setSaveMessage(null);
      return;
    }

    const payload: GuardRulesPayload = {
      singleChargeLimitUsd: perTx,
      dailyCapUsd: daily,
      cumulativeCapUsd: lifetime,
      merchantAllowlist: parseListInput(merchantAllowlist),
      merchantBlocklist: parseListInput(merchantBlocklist),
      categoryAllowlist: parseListInput(categoryAllowlist),
      categoryBlocklist: parseListInput(categoryBlocklist),
    };

    setSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    try {
      const state = await stackcardApi.saveGuard(apiBase, activeCardId, payload);
      applyGuardState(state);
      setSaveMessage("Spend Guard rules saved for this virtual card.");
    } catch (error) {
      setSaveError(apiErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  const entries = audit?.entries ?? [];
  const summary = audit?.summary;

  return (
    <div className="page">
      <header className="page-head">
        <span className="eyebrow">Spend Guard</span>
        <h1 className="page-title">Auto-freeze runaway spend</h1>
        <p className="page-lead">
          Set per-transaction, daily, and lifetime caps plus merchant and category rules. Every
          signed Vibed webhook is verified before the Spend Guard runs, and a tripped rule
          freezes the virtual card automatically.
        </p>
      </header>

      <section className="panel panel-pad lookup-panel stack-sm">
        <form className="lookup-form" onSubmit={handleCardLookup}>
          <div className="field lookup-field">
            <label className="field-label" htmlFor="guard-card-id">
              <span>Virtual card to protect</span>
              <span className="field-hint-inline">
                {activeCardId ? "Rules apply to this virtual card" : "Paste a virtual card ID"}
              </span>
            </label>
            <input
              id="guard-card-id"
              className="input mono"
              autoComplete="off"
              spellCheck={false}
              placeholder="pp_…"
              value={cardIdInput}
              onChange={(event) => setCardIdInput(event.target.value)}
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!ready || !cardIdInput.trim() || guardLoading}
          >
            {guardLoading ? <Spinner /> : <IconShield width={16} height={16} />}
            Load Spend Guard
          </button>
        </form>
        {!activeCardId ? (
          <p className="field-hint">
            No virtual card selected yet. You can still follow the live audit log below, or{" "}
            <Link href="/" className="footer-link">
              issue a virtual card first
            </Link>
            .
          </p>
        ) : null}
      </section>

      {activeCardId ? (
        <section className="panel panel-pad stack">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Spend Guard rules</h2>
              <p className="panel-sub">
                Virtual card <span className="mono">{shorten(activeCardId, 10, 6)}</span>
                {guardState?.persisted ? " · rules saved" : " · suggested defaults"}
              </p>
            </div>
            <div className="button-row">
              {guardState ? (
                <Pill tone={guardState.spend.frozen ? "danger" : "accent"} dot>
                  {guardState.spend.frozen ? "Virtual card frozen" : "Virtual card active"}
                </Pill>
              ) : null}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => void loadGuard(activeCardId)}
                disabled={guardLoading}
              >
                <IconRefresh width={14} height={14} />
                Reload
              </button>
            </div>
          </div>

          {guardError ? (
            <Alert tone="danger" title="Couldn’t load Spend Guard rules">
              {guardError}
            </Alert>
          ) : null}

          {guardState ? (
            <div className="stat-grid">
              <div className="stat">
                <span className="stat-label">Lifetime spend</span>
                <span className="stat-value">
                  {formatUsd(guardState.spend.cumulativeSpendUsd)}
                </span>
              </div>
              <div className="stat">
                <span className="stat-label">Daily spend</span>
                <span className="stat-value">
                  {formatUsd(guardState.spend.dailySpendUsd)}
                </span>
              </div>
              <div className="stat">
                <span className="stat-label">Daily window</span>
                <span className="stat-value mono">{guardState.spend.dailySpendDate}</span>
              </div>
              <div className="stat">
                <span className="stat-label">Freeze state</span>
                <span className="stat-value">
                  {guardState.spend.frozen ? "Frozen" : "Active"}
                </span>
              </div>
            </div>
          ) : guardLoading ? (
            <div className="quote-loading">
              <Spinner />
              <div>Loading Spend Guard rules…</div>
            </div>
          ) : null}

          <form className="stack" onSubmit={handleSave} noValidate>
            <div className="guard-caps">
              <div className="field">
                <label className="field-label" htmlFor="per-tx-cap">
                  <span>Per-transaction cap</span>
                  <span className="field-hint-inline">Single charge</span>
                </label>
                <div className="input-prefixed">
                  <span aria-hidden="true">$</span>
                  <input
                    id="per-tx-cap"
                    className="input input-money"
                    inputMode="decimal"
                    value={perTransactionCap}
                    onChange={(event) =>
                      setPerTransactionCap(event.target.value.replace(/[^\d.]/g, ""))
                    }
                    placeholder="25"
                  />
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="daily-cap">
                  <span>Daily cap</span>
                  <span className="field-hint-inline">Blank disables</span>
                </label>
                <div className="input-prefixed">
                  <span aria-hidden="true">$</span>
                  <input
                    id="daily-cap"
                    className="input input-money"
                    inputMode="decimal"
                    value={dailyCap}
                    onChange={(event) =>
                      setDailyCap(event.target.value.replace(/[^\d.]/g, ""))
                    }
                    placeholder="50"
                  />
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="lifetime-cap">
                  <span>Lifetime cap</span>
                  <span className="field-hint-inline">Total virtual card spend</span>
                </label>
                <div className="input-prefixed">
                  <span aria-hidden="true">$</span>
                  <input
                    id="lifetime-cap"
                    className="input input-money"
                    inputMode="decimal"
                    value={lifetimeCap}
                    onChange={(event) =>
                      setLifetimeCap(event.target.value.replace(/[^\d.]/g, ""))
                    }
                    placeholder="200"
                  />
                </div>
              </div>
            </div>

            <div className="guard-lists">
              <div className="field">
                <label className="field-label" htmlFor="merchant-allow">
                  <span>Merchant allowlist</span>
                  <span className="field-hint-inline">Only these merchants pass</span>
                </label>
                <textarea
                  id="merchant-allow"
                  className="textarea"
                  rows={2}
                  placeholder="OpenAI, Anthropic, Cursor"
                  value={merchantAllowlist}
                  onChange={(event) => setMerchantAllowlist(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="merchant-block">
                  <span>Merchant blocklist</span>
                  <span className="field-hint-inline">Any match freezes</span>
                </label>
                <textarea
                  id="merchant-block"
                  className="textarea"
                  rows={2}
                  placeholder="TEMU, Stake"
                  value={merchantBlocklist}
                  onChange={(event) => setMerchantBlocklist(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="category-allow">
                  <span>Category allowlist</span>
                  <span className="field-hint-inline">Only these categories pass</span>
                </label>
                <textarea
                  id="category-allow"
                  className="textarea"
                  rows={2}
                  placeholder="software, cloud"
                  value={categoryAllowlist}
                  onChange={(event) => setCategoryAllowlist(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="category-block">
                  <span>Category blocklist</span>
                  <span className="field-hint-inline">Any match freezes</span>
                </label>
                <textarea
                  id="category-block"
                  className="textarea"
                  rows={2}
                  placeholder="gambling"
                  value={categoryBlocklist}
                  onChange={(event) => setCategoryBlocklist(event.target.value)}
                />
              </div>
            </div>
            <p className="field-hint">
              Comma or newline separated. Matching is case-insensitive. Blocklists match the
              merchant or category name as a substring; allowlists require an exact match.
            </p>

            {saveError ? (
              <Alert tone="danger" title="Couldn’t save Spend Guard rules">
                {saveError}
              </Alert>
            ) : null}
            {saveMessage ? <Alert tone="success">{saveMessage}</Alert> : null}

            <div className="button-row">
              <button type="submit" className="btn btn-primary" disabled={saving || guardLoading}>
                {saving ? <Spinner /> : <IconShield width={16} height={16} />}
                {saving ? "Saving Spend Guard…" : "Save Spend Guard rules"}
              </button>
              {guardState ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => applyGuardState(guardState)}
                  disabled={saving}
                >
                  Reset form
                </button>
              ) : null}
            </div>
          </form>
        </section>
      ) : null}

      <section className="panel panel-pad stack">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Signed webhook audit log</h2>
            <p className="panel-sub">
              X-Vibed-Signature HMAC-SHA256 verdict and Spend Guard latency for every delivery
              {activeCardId ? " on this virtual card" : ""}.
            </p>
          </div>
          <div className="button-row">
            <Pill tone={auditError ? "warn" : "accent"} dot>
              {auditError ? "Reconnecting" : "Live · 3s"}
            </Pill>
            {audit?.polledAt ? (
              <span className="field-hint">Updated {formatTime(audit.polledAt)}</span>
            ) : null}
          </div>
        </div>

        {summary ? (
          <div className="audit-summary">
            <div className="summary-tile">
              <span className="stat-label">Events</span>
              <span className="stat-value">{summary.total}</span>
            </div>
            <div className="summary-tile">
              <span className="stat-label">HMAC verified</span>
              <span className="stat-value">{summary.verified}</span>
            </div>
            <div className="summary-tile">
              <span className="stat-label">Rejected</span>
              <span className="stat-value">{summary.rejected}</span>
            </div>
            <div className="summary-tile">
              <span className="stat-label">Auto-frozen</span>
              <span className="stat-value">{summary.frozen}</span>
            </div>
            <div className="summary-tile">
              <span className="stat-label">Avg guard latency</span>
              <span className="stat-value">{formatLatency(summary.avg_guard_ms)}</span>
            </div>
            <div className="summary-tile">
              <span className="stat-label">Max guard latency</span>
              <span className="stat-value">{formatLatency(summary.max_guard_ms)}</span>
            </div>
          </div>
        ) : null}

        {auditError ? (
          <Alert tone="warn" title="Audit refresh paused">
            {auditError} Retrying automatically…
          </Alert>
        ) : null}

        {entries.length === 0 ? (
          <div className="empty-copy-block">
            <IconShield width={22} height={22} />
            <div>
              <strong>No signed webhooks yet</strong>
              <p className="field-hint">
                Point Vibed’s webhook URL at <code className="mono">/api/webhooks/vibed</code>.
                Every delivery appears here with its HMAC verdict and Spend Guard decision
                latency.
              </p>
            </div>
          </div>
        ) : (
          <div className="audit-table-wrap">
            <table className="audit-table">
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Event</th>
                  <th scope="col">HMAC</th>
                  <th scope="col">Guard decision</th>
                  <th scope="col">Charge</th>
                  <th scope="col">Merchant / category</th>
                  <th scope="col">Guard latency</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td data-label="Time">
                      <div className="mono">{formatTime(entry.receivedAt)}</div>
                      <div className="field-hint">{relativeTime(entry.receivedAt, nowMs)}</div>
                    </td>
                    <td data-label="Event">
                      <div className="mono">{entry.eventType ?? "unknown"}</div>
                      <div className="field-hint mono">
                        {entry.eventId
                          ? shorten(entry.eventId, 12, 5)
                          : entry.cardId
                            ? shorten(entry.cardId, 10, 4)
                            : "—"}
                      </div>
                    </td>
                    <td data-label="HMAC">
                      <Pill tone={entry.signatureValid ? "accent" : "danger"} dot>
                        {entry.signatureValid ? "Verified" : "Rejected"}
                      </Pill>
                      <div className="field-hint mono">
                        {formatLatency(entry.hmacVerifyMs)} HMAC
                      </div>
                    </td>
                    <td data-label="Guard decision">
                      <Pill tone={decisionTone(entry.decision)}>
                        {guardDecisionLabel(entry.decision)}
                      </Pill>
                      {entry.reasons.length > 0 ? (
                        <div className="reason-row">
                          {entry.reasons.map((reason) => (
                            <span className="reason-chip" key={reason}>
                              {guardReasonLabel(reason)}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </td>
                    <td data-label="Charge" className="mono">
                      {entry.chargeUsd > 0 ? formatUsd(entry.chargeUsd) : "—"}
                    </td>
                    <td data-label="Merchant / category">
                      <div>{entry.merchant ?? "—"}</div>
                      {entry.category ? (
                        <div className="field-hint">{entry.category}</div>
                      ) : null}
                    </td>
                    <td data-label="Guard latency" className="mono">
                      {formatLatency(entry.guardDecisionMs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

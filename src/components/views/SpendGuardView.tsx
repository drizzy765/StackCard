"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import type {
  GuardRulesPayload,
  GuardStateResponse,
  WebhookAuditEntry,
  WebhookAuditResponse,
} from "@/lib/api-types";
import { apiErrorMessage, isClientApiError, stackcardApi } from "@/lib/client/api";
import {
  DEFAULT_MICRO_PROBE_THRESHOLD_USD,
  DEFAULT_VELOCITY_MAX_TX,
  DEFAULT_VELOCITY_WINDOW_SEC,
  GUARD_REASON_GROUPS,
} from "@/lib/guard/engine";
import { DEFAULT_GUARD_RULES } from "@/lib/guard/rules";
import {
  formatTime,
  formatUsd,
  guardDecisionLabel,
  guardReasonLabel,
  isCanonicalGuardReason,
  relativeTime,
  shorten,
} from "@/lib/display";
import { Alert, Pill, Spinner, type PillTone } from "@/components/ui";
import {
  IconCard,
  IconClose,
  IconPlus,
  IconRefresh,
  IconShield,
} from "@/components/icons";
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

function ChipListEditor({
  id,
  label,
  hint,
  chips,
  onChange,
  placeholder,
  tone,
}: {
  id: string;
  label: string;
  hint: string;
  chips: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  tone: "allow" | "block";
}) {
  const [draft, setDraft] = useState("");

  function addDraft(raw: string) {
    const pieces = raw
      .split(/[\n,]/)
      .map((piece) => piece.trim())
      .filter(Boolean);
    if (pieces.length === 0) {
      setDraft("");
      return;
    }
    const next = [...chips];
    for (const piece of pieces) {
      if (!next.some((existing) => existing.toUpperCase() === piece.toUpperCase())) {
        next.push(piece);
      }
    }
    onChange(next);
    setDraft("");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addDraft(draft);
    } else if (event.key === "Backspace" && draft.length === 0 && chips.length > 0) {
      onChange(chips.slice(0, -1));
    }
  }

  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        <span>{label}</span>
        <span className="field-hint-inline">{hint}</span>
      </label>
      <div className={`chip-editor chip-editor-${tone}`}>
        {chips.length > 0 ? (
          <div className="chip-editor-chips">
            {chips.map((chip) => (
              <span className={`rule-chip rule-chip-${tone}`} key={chip}>
                {chip}
                <button
                  type="button"
                  aria-label={`Remove ${chip}`}
                  onClick={() => onChange(chips.filter((item) => item !== chip))}
                >
                  <IconClose width={11} height={11} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <div className="chip-editor-input">
          <input
            id={id}
            className="input"
            autoComplete="off"
            value={draft}
            placeholder={placeholder}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={() => {
              if (draft.trim()) addDraft(draft);
            }}
          />
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => addDraft(draft)}
          >
            <IconPlus width={13} height={13} />
            Add
          </button>
        </div>
      </div>
    </div>
  );
}

export function ActiveAntiFraudRulesPanel({
  rules,
  persisted,
}: {
  rules: GuardRulesPayload;
  persisted: boolean;
}) {
  const microProbeEnabled = rules.microProbeProtection ?? true;
  const microProbeThreshold =
    rules.microProbeThresholdUsd ?? DEFAULT_MICRO_PROBE_THRESHOLD_USD;
  const singleMerchantLock = rules.singleMerchantLock?.trim() ?? "";
  const velocityMaxTx = rules.velocityMaxTx ?? DEFAULT_VELOCITY_MAX_TX;
  const velocityWindowSec = rules.velocityWindowSec ?? DEFAULT_VELOCITY_WINDOW_SEC;

  return (
    <section
      className="surface-panel guard-active-rules"
      aria-labelledby="active-antifraud-rules-title"
    >
      <div className="panel-head">
        <div>
          <h2 className="panel-title" id="active-antifraud-rules-title">
            Active anti-fraud rules
          </h2>
          <p className="panel-sub">
            {persisted
              ? "Read-only view of the active Spend Guard rules for this virtual card."
              : "Read-only defaults applied to every virtual card until you load a virtual card to edit rules."}
          </p>
        </div>
        <span className="pill pill-gold">Read-only</span>
      </div>

      <div className="active-rules-grid">
        <div className="active-rule-tile">
          <span className="meta-label">Micro-probe threshold</span>
          <span className="active-rule-value mono">{formatUsd(microProbeThreshold)}</span>
          <span className="field-hint">
            {microProbeEnabled ? "On" : "Off"} — freezes charges at or below{" "}
            {formatUsd(microProbeThreshold)} from merchants not on the allowlist.
          </span>
        </div>
        <div className="active-rule-tile">
          <span className="meta-label">Single-merchant lock</span>
          <span className="active-rule-value">{singleMerchantLock || "Off"}</span>
          <span className="field-hint">
            {singleMerchantLock
              ? "Only this exact vendor can charge the virtual card."
              : "Optional exact vendor lock — set one merchant, for example DeepSeek."}
          </span>
        </div>
        <div className="active-rule-tile">
          <span className="meta-label">Velocity burst breaker</span>
          <span className="active-rule-value mono">
            {`${velocityMaxTx} tx / ${velocityWindowSec}s`}
          </span>
          <span className="field-hint">
            {`Freezes the virtual card when more than ${velocityMaxTx} charges land inside ${velocityWindowSec}s.`}
          </span>
        </div>
      </div>

      <div className="active-reasons">
        {GUARD_REASON_GROUPS.map((group) => (
          <div className="active-reason-group" key={group.label}>
            <span className="meta-label">{group.label}</span>
            <div className="reason-row">
              {group.codes.map((code) => (
                <span
                  className={`reason-chip${isCanonicalGuardReason(code) ? " reason-chip-canonical" : ""}`}
                  key={code}
                  title={code}
                >
                  {guardReasonLabel(code)}
                  <code className="reason-chip-code mono">{code}</code>
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function SpendGuardView() {
  const { ready, apiBase, activeCardId, setActiveCardId } = useSession();

  const [cardIdInput, setCardIdInput] = useState("");
  const [guardState, setGuardState] = useState<GuardStateResponse | null>(null);
  const [guardLoading, setGuardLoading] = useState(false);
  const [guardError, setGuardError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [verifiedCardId, setVerifiedCardId] = useState<string | null>(null);
  const lookupRequestRef = useRef(0);

  const [perTransactionCap, setPerTransactionCap] = useState("25");
  const [dailyCap, setDailyCap] = useState("50");
  const [lifetimeCap, setLifetimeCap] = useState("200");
  const [merchantAllowlist, setMerchantAllowlist] = useState<string[]>([]);
  const [merchantBlocklist, setMerchantBlocklist] = useState<string[]>([]);
  const [categoryAllowlist, setCategoryAllowlist] = useState<string[]>([]);
  const [categoryBlocklist, setCategoryBlocklist] = useState<string[]>([]);

  const [microProbeProtection, setMicroProbeProtection] = useState(true);
  const [microProbeThreshold, setMicroProbeThreshold] = useState("2");
  const [singleMerchantLock, setSingleMerchantLock] = useState("");
  const [velocityMaxTx, setVelocityMaxTx] = useState("3");
  const [velocityWindowSec, setVelocityWindowSec] = useState("60");

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const [audit, setAudit] = useState<WebhookAuditResponse | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (activeCardId) setCardIdInput(activeCardId);
  }, [activeCardId]);

  const applyGuardState = useCallback((state: GuardStateResponse) => {
    setGuardState(state);
    setPerTransactionCap(String(state.rules.singleChargeLimitUsd));
    setDailyCap(state.rules.dailyCapUsd === null ? "" : String(state.rules.dailyCapUsd));
    setLifetimeCap(String(state.rules.cumulativeCapUsd));
    setMerchantAllowlist([...state.rules.merchantAllowlist]);
    setMerchantBlocklist([...state.rules.merchantBlocklist]);
    setCategoryAllowlist([...state.rules.categoryAllowlist]);
    setCategoryBlocklist([...state.rules.categoryBlocklist]);
    setMicroProbeProtection(state.rules.microProbeProtection ?? true);
    setMicroProbeThreshold(String(state.rules.microProbeThresholdUsd ?? 2));
    setSingleMerchantLock(state.rules.singleMerchantLock ?? "");
    setVelocityMaxTx(String(state.rules.velocityMaxTx ?? 3));
    setVelocityWindowSec(String(state.rules.velocityWindowSec ?? 60));
  }, []);

  const loadGuard = useCallback(
    async (cardId: string) => {
      const id = cardId.trim();
      if (!id) return;
      const requestId = ++lookupRequestRef.current;
      setGuardLoading(true);
      setGuardError(null);
      setSaveError(null);
      setSaveMessage(null);
      setNotFound(false);
      setVerifiedCardId(null);
      setGuardState(null);
      try {
        const state = await stackcardApi.getGuard(apiBase, id);
        if (requestId !== lookupRequestRef.current) return;
        applyGuardState(state);
        setVerifiedCardId(id);
        setNotFound(false);
      } catch (error) {
        if (requestId !== lookupRequestRef.current) return;
        setGuardState(null);
        setVerifiedCardId(null);
        if (
          isClientApiError(error, "card_not_found") ||
          (isClientApiError(error) && error.status === 404)
        ) {
          setNotFound(true);
          setGuardError(null);
        } else {
          setNotFound(false);
          setGuardError(apiErrorMessage(error));
        }
      } finally {
        if (requestId === lookupRequestRef.current) {
          setGuardLoading(false);
        }
      }
    },
    [apiBase, applyGuardState],
  );

  useEffect(() => {
    if (!ready || !activeCardId) {
      setGuardState(null);
      setVerifiedCardId(null);
      setNotFound(false);
      return;
    }
    setGuardState(null);
    setVerifiedCardId(null);
    setNotFound(false);
    void loadGuard(activeCardId);
  }, [ready, activeCardId, loadGuard]);

  useEffect(() => {
    if (!ready || !verifiedCardId) {
      setAudit(null);
      setAuditError(null);
      return;
    }
    const cardId = verifiedCardId;
    let cancelled = false;
    async function poll() {
      try {
        const result = await stackcardApi.getAudit(apiBase, cardId);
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
  }, [ready, apiBase, verifiedCardId]);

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
    if (
      !activeCardId ||
      verifiedCardId !== activeCardId ||
      !guardState ||
      saving
    ) {
      return;
    }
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

    const microThreshold = Number(microProbeThreshold);
    if (microProbeProtection && (!Number.isFinite(microThreshold) || microThreshold <= 0)) {
      setSaveError("Micro-probe threshold must be a positive number while the detector is on.");
      setSaveMessage(null);
      return;
    }
    const velocityMax = Number(velocityMaxTx);
    if (!Number.isInteger(velocityMax) || velocityMax < 1) {
      setSaveError("Velocity max transactions must be a whole number of 1 or more.");
      setSaveMessage(null);
      return;
    }
    const velocityWindow = Number(velocityWindowSec);
    if (!Number.isInteger(velocityWindow) || velocityWindow < 1) {
      setSaveError("Velocity window must be a whole number of seconds, 1 or more.");
      setSaveMessage(null);
      return;
    }

    const payload: GuardRulesPayload = {
      singleChargeLimitUsd: perTx,
      dailyCapUsd: daily,
      cumulativeCapUsd: lifetime,
      merchantAllowlist,
      merchantBlocklist,
      categoryAllowlist,
      categoryBlocklist,
      microProbeProtection,
      microProbeThresholdUsd:
        Number.isFinite(microThreshold) && microThreshold > 0 ? microThreshold : 2,
      singleMerchantLock: singleMerchantLock.trim() ? singleMerchantLock.trim() : null,
      velocityMaxTx: velocityMax,
      velocityWindowSec: velocityWindow,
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
  const hasVerifiedCard = Boolean(
    activeCardId && verifiedCardId === activeCardId && guardState,
  );
  const latestFreeze = entries.find((entry) => entry.decision === "freeze");
  const capExceededFreeze = Boolean(
    guardState?.spend.frozen && latestFreeze?.reasons.some((reason) =>
      reason === "DAILY_CAP_EXCEEDED" || reason === "LIFETIME_CAP_EXCEEDED",
    ),
  );
  const activeRules =
    hasVerifiedCard && guardState ? guardState.rules : DEFAULT_GUARD_RULES;

  return (
    <div className="guard-page">
      <header className="page-head">
        <span className="eyebrow">Spend Guard</span>
        <h1 className="page-title">
          Runaway spend stops <span className="gold-accent">at the virtual card.</span>
        </h1>
        <p className="page-lead">
          Set per-transaction, daily, and lifetime caps plus deterministic anti-fraud detectors:
          micro-probe card-testing catch, single-merchant lock, and velocity burst breaker. Every
          signed Vibed webhook is verified with HMAC-SHA256 before the virtual card can be
          frozen automatically.
        </p>
      </header>

      <section className="surface-panel selector-bar">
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
            className="btn btn-outline"
            disabled={!ready || !cardIdInput.trim() || guardLoading}
          >
            {guardLoading ? <Spinner /> : <IconShield width={15} height={15} />}
            Load Spend Guard
          </button>
        </form>
        {!activeCardId ? (
          <p className="field-hint">
            No virtual card selected yet. Load a virtual card to edit rules and follow its live
            audit log, or{" "}
            <Link href="/fund" className="text-link">
              issue a virtual card first
            </Link>
            .
          </p>
        ) : null}
      </section>

      {activeCardId && hasVerifiedCard ? (
        <div className="guard-grid">
          <section className="surface-panel guard-rules-panel">
            <div className="panel-head">
              <div>
                <h2 className="panel-title">Spend Guard Rules</h2>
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
              <Alert tone="danger" title="Couldn't load Spend Guard rules">
                {guardError}
              </Alert>
            ) : null}
            {capExceededFreeze ? (
              <Alert tone="warn" title="Raise your cap before unfreezing">
                This virtual card reached its daily or lifetime cap. Increase the relevant cap
                below and save these rules before you unfreeze it.
              </Alert>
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

              <div className="guard-antifraud">
                <div className="guard-antifraud-head">
                  <h3 className="panel-title panel-title-sm">Anti-Fraud Detectors</h3>
                  <p className="panel-sub">
                    Deterministic breakers that auto-freeze the virtual card and write a signed
                    audit row with the exact trigger reason.
                  </p>
                </div>

                <label className="toggle-row" htmlFor="micro-probe-toggle">
                  <input
                    id="micro-probe-toggle"
                    type="checkbox"
                    className="toggle-input"
                    checked={microProbeProtection}
                    onChange={(event) => setMicroProbeProtection(event.target.checked)}
                  />
                  <span className="toggle-track" aria-hidden="true" />
                  <span className="toggle-copy">
                    <span className="toggle-title">Micro-probe / card-testing detector</span>
                    <span className="field-hint">
                      A single small purchase is allowed. A second charge at or below this
                      threshold from a merchant outside the allowlist within 10 minutes freezes
                      the virtual card.
                    </span>
                  </span>
                </label>

                <div className="guard-caps">
                  <div className="field">
                    <label className="field-label" htmlFor="micro-probe-threshold">
                      <span>Micro-probe threshold</span>
                      <span className="field-hint-inline">Default $2.00</span>
                    </label>
                    <div className="input-prefixed">
                      <span aria-hidden="true">$</span>
                      <input
                        id="micro-probe-threshold"
                        className="input input-money"
                        inputMode="decimal"
                        disabled={!microProbeProtection}
                        value={microProbeThreshold}
                        onChange={(event) =>
                          setMicroProbeThreshold(event.target.value.replace(/[^\d.]/g, ""))
                        }
                        placeholder="2"
                      />
                    </div>
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="velocity-max-tx">
                      <span>Velocity max transactions</span>
                      <span className="field-hint-inline">Default 3</span>
                    </label>
                    <input
                      id="velocity-max-tx"
                      className="input"
                      inputMode="numeric"
                      value={velocityMaxTx}
                      onChange={(event) =>
                        setVelocityMaxTx(event.target.value.replace(/[^\d]/g, ""))
                      }
                      placeholder="3"
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="velocity-window-sec">
                      <span>Velocity window</span>
                      <span className="field-hint-inline">Seconds · default 60</span>
                    </label>
                    <input
                      id="velocity-window-sec"
                      className="input"
                      inputMode="numeric"
                      value={velocityWindowSec}
                      onChange={(event) =>
                        setVelocityWindowSec(event.target.value.replace(/[^\d]/g, ""))
                      }
                      placeholder="60"
                    />
                  </div>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="single-merchant-lock">
                    <span>Single-merchant lock</span>
                    <span className="field-hint-inline">
                      Optional · exact vendor, case-insensitive
                    </span>
                  </label>
                  <input
                    id="single-merchant-lock"
                    className="input"
                    autoComplete="off"
                    maxLength={100}
                    placeholder="DeepSeek"
                    value={singleMerchantLock}
                    onChange={(event) => setSingleMerchantLock(event.target.value)}
                  />
                  <span className="field-hint">
                    Leave blank to allow multiple merchants. Any charge from another merchant
                    freezes the virtual card immediately.
                  </span>
                </div>
              </div>

              <div className="guard-lists">
                <ChipListEditor
                  id="merchant-allow"
                  label="Merchant allowlist"
                  hint="Only these merchants pass"
                  chips={merchantAllowlist}
                  onChange={setMerchantAllowlist}
                  placeholder="OpenAI"
                  tone="allow"
                />
                <ChipListEditor
                  id="merchant-block"
                  label="Merchant blocklist"
                  hint="Any match freezes"
                  chips={merchantBlocklist}
                  onChange={setMerchantBlocklist}
                  placeholder="Stake"
                  tone="block"
                />
                <ChipListEditor
                  id="category-allow"
                  label="Category allowlist"
                  hint="Only these categories pass"
                  chips={categoryAllowlist}
                  onChange={setCategoryAllowlist}
                  placeholder="software"
                  tone="allow"
                />
                <ChipListEditor
                  id="category-block"
                  label="Category blocklist"
                  hint="Any match freezes"
                  chips={categoryBlocklist}
                  onChange={setCategoryBlocklist}
                  placeholder="gambling"
                  tone="block"
                />
              </div>
              <p className="field-hint">
                Press Enter or comma to add a chip. Matching is case-insensitive. Blocklists
                match as a substring; allowlists require an exact match.
              </p>

              {saveError ? (
                <Alert tone="danger" title="Couldn't save Spend Guard rules">
                  {saveError}
                </Alert>
              ) : null}
              {saveMessage ? <Alert tone="success">{saveMessage}</Alert> : null}

              <div className="button-row">
                <button
                  type="submit"
                  className="btn btn-gold"
                  disabled={saving || guardLoading}
                >
                  {saving ? <Spinner /> : <IconShield width={15} height={15} />}
                  {saving ? "Saving Spend Guard…" : "Save Spend Guard Rules"}
                </button>
                {guardState ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => applyGuardState(guardState)}
                    disabled={saving}
                  >
                    Reset Form
                  </button>
                ) : null}
              </div>
            </form>
          </section>

          <aside className="guard-side">
            <section className="surface-panel guard-snapshot-panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Spend Snapshot</h2>
                  <p className="panel-sub">Live counters for this virtual card.</p>
                </div>
                <IconShield width={18} height={18} className="panel-icon-gold" />
              </div>
              {guardState ? (
                <div className="snapshot-grid">
                  <div className="snapshot-cell">
                    <span className="meta-label">Lifetime spend</span>
                    <span className="snapshot-value mono">
                      {formatUsd(guardState.spend.cumulativeSpendUsd)}
                    </span>
                  </div>
                  <div className="snapshot-cell">
                    <span className="meta-label">Daily spend</span>
                    <span className="snapshot-value mono">
                      {formatUsd(guardState.spend.dailySpendUsd)}
                    </span>
                  </div>
                  <div className="snapshot-cell">
                    <span className="meta-label">Daily window</span>
                    <span className="snapshot-value snapshot-value-small mono">
                      {guardState.spend.dailySpendDate}
                    </span>
                  </div>
                  <div className="snapshot-cell">
                    <span className="meta-label">Freeze state</span>
                    <span className="snapshot-value">
                      {guardState.spend.frozen ? "Frozen" : "Active"}
                    </span>
                  </div>
                </div>
              ) : guardLoading ? (
                <div className="quote-loading">
                  <Spinner />
                  <div>Loading Spend Guard state…</div>
                </div>
              ) : (
                <p className="empty-copy">Load a virtual card to see its spend snapshot.</p>
              )}
            </section>

            <section className="surface-panel guard-explain-panel">
              <h2 className="panel-title">How a freeze happens</h2>
              <ol className="mini-flow">
                <li>
                  <span className="step-index mono">01</span>
                  <span>Vibed sends a signed <code className="mono">card.transaction</code> webhook.</span>
                </li>
                <li>
                  <span className="step-index mono">02</span>
                  <span>HMAC-SHA256 verification runs before the payload is trusted.</span>
                </li>
                <li>
                  <span className="step-index mono">03</span>
                  <span>
                    Spend Guard checks caps, anti-fraud detectors, and rules, then freezes the
                    virtual card via Vibed.
                  </span>
                </li>
              </ol>
            </section>
          </aside>
        </div>
      ) : activeCardId && notFound ? (
        <section className="surface-panel empty-state">
          <span className="empty-icon">
            <IconCard width={22} height={22} />
          </span>
          <h2>Virtual card not found</h2>
          <p>Check the virtual card ID or issue a new virtual card from Fund &amp; Issue.</p>
          <div className="button-row">
            <Link href="/fund" className="btn btn-gold">
              Issue a Virtual Card
            </Link>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void loadGuard(activeCardId)}
            >
              <IconRefresh width={14} height={14} />
              Try Again
            </button>
          </div>
        </section>
      ) : activeCardId && guardLoading ? (
        <section className="surface-panel loading-state" aria-live="polite">
          <Spinner size={18} />
          <div>
            <strong>Loading Spend Guard…</strong>
            <p className="field-hint">Checking this virtual card and its saved rules.</p>
          </div>
        </section>
      ) : activeCardId && guardError ? (
        <section className="surface-panel stack-sm">
          <Alert tone="danger" title="Couldn't load Spend Guard rules">
            {guardError}
          </Alert>
          <div className="button-row">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void loadGuard(activeCardId)}
            >
              <IconRefresh width={14} height={14} />
              Try Again
            </button>
          </div>
        </section>
      ) : (
        <section className="surface-panel guard-empty-panel">
          <span className="bento-icon" aria-hidden="true">
            <IconShield width={19} height={19} />
          </span>
          <div>
            <h2 className="panel-title">Load a virtual card to edit rules</h2>
            <p className="panel-sub">
              Paste a virtual card ID above to edit Spend Guard caps, merchant allowlists, and
              anti-fraud detectors. The read-only Active anti-fraud rules panel below shows the
              defaults applied to every virtual card.
            </p>
          </div>
        </section>
      )}

      <ActiveAntiFraudRulesPanel
        rules={activeRules}
        persisted={Boolean(hasVerifiedCard && guardState?.persisted)}
      />

      <section className="surface-panel audit-panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Signed Webhook Audit Log</h2>
            <p className="panel-sub">
              X-Vibed-Signature HMAC-SHA256 verdict and Spend Guard latency for every delivery
              {activeCardId ? " on this virtual card" : ""}.
            </p>
          </div>
          <div className="button-row">
            <Pill
              tone={!verifiedCardId ? "neutral" : auditError ? "warn" : "accent"}
              dot
            >
              {!verifiedCardId
                ? "Waiting for verified virtual card"
                : auditError
                  ? "Reconnecting"
                  : "Live · 3s"}
            </Pill>
            {audit?.polledAt ? (
              <span className="field-hint mono">Updated {formatTime(audit.polledAt)}</span>
            ) : null}
          </div>
        </div>

        {summary ? (
          <div className="audit-summary">
            <div className="summary-tile">
              <span className="meta-label">Events</span>
              <span className="stat-value mono">{summary.total}</span>
            </div>
            <div className="summary-tile">
              <span className="meta-label">HMAC verified</span>
              <span className="stat-value mono">{summary.verified}</span>
            </div>
            <div className="summary-tile">
              <span className="meta-label">Rejected</span>
              <span className="stat-value mono">{summary.rejected}</span>
            </div>
            <div className="summary-tile">
              <span className="meta-label">Auto-frozen</span>
              <span className="stat-value mono">{summary.frozen}</span>
            </div>
            <div className="summary-tile">
              <span className="meta-label">Avg guard latency</span>
              <span className="stat-value mono">{formatLatency(summary.avg_guard_ms)}</span>
            </div>
            <div className="summary-tile">
              <span className="meta-label">Max guard latency</span>
              <span className="stat-value mono">{formatLatency(summary.max_guard_ms)}</span>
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
            <IconShield width={20} height={20} />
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
                  <th scope="col" className="align-right">
                    Charge
                  </th>
                  <th scope="col">Merchant / category</th>
                  <th scope="col" className="align-right">
                    Latency
                  </th>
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
                      <span
                        className={`hmac-badge ${entry.signatureValid ? "hmac-ok" : "hmac-bad"}`}
                      >
                        {entry.signatureValid ? "Verified" : "Rejected"}
                      </span>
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
                            <span
                              className={`reason-chip${isCanonicalGuardReason(reason) ? " reason-chip-canonical" : ""}`}
                              key={reason}
                              title={reason}
                            >
                              {guardReasonLabel(reason)}
                              {isCanonicalGuardReason(reason) ? (
                                <code className="reason-chip-code mono">{reason}</code>
                              ) : null}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </td>
                    <td data-label="Charge" className="mono align-right">
                      {entry.chargeUsd > 0 ? formatUsd(entry.chargeUsd) : "—"}
                    </td>
                    <td data-label="Merchant / category">
                      <div>{entry.merchant ?? "—"}</div>
                      {entry.category ? (
                        <div className="field-hint">{entry.category}</div>
                      ) : null}
                    </td>
                    <td data-label="Latency" className="mono align-right">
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

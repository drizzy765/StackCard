"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type {
  BridgeStatusResponse,
  CreatePaymentResponse,
  PaymentSummary,
  PricingResponse,
  PricingTier,
  QuoteResponse,
  SourceChainId,
} from "@/lib/api-types";
import { validateRefundAddress } from "@/lib/addresses";
import { apiErrorMessage, isClientApiError, stackcardApi } from "@/lib/client/api";
import {
  STRICT_DEPOSIT_QUOTE_ERROR_MESSAGE,
  isStrictDepositAddressError,
  relayQuoteErrorMessage,
} from "@/lib/relay/errors";
import {
  FUNDING_CHAIN_OPTIONS,
  HIGH_FEE_WARNING_PERCENT,
  findFundingChainOption,
  liveQuoteFeePercent,
  type FundingChainId,
} from "@/lib/funding-chains";
import {
  standardFirstLoadLabel,
  standardFirstLoadMinimumUsd,
} from "@/lib/pricing-rules";
import {
  formatEta,
  formatUsd,
  isPaymentTerminal,
  newIdempotencyKey,
  paymentStatusLabel,
  shorten,
} from "@/lib/display";
import { QrCode } from "@/components/QrCode";
import { Alert, CopyButton, Pill, Spinner } from "@/components/ui";
import {
  IconArrowRight,
  IconBolt,
  IconCheck,
  IconExternal,
  IconRefresh,
  IconShield,
} from "@/components/icons";
import { useSession } from "@/components/session";

type BridgeChainId = Exclude<FundingChainId, "solana">;
type TierId = "online" | "standard";
type StepStage = "waiting" | "confirming" | "settled" | "failed";
type StepState = "done" | "active" | "pending" | "error";

const AMOUNT_PRESETS = [10, 25, 50, 100];
const E164_RE = /^\+[1-9]\d{7,14}$/;

function quoteErrorMessage(error: unknown): string {
  const message = apiErrorMessage(error);
  if (isStrictDepositAddressError(message)) {
    return STRICT_DEPOSIT_QUOTE_ERROR_MESSAGE;
  }
  if (isClientApiError(error)) {
    const mapped = relayQuoteErrorMessage({ code: error.code, message: error.message });
    if (mapped) return mapped;
  } else {
    const mapped = relayQuoteErrorMessage({ message });
    if (mapped) return mapped;
  }
  return message;
}

const FALLBACK_TIERS: Record<TierId, PricingTier> = {
  online: {
    card_type: "online",
    label: "Online Virtual Card",
    description: "Pays online only. No KYC, no phone number, and no Apple Pay or Google Pay.",
    card_issue_usd: 10.05,
    topup_fee_percent: 3.8,
    topup_fixed_fee_usd: 0.1,
    topup_min_usd: 5,
    topup_max_usd: null,
    examples: [],
    kyc_required: false,
    phone_required: false,
    wallet_method: "online_checkout",
    wallets: [],
  },
  standard: {
    card_type: "standard",
    label: "Standard Virtual Card",
    description: "Adds to Apple Pay and Google Pay. No KYC; an E.164 mobile number is required.",
    card_issue_usd: 20.1,
    topup_fee_percent: 3,
    topup_fixed_fee_usd: 0,
    topup_min_usd: 10,
    topup_max_usd: null,
    examples: [],
    kyc_required: false,
    phone_required: true,
    wallet_method: "link",
    wallets: ["Apple Pay", "Google Pay"],
  },
};

function statusTone(status: string): "neutral" | "accent" | "warn" | "danger" | "info" {
  if (status === "completed") return "accent";
  if (status === "paid" || status === "processing") return "info";
  if (status === "failed" || status === "expired" || status === "underpaid") return "danger";
  return "warn";
}

function deriveStepStage(
  isDirect: boolean,
  bridgeStatus: BridgeStatusResponse | null,
  paymentStatus: string | null,
): StepStage {
  if (!isDirect) {
    if (bridgeStatus?.status === "settled" || paymentStatus === "completed") return "settled";
    if (bridgeStatus?.status === "confirming") return "confirming";
    if (bridgeStatus?.status === "refunded" || bridgeStatus?.status === "failed") return "failed";
    return "waiting";
  }
  if (paymentStatus === "completed") return "settled";
  if (paymentStatus === "paid" || paymentStatus === "processing") return "confirming";
  if (
    paymentStatus === "failed" ||
    paymentStatus === "expired" ||
    paymentStatus === "underpaid"
  ) {
    return "failed";
  }
  return "waiting";
}

function stepState(index: number, stage: StepStage): StepState {
  if (stage === "failed") {
    if (index < 2) return "done";
    return "error";
  }
  const rank = stage === "waiting" ? 0 : stage === "confirming" ? 1 : 2;
  if (index < rank) return "done";
  if (index === rank) return stage === "settled" ? "done" : "active";
  return "pending";
}

export function FundView() {
  const { ready, apiBase, clientRef, setActiveCardId } = useSession();

  const [pricing, setPricing] = useState<PricingResponse | null>(null);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [pricingLoading, setPricingLoading] = useState(true);

  const [sourceChain, setSourceChain] = useState<FundingChainId>("base");
  const [tier, setTier] = useState<TierId>("online");
  const [amount, setAmount] = useState("25");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [refundTo, setRefundTo] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [payment, setPayment] = useState<PaymentSummary | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<PaymentSummary | null>(null);
  const [quote, setQuote] = useState<QuoteResponse["quote"] | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatusResponse | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [trackerError, setTrackerError] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string | null>(null);

  const chain = findFundingChainOption(sourceChain) ?? FUNDING_CHAIN_OPTIONS[0]!;
  const isDirect = chain.isDirect;
  const tierLabel = tier === "standard" ? "Standard Virtual Card" : "Online Virtual Card";
  const tierInfo: PricingTier = pricing?.tiers[tier] ?? FALLBACK_TIERS[tier];
  const minLoad =
    tier === "standard"
      ? standardFirstLoadMinimumUsd(tierInfo.topup_min_usd)
      : tierInfo.topup_min_usd;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tierParam = params.get("tier");
    if (tierParam === "online" || tierParam === "standard") setTier(tierParam);
    const chainParam = params.get("chain");
    if (chainParam && findFundingChainOption(chainParam as FundingChainId)) {
      setSourceChain(chainParam as FundingChainId);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setPricingLoading(true);
    stackcardApi
      .getPricing()
      .then((result) => {
        if (cancelled) return;
        setPricing(result);
        setPricingError(null);
      })
      .catch((error) => {
        if (cancelled) return;
        setPricingError(apiErrorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setPricingLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    idempotencyKeyRef.current = null;
  }, [sourceChain, tier, amount, phone, email, refundTo, clientRef]);

  const parsedAmount = Number(amount);
  const amountValid = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const belowMin = amountValid && parsedAmount < minLoad;
  const topupFee = amountValid
    ? parsedAmount * (tierInfo.topup_fee_percent / 100) + tierInfo.topup_fixed_fee_usd
    : null;
  const estimatedTotal =
    amountValid && topupFee !== null
      ? tierInfo.card_issue_usd + parsedAmount + topupFee
      : null;

  const phoneInvalid = tier === "standard" && phone.trim().length > 0 && !E164_RE.test(phone.trim());
  const refundValue = refundTo.trim();
  const refundRequired = !isDirect;
  const refundMissing = refundRequired && refundValue.length === 0;
  const refundValidation =
    refundRequired && chain.vm ? validateRefundAddress(chain.vm, refundValue) : null;
  const refundChecksumInvalid =
    refundValidation !== null &&
    !refundValidation.ok &&
    refundValidation.reason === "checksum";
  const refundInvalid =
    refundRequired &&
    refundValue.length > 0 &&
    (refundValidation === null || !refundValidation.ok);
  const normalizedRefund = refundValidation?.ok
    ? refundValidation.normalized
    : refundValue;

  const canSubmit =
    ready &&
    !submitting &&
    amountValid &&
    !belowMin &&
    !(tier === "standard" && !E164_RE.test(phone.trim())) &&
    !refundInvalid &&
    !refundMissing;

  let submitDisabledReason: string | null = null;
  if (!ready) {
    submitDisabledReason = "Loading your session…";
  } else if (!amountValid) {
    submitDisabledReason = "Enter a load amount to continue.";
  } else if (belowMin) {
    submitDisabledReason = `${tierLabel} needs at least ${formatUsd(minLoad)} loaded.`;
  } else if (tier === "standard" && !E164_RE.test(phone.trim())) {
    submitDisabledReason = "Enter a mobile number in E.164 (+14155550123) to continue.";
  } else if (refundMissing) {
    submitDisabledReason = `Add a refund address on ${chain.name} to continue.`;
  } else if (refundChecksumInvalid) {
    submitDisabledReason = "Address checksum looks wrong — paste again or use lowercase.";
  } else if (refundInvalid) {
    submitDisabledReason = `Enter a valid non-zero refund address on ${chain.name} to continue.`;
  }

  const effectiveStatus = paymentStatus?.status ?? payment?.status ?? null;
  const cardId = paymentStatus?.card_id ?? payment?.card_id ?? null;
  const stepStage = deriveStepStage(isDirect, bridgeStatus, effectiveStatus);

  useEffect(() => {
    if (!ready || !payment) return;
    const status = paymentStatus?.status ?? payment.status;
    if (isPaymentTerminal(status)) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const activePayment = payment;

    async function poll() {
      try {
        const result = await stackcardApi.getPayment(apiBase, activePayment.id);
        if (cancelled) return;
        setPaymentStatus(result.payment);
        setTrackerError(null);
        if (result.payment.card_id) {
          setActiveCardId(result.payment.card_id);
        }
        if (!isPaymentTerminal(result.payment.status)) {
          timer = setTimeout(poll, 4000);
        }
      } catch (error) {
        if (cancelled) return;
        setTrackerError(apiErrorMessage(error));
        timer = setTimeout(poll, 6000);
      }
    }

    timer = setTimeout(poll, 1500);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [ready, apiBase, payment, paymentStatus?.status, setActiveCardId]);

  const depositAddress = quote?.depositAddress ?? null;
  useEffect(() => {
    if (!ready || !depositAddress) return;
    if (
      bridgeStatus?.status === "settled" ||
      bridgeStatus?.status === "refunded" ||
      bridgeStatus?.status === "failed"
    ) {
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const address = depositAddress;

    async function poll() {
      try {
        const result = await stackcardApi.getBridgeStatus(address);
        if (cancelled) return;
        setBridgeStatus(result);
        if (
          result.status !== "settled" &&
          result.status !== "refunded" &&
          result.status !== "failed"
        ) {
          timer = setTimeout(poll, 4000);
        }
      } catch {
        if (cancelled) return;
        timer = setTimeout(poll, 6000);
      }
    }

    timer = setTimeout(poll, 1000);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [ready, depositAddress, bridgeStatus?.status]);

  async function requestQuote(
    targetPayment: PaymentSummary,
    bridgeChain: BridgeChainId,
    symbol: string,
    refund: string,
  ) {
    setQuoting(true);
    setQuoteError(null);
    try {
      const result = await stackcardApi.getQuote({
        sourceChain: bridgeChain as SourceChainId,
        token: symbol,
        payAddress: targetPayment.pay_address,
        payAmountUsd: targetPayment.pay_amount,
        refundTo: refund,
      });
      setQuote(result.quote);
    } catch (error) {
      setQuoteError(quoteErrorMessage(error));
    } finally {
      setQuoting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    const amountNumber = Number(amount);
    setPaymentError(null);
    setQuoteError(null);
    setTrackerError(null);
    setPayment(null);
    setPaymentStatus(null);
    setQuote(null);
    setBridgeStatus(null);

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = newIdempotencyKey("stackcard-pay");
    }

    setSubmitting(true);
    try {
      const created: CreatePaymentResponse = await stackcardApi.createPayment(
        apiBase,
        {
          amount_usd: Math.round(amountNumber * 100) / 100,
          card_type: tier,
          client_ref: clientRef,
          email: email.trim() || undefined,
          phone: tier === "standard" ? phone.trim() : undefined,
          source_chain: sourceChain,
        },
        idempotencyKeyRef.current,
      );
      setPayment(created.payment);
      setPaymentStatus(created.payment);
      setSubmitting(false);
      if (sourceChain !== "solana") {
        await requestQuote(
          created.payment,
          sourceChain as BridgeChainId,
          chain.symbol,
          normalizedRefund,
        );
      }
    } catch (error) {
      setPaymentError(apiErrorMessage(error));
      setSubmitting(false);
    }
  }

  function resetOrder() {
    setPayment(null);
    setPaymentStatus(null);
    setQuote(null);
    setBridgeStatus(null);
    setPaymentError(null);
    setQuoteError(null);
    setTrackerError(null);
    setQuoting(false);
    idempotencyKeyRef.current = null;
  }

  const depositValue = isDirect ? payment?.pay_address ?? null : quote?.depositAddress ?? null;

  return (
    <div className="fund-page">
      <header className="page-head">
        <span className="eyebrow">Fund &amp; Issue</span>
        <h1 className="page-title">
          Issue a Solana virtual card <span className="gold-accent">from any chain.</span>
        </h1>
        <p className="page-lead">
          Choose your origin chain and virtual card tier. Relay quotes exact Solana USDC into a
          one-time Vibed payment address, then your virtual card is issued automatically.
        </p>
      </header>

      <div className="fund-grid">
        <form className="surface-panel fund-form" onSubmit={handleSubmit} noValidate>
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Payment setup</h2>
              <p className="panel-sub">Virtual card order · {tierLabel}</p>
            </div>
            <Pill tone={tier === "standard" ? "accent" : "neutral"}>{tierLabel}</Pill>
          </div>

          <section className="form-section">
            <span className="form-section-label">
              <span className="step-index mono">01</span>
              Origin chain &amp; token
            </span>
            <div className="chain-grid" role="group" aria-label="Origin chain and token">
              {FUNDING_CHAIN_OPTIONS.map((entry) => {
                const liveQuote =
                  !entry.isDirect && quote && quote.source.id === entry.id ? quote : null;
                const displayedFeePercent = liveQuote
                  ? liveQuoteFeePercent(liveQuote)
                  : entry.feePercent;
                const displayedFeeLabel =
                  displayedFeePercent === null ? null : `${displayedFeePercent}%`;
                const displayedAmount = liveQuote
                  ? `${liveQuote.source.amount.formatted} ${liveQuote.source.token.symbol}`
                  : entry.sourceAmountLabel;
                const displayedSource = liveQuote ? "live Relay quote" : entry.sourceLabel;
                const feeWarning =
                  displayedFeePercent !== null &&
                  displayedFeePercent > HIGH_FEE_WARNING_PERCENT;
                const warningLine = feeWarning
                  ? `${liveQuote ? liveQuote.source.name : entry.name} route costs ${displayedFeeLabel} in bridge fees`
                  : null;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-chain-id={entry.id}
                    className={`chain-option${feeWarning ? " chain-option-warning" : ""}`}
                    aria-pressed={sourceChain === entry.id}
                    onClick={() => setSourceChain(entry.id)}
                  >
                    <span className="chain-monogram mono" aria-hidden="true">
                      {entry.monogram}
                    </span>
                    <span className="chain-option-copy">
                      <span className="chain-option-title-row">
                        <span className="chain-option-title">
                          {entry.name} · {entry.symbol}
                        </span>
                        {entry.recommended ? (
                          <span className="chain-option-badge">Recommended</span>
                        ) : null}
                      </span>
                      <span className="chain-option-sub">{entry.note}</span>
                      {entry.isDirect ? (
                        <span className="chain-option-meta">
                          Direct Solana USDC · no bridge fee
                        </span>
                      ) : (
                        <>
                          <span className="chain-option-meta mono">
                            {`Fee ${displayedFeeLabel ?? "—"} · Amount ${displayedAmount ?? "—"}`}
                          </span>
                          <span className="chain-option-source mono">
                            {`Source: ${displayedSource}`}
                          </span>
                        </>
                      )}
                      {warningLine ? (
                        <span className="chain-option-warning-line">{warningLine}</span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="form-section">
            <span className="form-section-label">
              <span className="step-index mono">02</span>
              Virtual card tier
              <span className="form-section-meta">
                {pricingLoading
                  ? "Loading live pricing…"
                  : pricing
                    ? pricing.stale
                      ? "Stale live pricing"
                      : pricing.cached
                        ? "Cached live pricing"
                        : "Live Vibed pricing"
                    : "Indicative pricing"}
              </span>
            </span>
            {pricingError ? (
              <Alert tone="warn" title="Live pricing unavailable">
                Showing indicative virtual card pricing. {pricingError}
              </Alert>
            ) : null}
            <div className="tier-select-grid" role="group" aria-label="Virtual card tier">
              {(Object.keys(FALLBACK_TIERS) as TierId[]).map((tierId) => {
                const info = pricing?.tiers[tierId] ?? FALLBACK_TIERS[tierId];
                const selected = tier === tierId;
                const standard = tierId === "standard";
                return (
                  <button
                    key={tierId}
                    type="button"
                    className={`tier-choice ${standard ? "tier-choice-standard" : ""}`}
                    aria-pressed={selected}
                    onClick={() => setTier(tierId)}
                  >
                    <span className="tier-choice-top">
                      <span className="tier-choice-name">{info.label}</span>
                      <span className="tier-choice-badge">
                        {standard ? "Apple Pay · Google Pay" : "Online only"}
                      </span>
                    </span>
                    <span className="tier-choice-price-row">
                      <span className="tier-choice-price mono">
                        {formatUsd(info.card_issue_usd)}
                      </span>
                      <span className="tier-choice-suffix">to issue</span>
                    </span>
                    <span className="tier-choice-facts">
                      <span>
                        Top-up {info.topup_fee_percent}%
                        {info.topup_fixed_fee_usd > 0
                          ? ` + ${formatUsd(info.topup_fixed_fee_usd)}`
                          : ""}
                      </span>
                      <span>
                        {standard
                          ? standardFirstLoadLabel(info.topup_min_usd)
                          : `Minimum load ${formatUsd(info.topup_min_usd)}`}
                      </span>
                      <span>No KYC · {standard ? "E.164 phone only" : "no phone needed"}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="form-section">
            <span className="form-section-label">
              <span className="step-index mono">03</span>
              Load &amp; contact
            </span>

            <div className="field">
              <label className="field-label" htmlFor="load-amount">
                <span>Load amount (USD)</span>
                <span className="field-hint-inline">
                  {tier === "standard"
                    ? standardFirstLoadLabel(tierInfo.topup_min_usd)
                    : `Minimum ${formatUsd(minLoad)}`}
                </span>
              </label>
              <div className="amount-row">
                <div className="input-prefixed">
                  <span aria-hidden="true">$</span>
                  <input
                    id="load-amount"
                    className="input input-money"
                    inputMode="decimal"
                    autoComplete="off"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ""))}
                    aria-invalid={belowMin || !amountValid}
                    placeholder="25"
                  />
                </div>
                <div className="preset-row" role="group" aria-label="Preset load amounts">
                  {AMOUNT_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className="preset-btn mono"
                      aria-pressed={Number(amount) === preset}
                      onClick={() => setAmount(String(preset))}
                    >
                      ${preset}
                    </button>
                  ))}
                </div>
              </div>
              {belowMin ? (
                <span className="field-error">
                  {tierLabel} needs at least {formatUsd(minLoad)} loaded.
                </span>
              ) : null}
            </div>

            <div className="estimate">
              <div className="estimate-row">
                <span>Virtual card issue</span>
                <span className="mono">{formatUsd(tierInfo.card_issue_usd)}</span>
              </div>
              <div className="estimate-row">
                <span>Load to virtual card</span>
                <span className="mono">{amountValid ? formatUsd(parsedAmount) : "—"}</span>
              </div>
              <div className="estimate-row">
                <span>Top-up fee ({tierInfo.topup_fee_percent}%)</span>
                <span className="mono">
                  {topupFee !== null ? formatUsd(topupFee, { precise: true }) : "—"}
                </span>
              </div>
              <div className="estimate-row estimate-total">
                <span>Estimated total</span>
                <span className="mono">
                  {estimatedTotal !== null ? formatUsd(estimatedTotal) : "—"}
                </span>
              </div>
              <p className="field-hint estimate-bridge-note">
                {quote
                  ? `Estimated total excludes the ~${formatUsd(quote.fees.totalUsd, { precise: true })} Relay bridge fee shown in the quote.`
                  : "Estimated total excludes the Relay bridge fee shown in the live quote."}
              </p>
            </div>

            {tier === "standard" ? (
              <div className="field">
                <label className="field-label" htmlFor="phone">
                  <span>Mobile number (E.164)</span>
                  <span className="field-hint-inline">Required for standard virtual cards</span>
                </label>
                <input
                  id="phone"
                  className="input"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="+14155550123"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  aria-invalid={phoneInvalid}
                />
                {phoneInvalid ? (
                  <span className="field-error">Use international format, for example +14155550123.</span>
                ) : (
                  <span className="field-hint">
                    Used only to register this virtual card. Apple Pay and Google Pay need no codes.
                  </span>
                )}
              </div>
            ) : null}

            <div className="field">
              <label className="field-label" htmlFor="email">
                <span>Email (optional)</span>
                <span className="field-hint-inline">Receipts from Vibed</span>
              </label>
              <input
                id="email"
                className="input"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>

            {!isDirect ? (
              <div className="field">
                <label className="field-label" htmlFor="refund-to">
                  <span>Refund address (if bridge reverts)</span>
                  <span className="field-hint-inline">Required · {chain.name}</span>
                </label>
                <input
                  id="refund-to"
                  className="input mono"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={chain.vm === "tvm" ? "T… TRON address" : "0x… EVM address"}
                  value={refundTo}
                  onChange={(event) => setRefundTo(event.target.value)}
                  aria-invalid={refundInvalid || refundMissing}
                />
                {refundMissing ? (
                  <span className="field-error">
                    Enter a refund address on {chain.name}. Relay requires it for every
                    deposit-address quote.
                  </span>
                ) : refundChecksumInvalid ? (
                  <span className="field-error">
                    Address checksum looks wrong — paste again or use lowercase.
                  </span>
                ) : refundInvalid ? (
                  <span className="field-error">
                    {chain.vm === "tvm"
                      ? "Enter a valid non-zero TRON address starting with T."
                      : "Enter a valid non-zero 0x EVM address."}
                  </span>
                ) : (
                  <span className="field-hint">
                    Required for every deposit-address quote. Relay returns funds to this
                    non-zero {chain.name} address if the bridge reverts.
                  </span>
                )}
              </div>
            ) : null}

            <div className="inline-meta">
              <span>Reference (auto-generated)</span>
              <code className="mono">{clientRef || "…"}</code>
            </div>
          </section>

          {paymentError ? (
            <Alert tone="danger" title="Payment order failed">
              {paymentError}
            </Alert>
          ) : null}

          {!canSubmit && !submitting && submitDisabledReason ? (
            <p className="field-hint fund-submit-reason" role="status">
              {submitDisabledReason}
            </p>
          ) : null}
          <button type="submit" className="btn btn-gold btn-lg btn-block" disabled={!canSubmit}>
            {submitting ? (
              <>
                <Spinner />
                Creating payment order…
              </>
            ) : (
              <>
                <IconBolt width={16} height={16} />
                Create Payment Order
                <IconArrowRight width={15} height={15} />
              </>
            )}
          </button>
          <p className="field-hint">
            Nothing is sent yet. Review the exact amount, fees, and address before transferring
            funds.
          </p>
          <section className="fund-if-block" aria-labelledby="what-happens-if-title">
            <h3 className="panel-title panel-title-sm" id="what-happens-if-title">
              What happens if…
            </h3>
            <ul className="fund-if-list">
              <li>
                <strong>Bridge reverts</strong> → your refund address receives funds.
              </li>
              <li>
                <strong>Quote fails</strong> → retry; the order stays open and no funds have
                moved.
              </li>
              <li>
                <strong>Virtual card issuance</strong> → issues on Vibed{" "}
                <code className="mono">payment.completed</code>.
              </li>
              <li>
                <strong>A tripped rule</strong> → freezes the virtual card instantly.
              </li>
            </ul>
          </section>
        </form>

        <aside className="fund-right">
          <div className="fund-sticky">
            <section className="surface-panel quote-panel" aria-live="polite">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">
                    {isDirect ? "Solana direct payment" : "Live Relay quote"}
                  </h2>
                  <p className="panel-sub">
                    {payment
                      ? `Order ${shorten(payment.id, 10, 6)} · ${paymentStatusLabel(
                          effectiveStatus ?? "waiting",
                        )}`
                      : "Exact-output Solana USDC settlement"}
                  </p>
                </div>
                <Pill tone={payment ? statusTone(effectiveStatus ?? "waiting") : "neutral"} dot>
                  {payment ? paymentStatusLabel(effectiveStatus ?? "waiting") : "Exact output"}
                </Pill>
              </div>

              {!payment ? (
                <div className="quote-empty">
                  <div className="quote-rows">
                    <div className="quote-row">
                      <span>Exact receive</span>
                      <span className="mono">— USDC</span>
                    </div>
                    <div className="quote-row">
                      <span>Relay fees</span>
                      <span className="mono">—</span>
                    </div>
                    <div className="quote-row">
                      <span>ETA</span>
                      <span className="mono">~1s</span>
                    </div>
                  </div>
                  <p className="quote-empty-copy">
                    Complete the form to create a one-time Vibed payment order and a live
                    Relay exact-output quote for your virtual card.
                  </p>
                </div>
              ) : isDirect ? (
                <div className="quote-content">
                  <div className="quote-send">
                    <span className="quote-send-label">Send exactly on Solana</span>
                    <span className="quote-send-amount mono">
                      {payment.pay_amount} <span>{payment.pay_currency}</span>
                    </span>
                  </div>
                  <div className="quote-rows">
                    <div className="quote-row">
                      <span>Exact receive</span>
                      <span className="mono">{payment.pay_amount} USDC</span>
                    </div>
                    <div className="quote-row">
                      <span>Relay fees</span>
                      <span className="mono">$0.00 · direct</span>
                    </div>
                    <div className="quote-row">
                      <span>ETA</span>
                      <span className="mono">~1s</span>
                    </div>
                    <div className="quote-row">
                      <span>Virtual card tier</span>
                      <span className="mono">{tierLabel}</span>
                    </div>
                  </div>
                </div>
              ) : quoting ? (
                <div className="quote-loading">
                  <Spinner size={18} />
                  <div>
                    <strong>Building your live Relay quote…</strong>
                    <p>Locking an exact-output deposit address for {chain.name}.</p>
                  </div>
                </div>
              ) : quoteError ? (
                <div className="stack-sm">
                  <Alert tone="danger" title="Relay quote unavailable">
                    {quoteError}
                  </Alert>
                  <div className="quote-error-actions">
                    <div className="button-row">
                      <button
                        type="button"
                        className="btn"
                        disabled={!refundValidation?.ok || quoting}
                        onClick={() => {
                          if (refundValidation?.ok) {
                            void requestQuote(
                              payment,
                              sourceChain as BridgeChainId,
                              chain.symbol,
                              refundValidation.normalized,
                            );
                          }
                        }}
                      >
                        <IconRefresh width={14} height={14} />
                        Retry Relay Quote
                      </button>
                    </div>
                    <p className="field-hint">
                      Your order is open and no funds have moved. Edit the address and retry.
                    </p>
                  </div>
                  <p className="field-hint">
                    You can still pay Solana USDC directly to the Vibed payment address below.
                  </p>
                </div>
              ) : quote ? (
                <div className="quote-content">
                  <div className="quote-send">
                    <span className="quote-send-label">Send exactly on {quote.source.name}</span>
                    <span className="quote-send-amount mono">
                      {quote.source.amount.formatted}{" "}
                      <span>{quote.source.token.symbol}</span>
                    </span>
                  </div>
                  <div className="quote-rows">
                    <div className="quote-row">
                      <span>Exact receive</span>
                      <span className="mono">
                        {quote.destination.exactReceive.formatted} USDC
                      </span>
                    </div>
                    <div className="quote-row">
                      <span>Relay fees</span>
                      <span className="mono">
                        {formatUsd(quote.fees.totalUsd, { precise: true })}
                      </span>
                    </div>
                    <div className="quote-row">
                      <span>ETA</span>
                      <span className="mono">{formatEta(quote.etaSeconds)}</span>
                    </div>
                    <div className="quote-row">
                      <span>Quote ref</span>
                      <span className="mono">
                        {quote.requestId ? shorten(quote.requestId, 6, 4) : "—"}
                      </span>
                    </div>
                  </div>
                  {quote.warnings.map((warning) => (
                    <Alert key={`${warning.code}-${warning.message}`} tone="warn">
                      {warning.message || warning.code}
                    </Alert>
                  ))}
                  {payment.checkout_url ? (
                    <a
                      className="btn btn-sm btn-outline"
                      href={payment.checkout_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Or pay from Solana directly
                      <IconExternal width={13} height={13} />
                    </a>
                  ) : null}
                </div>
              ) : (
                <div className="quote-loading">
                  <Spinner size={18} />
                  <div>
                    <strong>Preparing Relay deposit address…</strong>
                    <p>Fetching an exact-output quote for {chain.name}.</p>
                  </div>
                </div>
              )}
            </section>

            <section className="surface-panel qr-panel" aria-live="polite">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">QR deposit card</h2>
                  <p className="panel-sub">
                    {isDirect
                      ? "One-time Solana USDC payment address"
                      : quote
                        ? `Send only ${quote.source.token.symbol} on ${quote.source.name}`
                        : "Deposit address appears after the quote"}
                  </p>
                </div>
                <span className="qr-panel-icon">
                  <IconArrowRight width={16} height={16} />
                </span>
              </div>

              {depositValue ? (
                <div className="qr-card-body">
                  <QrCode
                    value={depositValue}
                    size={156}
                    label={
                      isDirect
                        ? "Solana USDC payment address QR code"
                        : `${chain.name} deposit address QR code`
                    }
                  />
                  <div className="qr-card-info">
                    <div className="address-box">
                      <code className="address-value">{depositValue}</code>
                      <CopyButton value={depositValue} label="Copy" />
                    </div>
                    <p className="field-hint">
                      {isDirect
                        ? "Send only USDC on Solana to this one-time address."
                        : `Send only ${chain.symbol} on ${chain.name} to this address.`}
                    </p>
                    {!isDirect && quote ? (
                      <div className="qr-receive mono">
                        <span>Exact receive</span>
                        <strong>{quote.destination.exactReceive.formatted} USDC</strong>
                      </div>
                    ) : null}
                    {payment?.checkout_url && isDirect ? (
                      <a
                        className="btn btn-sm btn-gold"
                        href={payment.checkout_url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open Vibed Checkout
                        <IconExternal width={13} height={13} />
                      </a>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="qr-placeholder-card">
                  <div className="qr-placeholder-frame" aria-hidden="true">
                    <span className="mono">QR</span>
                  </div>
                  <p className="field-hint">
                    {isDirect
                      ? "Create a payment order to reveal the one-time Solana address."
                      : "Your Relay deposit address and QR code will appear here once the quote is ready."}
                  </p>
                </div>
              )}
              {!isDirect && quoteError && payment ? (
                <div className="fallback-address">
                  <span className="field-hint">Vibed Solana USDC fallback address</span>
                  <div className="address-box">
                    <code className="address-value">{payment.pay_address}</code>
                    <CopyButton value={payment.pay_address} label="Copy" />
                  </div>
                </div>
              ) : null}
            </section>

            <section className="surface-panel stepper-panel" aria-live="polite">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Settlement</h2>
                  <p className="panel-sub">waiting → confirming → settled</p>
                </div>
                {payment ? (
                  <Pill tone={stepStage === "failed" ? "danger" : stepStage === "settled" ? "accent" : "warn"} dot>
                    {stepStage}
                  </Pill>
                ) : null}
              </div>

              <ol className="stepper">
                {[
                  {
                    key: "waiting",
                    label: "waiting",
                    copy: isDirect
                      ? "Send exact Solana USDC to the payment address."
                      : "Send the exact amount to the deposit address.",
                  },
                  {
                    key: "confirming",
                    label: "confirming",
                    copy: isDirect
                      ? "Vibed received payment and is loading your virtual card."
                      : "Relay detected your transfer and is filling on Solana.",
                  },
                  {
                    key: "settled",
                    label: "settled",
                    copy:
                      effectiveStatus === "completed"
                        ? "Virtual card issued and loaded. It may take a few minutes to switch on."
                        : "Solana USDC settled into the Vibed payment order.",
                  },
                ].map((step, index) => {
                  const state = payment ? stepState(index, stepStage) : "pending";
                  return (
                    <li key={step.key} className="stepper-step" data-state={state}>
                      <span className="stepper-marker" aria-hidden="true">
                        {state === "done" ? <IconCheck width={12} height={12} /> : null}
                      </span>
                      <div>
                        <div className="stepper-label mono">{step.label}</div>
                        <div className="stepper-copy">{step.copy}</div>
                      </div>
                    </li>
                  );
                })}
              </ol>

              {stepStage === "failed" && payment ? (
                <Alert tone="danger">
                  {isDirect
                    ? "The payment did not complete. Start a new order and try again."
                    : "Relay could not settle this transfer. Start a new order or check the refund address."}
                </Alert>
              ) : null}

              {trackerError ? (
                <p className="field-hint">
                  Status refresh hiccup: {trackerError} Retrying automatically…
                </p>
              ) : null}

              {effectiveStatus === "completed" && cardId ? (
                <div className="success-cta">
                  <Alert tone="success" title="Your virtual card is issued">
                    Open Virtual Card Control to watch it switch on, freeze it, or add it to
                    Apple Pay / Google Pay.
                  </Alert>
                  <Link
                    href={`/card?card=${encodeURIComponent(cardId)}`}
                    className="btn btn-gold btn-block"
                    onClick={() => setActiveCardId(cardId)}
                  >
                    Open Virtual Card Control
                    <IconArrowRight width={15} height={15} />
                  </Link>
                </div>
              ) : null}

              {payment ? (
                <div className="stepper-foot">
                  <span className="field-hint mono">
                    Relay: {bridgeStatus?.relayStatus ?? (isDirect ? "not used" : "—")} · Vibed:{" "}
                    {effectiveStatus ?? "—"}
                  </span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={resetOrder}>
                    Start a New Order
                  </button>
                </div>
              ) : (
                <p className="field-hint">
                  Quotes return in about one second; settlement usually completes in ~1s on
                  Relay-supported routes.
                </p>
              )}
            </section>

            <div className="guard-hint">
              <IconShield width={16} height={16} />
              <span>
                Protect this virtual card with caps and merchant rules in{" "}
                <Link href="/guard" className="text-link">
                  Spend Guard
                </Link>
                .
              </span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

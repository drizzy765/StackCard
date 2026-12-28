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
import { isValidNonZeroAddressForVm } from "@/lib/addresses";
import { apiErrorMessage, stackcardApi } from "@/lib/client/api";
import {
  formatEta,
  formatTime,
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
  IconClock,
  IconExternal,
  IconRefresh,
  IconShield,
} from "@/components/icons";
import { useSession } from "@/components/session";

type FundingChainId =
  | "base"
  | "arbitrum"
  | "polygon"
  | "ethereum"
  | "tron"
  | "solana";
type BridgeChainId = Exclude<FundingChainId, "solana">;
type TierId = "online" | "standard";

const FUNDING_CHAINS: Array<{
  id: FundingChainId;
  name: string;
  symbol: "USDC" | "USDT";
  monogram: string;
  note: string;
  vm: "evm" | "tvm" | null;
}> = [
  { id: "base", name: "Base", symbol: "USDC", monogram: "B", note: "Low-fee L2", vm: "evm" },
  { id: "arbitrum", name: "Arbitrum", symbol: "USDC", monogram: "A", note: "Low-fee L2", vm: "evm" },
  { id: "polygon", name: "Polygon", symbol: "USDC", monogram: "P", note: "PoS", vm: "evm" },
  { id: "ethereum", name: "Ethereum", symbol: "USDC", monogram: "E", note: "L1", vm: "evm" },
  { id: "tron", name: "TRON", symbol: "USDT", monogram: "T", note: "TRC-20", vm: "tvm" },
  { id: "solana", name: "Solana", symbol: "USDC", monogram: "S", note: "Direct", vm: null },
];

const AMOUNT_PRESETS = [10, 25, 50, 100];
const E164_RE = /^\+[1-9]\d{7,14}$/;

const FALLBACK_TIERS: Record<TierId, PricingTier> = {
  online: {
    card_type: "online",
    label: "Online virtual card",
    description:
      "Pays online only. No KYC, no phone number, and no Apple Pay or Google Pay.",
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
    label: "Standard virtual card",
    description:
      "Adds to Apple Pay and Google Pay. No KYC; an E.164 mobile number is required.",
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

function bridgeState(status: BridgeStatusResponse | null, quoting: boolean): "pending" | "active" | "done" | "error" {
  if (!status) return quoting ? "active" : "pending";
  switch (status.status) {
    case "settled":
      return "done";
    case "refunded":
    case "failed":
      return "error";
    default:
      return "active";
  }
}

function paymentStepState(
  status: string | null,
  direct: boolean,
): "pending" | "active" | "done" | "error" {
  if (!status) return "pending";
  if (status === "completed") return "done";
  if (status === "failed" || status === "expired" || status === "underpaid") return "error";
  if (status === "waiting") return direct ? "active" : "pending";
  return "active";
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

  const chain = FUNDING_CHAINS.find((entry) => entry.id === sourceChain) ?? FUNDING_CHAINS[0]!;
  const isDirect = sourceChain === "solana";
  const tierInfo: PricingTier = pricing?.tiers[tier] ?? FALLBACK_TIERS[tier];
  const minLoad =
    tier === "standard" ? Math.max(tierInfo.topup_min_usd, 10) : tierInfo.topup_min_usd;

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
  const refundInvalid =
    refundRequired &&
    refundValue.length > 0 &&
    (!chain.vm || !isValidNonZeroAddressForVm(chain.vm, refundValue));

  const canSubmit =
    ready &&
    !submitting &&
    amountValid &&
    !belowMin &&
    !(tier === "standard" && !E164_RE.test(phone.trim())) &&
    !refundInvalid &&
    !refundMissing;

  const effectiveStatus = paymentStatus?.status ?? payment?.status ?? null;
  const cardId = paymentStatus?.card_id ?? payment?.card_id ?? null;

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
      setQuoteError(apiErrorMessage(error));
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
        await requestQuote(created.payment, sourceChain, chain.symbol, refundValue);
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

  const pricingStale = pricing?.stale === true;
  const loadingLabel = tier === "standard" ? "standard virtual card" : "online virtual card";

  const bridgeStageState = bridgeState(bridgeStatus, quoting);
  const paymentStageState = paymentStepState(effectiveStatus, isDirect);

  return (
    <div className="page">
      <header className="page-head">
        <span className="eyebrow">Fund &amp; issue · Zero KYC</span>
        <h1 className="page-title">Fund and issue your virtual card</h1>
        <p className="page-lead">
          Send USDC or USDT from your chain. Relay routes exact Solana USDC into a one-time
          Vibed payment address, and your virtual card is issued and loaded automatically.
        </p>
        <div className="meta-strip" aria-label="Highlights">
          <span>Zero KYC</span>
          <span>Exact-output Relay quote</span>
          <span>Partner fee 0%</span>
          <span>Virtual card switches on in minutes</span>
        </div>
      </header>

      <div className="split-layout">
        <form className="panel panel-pad stack" onSubmit={handleSubmit} noValidate>
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Payment setup</h2>
              <p className="panel-sub">Choose where your stablecoins come from and which virtual card you want.</p>
            </div>
            <Pill tone="neutral">{loadingLabel}</Pill>
          </div>

          <div className="field">
            <span className="field-label">
              <span>Origin chain &amp; token</span>
              <span className="field-hint-inline">{chain.name} · {chain.symbol}</span>
            </span>
            <div className="choice-grid" role="group" aria-label="Origin chain and token">
              {FUNDING_CHAINS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="choice"
                  aria-pressed={sourceChain === entry.id}
                  onClick={() => setSourceChain(entry.id)}
                >
                  <span className="chain-monogram" aria-hidden="true">{entry.monogram}</span>
                  <span className="choice-copy">
                    <span className="choice-title">{entry.name} · {entry.symbol}</span>
                    <span className="choice-sub">{entry.note}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <span className="field-label">
              <span>Virtual card tier</span>
              <span className="field-hint-inline">
                {pricingLoading
                  ? "Loading live pricing…"
                  : pricing
                    ? pricingStale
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
            <div className="tier-grid" role="group" aria-label="Virtual card tier">
              {(Object.keys(FALLBACK_TIERS) as TierId[]).map((tierId) => {
                const info: PricingTier = pricing?.tiers[tierId] ?? FALLBACK_TIERS[tierId];
                const selected = tier === tierId;
                return (
                  <button
                    key={tierId}
                    type="button"
                    className="tier-card"
                    aria-pressed={selected}
                    onClick={() => setTier(tierId)}
                  >
                    <span className="tier-top">
                      <span className="tier-name">{info.label}</span>
                      <Pill tone={selected ? "accent" : "neutral"}>
                        {tierId === "standard" ? "Apple Pay · Google Pay" : "Online only"}
                      </Pill>
                    </span>
                    <span className="tier-price-row">
                      <span className="tier-price">{formatUsd(info.card_issue_usd)}</span>
                      <span className="tier-price-suffix">to issue</span>
                    </span>
                    <span className="tier-facts">
                      <span>
                        Top-up {info.topup_fee_percent}%
                        {info.topup_fixed_fee_usd > 0
                          ? ` + ${formatUsd(info.topup_fixed_fee_usd)}`
                          : ""}
                      </span>
                      <span>Min load {formatUsd(tierId === "standard" ? Math.max(info.topup_min_usd, 10) : info.topup_min_usd)}</span>
                      <span>{tierId === "standard" ? "No KYC · E.164 phone only" : "No KYC · no phone needed"}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="load-amount">
              <span>Load amount (USD)</span>
              <span className="field-hint-inline">Minimum {formatUsd(minLoad)}</span>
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
                    className="preset-btn"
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
                {tierInfo.label} needs at least {formatUsd(minLoad)} loaded.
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
              <span className="mono">{topupFee !== null ? formatUsd(topupFee, { precise: true }) : "—"}</span>
            </div>
            <div className="estimate-row estimate-total">
              <span>Estimated total</span>
              <span className="mono">{estimatedTotal !== null ? formatUsd(estimatedTotal) : "—"}</span>
            </div>
            <p className="field-hint">
              Final pay_amount is set by Vibed when you create the order. Relay network fees are
              shown in the quote.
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
                <span className="field-hint">Used only to register this virtual card. Apple Pay and Google Pay need no codes.</span>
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
                placeholder={
                  sourceChain === "tron"
                    ? "T… TRON address"
                    : "0x… EVM address"
                }
                value={refundTo}
                onChange={(event) => setRefundTo(event.target.value)}
                aria-invalid={refundInvalid || refundMissing}
              />
              {refundMissing ? (
                <span className="field-error">
                  Enter a refund address on {chain.name}. Relay requires it for every
                  deposit-address quote.
                </span>
              ) : refundInvalid ? (
                <span className="field-error">
                  {sourceChain === "tron"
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
            <span>Client reference</span>
            <code className="mono">{clientRef || "…"}</code>
          </div>

          {paymentError ? (
            <Alert tone="danger" title="Payment order failed">
              {paymentError}
            </Alert>
          ) : null}

          <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={!canSubmit}>
            {submitting ? (
              <>
                <Spinner />
                Creating payment order…
              </>
            ) : (
              <>
                <IconBolt width={16} height={16} />
                Create payment order
              </>
            )}
          </button>
          <p className="field-hint">
            Nothing is sent yet. You will review the exact amount, fee, and address before you
            transfer funds.
          </p>
        </form>

        <div className="stack">
          {!payment ? (
            <section className="panel panel-pad stack">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">How funding works</h2>
                  <p className="panel-sub">One transfer, exact Solana settlement, one virtual card.</p>
                </div>
              </div>
              <ol className="flow-list">
                <li>
                  <span className="flow-num">1</span>
                  <div>
                    <strong>Pick your chain and virtual card tier</strong>
                    <p>Online virtual card pays online only. Standard virtual card adds Apple Pay and Google Pay.</p>
                  </div>
                </li>
                <li>
                  <span className="flow-num">2</span>
                  <div>
                    <strong>We create a one-time Vibed payment order</strong>
                    <p>Vibed returns an exact Solana USDC amount and a one-time payment address.</p>
                  </div>
                </li>
                <li>
                  <span className="flow-num">3</span>
                  <div>
                    <strong>Send one transfer from any wallet or CEX</strong>
                    <p>Relay gives you an exact-output deposit address on your chain, with fees and ETA shown up front.</p>
                  </div>
                </li>
                <li>
                  <span className="flow-num">4</span>
                  <div>
                    <strong>Your virtual card is issued and loaded</strong>
                    <p>Vibed confirms payment over its signed webhook, then your virtual card switches on.</p>
                  </div>
                </li>
              </ol>
              <Alert tone="info" title="No Solana wallet needed">
                Relay turns a normal Base, Arbitrum, Polygon, Ethereum, or TRON transfer into
                exact Solana USDC for your virtual card. Solana users can pay the Vibed address
                directly.
              </Alert>
            </section>
          ) : (
            <>
              <section className="panel panel-pad stack" aria-live="polite">
                <div className="panel-head">
                  <div>
                    <h2 className="panel-title">Payment order</h2>
                    <p className="panel-sub">
                      {payment.expires_at
                        ? `One-time Vibed address · expires ${formatTime(payment.expires_at)} local`
                        : "One-time Vibed Solana USDC address · valid 24 hours"}
                    </p>
                  </div>
                  <Pill tone={statusTone(effectiveStatus ?? "waiting")} dot>
                    {paymentStatusLabel(effectiveStatus ?? "waiting")}
                  </Pill>
                </div>

                <div className="inline-meta">
                  <span>Order ref</span>
                  <span className="inline-meta-group">
                    <code className="mono">{shorten(payment.id, 10, 6)}</code>
                    <CopyButton value={payment.id} label="Copy ref" />
                  </span>
                </div>

                {isDirect ? (
                  <div className="deposit-layout">
                    <QrCode value={payment.pay_address} size={156} label="Solana USDC payment address QR code" />
                    <div className="deposit-info">
                      <div>
                        <div className="send-label">Send exactly on Solana</div>
                        <div className="send-amount mono">
                          {payment.pay_amount} <span>{payment.pay_currency}</span>
                        </div>
                      </div>
                      <div className="address-box">
                        <code className="address-value">{payment.pay_address}</code>
                        <CopyButton value={payment.pay_address} label="Copy" />
                      </div>
                      <p className="field-hint">
                        Send only USDC on Solana to this one-time address. Different tokens or
                        networks may be lost.
                      </p>
                      <div className="button-row">
                        {payment.checkout_url ? (
                          <a
                            className="btn btn-primary"
                            href={payment.checkout_url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Open Vibed checkout
                            <IconExternal width={14} height={14} />
                          </a>
                        ) : null}
                        {payment.solana_pay_url ? (
                          <a
                            className="btn"
                            href={payment.solana_pay_url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Open in Solana wallet
                            <IconExternal width={14} height={14} />
                          </a>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ) : quoting ? (
                  <div className="quote-loading">
                    <Spinner size={18} />
                    <div>
                      <strong>Building your Relay quote…</strong>
                      <p>Locking an exact-output deposit address for {chain.name}.</p>
                    </div>
                  </div>
                ) : quoteError ? (
                  <div className="stack-sm">
                    <Alert tone="danger" title="Relay quote unavailable">
                      {quoteError}
                    </Alert>
                    <div className="button-row">
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          requestQuote(
                            payment,
                            sourceChain as BridgeChainId,
                            chain.symbol,
                            refundValue,
                          )
                        }
                      >
                        <IconRefresh width={14} height={14} />
                        Retry Relay quote
                      </button>
                    </div>
                    <p className="field-hint">
                      You can still send Solana USDC directly to the Vibed payment address:
                    </p>
                    <div className="address-box">
                      <code className="address-value">{payment.pay_address}</code>
                      <CopyButton value={payment.pay_address} label="Copy" />
                    </div>
                  </div>
                ) : quote ? (
                  <div className="stack">
                    <div className="deposit-layout">
                      <QrCode
                        value={quote.depositAddress}
                        size={156}
                        label={`${chain.name} deposit address QR code`}
                      />
                      <div className="deposit-info">
                        <div>
                          <div className="send-label">Send exactly on {quote.source.name}</div>
                          <div className="send-amount mono">
                            {quote.source.amount.formatted}{" "}
                            <span>{quote.source.token.symbol}</span>
                          </div>
                        </div>
                        <div className="address-box">
                          <code className="address-value">{quote.depositAddress}</code>
                          <CopyButton value={quote.depositAddress} label="Copy" />
                        </div>
                        <p className="field-hint">
                          Send only {quote.source.token.symbol} on {quote.source.name} to this
                          address. Exact receive: {quote.destination.exactReceive.formatted} USDC
                          on Solana.
                        </p>
                        {payment.checkout_url ? (
                          <a
                            className="btn btn-sm"
                            href={payment.checkout_url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Or pay from Solana directly
                            <IconExternal width={13} height={13} />
                          </a>
                        ) : null}
                      </div>
                    </div>

                    <div className="stat-grid">
                      <div className="stat">
                        <span className="stat-label">Estimated time</span>
                        <span className="stat-value">{formatEta(quote.etaSeconds)}</span>
                      </div>
                      <div className="stat">
                        <span className="stat-label">Relay fee</span>
                        <span className="stat-value">{formatUsd(quote.fees.totalUsd, { precise: true })}</span>
                      </div>
                      <div className="stat">
                        <span className="stat-label">Exact receive</span>
                        <span className="stat-value">
                          {quote.destination.exactReceive.formatted} USDC
                        </span>
                      </div>
                      <div className="stat">
                        <span className="stat-label">Quote ref</span>
                        <span className="stat-value mono">
                          {quote.requestId ? shorten(quote.requestId, 6, 4) : "—"}
                        </span>
                      </div>
                    </div>

                    {Object.entries(quote.fees.breakdown).filter(([, fee]) => fee.usd !== null && fee.usd !== 0).length > 0 ? (
                      <details className="fee-details">
                        <summary>Fee breakdown</summary>
                        <dl className="fee-list">
                          {Object.entries(quote.fees.breakdown)
                            .filter(([, fee]) => fee.usd !== null && fee.usd !== 0)
                            .map(([key, fee]) => (
                              <div key={key}>
                                <dt>{key}</dt>
                                <dd className="mono">
                                  {formatUsd(Math.abs(fee.usd ?? 0), { precise: true })}
                                </dd>
                              </div>
                            ))}
                        </dl>
                      </details>
                    ) : null}

                    {quote.warnings.map((warning) => (
                      <Alert key={`${warning.code}-${warning.message}`} tone="warn">
                        {warning.message || warning.code}
                      </Alert>
                    ))}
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

                {!isDirect ? (
                  <div className="inline-meta">
                    <span>Solana USDC delivery address</span>
                    <span className="inline-meta-group">
                      <code className="mono">{shorten(payment.pay_address, 8, 6)}</code>
                      <CopyButton value={payment.pay_address} label="Copy" />
                    </span>
                  </div>
                ) : null}
              </section>

              <section className="panel panel-pad stack" aria-live="polite">
                <div className="panel-head">
                  <div>
                    <h2 className="panel-title">Settlement tracker</h2>
                    <p className="panel-sub">Relay and Vibed status refresh automatically.</p>
                  </div>
                  <IconClock width={18} height={18} />
                </div>

                <ol className="tracker">
                  <li className="tracker-step" data-state="done">
                    <span className="tracker-dot" aria-hidden="true">✓</span>
                    <div>
                      <div className="tracker-title">Payment order created</div>
                      <div className="tracker-sub">
                        Vibed reserved a one-time Solana USDC address for your virtual card.
                      </div>
                    </div>
                  </li>
                  {!isDirect ? (
                    <li className="tracker-step" data-state={bridgeStageState}>
                      <span className="tracker-dot" aria-hidden="true">
                        {bridgeStageState === "done" ? "✓" : ""}
                      </span>
                      <div>
                        <div className="tracker-title">
                          {bridgeStatus?.status === "settled"
                            ? "Settled to Solana USDC"
                            : bridgeStatus?.status === "confirming"
                              ? `Confirming on ${chain.name}`
                              : bridgeStatus?.status === "refunded"
                                ? "Transfer refunded"
                                : bridgeStatus?.status === "failed"
                                  ? "Relay transfer failed"
                                  : quoting
                                    ? "Preparing Relay quote"
                                    : "Waiting for your transfer"}
                        </div>
                        <div className="tracker-sub">
                          {bridgeStatus?.status === "settled"
                            ? "Relay delivered exact Solana USDC to the Vibed payment address."
                            : bridgeStatus?.status === "refunded"
                              ? "Relay returned the transfer to your refund address."
                              : bridgeStatus?.status === "failed"
                                ? "Relay could not complete this transfer. Start a new order or check your refund address."
                                : bridgeStatus?.found
                                  ? `Relay status: ${bridgeStatus.relayStatus}${bridgeStatus.originTxHash ? ` · origin tx ${shorten(bridgeStatus.originTxHash)}` : ""}`
                                  : quote
                                    ? `Send ${quote.source.amount.formatted} ${quote.source.token.symbol} on ${chain.name} to the deposit address.`
                                    : "Waiting for the Relay exact-output quote."}
                        </div>
                      </div>
                      {bridgeStageState === "active" ? <Pill tone="info" dot>Live</Pill> : null}
                    </li>
                  ) : null}
                  <li className="tracker-step" data-state={paymentStageState}>
                    <span className="tracker-dot" aria-hidden="true">
                      {paymentStageState === "done" ? "✓" : ""}
                    </span>
                    <div>
                      <div className="tracker-title">
                        {paymentStatusLabel(effectiveStatus ?? "waiting")}
                      </div>
                      <div className="tracker-sub">
                        {effectiveStatus === "waiting"
                          ? isDirect
                            ? "Send exact Solana USDC to the payment address."
                            : "Waiting for Solana USDC to reach Vibed."
                          : effectiveStatus === "paid"
                            ? "Vibed received your payment and is issuing the virtual card."
                            : effectiveStatus === "processing"
                              ? "Vibed is issuing and loading your virtual card."
                              : effectiveStatus === "completed"
                                ? "Your virtual card is loaded. It may take a few minutes to switch on."
                                : effectiveStatus === "failed"
                                  ? "Vibed could not issue the virtual card."
                                  : effectiveStatus === "expired"
                                    ? "The one-time payment address expired unused."
                                    : effectiveStatus === "underpaid"
                                      ? "Less than the exact amount arrived. Try a new order."
                                      : "Tracking payment status."}
                      </div>
                    </div>
                  </li>
                </ol>

                {trackerError ? (
                  <p className="field-hint">Status refresh hiccup: {trackerError} Retrying automatically…</p>
                ) : null}

                {effectiveStatus === "completed" && cardId ? (
                  <div className="success-cta">
                    <Alert tone="success" title="Your virtual card is issued">
                      Vibed loaded your virtual card. Open the control view to watch it switch on,
                      freeze it, or add it to Apple Pay / Google Pay.
                    </Alert>
                    <Link
                      href={`/card?card=${encodeURIComponent(cardId)}`}
                      className="btn btn-primary btn-block"
                      onClick={() => setActiveCardId(cardId)}
                    >
                      Open virtual card control
                      <IconArrowRight width={16} height={16} />
                    </Link>
                  </div>
                ) : null}

                <div className="tracker-foot">
                  <span className="inline-meta-group">
                    <span className="field-hint">Relay: {bridgeStatus?.relayStatus ?? (isDirect ? "not used" : "—")}</span>
                    <span className="field-hint">Vibed: {effectiveStatus ?? "—"}</span>
                  </span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={resetOrder}>
                    Start a new order
                  </button>
                </div>
              </section>
            </>
          )}

          <section className="panel panel-soft panel-pad trust-row">
            <IconShield width={18} height={18} />
            <div>
              <strong>Spend Guard stays on</strong>
              <p>
                Add caps and merchant rules in Spend Guard. Signed Vibed webhooks auto-freeze
                your virtual card when a rule trips.
              </p>
            </div>
            <Link href="/guard" className="btn btn-sm">
              Open Spend Guard
            </Link>
          </section>
        </div>
      </div>
    </div>
  );
}

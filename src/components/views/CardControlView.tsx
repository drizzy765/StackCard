"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type {
  CardRevealResponse,
  GuardStateResponse,
  SanitizedCard,
  VerificationCode,
  VirtualCardTransaction,
  WalletCodeResponse,
} from "@/lib/api-types";
import {
  ClientApiError,
  apiErrorMessage,
  isClientApiError,
  stackcardApi,
} from "@/lib/client/api";
import {
  formatCodeKind,
  formatTime,
  formatUsd,
  newIdempotencyKey,
  relativeTime,
  shorten,
} from "@/lib/display";
import { VirtualCard } from "@/components/VirtualCard";
import {
  Alert,
  CopyButton,
  Pill,
  Spinner,
  type PillTone,
} from "@/components/ui";
import {
  IconArrowRight,
  IconCard,
  IconClose,
  IconExternal,
  IconEye,
  IconRefresh,
  IconShield,
  IconSnow,
  IconWallet,
} from "@/components/icons";
import { useSession } from "@/components/session";

const CODE_WINDOW_MS = 30 * 60 * 1000;

function cardTypeLabel(card: SanitizedCard): string {
  if (card.type === "online") return "Online Virtual Card";
  if (card.type === "standard") return "Standard Virtual Card";
  return "Virtual Card";
}

function cardStatusLabel(card: SanitizedCard): string {
  if (card.activation_pending) return "Switching on…";
  if (card.status === "failed") return "Failed";
  if (card.frozen) return "Frozen";
  if (card.status === "active") return "Active";
  return card.status.replace(/_/g, " ");
}

function cardStatusTone(card: SanitizedCard): PillTone {
  if (card.activation_pending) return "warn";
  if (card.status === "failed") return "danger";
  if (card.frozen) return "warn";
  if (card.status === "active") return "accent";
  return "neutral";
}

function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
}

function codeWindow(receivedAt: string, nowMs: number) {
  const started = Date.parse(receivedAt);
  if (Number.isNaN(started)) {
    return { percent: 0, remainingMs: 0, expired: true };
  }
  const remainingMs = Math.max(0, CODE_WINDOW_MS - (nowMs - started));
  return {
    percent: Math.max(0, Math.min(100, (remainingMs / CODE_WINDOW_MS) * 100)),
    remainingMs,
    expired: remainingMs <= 0,
  };
}

function formatActivityDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${month}/${day} ${hours}:${minutes}`;
}

function transactionTone(status: string): PillTone {
  const normalized = status.toLowerCase();
  if (normalized === "success" || normalized === "approved" || normalized === "completed") {
    return "accent";
  }
  if (normalized === "declined" || normalized === "failed" || normalized === "error") {
    return "danger";
  }
  return "neutral";
}

function formatCardNumber(number: string): string {
  const digits = number.replace(/\s+/g, "");
  return digits.replace(/(.{4})/g, "$1 ").trim();
}

export function CardControlView() {
  const { ready, apiBase, clientRef, activeCardId, setActiveCardId } = useSession();

  const [cardIdInput, setCardIdInput] = useState("");
  const [card, setCard] = useState<SanitizedCard | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [busyRetry, setBusyRetry] = useState<{ cardId: string; at: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [recentCards, setRecentCards] = useState<SanitizedCard[]>([]);

  const [actionBusy, setActionBusy] = useState<"freeze" | "unfreeze" | null>(null);
  const [actionMessage, setActionMessage] = useState<{
    tone: "success" | "danger" | "info";
    text: string;
  } | null>(null);

  const [codes, setCodes] = useState<VerificationCode[]>([]);
  const [codesLoading, setCodesLoading] = useState(false);
  const [codesError, setCodesError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [guardSummary, setGuardSummary] = useState<GuardStateResponse | null>(null);
  const [capExceededFreeze, setCapExceededFreeze] = useState(false);
  const [transactions, setTransactions] = useState<VirtualCardTransaction[]>([]);
  const [transactionsLoading, setTransactionsLoading] = useState(false);
  const [transactionsError, setTransactionsError] = useState<string | null>(null);
  const [transactionsStale, setTransactionsStale] = useState(false);

  const [walletOpen, setWalletOpen] = useState(false);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [walletData, setWalletData] = useState<WalletCodeResponse | null>(null);
  const [isMobile, setIsMobile] = useState(false);

  const [revealOpen, setRevealOpen] = useState(false);
  const [revealLoading, setRevealLoading] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [revealData, setRevealData] = useState<CardRevealResponse | null>(null);

  const lookupRequestRef = useRef(0);

  useEffect(() => {
    if (!ready) return;
    const urlCard = new URLSearchParams(window.location.search).get("card")?.trim();
    if (urlCard && urlCard !== activeCardId) {
      setActiveCardId(urlCard);
    }
  }, [ready, activeCardId, setActiveCardId]);

  useEffect(() => {
    if (activeCardId) setCardIdInput(activeCardId);
  }, [activeCardId]);

  const loadCard = useCallback(
    async (cardId: string, options?: { silent?: boolean }) => {
      const id = cardId.trim();
      if (!id) return;
      const requestId = ++lookupRequestRef.current;
      if (!options?.silent) {
        setCard((previous) => (previous && previous.id !== id ? null : previous));
        setLoading(true);
        setError(null);
        setNotFound(false);
      }
      setBusyMessage(null);
      try {
        const result = await stackcardApi.getCard(apiBase, id);
        if (requestId !== lookupRequestRef.current) return;
        setCard(result.card);
        setCapExceededFreeze(false);
        void stackcardApi.getAudit(apiBase, id, 30).then((audit) => {
          if (requestId !== lookupRequestRef.current) return;
          const lastFreeze = audit.entries.find((entry) => entry.decision === "freeze");
          setCapExceededFreeze(Boolean(result.card.frozen && lastFreeze?.reasons.some((reason) =>
            reason === "DAILY_CAP_EXCEEDED" || reason === "LIFETIME_CAP_EXCEEDED",
          )));
        }).catch(() => setCapExceededFreeze(false));
        setError(null);
        setNotFound(false);
        setBusyRetry(null);
        setActiveCardId(id);
        setCardIdInput(id);
      } catch (err) {
        if (requestId !== lookupRequestRef.current) return;
        if (isClientApiError(err, "vibed_provider_busy")) {
          const retrySeconds = err.retryAfterSeconds ?? 8;
          setBusyMessage(
            `Vibed is refreshing your virtual card details… retrying in ${retrySeconds}s.`,
          );
          setBusyRetry({ cardId: id, at: Date.now() + retrySeconds * 1000 });
        } else if (
          err instanceof ClientApiError &&
          (err.status === 404 || err.code === "vibed_not_found")
        ) {
          setCard(null);
          setNotFound(true);
          setError(null);
        } else {
          setError(apiErrorMessage(err));
          if (!options?.silent) setCard(null);
        }
      } finally {
        if (!options?.silent && requestId === lookupRequestRef.current) {
          setLoading(false);
        }
      }
    },
    [apiBase, setActiveCardId],
  );

  useEffect(() => {
    if (!ready) return;
    if (!activeCardId) {
      setCard(null);
      return;
    }
    void loadCard(activeCardId);
  }, [ready, activeCardId, loadCard]);

  useEffect(() => {
    if (!busyRetry) return;
    const delay = Math.max(1000, busyRetry.at - Date.now());
    const timer = setTimeout(() => {
      setBusyRetry(null);
      void loadCard(busyRetry.cardId, { silent: true });
    }, delay);
    return () => clearTimeout(timer);
  }, [busyRetry, loadCard]);

  useEffect(() => {
    if (!ready || !clientRef) return;
    let cancelled = false;
    stackcardApi
      .listCards(apiBase, clientRef)
      .then((result) => {
        if (!cancelled) setRecentCards(result.cards);
      })
      .catch(() => {
        if (!cancelled) setRecentCards([]);
      });
    return () => {
      cancelled = true;
    };
  }, [ready, apiBase, clientRef, card?.id]);

  const cardId = card?.id;
  const activationPending = card?.activation_pending === true;
  useEffect(() => {
    if (!cardId || !activationPending) return;
    const timer = setInterval(() => {
      void loadCard(cardId, { silent: true });
    }, 20000);
    return () => clearInterval(timer);
  }, [cardId, activationPending, loadCard]);

  const loadCodes = useCallback(
    async (id: string, silent = false) => {
      if (!silent) {
        setCodesLoading(true);
        setCodesError(null);
      }
      try {
        const result = await stackcardApi.getCodes(apiBase, id);
        setCodes(result.codes);
        setCodesError(null);
      } catch (err) {
        setCodes([]);
        if (
          isClientApiError(err, "virtual_card_not_ready") ||
          isClientApiError(err, "virtual_card_switching_on")
        ) {
          setCodesError("3DS verification codes appear once your virtual card is active.");
        } else if (!silent) {
          setCodesError(apiErrorMessage(err));
        }
      } finally {
        if (!silent) setCodesLoading(false);
      }
    },
    [apiBase],
  );

  const cardPending = card?.activation_pending === true;
  useEffect(() => {
    if (!cardId || cardPending) {
      setCodes([]);
      return;
    }
    void loadCodes(cardId);
    const timer = setInterval(() => {
      void loadCodes(cardId, true);
    }, 15000);
    return () => clearInterval(timer);
  }, [cardId, cardPending, loadCodes]);

  useEffect(() => {
    if (!cardId) {
      setGuardSummary(null);
      return;
    }
    let cancelled = false;
    stackcardApi
      .getGuard(apiBase, cardId)
      .then((result) => {
        if (!cancelled) setGuardSummary(result);
      })
      .catch(() => {
        if (!cancelled) setGuardSummary(null);
      });
    return () => {
      cancelled = true;
    };
  }, [cardId, apiBase, card?.frozen]);

  const cardFrozen = card?.frozen;
  useEffect(() => {
    if (!cardId) {
      setTransactions([]);
      return;
    }
    let cancelled = false;
    setTransactionsLoading(true);
    setTransactionsError(null);
    stackcardApi
      .getCardTransactions(apiBase, cardId)
      .then((result) => {
        if (cancelled) return;
        setTransactions(result.transactions);
        setTransactionsStale(result.stale);
        setTransactionsError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setTransactions([]);
        setTransactionsError(apiErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setTransactionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cardId, apiBase, cardFrozen]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth <= 720);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  useEffect(() => {
    if (!walletOpen && !revealOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setWalletOpen(false);
      setWalletData(null);
      setWalletError(null);
      setWalletLoading(false);
      setRevealOpen(false);
      setRevealData(null);
      setRevealError(null);
      setRevealLoading(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [walletOpen, revealOpen]);

  function handleLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = cardIdInput.trim();
    if (!id) return;
    setActionMessage(null);
    setActiveCardId(id);
    if (id === activeCardId) {
      void loadCard(id);
    }
  }

  async function handleFreezeToggle() {
    if (!card || actionBusy) return;
    const nextFrozen = !card.frozen;
    setActionBusy(nextFrozen ? "freeze" : "unfreeze");
    setActionMessage(null);
    try {
      const result = nextFrozen
        ? await stackcardApi.freezeCard(apiBase, card.id, newIdempotencyKey("freeze"))
        : await stackcardApi.unfreezeCard(apiBase, card.id, newIdempotencyKey("unfreeze"));
      setCard({ ...card, frozen: result.frozen, status: result.status });
      setActionMessage({
        tone: "success",
        text: result.frozen
          ? "Virtual card frozen. No new payments will be approved."
          : "Virtual card unfrozen. Payments are allowed again.",
      });
    } catch (err) {
      setActionMessage({ tone: "danger", text: apiErrorMessage(err) });
    } finally {
      setActionBusy(null);
    }
  }

  async function openWalletModal() {
    if (!card) return;
    setWalletOpen(true);
    setWalletLoading(true);
    setWalletError(null);
    setWalletData(null);
    try {
      const result = await stackcardApi.createWalletCode(
        apiBase,
        card.id,
        newIdempotencyKey("wallet"),
      );
      setWalletData(result);
    } catch (err) {
      if (isClientApiError(err, "virtual_card_switching_on")) {
        setWalletError("Your virtual card is still switching on. Try again in a moment.");
      } else if (isClientApiError(err, "wallet_not_supported")) {
        setWalletError("Online virtual cards can't be added to Apple Pay or Google Pay.");
      } else {
        setWalletError(apiErrorMessage(err));
      }
    } finally {
      setWalletLoading(false);
    }
  }

  function closeWalletModal() {
    setWalletOpen(false);
    setWalletData(null);
    setWalletError(null);
    setWalletLoading(false);
  }

  async function openRevealModal() {
    if (!card) return;
    setRevealOpen(true);
    setRevealLoading(true);
    setRevealError(null);
    setRevealData(null);
    try {
      const result = await stackcardApi.revealCard(apiBase, card.id);
      setRevealData(result);
    } catch (err) {
      if (isClientApiError(err, "virtual_card_switching_on")) {
        setRevealError("Your virtual card is still switching on. Try again in a moment.");
      } else {
        setRevealError(apiErrorMessage(err));
      }
    } finally {
      setRevealLoading(false);
    }
  }

  function closeRevealModal() {
    setRevealOpen(false);
    setRevealData(null);
    setRevealError(null);
    setRevealLoading(false);
  }

  const walletMethodLink = card?.wallet_method === "link" && card?.type !== "online";
  const walletReady =
    Boolean(walletMethodLink) && !activationPending && card?.status !== "failed";

  const sortedCodes = [...codes].sort(
    (a, b) => Date.parse(b.received_at) - Date.parse(a.received_at),
  );
  const latestCode = sortedCodes[0] ?? null;
  const latestWindow = latestCode ? codeWindow(latestCode.received_at, nowMs) : null;

  return (
    <div className="card-page">
      <header className="card-page-header">
        <div className="card-page-title">
          <div className="card-eyebrow-row">
            <span className="eyebrow">Virtual Card Control</span>
            {card ? (
              <Pill tone={cardStatusTone(card)} dot>
                {cardStatusLabel(card)}
              </Pill>
            ) : null}
          </div>
          <h1 className="page-title">Control your Solana virtual card</h1>
          <p className="page-lead">
            Watch your virtual card switch on, freeze or unfreeze it instantly, reveal details
            on demand, and add a standard virtual card to Apple Pay or Google Pay.
          </p>
        </div>
        <div className="balance-block" aria-live="polite">
          <span className="balance-label">Virtual Card Balance</span>
          <span className="balance-value mono">
            {card && !card.activation_pending ? formatUsd(card.balance_usd) : "—"}
          </span>
          <span className="balance-meta">
            {card
              ? `${cardTypeLabel(card)} · •••• ${card.last4 ?? "••••"}`
              : "No virtual card loaded"}
          </span>
        </div>
      </header>

      <section className="surface-panel selector-bar">
        <form className="lookup-form" onSubmit={handleLookup}>
          <div className="field lookup-field">
            <label className="field-label" htmlFor="card-id">
              <span>Virtual card ID</span>
              <span className="field-hint-inline">Live Solana mainnet</span>
            </label>
            <input
              id="card-id"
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
            disabled={!ready || !cardIdInput.trim() || loading}
          >
            {loading ? <Spinner /> : null}
            Load Virtual Card
          </button>
        </form>
        {recentCards.length > 0 ? (
          <div className="recent-row">
            <span className="field-hint">Your virtual cards</span>
            <div className="chip-row">
              {recentCards.slice(0, 6).map((recent) => (
                <button
                  key={recent.id}
                  type="button"
                  className="chip-btn mono"
                  aria-pressed={activeCardId === recent.id}
                  onClick={() => {
                    setCardIdInput(recent.id);
                    setActiveCardId(recent.id);
                  }}
                >
                  {recent.last4 ? `•••• ${recent.last4}` : shorten(recent.id, 8, 4)}
                  <span>· {cardTypeLabel(recent)}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {!activeCardId ? (
        <section className="surface-panel empty-state">
          <span className="empty-icon">
            <IconCard width={22} height={22} />
          </span>
          <h2>No virtual card loaded yet</h2>
          <p>
            Issue a virtual card from Fund &amp; Issue, or paste a virtual card ID above to
            inspect it.
          </p>
          <Link href="/fund" className="btn btn-gold">
            Issue a Virtual Card
            <IconArrowRight width={15} height={15} />
          </Link>
        </section>
      ) : loading && !card ? (
        <section className="surface-panel loading-state" aria-live="polite">
          <Spinner size={18} />
          <div>
            <strong>Loading your virtual card details…</strong>
            <p className="field-hint">Checking balance, status, and activation state.</p>
          </div>
        </section>
      ) : busyMessage ? (
        <section className="surface-panel loading-state" aria-live="polite">
          <Spinner size={18} />
          <div>
            <strong>Loading your virtual card details…</strong>
            <p className="field-hint">{busyMessage}</p>
          </div>
        </section>
      ) : notFound ? (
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
            <button type="button" className="btn btn-outline" onClick={() => void loadCard(activeCardId)}>
              <IconRefresh width={14} height={14} />
              Try Again
            </button>
          </div>
        </section>
      ) : error && !card ? (
        <section className="surface-panel stack-sm">
          <Alert tone="danger" title="Couldn't load this virtual card">
            {error}
          </Alert>
          <div className="button-row">
            <button type="button" className="btn btn-outline" onClick={() => void loadCard(activeCardId)}>
              <IconRefresh width={14} height={14} />
              Retry
            </button>
          </div>
        </section>
      ) : card ? (
        <div className="card-control-grid">
          <div className="card-stage-column">
            <section className="surface-panel card-stage-panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Your Virtual Card</h2>
                  <p className="panel-sub">
                    {cardTypeLabel(card)} · {shorten(card.id, 10, 6)}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void loadCard(card.id)}
                  disabled={loading}
                >
                  <IconRefresh width={14} height={14} />
                  Refresh
                </button>
              </div>

              <div className="card-stage">
                <VirtualCard
                  last4={card.last4}
                  expiry={card.expiry}
                  holderName={card.name ?? "STACKCARD MEMBER"}
                  balanceUsd={card.balance_usd}
                  showBalance
                  activationPending={card.activation_pending}
                  frozen={card.frozen}
                />
              </div>

              {card.activation_pending ? (
                <Alert tone="info" title="Switching on…">
                  Vibed switches a new virtual card on a few minutes after its first top-up.
                  This page refreshes automatically every 20 seconds.
                </Alert>
              ) : null}

              {card.status === "failed" ? (
                <Alert tone="danger" title="Virtual card failed">
                  Vibed did not switch this virtual card on. Its price and top-up are refunded
                  to the API balance. Issue a new virtual card.
                </Alert>
              ) : null}

              {card.frozen && !card.activation_pending ? (
                <Alert tone="warn" title="Virtual card frozen">
                  New payments are blocked. Unfreeze the virtual card when you are ready.
                </Alert>
              ) : null}
              {card.frozen && capExceededFreeze ? (
                <Alert tone="warn" title="Raise the cap before unfreezing">
                  This virtual card reached its daily or lifetime cap. Update and save the cap in
                  <Link href="/guard" className="text-link"> Spend Guard</Link> before unfreezing.
                </Alert>
              ) : null}

              {actionMessage ? (
                <Alert tone={actionMessage.tone}>{actionMessage.text}</Alert>
              ) : null}

              {error && card ? (
                <Alert tone="danger" title="Refresh failed">
                  {error}
                </Alert>
              ) : null}

              <div className="card-actions-row">
                <button
                  type="button"
                  className={`btn ${card.frozen ? "btn-gold" : "btn-danger-outline"}`}
                  onClick={handleFreezeToggle}
                  disabled={actionBusy !== null || card.status === "failed"}
                >
                  {actionBusy ? <Spinner /> : <IconSnow width={15} height={15} />}
                  {actionBusy === "freeze"
                    ? "Freezing Virtual Card…"
                    : actionBusy === "unfreeze"
                      ? "Unfreezing Virtual Card…"
                      : card.frozen
                        ? "Unfreeze Virtual Card"
                        : "Freeze Virtual Card"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={openRevealModal}
                  disabled={card.activation_pending || card.status === "failed"}
                >
                  <IconEye width={15} height={15} />
                  Reveal Virtual Card Details
                </button>
              </div>

              <button
                type="button"
                className="btn btn-gold btn-lg btn-block"
                onClick={openWalletModal}
                disabled={!walletReady}
                title={
                  walletReady
                    ? undefined
                    : "Available once this standard virtual card finishes switching on."
                }
              >
                <IconWallet width={17} height={17} />
                Add to Apple Pay / Google Pay
              </button>

              {!walletMethodLink && !card.activation_pending ? (
                <p className="field-hint">
                  Online virtual cards stay online-only and can’t be added to Apple Pay or
                  Google Pay.
                </p>
              ) : null}
              {walletMethodLink && !walletReady ? (
                <p className="field-hint">
                  Apple Pay / Google Pay unlocks once this virtual card finishes switching on.
                </p>
              ) : null}

              <div className="card-meta-grid">
                <div className="meta-cell">
                  <span className="meta-label">Last 4</span>
                  <span className="meta-value mono">{card.last4 ?? "••••"}</span>
                </div>
                <div className="meta-cell">
                  <span className="meta-label">Expiry</span>
                  <span className="meta-value mono">{card.expiry ?? "••/••"}</span>
                </div>
                <div className="meta-cell">
                  <span className="meta-label">Virtual card type</span>
                  <span className="meta-value">{cardTypeLabel(card)}</span>
                </div>
                <div className="meta-cell">
                  <span className="meta-label">Wallet method</span>
                  <span className="meta-value">
                    {card.wallet_method === "link" ? "Apple Pay / Google Pay" : "Online checkout"}
                  </span>
                </div>
                <div className="meta-cell">
                  <span className="meta-label">Reference (auto-generated)</span>
                  <span className="meta-value mono">{card.client_ref ?? clientRef}</span>
                </div>
                <div className="meta-cell">
                  <span className="meta-label">Balance read</span>
                  <span className="meta-value mono">
                    {card.balance_as_of ? formatTime(card.balance_as_of) : "Live"}
                  </span>
                </div>
              </div>
            </section>
          </div>

          <div className="card-side-column">
            <section className="surface-panel code-panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">3DS Verification Code</h2>
                  <p className="panel-sub">One-time codes from the last 30 minutes.</p>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void loadCodes(card.id)}
                  disabled={codesLoading || card.activation_pending}
                >
                  <IconRefresh width={14} height={14} />
                  Refresh
                </button>
              </div>

              {codesError ? <Alert tone="info">{codesError}</Alert> : null}
              {codesLoading && codes.length === 0 ? (
                <div className="quote-loading">
                  <Spinner />
                  <div>Loading 3DS verification codes…</div>
                </div>
              ) : latestCode && latestWindow ? (
                <div className="code-feature">
                  <div className="code-feature-head">
                    <div>
                      <span className="code-kind">{formatCodeKind(latestCode.kind)}</span>
                      <div className="code-big mono">{latestCode.code}</div>
                      <span className="field-hint">
                        Received {formatTime(latestCode.received_at)} local ·{" "}
                        {relativeTime(latestCode.received_at, nowMs)}
                      </span>
                    </div>
                    <CopyButton value={latestCode.code} label="Copy Code" copiedLabel="Copied" />
                  </div>
                  <div className="code-expiry">
                    <div
                      className="code-expiry-track"
                      role="progressbar"
                      aria-label="3DS verification code window"
                      aria-valuenow={Math.round(latestWindow.percent)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <span
                        className="code-expiry-fill"
                        style={{ width: `${latestWindow.percent}%` }}
                      />
                    </div>
                    <span className="code-expiry-copy mono">
                      {latestWindow.expired
                        ? "Code window expired"
                        : `Expires in ${formatCountdown(latestWindow.remainingMs)}`}
                    </span>
                  </div>
                  {sortedCodes.length > 1 ? (
                    <div className="code-mini-list">
                      {sortedCodes.slice(1, 4).map((entry, index) => (
                        <div className="code-mini-row" key={`${entry.code}-${entry.received_at}-${index}`}>
                          <span className="mono">{entry.code}</span>
                          <span className="field-hint">{formatCodeKind(entry.kind)}</span>
                          <CopyButton value={entry.code} label="Copy" />
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="empty-copy">
                  No 3DS verification codes yet. Online payment checks appear here the moment
                  they arrive.
                </p>
              )}
              <p className="field-hint">
                Apple Pay and Google Pay need no code. Never share a 3DS code outside the
                checkout page.
              </p>
            </section>

            <section className="surface-panel guard-quick-panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Spend Guard</h2>
                  <p className="panel-sub">
                    {guardSummary?.persisted
                      ? "Rules saved for this virtual card"
                      : "Suggested defaults · not yet saved"}
                  </p>
                </div>
                <IconShield width={18} height={18} className="panel-icon-gold" />
              </div>
              {guardSummary ? (
                <>
                  <div className="quote-rows">
                    <div className="quote-row">
                      <span>Per-transaction cap</span>
                      <span className="mono">
                        {formatUsd(guardSummary.rules.singleChargeLimitUsd)}
                      </span>
                    </div>
                    <div className="quote-row">
                      <span>Daily cap</span>
                      <span className="mono">
                        {guardSummary.rules.dailyCapUsd === null
                          ? "Disabled"
                          : formatUsd(guardSummary.rules.dailyCapUsd)}
                      </span>
                    </div>
                    <div className="quote-row">
                      <span>Lifetime cap</span>
                      <span className="mono">
                        {formatUsd(guardSummary.rules.cumulativeCapUsd)}
                      </span>
                    </div>
                    <div className="quote-row">
                      <span>Spend so far</span>
                      <span className="mono">
                        {formatUsd(guardSummary.spend.cumulativeSpendUsd)}
                      </span>
                    </div>
                  </div>
                  <Link href="/guard" className="btn btn-outline btn-block">
                    Open Spend Guard
                    <IconArrowRight width={14} height={14} />
                  </Link>
                </>
              ) : (
                <div className="stack-sm">
                  <p className="field-hint">Set caps and merchant rules for this virtual card.</p>
                  <Link href="/guard" className="btn btn-outline btn-block">
                    Open Spend Guard
                    <IconArrowRight width={14} height={14} />
                  </Link>
                </div>
              )}
            </section>

            <section className="surface-panel activity-panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Recent Virtual Card Activity</h2>
                  <p className="panel-sub">
                    {transactionsStale
                      ? "Cached from Vibed · refreshing soon"
                      : "Purchases, declines, and top-ups from Vibed"}
                  </p>
                </div>
              </div>

              {transactionsLoading && transactions.length === 0 ? (
                <div className="quote-loading">
                  <Spinner />
                  <div>Loading virtual card activity…</div>
                </div>
              ) : transactionsError ? (
                <Alert tone="warn">{transactionsError}</Alert>
              ) : transactions.length === 0 ? (
                <p className="empty-copy">
                  No virtual card activity yet. Purchases and top-ups will appear here.
                </p>
              ) : (
                <div className="activity-table-wrap">
                  <table className="activity-table">
                    <thead>
                      <tr>
                        <th scope="col">Date</th>
                        <th scope="col">Description</th>
                        <th scope="col">Status</th>
                        <th scope="col" className="align-right">
                          Amount
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {transactions.slice(0, 8).map((transaction) => (
                        <tr key={transaction.id}>
                          <td className="mono activity-date" data-label="Date">
                            {formatActivityDate(transaction.date)}
                          </td>
                          <td data-label="Description">
                            <div className="activity-merchant">{transaction.description}</div>
                            {transaction.declineReason ? (
                              <div className="field-hint">{transaction.declineReason}</div>
                            ) : null}
                          </td>
                          <td data-label="Status">
                            <Pill tone={transactionTone(transaction.status)}>
                              {transaction.status}
                            </Pill>
                          </td>
                          <td
                            className={`mono align-right ${
                              transaction.amountUsd < 0 ? "amount-out" : "amount-in"
                            }`}
                            data-label="Amount"
                          >
                            {transaction.amountUsd < 0 ? "−" : "+"}
                            {formatUsd(Math.abs(transaction.amountUsd))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}

      {revealOpen ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeRevealModal();
          }}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reveal-modal-title"
          >
            <div className="modal-head">
              <div>
                <span className="eyebrow">Sensitive · on demand</span>
                <h2 id="reveal-modal-title" className="modal-title">
                  Reveal Virtual Card Details
                </h2>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={closeRevealModal}
                aria-label="Close virtual card details"
              >
                <IconClose width={16} height={16} />
              </button>
            </div>

            {revealLoading ? (
              <div className="quote-loading">
                <Spinner size={18} />
                <div>
                  <strong>Fetching virtual card details…</strong>
                  <p className="field-hint">Never stored by StackCard.</p>
                </div>
              </div>
            ) : null}

            {revealError ? (
              <Alert tone="danger" title="Couldn't reveal virtual card details">
                {revealError}
              </Alert>
            ) : null}

            {revealData ? (
              <div className="stack-sm">
                {revealData.details_url ? (
                  <>
                    <Alert tone="info">
                      Vibed provides a single-use secure page for this virtual card.
                    </Alert>
                    <a
                      className="btn btn-gold btn-block"
                      href={revealData.details_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open Secure Virtual Card Details
                      <IconExternal width={14} height={14} />
                    </a>
                  </>
                ) : null}

                {revealData.number ? (
                  <div className="reveal-grid">
                    <div className="reveal-field reveal-field-wide">
                      <span className="meta-label">Virtual card number</span>
                      <div className="reveal-value-row">
                        <span className="reveal-value mono">
                          {formatCardNumber(revealData.number)}
                        </span>
                        <CopyButton value={revealData.number} label="Copy Number" />
                      </div>
                    </div>
                    <div className="reveal-field">
                      <span className="meta-label">Expiry</span>
                      <span className="reveal-value mono">{revealData.expiry ?? "—"}</span>
                    </div>
                    <div className="reveal-field">
                      <span className="meta-label">CVV</span>
                      <div className="reveal-value-row">
                        <span className="reveal-value mono">{revealData.cvv ?? "—"}</span>
                        {revealData.cvv ? <CopyButton value={revealData.cvv} label="Copy CVV" /> : null}
                      </div>
                    </div>
                    {revealData.billing_address ? (
                      <div className="reveal-field reveal-field-wide">
                        <span className="meta-label">Billing address</span>
                        <span className="reveal-value reveal-address">
                          {revealData.billing_address}
                        </span>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <p className="field-hint">
                  These virtual card details are held only while this dialog is open. Close it
                  when you are finished.
                </p>
              </div>
            ) : null}

            <div className="button-row">
              <button type="button" className="btn btn-outline" onClick={closeRevealModal}>
                Hide Virtual Card Details
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {walletOpen ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeWalletModal();
          }}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wallet-modal-title"
          >
            <div className="modal-head">
              <div>
                <span className="eyebrow">Apple Pay · Google Pay</span>
                <h2 id="wallet-modal-title" className="modal-title">
                  Add your virtual card to a wallet
                </h2>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={closeWalletModal}
                aria-label="Close wallet modal"
              >
                <IconClose width={16} height={16} />
              </button>
            </div>

            {walletLoading ? (
              <div className="quote-loading">
                <Spinner size={18} />
                <div>
                  <strong>Preparing a fresh wallet link…</strong>
                  <p className="field-hint">
                    This link is personal, short-lived, and never stored by StackCard.
                  </p>
                </div>
              </div>
            ) : null}

            {walletError ? (
              <Alert tone="danger" title="Couldn't prepare the wallet link">
                {walletError}
              </Alert>
            ) : null}

            {walletData?.status === "link" && walletData.wallet_link ? (
              <>
                {isMobile ? (
                  <div className="stack-sm">
                    <p className="field-hint">
                      Open this link on your phone to add the virtual card to Apple Wallet or
                      Google Wallet.
                    </p>
                    <a
                      className="btn btn-gold btn-lg btn-block"
                      href={walletData.wallet_link}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open Apple Wallet / Google Pay
                      <IconExternal width={15} height={15} />
                    </a>
                  </div>
                ) : (
                  <div className="wallet-qr-block">
                    {walletData.wallet_qr_data_url ? (
                      <div
                        className="qr-frame wallet-qr"
                        role="img"
                        aria-label="QR code to add this virtual card to Apple Pay or Google Pay"
                      >
                        <span
                          className="qr-image"
                          style={{
                            width: 240,
                            height: 240,
                            backgroundImage: `url("${walletData.wallet_qr_data_url}")`,
                          }}
                        />
                      </div>
                    ) : (
                      <Alert tone="warn">
                        QR unavailable. Open the wallet link on your phone.
                      </Alert>
                    )}
                    <p className="field-hint">
                      Scan with your phone camera to open Apple Wallet or Google Wallet and add
                      this virtual card. Opened on a computer, the link can’t add the virtual
                      card.
                    </p>
                  </div>
                )}
                {walletData.note ? <p className="field-hint">{walletData.note}</p> : null}
                <p className="field-hint">
                  This personal link is short-lived and never stored by StackCard. Close this
                  window to discard it.
                </p>
              </>
            ) : null}

            {walletData?.status === "manual" ? (
              <div className="stack-sm">
                <Alert tone="info" title="Add this virtual card by hand">
                  {walletData.note ??
                    "Add this virtual card manually in Apple Wallet or Google Wallet using the virtual card details."}
                </Alert>
                <p className="field-hint">
                  Open Apple Wallet or Google Wallet and add the virtual card using the details
                  from Reveal Virtual Card Details. Any verification code arrives in the 3DS
                  Verification Code panel.
                </p>
              </div>
            ) : null}

            {walletData?.status &&
            walletData.status !== "link" &&
            walletData.status !== "manual" ? (
              <Alert tone="warn">
                {walletData.note ?? "Unexpected wallet link status."}
              </Alert>
            ) : null}

            <div className="button-row">
              <button type="button" className="btn btn-outline" onClick={closeWalletModal}>
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

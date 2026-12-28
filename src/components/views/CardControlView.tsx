"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type {
  SanitizedCard,
  VerificationCode,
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
  IconLock,
  IconRefresh,
  IconWallet,
} from "@/components/icons";
import { useSession } from "@/components/session";

function cardTypeLabel(card: SanitizedCard): string {
  if (card.type === "online") return "Online virtual card";
  if (card.type === "standard") return "Standard virtual card";
  return "Virtual card";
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

  const [walletOpen, setWalletOpen] = useState(false);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [walletData, setWalletData] = useState<WalletCodeResponse | null>(null);
  const [isMobile, setIsMobile] = useState(false);

  const lookupRequestRef = useRef(0);

  useEffect(() => {
    if (!ready) return;
    const urlCard = new URLSearchParams(window.location.search).get("card")?.trim();
    if (urlCard && urlCard !== activeCardId) {
      setActiveCardId(urlCard);
    }
  }, [ready, activeCardId, setActiveCardId]);

  useEffect(() => {
    if (activeCardId) {
      setCardIdInput(activeCardId);
    }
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
    async (cardId: string, silent = false) => {
      if (!silent) {
        setCodesLoading(true);
        setCodesError(null);
      }
      try {
        const result = await stackcardApi.getCodes(apiBase, cardId);
        setCodes(result.codes);
        setCodesError(null);
      } catch (err) {
        setCodes([]);
        if (
          isClientApiError(err, "virtual_card_not_ready") ||
          isClientApiError(err, "virtual_card_switching_on")
        ) {
          setCodesError("Verification codes appear once your virtual card is active.");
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
    const timer = setInterval(() => setNowMs(Date.now()), 10000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth <= 720);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  useEffect(() => {
    if (!walletOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setWalletOpen(false);
        setWalletData(null);
        setWalletError(null);
        setWalletLoading(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [walletOpen]);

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
        setWalletError("Online virtual cards can’t be added to Apple Pay or Google Pay.");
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

  const walletMethodLink =
    card?.wallet_method === "link" && card?.type !== "online";
  const walletReady =
    Boolean(walletMethodLink) && !activationPending && card?.status !== "failed";

  return (
    <div className="page">
      <header className="page-head">
        <span className="eyebrow">Virtual card control</span>
        <h1 className="page-title">Control your virtual card</h1>
        <p className="page-lead">
          Watch your virtual card switch on, freeze or unfreeze it instantly, read 3-D Secure
          codes, and add a standard virtual card to Apple Pay or Google Pay.
        </p>
      </header>

      <section className="panel panel-pad lookup-panel stack-sm">
        <form className="lookup-form" onSubmit={handleLookup}>
          <div className="field lookup-field">
            <label className="field-label" htmlFor="card-id">
              <span>Virtual card ID</span>
              <span className="field-hint-inline">
                {apiBase === "/api/sandbox" ? "Sandbox vbd_test_" : "Live vbd_live_"}
              </span>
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
            className="btn btn-primary"
            disabled={!ready || !cardIdInput.trim() || loading}
          >
            {loading ? <Spinner /> : null}
            Load virtual card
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
                  className="chip-btn"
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
        <section className="panel panel-pad empty-state">
          <span className="empty-icon">
            <IconCard width={24} height={24} />
          </span>
          <h2>No virtual card loaded yet</h2>
          <p>
            Issue a virtual card from Fund &amp; Issue, or paste a virtual card ID above to
            inspect it.
          </p>
          <Link href="/" className="btn btn-primary">
            Issue a virtual card
            <IconArrowRight width={15} height={15} />
          </Link>
        </section>
      ) : loading && !card ? (
        <section className="panel panel-pad loading-state" aria-live="polite">
          <Spinner size={18} />
          <div>
            <strong>Loading your virtual card details…</strong>
            <p className="field-hint">Checking balance, status, and activation state.</p>
          </div>
        </section>
      ) : busyMessage ? (
        <section className="panel panel-pad loading-state" aria-live="polite">
          <Spinner size={18} />
          <div>
            <strong>Loading your virtual card details…</strong>
            <p className="field-hint">{busyMessage}</p>
          </div>
        </section>
      ) : notFound ? (
        <section className="panel panel-pad empty-state">
          <span className="empty-icon">
            <IconCard width={24} height={24} />
          </span>
          <h2>Virtual card not found</h2>
          <p>
            We couldn’t find that virtual card in this mode. Check the virtual card ID, switch
            mode, or issue a new virtual card.
          </p>
          <div className="button-row">
            <Link href="/" className="btn btn-primary">
              Issue a virtual card
            </Link>
            <button
              type="button"
              className="btn"
              onClick={() => void loadCard(activeCardId)}
            >
              <IconRefresh width={14} height={14} />
              Try again
            </button>
          </div>
        </section>
      ) : error && !card ? (
        <section className="panel panel-pad stack-sm">
          <Alert tone="danger" title="Couldn’t load this virtual card">
            {error}
          </Alert>
          <div className="button-row">
            <button
              type="button"
              className="btn"
              onClick={() => void loadCard(activeCardId)}
            >
              <IconRefresh width={14} height={14} />
              Retry
            </button>
          </div>
        </section>
      ) : card ? (
        <div className="card-layout">
          <div className="stack">
            <section className="panel panel-pad stack">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Virtual card</h2>
                  <p className="panel-sub">
                    {cardTypeLabel(card)} · {shorten(card.id, 10, 6)}
                  </p>
                </div>
                <div className="button-row">
                  <Pill tone={cardStatusTone(card)} dot>
                    {cardStatusLabel(card)}
                  </Pill>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => void loadCard(card.id)}
                    disabled={loading}
                  >
                    <IconRefresh width={14} height={14} />
                    Refresh
                  </button>
                </div>
              </div>

              <div className="vcard-wrap">
                <div className="vcard" data-frozen={card.frozen}>
                  <div className="vcard-top">
                    <span className="vcard-brand">
                      <span className="vcard-brand-dot" aria-hidden="true" />
                      StackCard
                    </span>
                    <span className="vcard-label">Virtual card</span>
                  </div>
                  <div className="vcard-mid">
                    <span className="vcard-chip" aria-hidden="true" />
                    <div className="vcard-number">
                      ••••&nbsp;&nbsp;••••&nbsp;&nbsp;••••&nbsp;&nbsp;{card.last4 ?? "••••"}
                    </div>
                  </div>
                  <div className="vcard-bottom">
                    <div>
                      <div className="vcard-meta-label">Expiry</div>
                      <div className="vcard-meta-value">{card.expiry ?? "••/••"}</div>
                    </div>
                    <div>
                      <div className="vcard-meta-label">Type</div>
                      <div className="vcard-meta-value">
                        {card.type === "online" ? "Online" : card.type === "standard" ? "Standard" : "Virtual"}
                      </div>
                    </div>
                    <div>
                      <div className="vcard-meta-label">Balance</div>
                      <div className="vcard-meta-value">
                        {card.activation_pending ? "—" : formatUsd(card.balance_usd)}
                      </div>
                    </div>
                  </div>
                  {card.activation_pending ? (
                    <div className="vcard-switching">
                      <span className="switching-pill">
                        <Spinner size={15} />
                        Switching on…
                      </span>
                    </div>
                  ) : null}
                </div>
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

              {actionMessage ? (
                <Alert tone={actionMessage.tone}>{actionMessage.text}</Alert>
              ) : null}

              {error && card ? (
                <Alert tone="danger" title="Refresh failed">
                  {error}
                </Alert>
              ) : null}

              <div className="button-row">
                <button
                  type="button"
                  className={`btn ${card.frozen ? "btn-primary" : "btn-danger"}`}
                  onClick={handleFreezeToggle}
                  disabled={actionBusy !== null || card.status === "failed"}
                >
                  {actionBusy ? <Spinner /> : null}
                  {actionBusy === "freeze"
                    ? "Freezing virtual card…"
                    : actionBusy === "unfreeze"
                      ? "Unfreezing virtual card…"
                      : card.frozen
                        ? "Unfreeze virtual card"
                        : "Freeze virtual card"}
                </button>
                {walletMethodLink ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={openWalletModal}
                    disabled={!walletReady}
                    title={
                      walletReady
                        ? undefined
                        : "Available once this virtual card finishes switching on."
                    }
                  >
                    <IconWallet width={16} height={16} />
                    Add to Apple Pay / Google Pay
                  </button>
                ) : null}
              </div>

              {!walletMethodLink && !card.activation_pending ? (
                <p className="field-hint">
                  Online virtual cards stay online-only and can’t be added to Apple Pay or
                  Google Pay.
                </p>
              ) : null}
              {walletMethodLink && !walletReady ? (
                <p className="field-hint">
                  The Apple Pay / Google Pay link unlocks once this virtual card finishes
                  switching on.
                </p>
              ) : null}

              <div className="stat-grid">
                <div className="stat">
                  <span className="stat-label">Balance</span>
                  <span className="stat-value">
                    {card.activation_pending ? "—" : formatUsd(card.balance_usd)}
                  </span>
                </div>
                <div className="stat">
                  <span className="stat-label">Status</span>
                  <span className="stat-value">{cardStatusLabel(card)}</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Last 4</span>
                  <span className="stat-value mono">{card.last4 ?? "••••"}</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Virtual card type</span>
                  <span className="stat-value">{cardTypeLabel(card)}</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Wallet method</span>
                  <span className="stat-value">
                    {card.wallet_method === "link"
                      ? "Apple Pay / Google Pay"
                      : "Online checkout"}
                  </span>
                </div>
                <div className="stat">
                  <span className="stat-label">Client ref</span>
                  <span className="stat-value mono">{card.client_ref ?? clientRef}</span>
                </div>
              </div>
              {card.balance_as_of ? (
                <p className="field-hint">
                  Balance last read by Vibed at {formatTime(card.balance_as_of)} local.
                </p>
              ) : null}
            </section>
          </div>

          <div className="stack">
            <section className="panel panel-pad stack">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Verification codes</h2>
                  <p className="panel-sub">One-time codes from the last 30 minutes.</p>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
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
                  <div>Loading verification codes…</div>
                </div>
              ) : codes.length === 0 ? (
                <p className="empty-copy">
                  No verification codes yet. 3-D Secure checks and wallet verification codes for
                  this virtual card appear here the moment they arrive.
                </p>
              ) : (
                <div className="code-list">
                  {codes.map((entry, index) => (
                    <div
                      className="code-row"
                      key={`${entry.code}-${entry.received_at}-${index}`}
                    >
                      <div>
                        <div className="code-value">{entry.code}</div>
                        <div className="field-hint">
                          {formatCodeKind(entry.kind)} · {formatTime(entry.received_at)} local ·{" "}
                          {relativeTime(entry.received_at, nowMs)}
                        </div>
                      </div>
                      <CopyButton value={entry.code} label="Copy code" />
                    </div>
                  ))}
                </div>
              )}
              <p className="field-hint">
                Apple Pay and Google Pay need no code. Never share a 3-D Secure code outside
                the checkout page.
              </p>
            </section>

            <section className="panel panel-pad stack">
              <h2 className="panel-title">Wallet &amp; security</h2>
              <div className="wallet-status">
                <IconLock width={18} height={18} />
                <div>
                  <strong>
                    {walletMethodLink
                      ? "Apple Pay / Google Pay ready"
                      : "Online virtual card"}
                  </strong>
                  <p className="field-hint">
                    {walletMethodLink
                      ? "Generate a fresh wallet link inside the modal. StackCard never stores wallet links."
                      : "This virtual card pays online only. Add a standard virtual card to use Apple Pay or Google Pay."}
                  </p>
                </div>
              </div>
              {walletMethodLink ? (
                <button
                  type="button"
                  className="btn"
                  onClick={openWalletModal}
                  disabled={!walletReady}
                >
                  <IconWallet width={16} height={16} />
                  Add virtual card to wallet
                </button>
              ) : (
                <Link href="/" className="btn">
                  Issue a standard virtual card
                </Link>
              )}
            </section>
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
              <Alert tone="danger" title="Couldn’t prepare the wallet link">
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
                      className="btn btn-primary btn-lg btn-block"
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
                  Open Apple Wallet (+, Debit or Credit Card) or Google Wallet (Add to Wallet,
                  Payment card) and enter the virtual card details. Any verification code
                  arrives in the Verification codes panel.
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
              <button type="button" className="btn btn-ghost" onClick={closeWalletModal}>
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

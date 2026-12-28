"use client";

import { useEffect, useRef } from "react";
import { BrandMark } from "@/components/icons";
import { formatUsd } from "@/lib/display";

export type VirtualCardProps = {
  last4?: string | null;
  expiry?: string | null;
  holderName?: string | null;
  balanceUsd?: number | null;
  showBalance?: boolean;
  activationPending?: boolean;
  frozen?: boolean;
  className?: string;
  ariaLabel?: string;
};

export function VirtualCard({
  last4,
  expiry,
  holderName,
  balanceUsd,
  showBalance = false,
  activationPending = false,
  frozen = false,
  className = "",
  ariaLabel,
}: VirtualCardProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const tiltRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = frameRef.current;
    const tilt = tiltRef.current;
    if (!frame || !tilt) return;

    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!finePointer || reducedMotion) return;

    const target = { x: 0, y: 0, active: false };
    const current = { x: 0, y: 0 };
    let raf: number | null = null;

    const apply = () => {
      tilt.style.setProperty("--tilt-x", `${(-current.y * 8).toFixed(2)}deg`);
      tilt.style.setProperty("--tilt-y", `${(current.x * 8).toFixed(2)}deg`);
      tilt.style.setProperty("--spot-x", `${Math.round((0.5 + current.x) * 100)}%`);
      tilt.style.setProperty("--spot-y", `${Math.round((0.5 + current.y) * 100)}%`);
    };

    const tick = () => {
      current.x += (target.x - current.x) * 0.12;
      current.y += (target.y - current.y) * 0.12;
      apply();
      const settled =
        Math.abs(target.x - current.x) < 0.002 &&
        Math.abs(target.y - current.y) < 0.002;
      if (settled && !target.active) {
        current.x = 0;
        current.y = 0;
        apply();
        raf = null;
        return;
      }
      raf = requestAnimationFrame(tick);
    };

    const schedule = () => {
      if (raf === null) raf = requestAnimationFrame(tick);
    };

    const onPointerMove = (event: PointerEvent) => {
      const rect = frame.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = Math.min(0.5, Math.max(-0.5, (event.clientX - rect.left) / rect.width - 0.5));
      const y = Math.min(0.5, Math.max(-0.5, (event.clientY - rect.top) / rect.height - 0.5));
      target.x = x;
      target.y = y;
      target.active = true;
      frame.dataset.hover = "true";
      schedule();
    };

    const onPointerLeave = () => {
      target.x = 0;
      target.y = 0;
      target.active = false;
      frame.dataset.hover = "false";
      schedule();
    };

    frame.addEventListener("pointermove", onPointerMove);
    frame.addEventListener("pointerleave", onPointerLeave);
    apply();

    return () => {
      frame.removeEventListener("pointermove", onPointerMove);
      frame.removeEventListener("pointerleave", onPointerLeave);
      if (raf !== null) cancelAnimationFrame(raf);
    };
  }, []);

  const visibleLast4 = last4 ?? "4829";
  const visibleExpiry = expiry ?? "12/29";
  const visibleHolder = holderName ?? "STACKCARD MEMBER";
  const state = activationPending ? "switching" : frozen ? "frozen" : "active";
  const label =
    ariaLabel ??
    `StackCard virtual card ending ${visibleLast4}, ${state}, expires ${visibleExpiry}`;

  return (
    <div className={`vc-stage ${className}`} data-state={state}>
      <div className="vc-shadow" aria-hidden="true" />
      <div
        ref={frameRef}
        className="vc-frame"
        role="img"
        aria-label={label}
        data-frozen={frozen ? "true" : "false"}
        data-switching={activationPending ? "true" : "false"}
      >
        <div className="vc-float">
          <div ref={tiltRef} className="vc-tilt">
            <div className="vc-card">
              <div className="vc-surface">
                <div className="vc-sheen" aria-hidden="true" />
                <div className="vc-spotlight" aria-hidden="true" />
                <div className="vc-brushed" aria-hidden="true" />

                <div className="vc-top">
                  <div className="vc-brand">
                    <BrandMark className="vc-brand-mark" />
                    <span className="vc-brand-name">STACKCARD</span>
                  </div>
                  <span className="vc-type-pill">VIRTUAL CARD</span>
                </div>

                <div className="vc-mid">
                  <div className="vc-chip" aria-hidden="true">
                    <span className="vc-chip-line vc-chip-line-a" />
                    <span className="vc-chip-line vc-chip-line-b" />
                    <span className="vc-chip-pad" />
                  </div>
                  <svg
                    className="vc-contactless"
                    width="22"
                    height="22"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M7 8.5a7.5 7.5 0 0 1 0 7M10.5 6.5a11 11 0 0 1 0 11M14 4.5a14.5 14.5 0 0 1 0 15"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>

                <div className="vc-number">
                  ••••&nbsp;&nbsp;••••&nbsp;&nbsp;••••&nbsp;&nbsp;{visibleLast4}
                </div>

                <div className="vc-bottom">
                  <div className="vc-field vc-field-holder">
                    <span className="vc-label">VIRTUAL CARD HOLDER</span>
                    <span className="vc-value">{visibleHolder}</span>
                  </div>
                  <div className="vc-meta-group">
                    <div className="vc-field">
                      <span className="vc-label">EXP</span>
                      <span className="vc-value">{visibleExpiry}</span>
                    </div>
                    <div className="vc-field">
                      <span className="vc-label">CURRENCY</span>
                      <span className="vc-value">USD</span>
                    </div>
                    {showBalance ? (
                      <div className="vc-field vc-field-balance">
                        <span className="vc-label">BALANCE</span>
                        <span className="vc-value vc-value-balance">
                          {activationPending ? "—" : formatUsd(balanceUsd)}
                        </span>
                      </div>
                    ) : null}
                  </div>
                </div>

                {activationPending ? (
                  <div className="vc-switching">
                    <span className="vc-switching-pill">
                      <span className="spinner" aria-hidden="true" />
                      Switching on…
                    </span>
                  </div>
                ) : null}

                {frozen ? (
                  <div className="vc-frozen">
                    <span className="vc-frozen-pill">Frozen</span>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

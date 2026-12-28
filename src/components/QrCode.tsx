"use client";

import { useEffect, useState } from "react";

export function QrCode({
  value,
  size = 168,
  label,
}: {
  value: string;
  size?: number;
  label: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setSrc(null);
    setFailed(false);
    if (!value) return;
    import("qrcode")
      .then((module) =>
        module.default.toDataURL(value, {
          errorCorrectionLevel: "M",
          margin: 1,
          width: size * 2,
          color: { dark: "#071018", light: "#ffffff" },
        }),
      )
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  return (
    <div
      className="qr-frame"
      style={{ width: size + 18, height: size + 18 }}
      role="img"
      aria-label={label}
    >
      {src ? (
        <span
          className="qr-image"
          style={{
            width: size,
            height: size,
            backgroundImage: `url("${src}")`,
          }}
        />
      ) : (
        <span className="qr-placeholder">
          {failed ? "QR unavailable" : "Generating QR…"}
        </span>
      )}
    </div>
  );
}

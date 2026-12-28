import { NextResponse } from "next/server";
import QRCode from "qrcode";
import type { WalletCodeResponse } from "@/lib/api-types";
import {
  buildError,
  errorResponse,
  mapVibedError,
  requireIdempotencyKey,
} from "@/lib/http";
import { createVibedClient, resolveVibedModeFromPath } from "@/lib/vibed/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function renderWalletQr(walletLink: string): Promise<string | null> {
  try {
    return await QRCode.toDataURL(walletLink, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 260,
      color: { dark: "#071018", light: "#ffffff" },
    });
  } catch {
    return null;
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const cardId = typeof id === "string" ? id.trim() : "";
  const idempotencyKey = requireIdempotencyKey(request);
  if (!idempotencyKey) {
    return errorResponse(
      buildError(
        400,
        "idempotency_key_required",
        "Idempotency-Key header is required on POST requests.",
      ),
    );
  }
  if (!cardId) {
    return errorResponse(
      buildError(400, "virtual_card_id_required", "Virtual card id is required."),
    );
  }

  try {
    const mode = resolveVibedModeFromPath(new URL(request.url).pathname);
    const client = createVibedClient(mode);
    // The wallet link is personal and short-lived. It is returned to the
    // browser once for display and is never persisted or logged here.
    const result = await client.createWalletCode(cardId, idempotencyKey);
    const walletLink =
      typeof result.wallet_link === "string" && result.wallet_link.length > 0
        ? result.wallet_link
        : null;
    const isLink = Boolean(walletLink);
    let walletQrDataUrl: string | null = null;
    let note: string | null = null;

    if (walletLink) {
      walletQrDataUrl = await renderWalletQr(walletLink);
      if (!walletQrDataUrl) {
        note = "QR unavailable — open the wallet link on your phone to add this virtual card.";
      }
    } else {
      note =
        "This virtual card can't be added with a link. Add it by hand in Apple Wallet or Google Wallet using the virtual card details.";
    }

    const response: WalletCodeResponse = {
      ok: true,
      mode,
      id: typeof result.id === "string" && result.id ? result.id : cardId,
      status: isLink ? "link" : typeof result.status === "string" ? result.status : "manual",
      wallet_link: walletLink,
      wallet_qr_data_url: walletQrDataUrl,
      note,
    };
    return NextResponse.json(response, {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
        Pragma: "no-cache",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    return errorResponse(mapVibedError(error));
  }
}

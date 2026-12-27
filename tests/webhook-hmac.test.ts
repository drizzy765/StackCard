import { describe, expect, it } from "vitest";
import {
  parseVibedWebhookEvent,
  verifyVibedSignature,
} from "@/lib/vibed/webhook";
import { hmacHex } from "./helpers/sign";

const SECRET = "whsec_stackcard_test_secret";
const RAW = JSON.stringify({
  id: "evt_hmac_1",
  type: "card.transaction",
  created_at: "2026-12-27T12:00:00.000Z",
  data: { card_id: "pp_test_1", amount_usd: -12.5, merchant: "CURSOR" },
});

describe("Vibed HMAC-SHA256 webhook verification", () => {
  it("accepts a valid hex signature of the raw body", () => {
    const signature = hmacHex(RAW, SECRET);
    expect(verifyVibedSignature(RAW, signature, SECRET)).toBe(true);
  });

  it("rejects a tampered body", () => {
    const signature = hmacHex(RAW, SECRET);
    const tampered = RAW.replace("CURSOR", "RUNPOD");
    expect(verifyVibedSignature(tampered, signature, SECRET)).toBe(false);
  });

  it("rejects a signature produced with the wrong secret", () => {
    const signature = hmacHex(RAW, "wrong_secret");
    expect(verifyVibedSignature(RAW, signature, SECRET)).toBe(false);
  });

  it("rejects a missing signature", () => {
    expect(verifyVibedSignature(RAW, null, SECRET)).toBe(false);
    expect(verifyVibedSignature(RAW, "", SECRET)).toBe(false);
  });

  it("rejects a truncated or non-hex signature without throwing", () => {
    expect(verifyVibedSignature(RAW, "abcd", SECRET)).toBe(false);
    expect(verifyVibedSignature(RAW, "zz".repeat(32), SECRET)).toBe(false);
  });

  it("parses a typed webhook envelope after verification", () => {
    const event = parseVibedWebhookEvent(RAW);
    expect(event.id).toBe("evt_hmac_1");
    expect(event.type).toBe("card.transaction");
    expect(event.data.card_id).toBe("pp_test_1");
  });

  it("rejects malformed webhook JSON", () => {
    expect(() => parseVibedWebhookEvent("{not-json")).toThrow(/webhook/i);
    expect(() => parseVibedWebhookEvent(JSON.stringify({ type: "card.otp" }))).toThrow(
      /id/i,
    );
  });
});

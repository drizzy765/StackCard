import { describe, expect, it } from "vitest";
import {
  SOLANA_CHAIN_ID,
  SOLANA_USDC_MINT,
  SOURCE_CHAINS,
  buildExactOutputDepositQuote,
  validateExactOutputDepositQuote,
} from "@/lib/relay/client";

const PAY_ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const PAY_AMOUNT_USDC = 15.35;

describe("Relay EXACT_OUTPUT deposit-address payload", () => {
  it("builds a Base USDC -> Solana USDC exact-output deposit quote", () => {
    const payload = buildExactOutputDepositQuote({
      sourceChain: "base",
      recipient: PAY_ADDRESS,
      payAmountUsd: PAY_AMOUNT_USDC,
    });

    expect(payload.tradeType).toBe("EXACT_OUTPUT");
    expect(payload.useDepositAddress).toBe(true);
    expect(payload.originChainId).toBe(SOURCE_CHAINS.base.chainId);
    expect(payload.originCurrency).toBe(SOURCE_CHAINS.base.currencyAddress);
    expect(payload.destinationChainId).toBe(SOLANA_CHAIN_ID);
    expect(payload.destinationCurrency).toBe(SOLANA_USDC_MINT);
    expect(payload.recipient).toBe(PAY_ADDRESS);
    expect(payload.amount).toBe("15350000");
    expect(payload.refundTo).toBe(SOURCE_CHAINS.base.refundToSender);
    expect(() => validateExactOutputDepositQuote(payload)).not.toThrow();
  });

  it("covers all eight verified source chains", () => {
    const ids = Object.keys(SOURCE_CHAINS).sort();
    expect(ids).toEqual(
      [
        "arbitrum",
        "base",
        "bsc",
        "ethereum",
        "gnosis",
        "hyperliquid",
        "polygon",
        "tron",
      ].sort(),
    );
  });

  it("rejects TON and other unsupported source chains", () => {
    expect(() =>
      buildExactOutputDepositQuote({
        sourceChain: "ton" as "base",
        recipient: PAY_ADDRESS,
        payAmountUsd: PAY_AMOUNT_USDC,
      }),
    ).toThrow(/unsupported/i);
  });

  it("rejects a payload that is not EXACT_OUTPUT", () => {
    const payload = buildExactOutputDepositQuote({
      sourceChain: "tron",
      recipient: PAY_ADDRESS,
      payAmountUsd: PAY_AMOUNT_USDC,
    });
    expect(() =>
      validateExactOutputDepositQuote({ ...payload, tradeType: "EXACT_INPUT" }),
    ).toThrow(/EXACT_OUTPUT/);
  });

  it("rejects a payload that does not request a deposit address", () => {
    const payload = buildExactOutputDepositQuote({
      sourceChain: "gnosis",
      recipient: PAY_ADDRESS,
      payAmountUsd: PAY_AMOUNT_USDC,
    });
    expect(() =>
      validateExactOutputDepositQuote({ ...payload, useDepositAddress: false }),
    ).toThrow(/useDepositAddress/);
  });

  it("rejects a destination that is not Solana USDC", () => {
    const payload = buildExactOutputDepositQuote({
      sourceChain: "ethereum",
      recipient: PAY_ADDRESS,
      payAmountUsd: PAY_AMOUNT_USDC,
    });
    expect(() =>
      validateExactOutputDepositQuote({
        ...payload,
        destinationCurrency: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
      }),
    ).toThrow(/Solana USDC/);
  });

  it("uses 18-decimal units for BSC USDT and 8-decimal units for Hyperliquid USDC", () => {
    const bsc = buildExactOutputDepositQuote({
      sourceChain: "bsc",
      recipient: PAY_ADDRESS,
      payAmountUsd: 1,
    });
    const hyperliquid = buildExactOutputDepositQuote({
      sourceChain: "hyperliquid",
      recipient: PAY_ADDRESS,
      payAmountUsd: 1,
    });
    expect(bsc.originCurrency).toBe(SOURCE_CHAINS.bsc.currencyAddress);
    expect(hyperliquid.originCurrency).toBe(SOURCE_CHAINS.hyperliquid.currencyAddress);
    expect(bsc.amount).toBe("1000000");
    expect(hyperliquid.amount).toBe("1000000");
    expect(bsc.destinationCurrency).toBe(SOLANA_USDC_MINT);
  });
});

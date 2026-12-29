import { describe, expect, it } from "vitest";
import {
  EVM_ZERO_ADDRESS,
  TRON_ZERO_ADDRESS,
  isValidNonZeroAddressForVm,
} from "@/lib/addresses";
import {
  SOLANA_CHAIN_ID,
  SOLANA_USDC_MINT,
  SOURCE_CHAINS,
  buildExactOutputDepositQuote,
  extractDepositAddress,
  validateExactOutputDepositQuote,
  type RelayQuoteResponse,
  type SourceChainId,
} from "@/lib/relay/client";
import { mapRelayQuote } from "@/lib/relay/format";
import {
  RELAY_QUOTE_RETRY_MESSAGE,
  STRICT_DEPOSIT_QUOTE_ERROR_MESSAGE,
  relayQuoteErrorMessage,
} from "@/lib/relay/errors";

const PAY_ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const PAY_AMOUNT_USDC = 15.35;
const EVM_REFUND = "0x1111111111111111111111111111111111111111";
const TRON_REFUND = "TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7";
const ALL_CHAINS = Object.keys(SOURCE_CHAINS) as SourceChainId[];

function refundFor(chain: SourceChainId): string {
  return SOURCE_CHAINS[chain].vm === "tvm" ? TRON_REFUND : EVM_REFUND;
}

describe("Relay EXACT_OUTPUT deposit-address payload", () => {
  it("builds a Base USDC -> Solana USDC exact-output deposit quote with explicit refundTo", () => {
    const payload = buildExactOutputDepositQuote({
      sourceChain: "base",
      recipient: PAY_ADDRESS,
      payAmountUsd: PAY_AMOUNT_USDC,
      refundTo: EVM_REFUND,
    });

    expect(payload.tradeType).toBe("EXACT_OUTPUT");
    expect(payload.useDepositAddress).toBe(true);
    expect(payload.strict).toBe(true);
    expect(payload.originChainId).toBe(SOURCE_CHAINS.base.chainId);
    expect(payload.originCurrency).toBe(SOURCE_CHAINS.base.currencyAddress);
    expect(payload.destinationChainId).toBe(SOLANA_CHAIN_ID);
    expect(payload.destinationCurrency).toBe(SOLANA_USDC_MINT);
    expect(payload.recipient).toBe(PAY_ADDRESS);
    expect(payload.amount).toBe("15350000");
    expect(payload.refundTo).toBe(EVM_REFUND);
    expect(payload.user).toBe(EVM_REFUND);
    expect(() => validateExactOutputDepositQuote(payload)).not.toThrow();
  });

  it("covers all eight verified source chains", () => {
    expect([...ALL_CHAINS].sort()).toEqual(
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
        sourceChain: "ton" as SourceChainId,
        recipient: PAY_ADDRESS,
        payAmountUsd: PAY_AMOUNT_USDC,
        refundTo: EVM_REFUND,
      }),
    ).toThrow(/unsupported/i);
  });

  it("rejects a payload that is not EXACT_OUTPUT", () => {
    const payload = buildExactOutputDepositQuote({
      sourceChain: "base",
      recipient: PAY_ADDRESS,
      payAmountUsd: PAY_AMOUNT_USDC,
      refundTo: EVM_REFUND,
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
      refundTo: EVM_REFUND,
    });
    expect(() =>
      validateExactOutputDepositQuote({ ...payload, useDepositAddress: false }),
    ).toThrow(/useDepositAddress/);
  });

  it("requires strict: true on EXACT_OUTPUT deposit-address quotes", () => {
    const payload = buildExactOutputDepositQuote({
      sourceChain: "base",
      recipient: PAY_ADDRESS,
      payAmountUsd: PAY_AMOUNT_USDC,
      refundTo: EVM_REFUND,
    });
    expect(payload.strict).toBe(true);
    expect(() =>
      validateExactOutputDepositQuote({ ...payload, strict: false }),
    ).toThrow(/strict: true/);
    expect(() =>
      validateExactOutputDepositQuote({ ...payload, strict: undefined }),
    ).toThrow(/strict: true/);
  });

  it("extractDepositAddress ignores step.data.to and only returns a real deposit address", () => {
    const dataOnly = {
      steps: [{ data: { to: "0xnotadepositaddress0000000000000000000001" } }],
    } as RelayQuoteResponse;
    expect(extractDepositAddress(dataOnly)).toBeNull();

    const realAddress = {
      steps: [
        {
          data: { to: "0xnotadepositaddress0000000000000000000001" },
          depositAddress: {
            address: "0xrealdeposit0000000000000000000000000001",
            type: "strict",
          },
        },
      ],
    } as RelayQuoteResponse;
    expect(extractDepositAddress(realAddress)).toBe(
      "0xrealdeposit0000000000000000000000000001",
    );
  });

  it("rejects quotes whose deposit address type is not strict", () => {
    const quote = {
      requestId: "relay_req_open",
      steps: [
        {
          id: "deposit",
          depositAddress: {
            address: "0xdeposit0000000000000000000000000000000001",
            type: "open",
          },
        },
      ],
    } as RelayQuoteResponse;
    expect(() =>
      mapRelayQuote(quote, {
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: PAY_AMOUNT_USDC,
      }),
    ).toThrow(/strict/);

    const missingType = {
      ...quote,
      steps: [
        {
          id: "deposit",
          depositAddress: { address: "0xdeposit0000000000000000000000000000000001" },
        },
      ],
    } as RelayQuoteResponse;
    expect(() =>
      mapRelayQuote(missingType, {
        sourceChain: "base",
        payAddress: PAY_ADDRESS,
        payAmountUsd: PAY_AMOUNT_USDC,
      }),
    ).toThrow(/strict/);
  });

  it("rejects a destination that is not Solana USDC", () => {
    const payload = buildExactOutputDepositQuote({
      sourceChain: "ethereum",
      recipient: PAY_ADDRESS,
      payAmountUsd: PAY_AMOUNT_USDC,
      refundTo: EVM_REFUND,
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
      refundTo: EVM_REFUND,
    });
    const hyperliquid = buildExactOutputDepositQuote({
      sourceChain: "hyperliquid",
      recipient: PAY_ADDRESS,
      payAmountUsd: 1,
      refundTo: EVM_REFUND,
    });
    expect(bsc.originCurrency).toBe(SOURCE_CHAINS.bsc.currencyAddress);
    expect(hyperliquid.originCurrency).toBe(SOURCE_CHAINS.hyperliquid.currencyAddress);
    expect(bsc.amount).toBe("1000000");
    expect(hyperliquid.amount).toBe("1000000");
    expect(bsc.destinationCurrency).toBe(SOLANA_USDC_MINT);
  });

  it.each(ALL_CHAINS)("requires an explicit refundTo address for %s", (chain) => {
    expect(() =>
      buildExactOutputDepositQuote({
        sourceChain: chain,
        recipient: PAY_ADDRESS,
        payAmountUsd: PAY_AMOUNT_USDC,
        refundTo: "",
      }),
    ).toThrow(/refundTo is required/i);
    expect(() =>
      buildExactOutputDepositQuote({
        sourceChain: chain,
        recipient: PAY_ADDRESS,
        payAmountUsd: PAY_AMOUNT_USDC,
        refundTo: "   ",
      }),
    ).toThrow(/refundTo is required/i);
  });

  it("rejects zero/native refundTo addresses for EVM chains and TRON", () => {
    expect(() =>
      buildExactOutputDepositQuote({
        sourceChain: "base",
        recipient: PAY_ADDRESS,
        payAmountUsd: PAY_AMOUNT_USDC,
        refundTo: EVM_ZERO_ADDRESS,
      }),
    ).toThrow(/valid non-zero Base/i);
    expect(() =>
      buildExactOutputDepositQuote({
        sourceChain: "tron",
        recipient: PAY_ADDRESS,
        payAmountUsd: PAY_AMOUNT_USDC,
        refundTo: TRON_ZERO_ADDRESS,
      }),
    ).toThrow(/valid non-zero TRON/i);
  });

  it("rejects malformed or cross-chain refundTo addresses", () => {
    expect(() =>
      buildExactOutputDepositQuote({
        sourceChain: "base",
        recipient: PAY_ADDRESS,
        payAmountUsd: PAY_AMOUNT_USDC,
        refundTo: "0x1234",
      }),
    ).toThrow(/valid non-zero Base/i);
    expect(() =>
      buildExactOutputDepositQuote({
        sourceChain: "tron",
        recipient: PAY_ADDRESS,
        payAmountUsd: PAY_AMOUNT_USDC,
        refundTo: EVM_REFUND,
      }),
    ).toThrow(/valid non-zero TRON/i);
    expect(() =>
      buildExactOutputDepositQuote({
        sourceChain: "tron",
        recipient: PAY_ADDRESS,
        payAmountUsd: PAY_AMOUNT_USDC,
        refundTo: "T123",
      }),
    ).toThrow(/valid non-zero TRON/i);
  });

  it("accepts a valid non-zero TRON refundTo address", () => {
    const payload = buildExactOutputDepositQuote({
      sourceChain: "tron",
      recipient: PAY_ADDRESS,
      payAmountUsd: PAY_AMOUNT_USDC,
      refundTo: TRON_REFUND,
    });
    expect(payload.originChainId).toBe(728126428);
    expect(payload.refundTo).toBe(TRON_REFUND);
    expect(payload.user).toBe(TRON_REFUND);
    expect(() => validateExactOutputDepositQuote(payload)).not.toThrow();
  });

  it("maps raw Relay strict-deposit errors to a plain user-facing message", () => {
    expect(
      relayQuoteErrorMessage({
        message: "EXACT_OUTPUT is only supported for strict deposit addresses",
      }),
    ).toBe(STRICT_DEPOSIT_QUOTE_ERROR_MESSAGE);
    expect(STRICT_DEPOSIT_QUOTE_ERROR_MESSAGE).toMatch(/another refund address/i);
    expect(STRICT_DEPOSIT_QUOTE_ERROR_MESSAGE).toMatch(/another chain/i);
    expect(STRICT_DEPOSIT_QUOTE_ERROR_MESSAGE).toMatch(/Solana USDC directly/i);
    expect(
      relayQuoteErrorMessage({ code: "relay_upstream_failed", message: "raw detail" }),
    ).toBe(RELAY_QUOTE_RETRY_MESSAGE);
  });

  it("validates explicit user addresses against the origin chain", () => {
    const explicitUser = "0x2222222222222222222222222222222222222222";
    const payload = buildExactOutputDepositQuote({
      sourceChain: "arbitrum",
      recipient: PAY_ADDRESS,
      payAmountUsd: PAY_AMOUNT_USDC,
      refundTo: EVM_REFUND,
      user: explicitUser,
    });
    expect(payload.user).toBe(explicitUser);
    expect(payload.refundTo).toBe(EVM_REFUND);

    expect(() =>
      buildExactOutputDepositQuote({
        sourceChain: "base",
        recipient: PAY_ADDRESS,
        payAmountUsd: PAY_AMOUNT_USDC,
        refundTo: EVM_REFUND,
        user: EVM_ZERO_ADDRESS,
      }),
    ).toThrow(/user must be a valid non-zero Base/i);
  });

  it("validateExactOutputDepositQuote rejects zero or missing refundTo/user", () => {
    const payload = buildExactOutputDepositQuote({
      sourceChain: "base",
      recipient: PAY_ADDRESS,
      payAmountUsd: PAY_AMOUNT_USDC,
      refundTo: EVM_REFUND,
    });
    expect(() =>
      validateExactOutputDepositQuote({ ...payload, refundTo: EVM_ZERO_ADDRESS }),
    ).toThrow(/valid non-zero Base/i);
    expect(() =>
      validateExactOutputDepositQuote({ ...payload, refundTo: "" }),
    ).toThrow(/refundTo/i);
    expect(() =>
      validateExactOutputDepositQuote({ ...payload, user: EVM_ZERO_ADDRESS }),
    ).toThrow(/user must be a valid non-zero Base/i);
  });

  it("shared address validator is chain-specific and rejects zero sentinels", () => {
    expect(isValidNonZeroAddressForVm("evm", EVM_REFUND)).toBe(true);
    expect(isValidNonZeroAddressForVm("hypevm", EVM_REFUND)).toBe(true);
    expect(isValidNonZeroAddressForVm("evm", EVM_ZERO_ADDRESS)).toBe(false);
    expect(isValidNonZeroAddressForVm("evm", TRON_REFUND)).toBe(false);
    expect(isValidNonZeroAddressForVm("tvm", TRON_REFUND)).toBe(true);
    expect(isValidNonZeroAddressForVm("tvm", TRON_ZERO_ADDRESS)).toBe(false);
    expect(isValidNonZeroAddressForVm("tvm", EVM_REFUND)).toBe(false);
    expect(isValidNonZeroAddressForVm("evm", `0x${"0".repeat(39)}1`)).toBe(true);
  });
});

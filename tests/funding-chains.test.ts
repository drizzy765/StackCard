import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import FundView from "@/app/fund/page";
import { toChecksumAddress, validateRefundAddress } from "@/lib/addresses";
import {
  FUNDING_CHAIN_OPTIONS,
  HIGH_FEE_WARNING_PERCENT,
} from "@/lib/funding-chains";
import { standardFirstLoadLabel } from "@/lib/pricing-rules";
import { SessionProvider } from "@/components/session";
import latest from "../benchmarks/latest.json";

function stripMarkup(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

const QUOTE_AMOUNT_LABEL = `$${latest.part_a.request.amount_usd.toFixed(2)}`;

describe("/fund 8-chain picker with benchmark costs", () => {
  it("uses every benchmark chain id plus Solana direct, sorted cheapest first", () => {
    const optionIds = FUNDING_CHAIN_OPTIONS.map((option) => option.id);
    expect(new Set(optionIds)).toEqual(
      new Set([...latest.part_a.request.chains, "solana"]),
    );
    expect(optionIds[optionIds.length - 1]).toBe("solana");

    const relayOptions = FUNDING_CHAIN_OPTIONS.filter((option) => !option.isDirect);
    const fees = relayOptions.map((option) => option.feePercent as number);
    expect(fees).toEqual([...fees].sort((left, right) => left - right));

    for (const option of relayOptions) {
      const benchmarkChain = latest.part_a.chains.find(
        (chain) => chain.chain === option.id,
      )!;
      expect(option.feeLabel).toBe(`${benchmarkChain.effective_bridge_fee_percent}%`);
      expect(option.feeEstimateLabel).toBe(
        `Est. fee ${benchmarkChain.effective_bridge_fee_percent.toFixed(2)}% on a ${QUOTE_AMOUNT_LABEL} quote`,
      );
      expect("sourceAmountLabel" in option).toBe(false);
      expect(option.feeWarning).toBe(
        benchmarkChain.effective_bridge_fee_percent > HIGH_FEE_WARNING_PERCENT,
      );
    }

    const recommended = relayOptions
      .filter((option) => option.recommended)
      .map((option) => option.id);
    expect(recommended).toEqual(["base", "polygon", "arbitrum"]);
    expect(relayOptions[0]?.id).toBe("base");

    const tron = relayOptions.find((option) => option.id === "tron")!;
    const tronFee = latest.part_a.chains.find((chain) => chain.chain === "tron")!
      .effective_bridge_fee_percent;
    expect(tron.feeWarning).toBe(true);
    expect(tron.warningLine).toBe(
      `TRON route costs ${tronFee}% in bridge fees`,
    );
    expect(tron.warningLine).toBe("TRON route costs 15.3596% in bridge fees");

    const evmChains = ["base", "arbitrum", "polygon", "bsc", "gnosis", "ethereum", "hyperliquid"];
    for (const chainId of evmChains) {
      const option = relayOptions.find((entry) => entry.id === chainId)!;
      expect(option.vm).not.toBe("tvm");
    }
    expect(relayOptions.find((option) => option.id === "tron")?.vm).toBe("tvm");
    expect(relayOptions.find((option) => option.id === "bsc")?.note).toBe("BSC");
  });

  it("renders fee estimates, Recommended badges, and TRON warning without fixed source amounts", () => {
    const html = renderToStaticMarkup(
      createElement(SessionProvider, null, createElement(FundView)),
    );
    const text = stripMarkup(html);

    const renderedIds = Array.from(
      html.matchAll(/data-chain-id="([^"]+)"/g),
      (match) => match[1],
    );
    expect(new Set(renderedIds)).toEqual(
      new Set([...latest.part_a.request.chains, "solana"]),
    );
    expect(renderedIds[0]).toBe("base");

    for (const chain of latest.part_a.chains) {
      expect(text).toContain(
        `Est. fee ${chain.effective_bridge_fee_percent.toFixed(2)}% on a ${QUOTE_AMOUNT_LABEL} quote`,
      );
      expect(text).not.toContain(
        `${chain.source_amount.formatted} ${chain.source_amount.symbol}`,
      );
    }
    expect(text).not.toContain("Amount ");
    expect(text).toContain(
      `TRON route costs ${latest.part_a.chains.find((chain) => chain.chain === "tron")!.effective_bridge_fee_percent}% in bridge fees`,
    );
    expect(html.match(/chain-option-badge">Recommended/g)?.length).toBe(3);
    expect(html).toContain('data-chain-id="base"');
    const baseTileStart = html.indexOf('data-chain-id="base"');
    const nextTileStart = html.indexOf('data-chain-id="polygon"', baseTileStart);
    expect(html.slice(baseTileStart, nextTileStart)).toContain("Recommended");
    expect(html).toContain("Source: benchmarks/latest.json");

    const bscTileStart = html.indexOf('data-chain-id="bsc"');
    const nextBscTileStart = html.indexOf('data-chain-id="gnosis"', bscTileStart);
    const bscTile = stripMarkup(html.slice(bscTileStart, nextBscTileStart));
    expect(bscTile).toContain("BNB Smart Chain · USDT");
    expect(bscTile).not.toContain("BNB Smart Chain BNB Smart Chain");

    expect(text).toContain("Reference (auto-generated)");
    expect(text).toContain("What happens if…");
    expect(text).toContain("Bridge reverts");
    expect(text).toContain("your refund address receives funds");
    expect(text).toContain("the order stays open and no funds have moved");
    expect(text).toContain("payment.completed");
    expect(text).toContain(
      "the virtual card is frozen right after the charge that trips a rule, so the next charges are blocked",
    );
    expect(text).toContain(
      "Estimated total excludes the Relay bridge fee shown in the live quote.",
    );
  });
});

describe("refund address validation and normalisation", () => {
  it("rejects the provided bad mixed-case checksum address and accepts lowercase", () => {
    const bad = validateRefundAddress(
      "evm",
      "0x8Ba1f109551bD432803012645Ac136ddd64DBA72",
    );
    expect(bad).toEqual({ ok: false, reason: "checksum" });

    const lowercase = validateRefundAddress(
      "evm",
      "0x8ba1f109551bd432803012645ac136ddd64dba72",
    );
    expect(lowercase).toEqual({
      ok: true,
      normalized: "0x8ba1f109551bd432803012645ac136ddd64dba72",
    });
  });

  it("accepts valid EIP-55 mixed case and normalises it to lowercase", () => {
    const validMixed = "0x8ba1f109551bD432803012645Ac136ddd64DBA72";
    expect(toChecksumAddress("0x8ba1f109551bd432803012645ac136ddd64dba72")).toBe(
      validMixed,
    );
    expect(validateRefundAddress("evm", validMixed)).toEqual({
      ok: true,
      normalized: "0x8ba1f109551bd432803012645ac136ddd64dba72",
    });
  });

  it("keeps TRON addresses case-sensitive and rejects malformed or zero addresses", () => {
    const tron = "TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7";
    expect(validateRefundAddress("tvm", tron)).toEqual({ ok: true, normalized: tron });
    expect(validateRefundAddress("tvm", "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb")).toEqual({
      ok: false,
      reason: "zero",
    });
    expect(validateRefundAddress("evm", "0x0000000000000000000000000000000000000000")).toEqual({
      ok: false,
      reason: "zero",
    });
    expect(validateRefundAddress("evm", "0x1234")).toEqual({
      ok: false,
      reason: "format",
    });
    expect(validateRefundAddress("evm", "")).toEqual({
      ok: false,
      reason: "missing",
    });
  });

  it("labels the intentional standard first-load minimum against the live Vibed minimum", () => {
    expect(standardFirstLoadLabel(9)).toBe(
      "First load minimum $10.00 (Vibed minimum $9.00)",
    );
    expect(standardFirstLoadLabel(12)).toBe("First load minimum $12.00");
  });
});

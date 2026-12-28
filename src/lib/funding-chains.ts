import type { AddressVm } from "@/lib/addresses";
import type { QuoteResponse } from "@/lib/api-types";
import { chainsByFee, recommendedChainIds } from "@/lib/benchmarks-view";
import {
  SOURCE_CHAINS,
  isSourceChainId,
  type SourceChainId,
} from "@/lib/relay/client";

export type FundingChainId = SourceChainId | "solana";

export type FundingChainOption = {
  id: FundingChainId;
  name: string;
  symbol: string;
  monogram: string;
  note: string;
  vm: AddressVm | null;
  feePercent: number | null;
  feeLabel: string | null;
  sourceAmountLabel: string | null;
  sourceAmountFormatted: string | null;
  sourceAmountSymbol: string | null;
  etaSeconds: number | null;
  recommended: boolean;
  feeWarning: boolean;
  warningLine: string | null;
  sourceLabel: string;
  isDirect: boolean;
};

const CHAIN_VISUALS: Record<SourceChainId, { monogram: string; note: string }> = {
  base: { monogram: "B", note: "Low-fee L2" },
  arbitrum: { monogram: "A", note: "Low-fee L2" },
  polygon: { monogram: "P", note: "PoS" },
  bsc: { monogram: "BN", note: "BNB Smart Chain" },
  gnosis: { monogram: "G", note: "EVM" },
  ethereum: { monogram: "E", note: "L1" },
  hyperliquid: { monogram: "H", note: "HYPE EVM" },
  tron: { monogram: "T", note: "TRC-20" },
};

/** Warning threshold for expensive routes, applied to the effective fee percent. */
export const HIGH_FEE_WARNING_PERCENT = 4;

function buildRelayChainOptions(): FundingChainOption[] {
  const options: FundingChainOption[] = [];
  for (const benchmarkChain of chainsByFee) {
    if (!isSourceChainId(benchmarkChain.chain)) continue;
    const sourceChain = SOURCE_CHAINS[benchmarkChain.chain];
    const visual = CHAIN_VISUALS[sourceChain.id];
    const feePercent = benchmarkChain.effective_bridge_fee_percent;
    const feeLabel = `${feePercent}%`;
    const warning = feePercent > HIGH_FEE_WARNING_PERCENT;
    options.push({
      id: sourceChain.id,
      name: sourceChain.name,
      symbol: sourceChain.currencySymbol,
      monogram: visual.monogram,
      note: visual.note,
      vm: sourceChain.vm,
      feePercent,
      feeLabel,
      sourceAmountLabel: `${benchmarkChain.source_amount.formatted} ${benchmarkChain.source_amount.symbol}`,
      sourceAmountFormatted: benchmarkChain.source_amount.formatted,
      sourceAmountSymbol: benchmarkChain.source_amount.symbol,
      etaSeconds: benchmarkChain.eta_seconds,
      recommended: recommendedChainIds.has(sourceChain.id),
      feeWarning: warning,
      warningLine: warning
        ? `${sourceChain.name} route costs ${feeLabel} in bridge fees`
        : null,
      sourceLabel: "benchmarks/latest.json",
      isDirect: false,
    });
  }
  return options;
}

export const FUNDING_CHAIN_OPTIONS: FundingChainOption[] = [
  ...buildRelayChainOptions(),
  {
    id: "solana",
    name: "Solana",
    symbol: "USDC",
    monogram: "S",
    note: "Direct",
    vm: null,
    feePercent: null,
    feeLabel: null,
    sourceAmountLabel: null,
    sourceAmountFormatted: null,
    sourceAmountSymbol: null,
    etaSeconds: null,
    recommended: false,
    feeWarning: false,
    warningLine: null,
    sourceLabel: "Solana direct",
    isDirect: true,
  },
];

export function findFundingChainOption(
  id: FundingChainId,
): FundingChainOption | undefined {
  return FUNDING_CHAIN_OPTIONS.find((option) => option.id === id);
}

export function liveQuoteFeePercent(quote: QuoteResponse["quote"]): number | null {
  const sourceUsd = Number(quote.source.amount.usd);
  const destinationUsd = Number(quote.destination.exactReceive.usd);
  if (
    Number.isFinite(sourceUsd) &&
    Number.isFinite(destinationUsd) &&
    destinationUsd > 0
  ) {
    return Number((((sourceUsd - destinationUsd) / destinationUsd) * 100).toFixed(4));
  }
  if (quote.totalImpact?.percent) {
    const parsed = Number(quote.totalImpact.percent);
    if (Number.isFinite(parsed)) return Number(Math.abs(parsed).toFixed(4));
  }
  return null;
}

export function formatFeePercent(value: number | null): string | null {
  return value === null ? null : `${value}%`;
}

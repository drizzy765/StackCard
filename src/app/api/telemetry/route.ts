import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * Public "Bridged to Solana" telemetry.
 * Live totals stay at zero until real mainnet settlements exist.
 * Never invent Solscan hashes.
 */
export async function GET() {
  return NextResponse.json({
    bridged_to_solana: {
      total_usd: 0,
      transaction_count: 0,
      by_source_chain: {
        tron: 0,
        base: 0,
        bsc: 0,
        polygon: 0,
        arbitrum: 0,
        ethereum: 0,
        gnosis: 0,
        hyperliquid: 0,
        solana: 0,
      },
      recent_solscan: [],
      proof: "No mainnet settlement has been made yet",
    },
  });
}

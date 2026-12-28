import { formatUsd } from "@/lib/display";

/** Intentional first-load floor for standard virtual cards. */
export const STANDARD_FIRST_LOAD_MIN_USD = 10;

export function standardFirstLoadMinimumUsd(vibedTopupMinUsd: number): number {
  return Math.max(vibedTopupMinUsd, STANDARD_FIRST_LOAD_MIN_USD);
}

export function standardFirstLoadLabel(vibedTopupMinUsd: number): string {
  const minimum = standardFirstLoadMinimumUsd(vibedTopupMinUsd);
  if (minimum === vibedTopupMinUsd) {
    return `First load minimum ${formatUsd(minimum)}`;
  }
  return `First load minimum ${formatUsd(minimum)} (Vibed minimum ${formatUsd(vibedTopupMinUsd)})`;
}

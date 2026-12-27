/** Integer-cent helpers so guard comparisons never depend on binary floats. */

export function usdToCents(usd: number): number {
  if (!Number.isFinite(usd)) {
    throw new Error("USD amount must be a finite number");
  }
  return Math.round(usd * 100);
}

export function centsToUsd(cents: number): number {
  return cents / 100;
}

export function usdToBaseUnits(usd: number, decimals: number): string {
  if (!Number.isFinite(usd) || usd < 0) {
    throw new Error("USD amount must be a non-negative finite number");
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Error("Token decimals must be an integer between 0 and 18");
  }
  const factor = 10 ** decimals;
  return String(Math.round(usd * factor));
}

export function absUsd(amount: number): number {
  return Math.abs(amount);
}

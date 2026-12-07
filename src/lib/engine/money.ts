import Decimal from "decimal.js";

Decimal.set({ precision: 60, rounding: Decimal.ROUND_HALF_EVEN });

export { Decimal };

/** Convert raw integer units to whole-token Decimal. */
export function rawToTokens(raw: bigint | string, decimals: number): Decimal {
  return new Decimal(raw.toString()).div(new Decimal(10).pow(decimals));
}

/** Format a Decimal as a fixed string for display/facts (2 dp for USD by default). */
export function fmt(d: Decimal, dp = 2): string {
  return d.toFixed(dp);
}

export function sumRaw(values: string[]): bigint {
  return values.reduce((acc, v) => acc + BigInt(v), BigInt(0));
}

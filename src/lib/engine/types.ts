/**
 * Core domain types for a read-only period close of a Solana treasury.
 * Amounts are kept as raw integer strings (smallest unit) and handled with BigInt.
 * USD values are decimal strings handled with decimal.js. No floats for money.
 */

export type EvidenceId = string;

export type EvidenceSource = "coingecko" | "solana-rpc" | "user-input" | "computed" | "fixture";

export interface Evidence {
  id: EvidenceId;
  source: EvidenceSource;
  /** Endpoint or RPC method, e.g. GET /onchain/wallets/{address}/balances */
  endpoint: string;
  /** Request params WITHOUT secrets. */
  params: Record<string, string>;
  fetchedAt: string;
  /** JSON pointer inside the stored response, when it applies. */
  jsonPath?: string;
  responseSha256?: string;
  note?: string;
}

export interface Holding {
  mint: string;
  symbol: string;
  decimals: number;
  /** Balance in smallest units (integer string). */
  amountRaw: string;
  /** USD price per whole token; null when the source has no price. Never coerced to 0. */
  priceUsd: string | null;
  coingeckoCoinId: string | null;
  /** Total reserve in USD across the token's pools (CoinGecko `total_reserve_in_usd`). */
  totalReserveUsd: string | null;
  evidence: EvidenceId;
}

export interface Snapshot {
  wallet: string;
  takenAt: string;
  source: EvidenceSource;
  holdings: Holding[];
  evidence: EvidenceId;
}

export interface Transfer {
  txSignature: string;
  mint: string;
  symbol: string;
  decimals: number;
  direction: "in" | "out";
  amountRaw: string;
  blockTime: string;
  counterparty: string;
  evidence: EvidenceId;
}

export interface Policy {
  /** Monthly spend assumption entered by the user. It is an ASSUMPTION, labelled as such. */
  monthlyBudgetUsd: string | null;
  /** Alert when a single token exceeds this share of the priced subtotal (0-100). */
  maxSingleTokenPct: number;
  /** Alert when position value / total pool reserve exceeds this percent (0-100). */
  liquidityAlertPct: number;
  stablecoinMints: string[];
}

export interface CloseInput {
  wallet: string;
  periodStart: string;
  periodEnd: string;
  opening: Snapshot;
  closing: Snapshot;
  transfers: Transfer[];
  /** CoinGecko transfers do not include native SOL; true only if native SOL deltas were rebuilt from RPC. */
  nativeSolCovered: boolean;
  policy: Policy;
  evidence: Evidence[];
  /** Free-text label shown in the UI (e.g. "SYNTHETIC FIXTURE" or "RECORDED LIVE RUN 2026-12-13"). */
  dataLabel: string;
}

export type LineStatus = "ok" | "difference" | "unresolved";

export interface RollForwardLine {
  mint: string;
  symbol: string;
  decimals: number;
  openingRaw: string;
  inflowRaw: string;
  outflowRaw: string;
  closingRaw: string;
  /** closing - opening - inflow + outflow. Shown, never absorbed. */
  differenceRaw: string;
  status: LineStatus;
  statusReason: string;
  usd: UsdBridge | null;
  evidence: EvidenceId[];
}

/** V1 = V0 + netFlows*p1 + q0*(p1-p0) + difference*p1 ; residual must be 0. */
export interface UsdBridge {
  openingUsd: string;
  netFlowsAtClosePriceUsd: string;
  priceEffectUsd: string;
  differenceUsd: string;
  closingUsd: string;
  residualUsd: string;
}

export type Unit = "USD" | "tokens" | "pct" | "months" | "count";

export interface Fact {
  id: string;
  label: string;
  value: string;
  unit: Unit;
  evidence: EvidenceId[];
}

export type FindingCode =
  | "UNEXPLAINED_DIFFERENCE"
  | "UNRESOLVED_MINT"
  | "NATIVE_SOL_NOT_COVERED"
  | "UNPRICED_TOKEN"
  | "CONCENTRATION"
  | "LIQUIDITY_SIGNAL"
  | "RUNWAY";

export interface Finding {
  code: FindingCode;
  severity: "info" | "warn" | "critical";
  mint?: string;
  symbol?: string;
  factIds: string[];
}

export interface CloseResult {
  wallet: string;
  periodStart: string;
  periodEnd: string;
  dataLabel: string;
  lines: RollForwardLine[];
  findings: Finding[];
  facts: Record<string, Fact>;
  evidence: Record<EvidenceId, Evidence>;
  coverage: {
    mints: number;
    pricedMints: number;
    nativeSolCovered: boolean;
  };
}

import type { CloseInput, Evidence, Policy, Snapshot, Transfer } from "../engine/types";

/**
 * Where the agent's tools get their data. Two implementations:
 *  - FixtureSource: reads a JSON file (no keys, used by judges and tests)
 *  - LiveSource:    CoinGecko API (Analyst key) + Solana JSON-RPC (see ./live.ts)
 */
export interface DataSource {
  readonly mode: "fixtures" | "live";
  readonly wallet: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly dataLabel: string;
  policy(): Policy;
  openingSnapshot(): Promise<Snapshot>;
  closingSnapshot(): Promise<Snapshot>;
  splTransfers(): Promise<Transfer[]>;
  /** Native SOL is not in CoinGecko transfers. Returns covered=false unless rebuilt from RPC. */
  nativeSol(): Promise<{ covered: boolean; transfers: Transfer[]; note: string }>;
  evidence(): Evidence[];
}

export class FixtureSource implements DataSource {
  readonly mode = "fixtures" as const;
  constructor(private readonly data: CloseInput) {}
  get wallet() { return this.data.wallet; }
  get periodStart() { return this.data.periodStart; }
  get periodEnd() { return this.data.periodEnd; }
  get dataLabel() { return this.data.dataLabel; }
  policy() { return this.data.policy; }
  async openingSnapshot() { return this.data.opening; }
  async closingSnapshot() { return this.data.closing; }
  async splTransfers() { return this.data.transfers; }
  async nativeSol() {
    return {
      covered: this.data.nativeSolCovered,
      transfers: [] as Transfer[],
      note: this.data.nativeSolCovered
        ? "Native SOL deltas rebuilt from RPC."
        : "Native SOL movements not covered by CoinGecko transfers; RPC rebuild not included in this data set.",
    };
  }
  evidence() { return this.data.evidence; }
}

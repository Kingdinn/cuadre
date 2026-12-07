/**
 * LIVE adapters (skeleton, not exercised in CI). Needs COINGECKO_API_KEY (Analyst plan, hackathon key).
 * Read-only: no signing, no wallet connection, no funds moved.
 * The key is read on the server only and never written to evidence, logs or the repo.
 */
import { createHash } from "node:crypto";
import type { Evidence, Holding, Snapshot, Transfer } from "../engine/types";

const CG_BASE = "https://pro-api.coingecko.com/api/v3";
const RPC_URL = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";

function sha256(s: string) {
  return createHash("sha256").update(s).digest("hex");
}

async function cg(path: string, params: Record<string, string>, evidence: Evidence[], id: string) {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY missing: use DATA_MODE=fixtures or add the key to .env.local");
  const url = `${CG_BASE}${path}?${new URLSearchParams(params)}`;
  const res = await fetch(url, { headers: { "x-cg-pro-api-key": key, accept: "application/json" } });
  const text = await res.text();
  if (!res.ok) throw new Error(`CoinGecko ${res.status} on ${path}: ${text.slice(0, 200)}`);
  evidence.push({ id, source: "coingecko", endpoint: `GET ${path}`, params, fetchedAt: new Date().toISOString(), responseSha256: sha256(text) });
  return JSON.parse(text);
}

/** Closing (or any) snapshot from CoinGecko wallet balances. Analyst plan and above. */
export async function coingeckoSnapshot(wallet: string, evidence: Evidence[]): Promise<Snapshot> {
  const holdings: Holding[] = [];
  for (let page = 1; page <= 10; page++) {
    const id = `cg.balances.p${page}.${Date.now()}`;
    const json = await cg(`/onchain/wallets/${wallet}/balances`, { networks: "solana", per_page: "100", page: String(page) }, evidence, id);
    const balances: Array<Record<string, unknown>> = json?.data?.attributes?.balances ?? [];
    balances.forEach((b, i) => {
      holdings.push({
        mint: String(b.address),
        symbol: String(b.symbol),
        decimals: Number(b.decimals),
        amountRaw: String(b.balance_raw),
        priceUsd: (b.price_usd as string | null) ?? null,
        coingeckoCoinId: (b.coingecko_coin_id as string | null) ?? null,
        totalReserveUsd: (b.total_reserve_in_usd as string | null) ?? null,
        evidence: id,
      });
      void i;
    });
    if (balances.length < 100) break;
  }
  return { wallet, takenAt: new Date().toISOString(), source: "coingecko", holdings, evidence: evidence[evidence.length - 1]?.id ?? "" };
}

/** SPL transfers in a window (max 30 days, native SOL excluded by the API). */
export async function coingeckoTransfers(wallet: string, from: string, to: string, evidence: Evidence[]): Promise<Transfer[]> {
  const out: Transfer[] = [];
  let cursor: string | null = null;
  let page = 0;
  do {
    const id = `cg.transfers.p${++page}.${Date.now()}`;
    const params: Record<string, string> = { from, to, per_page: "300" };
    if (cursor) params.cursor = cursor;
    const json = await cg(`/onchain/networks/solana/wallets/${wallet}/transfers`, params, evidence, id);
    for (const [i, t] of (json?.data ?? []).entries()) {
      const a = t.attributes;
      out.push({
        txSignature: a.tx_hash,
        mint: a.token_address,
        symbol: a.symbol,
        decimals: a.decimals,
        direction: a.direction,
        amountRaw: a.amount_raw,
        blockTime: a.block_timestamp,
        counterparty: a.direction === "in" ? a.from_address : a.to_address,
        evidence: `${id}#/data/${i}`,
      });
    }
    cursor = json?.meta?.next_cursor ?? null;
  } while (cursor && page < 50);
  return out;
}

/** Independent opening snapshot straight from the chain (no CoinGecko key needed). Prices are added separately. */
export async function rpcSnapshot(wallet: string, evidence: Evidence[]): Promise<Snapshot> {
  const call = async (method: string, params: unknown[]) => {
    const res = await fetch(RPC_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const text = await res.text();
    if (!res.ok) throw new Error(`RPC ${method} ${res.status}`);
    const id = `rpc.${method}.${Date.now()}`;
    evidence.push({ id, source: "solana-rpc", endpoint: method, params: { wallet }, fetchedAt: new Date().toISOString(), responseSha256: sha256(text) });
    return { id, json: JSON.parse(text) };
  };
  const sol = await call("getBalance", [wallet, { commitment: "finalized" }]);
  const holdings: Holding[] = [
    { mint: "So11111111111111111111111111111111111111112", symbol: "SOL", decimals: 9, amountRaw: String(sol.json.result.value), priceUsd: null, coingeckoCoinId: "solana", totalReserveUsd: null, evidence: sol.id },
  ];
  for (const program of ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]) {
    const r = await call("getTokenAccountsByOwner", [wallet, { programId: program }, { encoding: "jsonParsed", commitment: "finalized" }]);
    for (const acc of r.json.result?.value ?? []) {
      const info = acc.account.data.parsed.info;
      holdings.push({ mint: info.mint, symbol: info.mint.slice(0, 4), decimals: info.tokenAmount.decimals, amountRaw: info.tokenAmount.amount, priceUsd: null, coingeckoCoinId: null, totalReserveUsd: null, evidence: r.id });
    }
  }
  return { wallet, takenAt: new Date().toISOString(), source: "solana-rpc", holdings: mergeByMint(holdings), evidence: sol.id };
}

function mergeByMint(hs: Holding[]): Holding[] {
  const m = new Map<string, Holding>();
  for (const h of hs) {
    const prev = m.get(h.mint);
    m.set(h.mint, prev ? { ...prev, amountRaw: (BigInt(prev.amountRaw) + BigInt(h.amountRaw)).toString() } : h);
  }
  return [...m.values()];
}

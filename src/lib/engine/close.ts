import { Decimal, fmt, rawToTokens, sumRaw } from "./money";
import type {
  CloseInput,
  CloseResult,
  Evidence,
  Fact,
  Finding,
  Holding,
  RollForwardLine,
  UsdBridge,
} from "./types";

/** Native SOL is not an SPL mint. We give it its own asset id so it never merges with wrapped SOL (WSOL). */
export const NATIVE_SOL_MINT = "native:SOL";

/** Fact-key segment: the symbol when unique and safe, otherwise symbol + mint prefix. */
export function factKeys(mints: { mint: string; symbol: string }[]): Map<string, string> {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_") || "TOKEN";
  const count = new Map<string, number>();
  for (const m of mints) count.set(safe(m.symbol), (count.get(safe(m.symbol)) ?? 0) + 1);
  const out = new Map<string, string>();
  for (const m of mints) {
    const base = safe(m.symbol);
    out.set(m.mint, count.get(base)! > 1 ? `${base}_${safe(m.mint.slice(0, 6))}` : base);
  }
  return out;
}

/**
 * Deterministic period close. Pure function: same input, same output.
 * The LLM never produces numbers; it only references facts produced here.
 */
export function computeClose(input: CloseInput): CloseResult {
  const evidence: Record<string, Evidence> = {};
  for (const e of input.evidence) evidence[e.id] = e;

  const facts: Record<string, Fact> = {};
  const addFact = (f: Fact) => {
    facts[f.id] = f;
    return f.id;
  };

  const openBy = indexByMint(input.opening.holdings);
  const closeBy = indexByMint(input.closing.holdings);
  const mints = new Set<string>([
    ...openBy.keys(),
    ...closeBy.keys(),
    ...input.transfers.map((t) => t.mint),
  ]);

  const lines: RollForwardLine[] = [];
  const findings: Finding[] = [];
  const metaOf = (mint: string) => closeBy.get(mint) ?? openBy.get(mint) ?? input.transfers.find((t) => t.mint === mint);
  const keys = factKeys([...mints].map((mint) => ({ mint, symbol: metaOf(mint)?.symbol ?? mint.slice(0, 6) })));

  for (const mint of [...mints].sort()) {
    const o = openBy.get(mint);
    const c = closeBy.get(mint);
    const tx = input.transfers.filter((t) => t.mint === mint);
    const meta = c ?? o ?? tx[0];
    const symbol = meta?.symbol ?? mint.slice(0, 6);
    const decimals = meta?.decimals ?? 0;

    const openingRaw = BigInt(o?.amountRaw ?? "0");
    const closingRaw = BigInt(c?.amountRaw ?? "0");
    const inflowRaw = sumRaw(tx.filter((t) => t.direction === "in").map((t) => t.amountRaw));
    const outflowRaw = sumRaw(tx.filter((t) => t.direction === "out").map((t) => t.amountRaw));
    const differenceRaw = closingRaw - openingRaw - inflowRaw + outflowRaw;

    const ev = [o?.evidence, c?.evidence, ...tx.map((t) => t.evidence)].filter(Boolean) as string[];

    let status: RollForwardLine["status"] = "ok";
    let statusReason = "Opening + inflows - outflows = closing.";
    const isNativeSol = mint === NATIVE_SOL_MINT;
    if (!o || !c) {
      // A mint missing from one snapshot is "unresolved" until a zero balance is proven.
      status = "unresolved";
      statusReason = !o ? "Mint absent from opening snapshot." : "Mint absent from closing snapshot.";
    } else if (differenceRaw !== BigInt(0)) {
      status = "difference";
      statusReason =
        isNativeSol && !input.nativeSolCovered
          ? "Native SOL movements are not in CoinGecko transfers and were not rebuilt from RPC."
          : "Closing balance does not match opening + movements.";
    }

    const usd = bridgeUsd(o, c, openingRaw, closingRaw, inflowRaw - outflowRaw, differenceRaw, decimals);

    const key = `line.${keys.get(mint)}`;
    const tok = (raw: bigint) => fmt(rawToTokens(raw, decimals), Math.min(decimals, 6));
    addFact({ id: `${key}.opening`, label: `${symbol} opening balance`, value: tok(openingRaw), unit: "tokens", evidence: o ? [o.evidence] : [] });
    addFact({ id: `${key}.inflow`, label: `${symbol} inflows`, value: tok(inflowRaw), unit: "tokens", evidence: tx.filter((t) => t.direction === "in").map((t) => t.evidence) });
    addFact({ id: `${key}.outflow`, label: `${symbol} outflows`, value: tok(outflowRaw), unit: "tokens", evidence: tx.filter((t) => t.direction === "out").map((t) => t.evidence) });
    addFact({ id: `${key}.closing`, label: `${symbol} closing balance`, value: tok(closingRaw), unit: "tokens", evidence: c ? [c.evidence] : [] });
    addFact({ id: `${key}.difference`, label: `${symbol} unexplained difference`, value: tok(differenceRaw), unit: "tokens", evidence: ev });
    if (usd) {
      addFact({ id: `${key}.closingUsd`, label: `${symbol} closing value`, value: usd.closingUsd, unit: "USD", evidence: c ? [c.evidence] : [] });
      addFact({ id: `${key}.priceEffectUsd`, label: `${symbol} price effect`, value: usd.priceEffectUsd, unit: "USD", evidence: ev });
      addFact({ id: `${key}.differenceUsd`, label: `${symbol} difference at closing price`, value: usd.differenceUsd, unit: "USD", evidence: ev });
    }

    if (status === "difference") {
      findings.push({
        code: isNativeSol && !input.nativeSolCovered ? "NATIVE_SOL_NOT_COVERED" : "UNEXPLAINED_DIFFERENCE",
        severity: "critical",
        mint,
        symbol,
        factIds: [`${key}.difference`, ...(usd ? [`${key}.differenceUsd`] : [])],
      });
    }
    if (status === "unresolved") {
      findings.push({ code: "UNRESOLVED_MINT", severity: "warn", mint, symbol, factIds: [`${key}.difference`] });
    }
    if (c && c.priceUsd === null) {
      findings.push({ code: "UNPRICED_TOKEN", severity: "warn", mint, symbol, factIds: [`${key}.closing`] });
    }

    lines.push({
      mint,
      symbol,
      decimals,
      openingRaw: openingRaw.toString(),
      inflowRaw: inflowRaw.toString(),
      outflowRaw: outflowRaw.toString(),
      closingRaw: closingRaw.toString(),
      differenceRaw: differenceRaw.toString(),
      status,
      statusReason,
      usd,
      evidence: ev,
    });
  }

  // Risk checks on the PRICED subtotal of the closing snapshot.
  const priced = input.closing.holdings.filter((h) => h.priceUsd !== null);
  const valueOf = (h: Holding) => rawToTokens(h.amountRaw, h.decimals).mul(h.priceUsd as string);
  const pricedTotal = priced.reduce((a, h) => a.add(valueOf(h)), new Decimal(0));
  addFact({ id: "total.pricedClosingUsd", label: "Priced closing value", value: fmt(pricedTotal), unit: "USD", evidence: [input.closing.evidence] });
  addFact({ id: "coverage.unpricedCount", label: "Tokens without price", value: String(input.closing.holdings.length - priced.length), unit: "count", evidence: [input.closing.evidence] });

  if (pricedTotal.gt(0)) {
    for (const h of priced) {
      const pct = valueOf(h).div(pricedTotal).mul(100);
      const id = `risk.${keys.get(h.mint)}.sharePct`;
      addFact({ id, label: `${h.symbol} share of priced value`, value: fmt(pct), unit: "pct", evidence: [h.evidence] });
      const isStable = input.policy.stablecoinMints.includes(h.mint);
      if (!isStable && pct.gt(input.policy.maxSingleTokenPct)) {
        findings.push({ code: "CONCENTRATION", severity: "warn", mint: h.mint, symbol: h.symbol, factIds: [id] });
      }
      if (h.totalReserveUsd && new Decimal(h.totalReserveUsd).gt(0)) {
        const liq = valueOf(h).div(h.totalReserveUsd).mul(100);
        const lid = `risk.${keys.get(h.mint)}.positionToReservePct`;
        // Liquidity SIGNAL, not a realizable price.
        addFact({ id: lid, label: `${h.symbol} position / pool reserve (liquidity signal)`, value: fmt(liq), unit: "pct", evidence: [h.evidence] });
        if (liq.gt(input.policy.liquidityAlertPct)) {
          findings.push({ code: "LIQUIDITY_SIGNAL", severity: "warn", mint: h.mint, symbol: h.symbol, factIds: [lid] });
        }
      }
    }
  }

  const stable = priced.filter((h) => input.policy.stablecoinMints.includes(h.mint));
  const stableUsd = stable.reduce((a, h) => a.add(valueOf(h)), new Decimal(0));
  addFact({ id: "risk.stablecoinsUsd", label: "Stablecoins at close", value: fmt(stableUsd), unit: "USD", evidence: stable.map((h) => h.evidence) });
  if (input.policy.monthlyBudgetUsd && new Decimal(input.policy.monthlyBudgetUsd).gt(0)) {
    const months = stableUsd.div(input.policy.monthlyBudgetUsd);
    addFact({ id: "policy.monthlyBudgetUsd", label: "Monthly budget (user assumption)", value: fmt(new Decimal(input.policy.monthlyBudgetUsd)), unit: "USD", evidence: ["user.policy"] });
    addFact({ id: "risk.runwayMonths", label: "Stablecoin runway (assumes the user budget)", value: fmt(months, 1), unit: "months", evidence: ["user.policy", ...stable.map((h) => h.evidence)] });
    findings.push({ code: "RUNWAY", severity: months.lt(6) ? "warn" : "info", factIds: ["risk.runwayMonths", "policy.monthlyBudgetUsd"] });
  }

  return {
    wallet: input.wallet,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    dataLabel: input.dataLabel,
    lines,
    findings,
    facts,
    evidence,
    coverage: { mints: mints.size, pricedMints: priced.length, nativeSolCovered: input.nativeSolCovered },
  };
}

function indexByMint(hs: Holding[]): Map<string, Holding> {
  const m = new Map<string, Holding>();
  for (const h of hs) m.set(h.mint, h);
  return m;
}

function bridgeUsd(
  o: Holding | undefined,
  c: Holding | undefined,
  q0Raw: bigint,
  q1Raw: bigint,
  netFlowRaw: bigint,
  diffRaw: bigint,
  decimals: number,
): UsdBridge | null {
  if (!o || !c || o.priceUsd === null || c.priceUsd === null) return null;
  const p0 = new Decimal(o.priceUsd);
  const p1 = new Decimal(c.priceUsd);
  const q0 = rawToTokens(q0Raw, decimals);
  const q1 = rawToTokens(q1Raw, decimals);
  const flows = rawToTokens(netFlowRaw, decimals);
  const diff = rawToTokens(diffRaw, decimals);
  const v0 = q0.mul(p0);
  const v1 = q1.mul(p1);
  const flowsUsd = flows.mul(p1); // flows restated at closing price (labelled as such in UI)
  const priceEffect = q0.mul(p1.sub(p0));
  const diffUsd = diff.mul(p1);
  const residual = v1.sub(v0).sub(flowsUsd).sub(priceEffect).sub(diffUsd);
  return {
    openingUsd: fmt(v0),
    netFlowsAtClosePriceUsd: fmt(flowsUsd),
    priceEffectUsd: fmt(priceEffect),
    differenceUsd: fmt(diffUsd),
    closingUsd: fmt(v1),
    residualUsd: fmt(residual, 8),
  };
}

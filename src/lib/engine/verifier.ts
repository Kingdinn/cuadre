import type { CloseResult } from "./types";

/**
 * The agent writes memos with placeholders like {{fact:line.USDC.difference}}.
 * The verifier rejects:
 *  - placeholders that reference unknown facts;
 *  - any free-standing number outside a placeholder (the LLM may not type numbers);
 * Allowed literal numbers: none, except inside wallet/mint addresses and ISO dates, which are stripped first.
 */
export interface VerifyResult {
  ok: boolean;
  errors: string[];
  rendered: string;
  usedFacts: string[];
}

const PLACEHOLDER = /\{\{fact:([A-Za-z0-9_.\-]+)\}\}/g;
const BASE58_ADDR = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g;
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}(T[0-9:.]+Z?)?\b/g;
const NUMBER = /(?<![A-Za-z_])[-+]?\$?\d[\d,]*(\.\d+)?%?/g;

export function verifyMemo(memo: string, result: CloseResult): VerifyResult {
  const errors: string[] = [];
  const usedFacts: string[] = [];

  for (const m of memo.matchAll(PLACEHOLDER)) {
    const id = m[1];
    if (!result.facts[id]) errors.push(`Unknown fact: ${id}`);
    else usedFacts.push(id);
  }

  const stripped = memo.replace(PLACEHOLDER, " ").replace(BASE58_ADDR, " ").replace(ISO_DATE, " ");
  for (const m of stripped.matchAll(NUMBER)) {
    errors.push(`Unsupported number typed by the model: "${m[0].trim()}" (use a {{fact:...}} placeholder)`);
  }

  const rendered = memo.replace(PLACEHOLDER, (_all, id: string) => {
    const f = result.facts[id];
    if (!f) return `[UNKNOWN FACT ${id}]`;
    const unit = f.unit === "USD" ? " USD" : f.unit === "pct" ? "%" : f.unit === "months" ? " months" : "";
    return `${f.value}${unit} [${id}]`;
  });

  return { ok: errors.length === 0, errors, rendered, usedFacts: [...new Set(usedFacts)] };
}

/** Deterministic fallback memo, used when no LLM is configured or the LLM memo fails verification twice. */
export function templateMemo(result: CloseResult): string {
  const parts: string[] = [];
  parts.push(`Period close for ${result.wallet} from ${result.periodStart} to ${result.periodEnd}.`);
  parts.push(`Priced closing value: {{fact:total.pricedClosingUsd}}. Tokens without price: {{fact:coverage.unpricedCount}}.`);
  for (const f of result.findings) {
    const facts = f.factIds.map((id) => `{{fact:${id}}}`).join(", ");
    parts.push(`- ${f.code}${f.symbol ? ` (${f.symbol})` : ""}: ${facts}.`);
  }
  return parts.join("\n");
}

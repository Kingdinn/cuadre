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
/** Any digit in any script (ASCII, fullwidth, Arabic-Indic...) left after stripping allowed tokens is rejected. */
const ANY_DIGIT_RUN = /[\p{Nd}\p{No}]+[\p{Nd}\p{No}.,%]*/gu;

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Only identifiers that come from the data itself may contain digits: wallet, mints, symbols, period dates. */
function allowedTokens(result: CloseResult): string[] {
  const t = new Set<string>([result.wallet, result.periodStart, result.periodEnd, result.periodStart.slice(0, 10), result.periodEnd.slice(0, 10)]);
  for (const l of result.lines) {
    t.add(l.mint);
    t.add(l.symbol);
  }
  return [...t].filter(Boolean).sort((a, b) => b.length - a.length);
}

export function verifyMemo(memo: string, result: CloseResult): VerifyResult {
  const errors: string[] = [];
  const usedFacts: string[] = [];

  for (const m of memo.matchAll(PLACEHOLDER)) {
    const id = m[1];
    if (!Object.hasOwn(result.facts, id)) errors.push(`Unknown fact: ${id}`);
    else usedFacts.push(id);
  }

  if (memo.trim().length === 0) errors.push("Empty memo.");

  let stripped = memo.normalize("NFKC").replace(PLACEHOLDER, " ");
  for (const tok of allowedTokens(result)) {
    stripped = stripped.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(tok)}(?![\\p{L}\\p{N}])`, "gu"), " ");
  }
  for (const m of stripped.matchAll(ANY_DIGIT_RUN)) {
    errors.push(`Unsupported number typed by the model: "${m[0]}" (use a {{fact:...}} placeholder)`);
  }

  // Coverage: every finding must be addressed with at least one of its facts.
  const used = new Set(usedFacts);
  for (const f of result.findings) {
    if (!f.factIds.some((id) => used.has(id))) errors.push(`Finding ${f.code}${f.symbol ? ` (${f.symbol})` : ""} is not covered: cite one of ${f.factIds.join(", ")}`);
  }

  const rendered = memo.replace(PLACEHOLDER, (_all, id: string) => {
    const f = Object.hasOwn(result.facts, id) ? result.facts[id] : undefined;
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

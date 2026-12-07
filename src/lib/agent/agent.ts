import { computeClose } from "../engine/close";
import { templateMemo, verifyMemo } from "../engine/verifier";
import type { CloseInput, CloseResult, Snapshot, Transfer } from "../engine/types";
import type { DataSource } from "../data/source";
import type { ChatMessage, LlmProvider, ToolSpec } from "./providers";

export const SYSTEM_PROMPT = `You are Cuadre, a read-only treasury close agent for Solana.
Plan and run a period close with your tools: load the opening snapshot, the closing snapshot, SPL transfers,
check native SOL coverage, run the deterministic close, then submit a memo that explains every finding.
RULES: never type a number. Every figure must be a placeholder {{fact:ID}} using fact ids returned by run_close.
Explain likely causes of differences and say what evidence would resolve them. You cannot move funds.`;

export const TOOLS: ToolSpec[] = [
  { name: "load_opening_snapshot", description: "Independent opening snapshot (taken from Solana RPC at period start).", parameters: { type: "object", properties: {} } },
  { name: "load_closing_snapshot", description: "Closing snapshot from CoinGecko wallet balances (network solana).", parameters: { type: "object", properties: {} } },
  { name: "load_spl_transfers", description: "SPL token transfers in the period from CoinGecko (native SOL excluded).", parameters: { type: "object", properties: {} } },
  { name: "check_native_sol", description: "Whether native SOL movements are covered (rebuilt from RPC).", parameters: { type: "object", properties: {} } },
  { name: "run_close", description: "Deterministic roll-forward, USD bridge and risk checks. Returns findings and fact ids.", parameters: { type: "object", properties: {} } },
  { name: "submit_memo", description: "Submit the memo. Numbers only as {{fact:ID}}. Verifier rejects anything else.", parameters: { type: "object", properties: { memo: { type: "string" } }, required: ["memo"] } },
];

export interface AgentStep {
  tool: string;
  input: string;
  outputSummary: string;
  ok: boolean;
}

export interface AgentRun {
  provider: string;
  model: string;
  steps: AgentStep[];
  result: CloseResult | null;
  memo: { text: string; rendered: string; verified: boolean; errors: string[]; fallback: boolean } | null;
}

const MAX_STEPS = 12;

/** Never forward configured secrets to the model, traces or logs. */
export function redact(text: string, env: Record<string, string | undefined> = process.env): string {
  let out = text;
  for (const k of ["COINGECKO_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY"]) {
    const v = env[k];
    if (v && v.length >= 8) out = out.split(v).join("[REDACTED]");
  }
  return out.replace(/(x_cg_pro_api_key|key|api_key)=[^&\s"]+/gi, "$1=[REDACTED]");
}
const MAX_MEMO_REJECTIONS = 2;

export async function runAgent(source: DataSource, provider: LlmProvider): Promise<AgentRun> {
  const run: AgentRun = { provider: provider.name, model: provider.model, steps: [], result: null, memo: null };
  const state: { opening?: Snapshot; closing?: Snapshot; transfers?: Transfer[]; native?: { covered: boolean; transfers: Transfer[] } } = {};
  let rejections = 0;

  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: `Close wallet ${source.wallet} for the period ${source.periodStart} to ${source.periodEnd}. Data: ${source.dataLabel}.` },
  ];

  const exec = async (name: string, argsJson: string): Promise<string> => {
    switch (name) {
      case "load_opening_snapshot":
        state.opening = await source.openingSnapshot();
        return JSON.stringify({ takenAt: state.opening.takenAt, source: state.opening.source, mints: state.opening.holdings.map((h) => h.symbol) });
      case "load_closing_snapshot":
        state.closing = await source.closingSnapshot();
        return JSON.stringify({ takenAt: state.closing.takenAt, source: state.closing.source, mints: state.closing.holdings.map((h) => h.symbol) });
      case "load_spl_transfers":
        state.transfers = await source.splTransfers();
        return JSON.stringify({ count: state.transfers.length, symbols: [...new Set(state.transfers.map((t) => t.symbol))] });
      case "check_native_sol": {
        const n = await source.nativeSol();
        state.native = n;
        return JSON.stringify({ covered: n.covered, note: n.note });
      }
      case "run_close": {
        if (run.memo) return JSON.stringify({ error: "Memo already accepted; the close is frozen." });
        if (!state.opening || !state.closing || !state.transfers) return JSON.stringify({ error: "Load opening, closing and transfers first." });
        const input: CloseInput = {
          wallet: source.wallet,
          periodStart: source.periodStart,
          periodEnd: source.periodEnd,
          opening: state.opening,
          closing: state.closing,
          transfers: [...state.transfers, ...(state.native?.transfers ?? [])],
          nativeSolCovered: state.native?.covered ?? false,
          policy: source.policy(),
          evidence: source.evidence(),
          dataLabel: source.dataLabel,
        };
        run.result = computeClose(input);
        return JSON.stringify({
          findings: run.result.findings.map((f) => ({ code: f.code, severity: f.severity, symbol: f.symbol, factIds: f.factIds })),
          factIds: Object.keys(run.result.facts),
          coverage: run.result.coverage,
        });
      }
      case "submit_memo": {
        if (!run.result) return JSON.stringify({ error: "Run run_close before submitting a memo." });
        const memo = String(JSON.parse(argsJson || "{}").memo ?? "");
        const v = verifyMemo(memo, run.result);
        if (v.ok) {
          run.memo = { text: memo, rendered: v.rendered, verified: true, errors: [], fallback: false };
          return JSON.stringify({ accepted: true });
        }
        rejections++;
        return JSON.stringify({ accepted: false, errors: v.errors.slice(0, 10) });
      }
      default:
        return JSON.stringify({ error: `Unknown tool ${name}` });
    }
  };

  for (let i = 0; i < MAX_STEPS && !run.memo && rejections < MAX_MEMO_REJECTIONS; i++) {
    const resp = await provider.chat(messages, TOOLS);
    if (resp.toolCalls.length === 0) {
      messages.push({ role: "assistant", content: resp.content });
      messages.push({ role: "user", content: "Use the tools. Finish by calling submit_memo." });
      continue;
    }
    messages.push({ role: "assistant", content: resp.content, tool_calls: resp.toolCalls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.arguments } })) });
    for (const call of resp.toolCalls) {
      // Freeze the run as soon as a memo is accepted or rejections are exhausted.
      if (run.memo || rejections >= MAX_MEMO_REJECTIONS) break;
      let out: string;
      let ok = true;
      try {
        out = await exec(call.name, call.arguments);
        ok = !out.includes('"error"') && !out.includes('"accepted":false');
      } catch (e) {
        out = JSON.stringify({ error: redact((e as Error).message) });
        ok = false;
      }
      run.steps.push({ tool: call.name, input: call.arguments, outputSummary: out.slice(0, 400), ok });
      messages.push({ role: "tool", tool_call_id: call.id, content: out });
    }
  }

  // Deterministic fallback: if the model never produced a verified memo, use the template.
  if (!run.memo && run.result) {
    const t = templateMemo(run.result);
    const v = verifyMemo(t, run.result);
    run.memo = { text: t, rendered: v.rendered, verified: v.ok, errors: v.errors, fallback: true };
  }
  return run;
}

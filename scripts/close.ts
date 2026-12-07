/* CLI: npm run close   (defaults: DATA_MODE=fixtures LLM_PROVIDER=fixtures, no keys needed) */
import { runFromEnv } from "../src/lib/run";

async function main() {
  const run = await runFromEnv();
  console.log(`Agent provider: ${run.provider} (${run.model})`);
  for (const s of run.steps) console.log(`  ${s.ok ? "✓" : "✗"} ${s.tool} → ${s.outputSummary.slice(0, 120)}`);
  if (!run.result) throw new Error("No close result");
  console.log(`\nData: ${run.result.dataLabel}`);
  console.table(run.result.lines.map((l) => ({ symbol: l.symbol, status: l.status, opening: l.openingRaw, in: l.inflowRaw, out: l.outflowRaw, closing: l.closingRaw, difference: l.differenceRaw, residualUsd: l.usd?.residualUsd ?? "n/a" })));
  console.log(`\nMemo (verified=${run.memo?.verified}, fallback=${run.memo?.fallback}):\n${run.memo?.rendered}`);
  if (!run.memo?.verified) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

import { runFixtureDemo } from "@/lib/run";
import { rawToTokens } from "@/lib/engine/money";
import styles from "./page.module.css";

const tok = (raw: string, d: number) => rawToTokens(raw, d).toFixed(Math.min(d, 4));

export default async function Home() {
  const run = await runFixtureDemo();
  const r = run.result!;
  return (
    <main className={styles.main}>
      <header>
        <h1>Cuadre</h1>
        <p>Read-only period close agent for Solana treasuries. Every number comes from data; the agent explains, it never invents.</p>
        <p className={styles.banner}>{r.dataLabel}</p>
      </header>

      <section>
        <h2>1. Agent plan ({run.provider}: {run.model})</h2>
        <ol>
          {run.steps.map((s, i) => (
            <li key={i}><code>{s.tool}</code> {s.ok ? "✓" : "✗"}</li>
          ))}
        </ol>
      </section>

      <section>
        <h2>2. Roll-forward ({r.periodStart} → {r.periodEnd})</h2>
        <table className={styles.table}>
          <thead>
            <tr><th>Token</th><th>Opening</th><th>In</th><th>Out</th><th>Closing</th><th>Difference</th><th>Status</th></tr>
          </thead>
          <tbody>
            {r.lines.map((l) => (
              <tr key={l.mint} className={l.status !== "ok" ? styles.bad : undefined}>
                <td>{l.symbol}</td>
                <td>{tok(l.openingRaw, l.decimals)}</td>
                <td>{tok(l.inflowRaw, l.decimals)}</td>
                <td>{tok(l.outflowRaw, l.decimals)}</td>
                <td>{tok(l.closingRaw, l.decimals)}</td>
                <td>{tok(l.differenceRaw, l.decimals)}</td>
                <td title={l.statusReason}>{l.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>3. Verified memo {run.memo?.fallback ? "(deterministic fallback)" : ""}</h2>
        <pre className={styles.memo}>{run.memo?.rendered}</pre>
        <p>Verifier: {run.memo?.verified ? "every figure maps to a fact with evidence" : `rejected: ${run.memo?.errors.join("; ")}`}</p>
      </section>

      <footer className={styles.footer}>
        Price and on-chain data: Powered by CoinGecko API (<a href="https://www.coingecko.com/en/api?utm_source=cuadre&utm_medium=referral">coingecko.com</a>).
        In this synthetic fixture the numbers are invented; live runs show real CoinGecko and Solana RPC data with evidence ids.
      </footer>
    </main>
  );
}

# Cuadre

**EN** — Cuadre is a read-only **period-close agent for Solana treasuries**. An AI agent plans the close and calls tools (CoinGecko API, Solana RPC, a deterministic accounting engine), then explains every discrepancy. The agent never types a number: every figure in its memo is a placeholder that resolves to a computed fact with evidence, and a verifier rejects anything else.

**ES** — Cuadre es un **agente de cierre de periodo para tesorerías Solana**, de solo lectura. El agente planifica el cierre, llama herramientas (API de CoinGecko, RPC de Solana y un motor contable determinista) y explica cada diferencia. Nunca escribe un número: cada cifra del memo es una referencia a un dato calculado con evidencia, y un verificador rechaza lo demás.

> Built for the **Long Tail** hackathon (Superteam × CoinGecko), AI Agents track, from 7 Dec 2026. Work in progress.

## What it does

1. **Independent opening snapshot** from Solana RPC at period start (so the close cannot "balance by construction").
2. **Closing snapshot** from CoinGecko wallet balances (`network=solana`).
3. **SPL transfers** in the period from CoinGecko.
4. **Roll-forward per mint, in token units:** `difference = closing − opening − inflows + outflows`. Differences are shown, never absorbed.
5. **USD bridge** (closing − opening = flows at closing price + price effect + difference), residual must be exactly zero.
6. **Risk checks:** single-token concentration, stablecoin runway (against a user-entered budget, labelled as an assumption), liquidity signal (position / total pool reserve — a signal, not an exit price), unpriced tokens (never valued at zero), native SOL coverage.
7. **Agent memo** explaining each finding, verified number by number.

No signing, no wallet connection, no funds moved.

## Run it without any key (fixtures)

```bash
npm install
npm test            # engine, verifier and agent tests
npm run close       # agent run in the terminal (fixtures + scripted agent)
npm run dev         # http://localhost:3000
```

The default data set is a **SYNTHETIC FIXTURE** (invented wallet and numbers, clearly labelled) used for tests and keyless replay. A recorded live run on a real public wallet will be added before submission.

## Modes (`.env.local`, see `.env.example`)

| Variable | Values | Notes |
|---|---|---|
| `DATA_MODE` | `fixtures` (default) · `live` | `live` needs `COINGECKO_API_KEY` (hackathon Analyst key). |
| `LLM_PROVIDER` | `fixtures` (default, scripted replay, no LLM) · `gemini` · `groq` · `openrouter` · `ollama` | All real providers use the OpenAI-compatible Chat Completions API. |
| `LLM_MODEL` / `LLM_BASE_URL` | optional overrides | |

Free-tier defaults: Gemini `gemini-3.5-flash-lite` (`GEMINI_API_KEY`), Groq `openai/gpt-oss-120b` (`GROQ_API_KEY`), OpenRouter `openrouter/free` (`OPENROUTER_API_KEY`), Ollama local. Never commit keys; `.env*` is git-ignored.

## How CoinGecko API is used

- `GET /onchain/wallets/{address}/balances?networks=solana` — closing snapshot with price, value, CoinGecko id and total pool reserve per token.
- `GET /onchain/networks/solana/wallets/{address}/transfers` — SPL movements in the period (cursor pagination, ≤30-day window).
- `GET /onchain/simple/networks/solana/token_price/{addresses}` — prices for the opening snapshot (planned).
- `GET /onchain/networks/solana/tokens/{address}/info` and `/pools` — token safety and liquidity context (planned).

Data attribution: price and on-chain data **Powered by CoinGecko API**.

## How Solana is used

- Reads real Solana mainnet treasuries by address (e.g. public DAO vaults): SPL mints, token accounts and transactions.
- Opening snapshot straight from Solana JSON-RPC (`getBalance`, `getTokenAccountsByOwner`) as an independent control.
- Native SOL movements (not covered by CoinGecko transfers) to be rebuilt from RPC transactions; until then they are flagged `NATIVE_SOL_NOT_COVERED`.

## Project layout

```
src/lib/engine/   deterministic close (types, roll-forward, USD bridge, risk, verifier)
src/lib/agent/    tool definitions, agent loop, pluggable LLM providers
src/lib/data/     data sources: fixtures and live (CoinGecko + Solana RPC)
src/fixtures/     synthetic fixture (labelled)
scripts/close.ts  CLI run
tests/            vitest
```

## Status

Day 1 scaffold (7 Dec 2026): engine, verifier, agent loop with scripted provider, fixtures mode, CLI and page. Next: live data, opening snapshot job, real LLM providers, recorded live run, screenshots.

License: MIT.

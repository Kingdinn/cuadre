# Backlog (from the day-1 code review, 7 Dec 2026)

Fixed on day 1: verifier bypasses (glued/fullwidth digits, inherited keys, empty memo, finding coverage), fact-id collisions, native SOL vs WSOL, agent freezing after an accepted memo, transfer evidence ids, key redaction in errors, request timeouts, pagination fails loudly, 30-day window check.

Open (live mode, day 3+):
- Lossless integer parsing of RPC lamports above 2^53 and strict JSON-RPC error handling.
- Runtime validation of inputs (non-negative integer raw amounts, consistent decimals per mint, finite prices) with zod.
- USD bridge display rounding: expose a rounding line so displayed components always add up.
- Overall run deadline / cancellation for the agent loop.
- Opening-snapshot job (`npm run snapshot`) + GitHub Actions cron; CoinGecko price fill for the RPC opening snapshot.
- Agent tools: `investigate_difference`, `token_context`, optional CoinGecko MCP; recorded live replay.

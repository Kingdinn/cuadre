/**
 * Pluggable LLM providers. All real providers speak the OpenAI-compatible Chat Completions API,
 * so one client covers Gemini (free tier), Groq (free tier), OpenRouter (:free models) and local Ollama.
 * LLM_PROVIDER=fixtures needs no key and replays a scripted plan (no LLM).
 */

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ChatResponse {
  content: string | null;
  toolCalls: ToolCall[];
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  chat(messages: ChatMessage[], tools: ToolSpec[]): Promise<ChatResponse>;
}

interface ProviderConfig {
  baseUrl: string;
  keyEnv: string | null;
  defaultModel: string;
}

/** Defaults verified against public docs on 2026-12-07; confirm model ids in each console before the demo. */
export const PROVIDERS: Record<string, ProviderConfig> = {
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", keyEnv: "GEMINI_API_KEY", defaultModel: "gemini-3.5-flash-lite" },
  groq: { baseUrl: "https://api.groq.com/openai/v1", keyEnv: "GROQ_API_KEY", defaultModel: "openai/gpt-oss-120b" },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", keyEnv: "OPENROUTER_API_KEY", defaultModel: "openrouter/free" },
  ollama: { baseUrl: "http://localhost:11434/v1", keyEnv: null, defaultModel: "qwen3:8b" },
};

export class OpenAICompatibleProvider implements LlmProvider {
  constructor(readonly name: string, readonly model: string, private readonly baseUrl: string, private readonly apiKey: string | null) {}

  async chat(messages: ChatMessage[], tools: ToolSpec[]): Promise<ChatResponse> {
    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      signal: AbortSignal.timeout(60_000),
      method: "POST",
      headers: { "content-type": "application/json", ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}) },
      body: JSON.stringify({
        model: this.model,
        messages,
        tools: tools.map((t) => ({ type: "function", function: t })),
        tool_choice: "auto",
        temperature: 0,
      }),
    });
    if (!res.ok) throw new Error(`${this.name} LLM HTTP ${res.status}`);
    const json = await res.json();
    const msg = json.choices?.[0]?.message ?? {};
    return {
      content: msg.content ?? null,
      toolCalls: (msg.tool_calls ?? []).map((c: { id: string; function: { name: string; arguments: string } }) => ({ id: c.id, name: c.function.name, arguments: c.function.arguments || "{}" })),
    };
  }
}

/**
 * Scripted provider: a fixed, honest plan that exercises every tool and submits a memo built only from
 * fact placeholders. It is labelled "scripted replay (no LLM)" wherever it is shown.
 */
export class ScriptedProvider implements LlmProvider {
  readonly name = "fixtures";
  readonly model = "scripted-replay-no-llm";
  private step = 0;
  private readonly plan = [
    "load_opening_snapshot",
    "load_closing_snapshot",
    "load_spl_transfers",
    "check_native_sol",
    "run_close",
    "submit_memo",
  ];

  async chat(messages: ChatMessage[]): Promise<ChatResponse> {
    const name = this.plan[this.step++];
    if (!name) return { content: "Done.", toolCalls: [] };
    let args = "{}";
    if (name === "submit_memo") {
      const last = [...messages].reverse().find((m) => m.role === "tool" && m.content.includes("findings"));
      const close = last && "content" in last && last.content ? JSON.parse(last.content) : { findings: [] };
      const lines: string[] = ["Close memo (scripted replay, no LLM)."];
      lines.push("Priced closing value is {{fact:total.pricedClosingUsd}}; tokens without price: {{fact:coverage.unpricedCount}}.");
      for (const f of close.findings as { code: string; symbol?: string; factIds: string[] }[]) {
        const refs = f.factIds.map((id) => `{{fact:${id}}}`).join(" / ");
        const why: Record<string, string> = {
          NATIVE_SOL_NOT_COVERED: "native SOL moved but CoinGecko transfers exclude native SOL; next step is rebuilding SOL deltas from RPC transactions",
          UNEXPLAINED_DIFFERENCE: "closing balance does not match opening plus SPL movements; check for movements outside the window or a missing transfer page",
          UNPRICED_TOKEN: "no price from CoinGecko; excluded from the priced subtotal, never valued at zero",
          CONCENTRATION: "single-token share above policy",
          LIQUIDITY_SIGNAL: "position is large relative to total pool reserves; this is a liquidity signal, not an exit price",
          RUNWAY: "stablecoin runway under the user's monthly budget assumption",
          UNRESOLVED_MINT: "mint missing from one snapshot",
        };
        lines.push(`- ${f.code}${f.symbol ? ` ${f.symbol}` : ""}: ${refs}. Reason: ${why[f.code] ?? "see facts"}.`);
      }
      args = JSON.stringify({ memo: lines.join("\n") });
    }
    return { content: null, toolCalls: [{ id: `call_${this.step}`, name, arguments: args }] };
  }
}

export function providerFromEnv(env: Record<string, string | undefined> = process.env): LlmProvider {
  const name = (env.LLM_PROVIDER || "fixtures").toLowerCase();
  if (name === "fixtures") return new ScriptedProvider();
  const cfg = PROVIDERS[name];
  if (!cfg) throw new Error(`Unknown LLM_PROVIDER "${name}". Use fixtures | gemini | groq | openrouter | ollama.`);
  const key = cfg.keyEnv ? env[cfg.keyEnv] : null;
  if (cfg.keyEnv && !key) throw new Error(`${cfg.keyEnv} missing for LLM_PROVIDER=${name}. Use LLM_PROVIDER=fixtures to run without keys.`);
  return new OpenAICompatibleProvider(name, env.LLM_MODEL || cfg.defaultModel, env.LLM_BASE_URL || cfg.baseUrl, key ?? null);
}

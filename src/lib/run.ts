import fixture from "../fixtures/synthetic-close.json";
import type { CloseInput } from "./engine/types";
import { FixtureSource, type DataSource } from "./data/source";
import { providerFromEnv, ScriptedProvider } from "./agent/providers";
import { runAgent } from "./agent/agent";

export function sourceFromEnv(env: Record<string, string | undefined> = process.env): DataSource {
  const mode = (env.DATA_MODE || "fixtures").toLowerCase();
  if (mode === "fixtures") return new FixtureSource(fixture as unknown as CloseInput);
  throw new Error("DATA_MODE=live is not wired yet (day 3). Use DATA_MODE=fixtures.");
}

/** Used by the web page: always keyless fixtures + scripted agent, so the public demo never needs secrets. */
export async function runFixtureDemo() {
  return runAgent(new FixtureSource(fixture as unknown as CloseInput), new ScriptedProvider());
}

export async function runFromEnv() {
  return runAgent(sourceFromEnv(), providerFromEnv());
}

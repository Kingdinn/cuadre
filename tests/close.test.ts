import { describe, expect, it } from "vitest";
import fixture from "../src/fixtures/synthetic-close.json";
import { computeClose } from "../src/lib/engine/close";
import { verifyMemo } from "../src/lib/engine/verifier";
import type { CloseInput } from "../src/lib/engine/types";
import { runFixtureDemo } from "../src/lib/run";

const input = fixture as unknown as CloseInput;

describe("deterministic close", () => {
  const r = computeClose(input);
  const line = (s: string) => r.lines.find((l) => l.symbol === s)!;

  it("USDC rolls forward with zero difference", () => {
    expect(line("USDC").status).toBe("ok");
    expect(line("USDC").differenceRaw).toBe("0");
  });

  it("shows, never absorbs, an unexplained SPL difference", () => {
    expect(line("JUP").status).toBe("difference");
    expect(line("JUP").differenceRaw).toBe("-1000000000");
    expect(r.findings.some((f) => f.code === "UNEXPLAINED_DIFFERENCE" && f.symbol === "JUP")).toBe(true);
  });

  it("flags native SOL as not covered instead of hiding it", () => {
    expect(r.findings.some((f) => f.code === "NATIVE_SOL_NOT_COVERED")).toBe(true);
  });

  it("USD bridge residual is exactly zero for every priced line", () => {
    for (const l of r.lines) if (l.usd) expect(l.usd.residualUsd).toBe("0.00000000");
  });

  it("never values an unpriced token at zero", () => {
    expect(line("NOPX").usd).toBeNull();
    expect(r.findings.some((f) => f.code === "UNPRICED_TOKEN" && f.symbol === "NOPX")).toBe(true);
    expect(r.facts["coverage.unpricedCount"].value).toBe("1");
  });

  it("raises a liquidity signal for a large position vs pool reserve", () => {
    expect(r.findings.some((f) => f.code === "LIQUIDITY_SIGNAL" && f.symbol === "LTX")).toBe(true);
  });
});

describe("verifier", () => {
  const r = computeClose(input);
  it("accepts placeholders that exist", () => {
    expect(verifyMemo("JUP difference: {{fact:line.JUP.difference}}", r).ok).toBe(true);
  });
  it("rejects a number typed by the model", () => {
    const v = verifyMemo("The treasury holds 668050 USD.", r);
    expect(v.ok).toBe(false);
    expect(v.errors[0]).toMatch(/Unsupported number/);
  });
  it("rejects unknown facts", () => {
    expect(verifyMemo("{{fact:made.up}}", r).ok).toBe(false);
  });
});

describe("agent in fixtures mode", () => {
  it("plans the close with tools and produces a verified memo without any key", async () => {
    const run = await runFixtureDemo();
    expect(run.steps.map((s) => s.tool)).toEqual([
      "load_opening_snapshot",
      "load_closing_snapshot",
      "load_spl_transfers",
      "check_native_sol",
      "run_close",
      "submit_memo",
    ]);
    expect(run.memo?.verified).toBe(true);
    expect(run.memo?.fallback).toBe(false);
  });
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPreRows, preAgreement, summarize, type Row } from "./report.ts";
import type { Observation, PreSnapshot, Result } from "./types.ts";

test("PnL і точність рахуються по реальному множнику", () => {
  const rows: Row[] = [
    { roundStart: 1, side: "UP", winner: "UP", source: "official", mult: 1.9, multLate: null },
    { roundStart: 2, side: "UP", winner: "DOWN", source: "official", mult: 1.9, multLate: null },
    { roundStart: 3, side: "DOWN", winner: "DOWN", source: "binance", mult: null, multLate: null },
  ];
  const s = summarize(rows);
  assert.equal(s.wins, 2);
  assert.equal(s.decided, 3);
  assert.ok(Math.abs(s.pnl10 - (9 - 10)) < 1e-9); // +$9 і −$10, третій без ціни
});

test("ставка до старту: береться попередній сигнал і ціна того знімка", () => {
  const sig = (side: "UP" | "DOWN" | null) => ({ triggered: side != null, side, ret: 0, sigma: 1, z: 0 });
  const quote = (m: number) => ({ bestAsk: 0.5, fills: { "10": { filled: 10, avgPrice: 0.5, multiplier: m } } });
  const pre = (side: "UP" | "DOWN" | null): PreSnapshot =>
    ({ offsetMs: -5000, at: 0, bookTs: null, UP: quote(1.96), DOWN: quote(1.9), signal: sig(side) });
  const o = (roundStart: number, preSide: "UP" | "DOWN" | null, finalSide: "UP" | "DOWN" | null): Observation => ({
    v: 1, roundStart, roundEnd: null, roundId: null, marketId: null, prevCandle: { open: 1, close: 1, time: 0 },
    signal: sig(finalSide), feeRateBps: 200, upIsBook: true, snapshots: [], pre: [pre(preSide)], errors: [],
  });
  const obs = [o(1, "UP", "UP"), o(2, "DOWN", null), o(3, null, "UP")];
  const res: Result[] = [1, 2, 3].map((roundStart) =>
    ({ v: 1, roundStart, marketId: null, official: "UP", startPrice: 1, endPrice: 2, binance: "UP", resolvedAt: 0 }));

  const rows = buildPreRows(obs, res, -5000);
  assert.deepEqual(rows.map((r) => [r.roundStart, r.side, r.mult]), [[1, "UP", 1.96], [2, "DOWN", 1.9]]);
  assert.deepEqual(preAgreement(obs, -5000), { pre: 2, final: 2, both: 1, kept: 0.5, caught: 0.5 });
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { runBot, type Bot } from "./bots.ts";
import type { Observation, PreSnapshot, Result } from "./types.ts";

const HOUR = 3_600_000;
const sig = (side: "UP" | "DOWN" | null) => ({ triggered: side != null, side, ret: 0, sigma: 1, z: 0 });
const quote = (m: number) => ({
  bestAsk: 0.5,
  fills: { "10": { filled: 10, avgPrice: 0.5, multiplier: m }, "50": { filled: 50, avgPrice: 0.5, multiplier: m - 0.1 } },
});
const obs = (asset: string, roundStart: number, side: "UP" | "DOWN" | null): Observation => {
  const pre: PreSnapshot = { offsetMs: -5000, at: 0, bookTs: null, UP: quote(2), DOWN: quote(2), signal: sig(side) };
  return {
    v: 1, asset, roundStart, roundEnd: null, roundId: null, marketId: null, prevCandle: { open: 1, close: 1, time: 0 },
    signal: sig(side), feeRateBps: 200, upIsBook: true, snapshots: [], pre: [pre], errors: [],
  };
};
const res = (asset: string, roundStart: number, official: "UP" | "DOWN" | "TIE"): Result =>
  ({ v: 1, asset, roundStart, marketId: null, official, startPrice: 1, endPrice: 2, binance: null, resolvedAt: 0 });

test("бот ставить лише на свої монети й години та рахує виграш у доларах", () => {
  const o = [
    obs("BTC", 10 * HOUR, "UP"), // виграш
    obs("BTC", 11 * HOUR, "DOWN"), // програш
    obs("BTC", 12 * HOUR, "UP"), // не та година
    obs("ETH", 10 * HOUR, "UP"), // не та монета
    obs("BTC", 10 * HOUR + 300_000, null), // без сигналу
    obs("BTC", 10 * HOUR + 600_000, "UP"), // ще без результату
  ];
  const r = [res("BTC", 10 * HOUR, "UP"), res("BTC", 11 * HOUR, "UP"), res("BTC", 12 * HOUR, "UP"), res("ETH", 10 * HOUR, "UP")];
  const bot: Bot = { name: "t", assets: ["BTC"], hours: [10, 11] };
  const out = runBot(bot, o, r);
  assert.equal(out.bets, 2);
  assert.equal(out.wins, 1);
  assert.equal(out.pending, 1);
  assert.ok(Math.abs(out.pnl[0] - (5 * 1 - 5)) < 1e-9); // $5: +5 і −5
  assert.ok(Math.abs(out.pnl[1] - (50 * 0.9 - 50)) < 1e-9); // $50: +45 і −50
});

test("skipHours і нічия", () => {
  const o = [obs("ETH", 14 * HOUR, "UP"), obs("ETH", 15 * HOUR, "UP")];
  const r = [res("ETH", 14 * HOUR, "UP"), res("ETH", 15 * HOUR, "TIE")];
  const out = runBot({ name: "t", assets: ["ETH"], skipHours: [14] }, o, r);
  assert.equal(out.bets, 1);
  assert.equal(out.ties, 1);
  assert.ok(Math.abs(out.pnl[0]) < 1e-9); // множник 2 → нічия повертає ставку
});

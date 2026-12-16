import { test } from "node:test";
import assert from "node:assert/strict";
import { summarize, type Row } from "./report.ts";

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

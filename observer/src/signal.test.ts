import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSignal, type Candle } from "./signal.ts";

const mk = (rets: number[]): Candle[] => rets.map((r, i) => ({
  time: i * 300_000, open: 100, high: 100, low: 100, close: 100 * (1 + r), closeTime: i * 300_000 + 299_999,
}));

test("різке падіння → ставимо UP, різкий ріст → DOWN, звичайний рух → без сигналу", () => {
  const base = Array.from({ length: 287 }, (_, i) => (i % 2 ? 0.001 : -0.001));
  assert.equal(computeSignal(mk([...base, -0.01]), 1.5, 288).side, "UP");
  assert.equal(computeSignal(mk([...base, 0.01]), 1.5, 288).side, "DOWN");
  assert.equal(computeSignal(mk([...base, 0.0005]), 1.5, 288).triggered, false);
});

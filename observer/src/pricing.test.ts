import { test } from "node:test";
import assert from "node:assert/strict";
import { fillMarketBuy, sideAsks, type Level } from "./pricing.ts";

// Числа зі скрінів Binance Prediction: $5, комісія 2%
test("To Win збігається з Binance: 0.52 → 9.43, 0.51 → 9.61, 0.50 → 9.80", () => {
  for (const [p, want] of [[0.52, 9.43], [0.51, 9.61], [0.5, 9.8]]) {
    const f = fillMarketBuy([[p, 1000]], 5, 200);
    assert.equal(Math.floor(f.netShares * 100) / 100, want); // Binance округлює вниз до центів
  }
});

test("проходить кілька рівнів книги і не купує більше, ніж є", () => {
  const asks: Level[] = [[0.5, 4], [0.6, 100]]; // $2 по 0.5, решта по 0.6
  const f = fillMarketBuy(asks, 8, 0);
  assert.ok(Math.abs(f.shares - (4 + 6 / 0.6)) < 1e-9);
  assert.equal(f.filled, 8);
  const thin = fillMarketBuy([[0.5, 2]], 10, 0);
  assert.equal(thin.filled, 1);
});

test("Down купується з бідів книги Up за ціною 1 − bid", () => {
  const asks: Level[] = [[0.53, 10]], bids: Level[] = [[0.51, 7], [0.5, 3]];
  assert.deepEqual(sideAsks(asks, bids, "UP", true), [[0.53, 10]]);
  assert.deepEqual(sideAsks(asks, bids, "DOWN", true), [[0.49, 7], [0.5, 3]]);
  // якщо книга котирується в Down — навпаки
  assert.deepEqual(sideAsks(asks, bids, "DOWN", false), [[0.53, 10]]);
});

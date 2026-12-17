import { test } from "node:test";
import assert from "node:assert/strict";
import { bookFor, decide, inWindow, pnlOf, riskBlock, summarizeFills, type Trade } from "./strategy.ts";
import type { Level } from "../../observer/src/pricing.ts";

const HOUR = 3_600_000;
const sig = (side: "UP" | "DOWN" | null) => ({ triggered: side != null, side, ret: 0, sigma: 1, z: 2 });
const trade = (o: Partial<Trade>): Trade => ({
  v: 1, asset: "BTC", roundStart: 10 * HOUR, marketId: 1, side: "UP", live: true, placedAt: 10 * HOUR,
  stakeUsd: 5, bookPrice: 0.53, bookMultiplier: 1.85, z: 2, ...o,
});
const lim = { dailyLossLimitUsd: 30, totalLossLimitUsd: 100, maxBetsPerDay: 16 };

test("вікно годин рахується за UTC", () => {
  assert.equal(inWindow(10 * HOUR, [10, 11]), true);
  assert.equal(inWindow(11 * HOUR + 55 * 60_000, [10, 11]), true);
  assert.equal(inWindow(12 * HOUR, [10, 11]), false);
});

test("книга Down — це перевернуті біди Up", () => {
  const asks: Level[] = [[0.54, 100]], bids: Level[] = [[0.53, 50], [0.52, 70]];
  assert.deepEqual(bookFor(asks, bids, "UP", true), [[0.54, 100]]);
  assert.deepEqual(bookFor(asks, bids, "DOWN", true), [[0.47, 50], [0.48, 70]]);
});

test("ставимо лише з сигналом, достатньою книгою і ціною не вище межі", () => {
  const book = (levels: Level[]) => () => levels;
  assert.deepEqual(decide(sig(null), book([[0.5, 100]]), 5, 0.58, 200), { bet: false, reason: "немає сигналу" });
  assert.equal(decide(sig("UP"), book([[0.53, 2]]), 5, 0.58, 200).bet, false); // у книзі лише ~$1
  assert.equal(decide(sig("UP"), book([[0.6, 100]]), 5, 0.58, 200).bet, false); // задорого
  const d = decide(sig("DOWN"), book([[0.53, 100]]), 5, 0.58, 200);
  assert.ok(d.bet && d.side === "DOWN" && Math.abs(d.price - 0.53) < 1e-9 && Math.abs(d.multiplier - 1.8533) < 1e-3);
});

test("результат у доларах: виграш, програш, нічия, невиконаний ордер", () => {
  const t = trade({ costUsd: 5, shares: 9.27 });
  assert.ok(Math.abs(pnlOf(t, "UP") - 4.27) < 1e-9);
  assert.equal(pnlOf(t, "DOWN"), -5);
  assert.ok(Math.abs(pnlOf(t, "TIE") - (9.27 / 2 - 5)) < 1e-9);
  assert.equal(pnlOf(trade({ costUsd: 0, shares: 0 }), "DOWN"), -0); // нічого не купилось — нічого не втрачено
  assert.ok(Math.abs(pnlOf(trade({ live: false }), "UP") - 5 * 0.85) < 1e-9); // пробний режим — за ціною книги
});

test("запобіжники: повтор раунду, денний і загальний ліміт, кількість ставок", () => {
  const now = 10 * HOUR + 60_000;
  assert.equal(riskBlock([], "BTC", 10 * HOUR, now, true, lim), null);
  assert.match(riskBlock([trade({})], "BTC", 10 * HOUR, now, true, lim)!, /вже ставили/);
  assert.equal(riskBlock([trade({})], "ETH", 10 * HOUR, now, true, lim), null); // інша монета
  assert.equal(riskBlock([trade({ live: false })], "BTC", 10 * HOUR, now, true, lim), null); // пробні не рахуються
  const lost = (i: number, day = 0) => trade({ roundStart: day * 24 * HOUR + i * 300_000, placedAt: day * 24 * HOUR + i * 300_000, costUsd: 5, pnlUsd: -5 });
  assert.match(riskBlock([0, 1, 2, 3, 4, 5].map((i) => lost(i)), "BTC", 10 * HOUR, now, true, lim)!, /денний ліміт/);
  // незавершена ставка рахується як програна
  assert.match(riskBlock([...[0, 1, 2, 3, 4].map((i) => lost(i)), trade({ roundStart: 9 * HOUR, placedAt: 9 * HOUR })], "BTC", 10 * HOUR, now, true, lim)!, /денний ліміт/);
  const old = Array.from({ length: 20 }, (_, i) => lost(i % 5, -1 - Math.floor(i / 5)));
  assert.match(riskBlock(old, "BTC", 10 * HOUR, now, true, lim)!, /загальний ліміт/);
  const many = Array.from({ length: 16 }, (_, i) => trade({ roundStart: i * 300_000, placedAt: i * 300_000, costUsd: 5, pnlUsd: 4 }));
  assert.match(riskBlock(many, "BTC", 10 * HOUR, now, true, lim)!, /16 ставок/);
});

test("фактичне виконання: витрати, акції після комісії, середня ціна", () => {
  const s = summarizeFills([{ price: 0.5, shares: 6 }, { price: 0.52, shares: 3.846 }], 200);
  assert.ok(Math.abs(s.costUsd - (3 + 0.52 * 3.846)) < 1e-9);
  assert.ok(Math.abs(s.shares - (6 * 0.98 + 3.846 * (1 - 0.02 * 0.48 / 0.52))) < 1e-9);
  assert.deepEqual(summarizeFills([], 200), { costUsd: 0, shares: 0, fillPrice: NaN });
});

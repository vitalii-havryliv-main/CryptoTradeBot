import { writeFileSync } from "node:fs";
import { loadCandles, outcome, type Candle } from "./data.js";
import { buildSignals, type Signal } from "./signals.js";
import { martingaleLadder, simulate, type BetConfig } from "./betting.js";
import { ev, mulberry32, pct, percentile, usd, wilson } from "./stats.js";

// ---------- Налаштування ----------
const MULT = 1.922; // множник Binance Prediction на старті раунду (зі скріна)
const BASE = 1; // базова ставка, $
const STEPS = 10; // максимум ставок у серії мартингейла
const TRAIN_SHARE = 2 / 3; // перші 8 місяців — підбір, останні 4 — перевірка
const MIN_COVERAGE = 0.1; // сигнал має ставити хоча б у 10% раундів
const MC_RUNS = 500; // скільки віртуальних років прогнати для монетки
const ROUNDS_PER_YEAR = 288 * 365;

const candles = loadCandles(new URL("../data", import.meta.url).pathname);
const split = Math.floor(candles.length * TRAIN_SHARE);
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
console.log(`Дані: ${candles.length} раундів по 5 хв, ${day(candles[0].time)} → ${day(candles.at(-1)!.time)}`);
console.log(`Навчання: до ${day(candles[split].time)}, перевірка: після\n`);

// ---------- 1. Точність сигналів ----------
interface Score { n: number; wins: number; acc: number; cov: number; ci: [number, number]; ev: number }

function score(sig: Signal, c: Candle[], from: number, to: number): Score {
  let n = 0, wins = 0;
  for (let i = Math.max(from, sig.warmup); i < to; i++) {
    const p = sig.predict(c, i);
    if (p === 0) continue;
    n++;
    if (p === outcome(c[i])) wins++;
  }
  const acc = n ? wins / n : 0;
  return { n, wins, acc, cov: n / (to - from), ci: wilson(wins, n), ev: ev(acc, MULT) };
}

/** Послідовність виграшів/програшів сигналу (для симуляції балансу). */
function* bets(sig: Signal, c: Candle[], from: number, to: number) {
  for (let i = Math.max(from, sig.warmup); i < to; i++) {
    const p = sig.predict(c, i);
    if (p !== 0) yield p === outcome(c[i]);
  }
}

const signals = buildSignals(candles);
const rows = signals.map((s) => ({
  s, train: score(s, candles, 0, split), test: score(s, candles, split, candles.length),
})).sort((a, b) => b.train.acc - a.train.acc);

const breakEven = 1 / MULT;
console.log(`1) ТОЧНІСТЬ СИГНАЛІВ (беззбитковість при ×${MULT}: ${pct(breakEven)})`);
console.log("Сигнал".padEnd(26) + "Навч. точн.  Перевірка: точн. [95% CI]      Покр.   EV/ставку");
for (const { s, train, test } of rows) {
  console.log(
    s.name.padEnd(26) + pct(train.acc).padStart(8) + "     " +
    `${pct(test.acc)} [${pct(test.ci[0], 1)}–${pct(test.ci[1], 1)}]`.padEnd(26) +
    pct(test.cov, 0).padStart(6) + "   " + pct(test.ev).padStart(7),
  );
}

const best = rows.find((r) => r.train.cov >= MIN_COVERAGE)!;
console.log(`\nНайкращий на навчанні: «${best.s.name}» — ${pct(best.train.acc)}.`);
console.log(`На перевірці: ${pct(best.test.acc)}, CI [${pct(best.test.ci[0], 1)}–${pct(best.test.ci[1], 1)}], ` +
  `EV ${pct(best.test.ev)} на ставку. ` +
  (best.test.ci[0] > breakEven ? "Перевага статистично значуща." : "Перевага не доведена: CI зачіпає беззбитковість."));

// ---------- 2. Монетка: Монте-Карло ----------
const ladder = martingaleLadder(BASE, MULT, STEPS);
console.log(`\n2) МОНЕТКА 50/50, ${MC_RUNS} віртуальних років по ${ROUNDS_PER_YEAR} раундів`);
console.log(`Мартингейл ×${MULT}: ставки ${ladder.stakes.map((x) => x.toFixed(2)).join(", ")}`);
console.log(`Капітал на повну серію з ${STEPS} ставок: ${usd(ladder.capital)}`);

function monteCarlo(label: string, cfg: BetConfig, p = 0.5) {
  const finals: number[] = [], dds: number[] = [];
  let busts = 0, ruined = 0, bets = 0;
  for (let r = 0; r < MC_RUNS; r++) {
    const rnd = mulberry32(1000 + r);
    const gen = function* () { for (let i = 0; i < ROUNDS_PER_YEAR; i++) yield rnd() < p; };
    const res = simulate(gen(), cfg);
    finals.push(res.final - cfg.bankroll); dds.push(res.maxDrawdown);
    busts += res.busts; bets += res.bets; if (res.ruined) ruined++;
  }
  finals.sort((a, b) => a - b); dds.sort((a, b) => a - b);
  const mean = finals.reduce((a, b) => a + b, 0) / finals.length;
  console.log(
    `  ${label.padEnd(34)} середній PnL ${usd(mean).padStart(10)} | 5%..95%: ${usd(percentile(finals, 0.05))}..${usd(percentile(finals, 0.95))}` +
    ` | медіана max DD ${pct(percentile(dds, 0.5), 0)} | злитих серій/рік ${(busts / MC_RUNS).toFixed(1)} | банкрутство ${pct(ruined / MC_RUNS, 0)}`,
  );
  return { label, mean, p5: percentile(finals, 0.05), p95: percentile(finals, 0.95), ruinedShare: ruined / MC_RUNS, bustsPerYear: busts / MC_RUNS, bets };
}

const mc = [
  monteCarlo(`Фікс. $1, ×2.0`, { mult: 2, bankroll: 1000, baseStake: BASE }),
  monteCarlo(`Фікс. $1, ×${MULT}`, { mult: MULT, bankroll: 1000, baseStake: BASE }),
  monteCarlo(`Мартингейл, ×2.0, банк $1023`, { mult: 2, bankroll: 1023, baseStake: BASE, martingale: { maxSteps: STEPS } }),
  monteCarlo(`Мартингейл, ×${MULT}, банк ${usd(ladder.capital)}`, { mult: MULT, bankroll: ladder.capital, baseStake: BASE, martingale: { maxSteps: STEPS } }),
];

// ---------- 3. Реальні дані: найкращий сигнал на періоді перевірки ----------
console.log(`\n3) РЕАЛЬНІ РАУНДИ ПЕРЕВІРКИ, сигнал «${best.s.name}», ×${MULT}`);
const real = [
  ["Фікс. $1, банк $1000", { mult: MULT, bankroll: 1000, baseStake: BASE }],
  [`Мартингейл, банк ${usd(ladder.capital)}`, { mult: MULT, bankroll: ladder.capital, baseStake: BASE, martingale: { maxSteps: STEPS } }],
] as const;
const realRes = real.map(([label, cfg]) => {
  const r = simulate(bets(best.s, candles, split, candles.length), cfg);
  console.log(`  ${label.padEnd(30)} ставок ${r.bets}, оборот ${usd(r.turnover)}, PnL ${usd(r.final - cfg.bankroll)}, ` +
    `max DD ${pct(r.maxDrawdown, 0)}, злитих серій ${r.busts}${r.ruined ? ", БАНКРУТ" : ""}`);
  return { label, ...r, pnl: r.final - cfg.bankroll };
});

writeFileSync(new URL("../results.json", import.meta.url), JSON.stringify({
  mult: MULT, breakEven, ladder,
  signals: rows.map(({ s, train, test }) => ({ name: s.name, train, test })),
  best: best.s.name, monteCarlo: mc, realTest: realRes,
}, null, 2));
console.log("\nЗбережено results.json");

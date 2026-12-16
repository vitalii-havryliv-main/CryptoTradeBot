/**
 * Бектест сигналу «Розворот після 1.5σ» з реальними множниками і різними
 * способами визначати розмір ставки. Банк $100.
 * Запуск: npx tsx src/sizing.ts
 */
import { loadCandles, type Candle } from "./data.js";
import { rollingSigma } from "./signals.js";
import { pct, usd } from "./stats.js";

const BANK = 100;
const K = 1.5; // поріг різкого руху, у σ
const MIN_STAKE = 1; // мінімальна ставка в Prediction, $

const c = loadCandles(new URL("../data", import.meta.url).pathname);
const sigma = rollingSigma(c, 288);
const split = Math.floor(c.length * 2 / 3);

type Res = "win" | "loss" | "tie";
interface Bet { i: number; res: Res }

/** Ставки сигналу: після руху > Kσ ставимо на протилежну сторону. Нічия = повернення 50/50. */
function signalBets(from: number, to: number): Bet[] {
  const out: Bet[] = [];
  for (let i = Math.max(from, 289); i < to; i++) {
    const prev = c[i - 1], r = prev.close / prev.open - 1;
    if (Math.abs(r) <= K * sigma[i - 1]) continue;
    const up = r < 0; // після падіння ставимо Up
    const k: Candle = c[i];
    const res: Res = k.close === k.open ? "tie" : (k.close > k.open) === up ? "win" : "loss";
    out.push({ i, res });
  }
  return out;
}

interface Sizing { name: string; stake: (bank: number) => number }
const sizings: Sizing[] = [
  { name: "Фікс. $1", stake: () => 1 },
  { name: "Фікс. $2", stake: () => 2 },
  { name: "1% від банку", stake: (b) => b * 0.01 },
  { name: "2% від банку (Келлі)", stake: (b) => b * 0.02 },
  { name: "5% від банку", stake: (b) => b * 0.05 },
  { name: "10% від банку", stake: (b) => b * 0.10 },
];

function run(bets: Bet[], mult: number, s: Sizing) {
  let bank = BANK, peak = BANK, dd = 0, n = 0, turnover = 0;
  const monthly = new Map<string, number>();
  for (const b of bets) {
    const stake = Math.max(MIN_STAKE, s.stake(bank));
    if (stake > bank) break;
    n++; turnover += stake;
    const before = bank;
    if (b.res === "win") bank += stake * (mult - 1);
    else if (b.res === "loss") bank -= stake;
    else bank += stake * (mult / 2 - 1); // нічия: 50/50 виплата мінус комісія
    peak = Math.max(peak, bank); dd = Math.max(dd, 1 - bank / peak);
    const m = new Date(c[b.i].time).toISOString().slice(0, 7);
    monthly.set(m, (monthly.get(m) ?? 0) + bank - before);
  }
  return { bank, dd, n, turnover, monthly };
}

const periods = [
  { name: "Весь рік (12.2025–11.2026)", bets: signalBets(0, c.length) },
  { name: "Лише перевірка (08–11.2026, сигнал не бачив цих даних)", bets: signalBets(split, c.length) },
];
const mults = [
  { name: "×1.922 (ціна 0.51 + комісія)", m: 1.922 },
  { name: "×1.886 (ціна 0.52 + комісія)", m: 1.886 },
  { name: "×1.85 (ціна ~0.53 + комісія)", m: 1.85 },
];

for (const p of periods) {
  const w = p.bets.filter((b) => b.res === "win").length;
  const decided = p.bets.filter((b) => b.res !== "tie").length;
  console.log(`\n=== ${p.name}: ${p.bets.length} ставок, точність ${pct(w / decided)} ===`);
  for (const { name, m } of mults) {
    console.log(`\n  Множник ${name}`);
    for (const s of sizings) {
      const r = run(p.bets, m, s);
      console.log(`    ${s.name.padEnd(22)} банк ${usd(r.bank).padStart(10)}  (${pct(r.bank / BANK - 1, 0).padStart(6)})  ` +
        `max просадка ${pct(r.dd, 0).padStart(4)}  оборот ${usd(r.turnover)}`);
    }
  }
}

// Помісячно для базового сценарію
const base = run(periods[0].bets, 1.886, sizings[2]);
console.log("\nПомісячний PnL, 1% від банку, ×1.886:");
console.log("  " + [...base.monthly].map(([m, v]) => `${m.slice(2)}: ${usd(v)}`).join("  "));

// Що буде, якщо наживо точність нижча, ніж у бектесті
console.log("\nЧутливість: якщо реальна точність нижча (1% від банку, ×1.886, 365 днів по ~33 ставки):");
const N = Math.round(periods[0].bets.length);
for (const acc of [0.50, 0.52, 0.53, 0.54, 0.55]) {
  const g = acc * Math.log(1 + 0.01 * 0.886) + (1 - acc) * Math.log(1 - 0.01);
  console.log(`  точність ${pct(acc, 0)}: очікуваний банк ~${usd(BANK * Math.exp(g * N))}`);
}

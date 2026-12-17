/**
 * Віртуальні боти: що було б, якби ставили за правилами нижче по реальних цінах зі знімків спостерігача.
 * Ставка робиться за 5 с до старту раунду, за попереднім сигналом на той момент (остаточного ще не знаємо).
 * Запуск: npm run bots
 */
import { files, readAll } from "./store.ts";
import { multOf } from "./report.ts";
import { assetOf, type Observation, type Result } from "./types.ts";

export interface Bot {
  name: string;
  assets: string[];
  hours?: number[]; // ставити лише в ці години UTC (за стартом раунду)
  skipHours?: number[]; // не ставити в ці години UTC
}

export const bots: Bot[] = [
  { name: "1. BTC, розворот, усі години (контроль)", assets: ["BTC"] },
  { name: "2. ETH, розворот, усі години", assets: ["ETH"] },
  { name: "3. BTC+ETH, лише 10–11 UTC (12–14 Київ)", assets: ["BTC", "ETH"], hours: [10, 11] },
  { name: "4. ETH, лише 3–4 UTC (05–07 Київ)", assets: ["ETH"], hours: [3, 4] },
  { name: "5. ETH без 14 і 20 UTC", assets: ["ETH"], skipHours: [14, 20] },
];

/** Показана ставка в $ → ключ ставки у знімку. $5 у знімках немає, береться ціна для $10 (трохи гірша). */
export const stakes: { usd: number; key: string }[] = [{ usd: 5, key: "10" }, { usd: 50, key: "50" }];
const ENTRY_OFFSET_MS = -5000;

export interface BotResult {
  bets: number; wins: number; ties: number; pending: number;
  pnl: number[]; // у доларах, по одному на кожну ставку зі `stakes`
  unfilled: number[]; // скільки ставок не вмістились у книгу
  days: number;
}

export function runBot(bot: Bot, obs: Observation[], res: Result[]): BotResult {
  const mine = obs.filter((o) => bot.assets.includes(assetOf(o)) && o.pre?.length);
  const byKey = new Map(res.map((r) => [assetOf(r) + r.roundStart, r]));
  const out: BotResult = { bets: 0, wins: 0, ties: 0, pending: 0, pnl: stakes.map(() => 0), unfilled: stakes.map(() => 0), days: 0 };
  if (!mine.length) return out;
  const times = mine.map((o) => o.roundStart);
  out.days = (Math.max(...times) - Math.min(...times) + 300_000) / 86_400_000;

  for (const o of mine) {
    const hour = new Date(o.roundStart).getUTCHours();
    if (bot.hours && !bot.hours.includes(hour)) continue;
    if (bot.skipHours?.includes(hour)) continue;
    const snap = o.pre!.find((p) => p.offsetMs === ENTRY_OFFSET_MS);
    const side = snap?.signal?.triggered ? snap.signal.side : null;
    if (!snap || !side) continue;
    const r = byKey.get(assetOf(o) + o.roundStart);
    const winner = r?.official ?? r?.binance ?? null;
    if (!winner) { out.pending++; continue; }
    out.bets++;
    if (winner === "TIE") out.ties++; else if (winner === side) out.wins++;
    stakes.forEach((s, i) => {
      const m = multOf(snap, side, s.key);
      if (m == null) { out.unfilled[i]++; return; }
      out.pnl[i] += s.usd * (winner === "TIE" ? m / 2 - 1 : winner === side ? m - 1 : -1);
    });
  }
  return out;
}

function main() {
  const obs = readAll<Observation>(files.observations);
  const res = readAll<Result>(files.results);
  const usd = (x: number) => `${x >= 0 ? "+" : "−"}$${Math.abs(x).toFixed(0)}`;
  console.log("Віртуальні боти: ставка за 5 с до старту, реальна ціна зі знімка, комісія врахована.\n");
  for (const bot of bots) {
    const r = runBot(bot, obs, res);
    console.log(bot.name);
    if (!r.bets) { console.log("  ставок ще не було\n"); continue; }
    const decided = r.bets - r.ties;
    console.log(`  ${r.bets} ставок за ${r.days.toFixed(1)} доби (${(r.bets / r.days).toFixed(1)}/добу), виграно ${r.wins} із ${decided}` +
      ` (${(r.wins / decided * 100).toFixed(0)} зі 100)${r.pending ? `, ще без результату: ${r.pending}` : ""}`);
    stakes.forEach((s, i) => {
      // Темп на місяць показуємо лише коли ставок достатньо, інакше це множення шуму.
      const pace = r.bets >= 100 ? `, темп ${usd(r.pnl[i] / r.days * 30)} на місяць` : "";
      console.log(`  ставка $${s.usd}: ${usd(r.pnl[i])}${pace}` +
        (r.unfilled[i] ? ` (не вмістилось у книгу: ${r.unfilled[i]})` : ""));
    });
    console.log();
  }
  console.log("До ~100 ставок на бота результат — шум. Боти 3 і 4 наберуть стільки за 1–2 місяці.");
}

if (process.argv[1]?.endsWith("bots.ts")) main();

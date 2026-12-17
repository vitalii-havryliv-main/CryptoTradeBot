/**
 * Рішення бота без мережі й без грошей — чисті функції, покриті тестами.
 */
import { fillMarketBuy, sideAsks, type Level } from "../../observer/src/pricing.ts";
import type { Side, SignalResult } from "../../observer/src/signal.ts";

export interface Trade {
  v: 1;
  asset: string;
  roundStart: number;
  marketId: number;
  side: Side;
  live: boolean; // false — запис «зробив би», грошей не було
  placedAt: number;
  stakeUsd: number;
  bookPrice: number; // середня ціна для нашої ставки за книгою в момент рішення
  bookMultiplier: number;
  z: number;
  orderHash?: string;
  orderId?: string;
  /** Фактичне виконання (з подій /orders/matches). */
  costUsd?: number;
  shares?: number; // акцій після комісії = виплата у $ при виграші
  fillPrice?: number;
  error?: string;
  /** Дописується після завершення раунду. */
  winner?: Side | "TIE";
  pnlUsd?: number;
}

export interface Limits { dailyLossLimitUsd: number; totalLossLimitUsd: number; maxBetsPerDay: number }

export const inWindow = (roundStart: number, hoursUtc: number[]) => hoursUtc.includes(new Date(roundStart).getUTCHours());

/** Книга для купівлі потрібної сторони: asks цієї сторони від найдешевшого. */
export function bookFor(asks: Level[], bids: Level[], side: Side, upIsBook: boolean): Level[] {
  return sideAsks(asks, bids, side, upIsBook);
}

export type Decision =
  | { bet: true; side: Side; price: number; multiplier: number }
  | { bet: false; reason: string };

/** Ставимо, якщо є сигнал, книги вистачає на всю ставку і ціна не вища за межу. */
export function decide(signal: SignalResult | null, sideBook: (side: Side) => Level[], stakeUsd: number, maxPrice: number, feeRateBps: number): Decision {
  if (!signal?.triggered || !signal.side) return { bet: false, reason: "немає сигналу" };
  const fill = fillMarketBuy(sideBook(signal.side), stakeUsd, feeRateBps);
  if (fill.filled < stakeUsd * 0.99) return { bet: false, reason: `у книзі лише $${fill.filled.toFixed(2)}` };
  if (fill.avgPrice > maxPrice + 1e-9) return { bet: false, reason: `ціна ${fill.avgPrice.toFixed(3)} вища за межу ${maxPrice}` };
  return { bet: true, side: signal.side, price: fill.avgPrice, multiplier: fill.multiplier };
}

/** Результат ставки в доларах. Для незавершених і «сухих» записів рахуємо за ціною книги. */
export function pnlOf(t: Trade, winner: Side | "TIE"): number {
  const cost = t.costUsd ?? t.stakeUsd;
  const payout = t.shares ?? t.stakeUsd * t.bookMultiplier;
  if (t.live && t.costUsd === undefined) return 0; // ордер не виконався — грошей не витрачено
  return winner === "TIE" ? payout / 2 - cost : winner === t.side ? payout - cost : -cost;
}

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Причина не ставити зараз або null. Рахує лише ставки того ж режиму (справжні окремо від «сухих»). */
export function riskBlock(trades: Trade[], asset: string, roundStart: number, now: number, live: boolean, lim: Limits): string | null {
  const mine = trades.filter((t) => t.live === live && !t.error);
  if (mine.some((t) => t.asset === asset && t.roundStart === roundStart)) return "у цьому раунді вже ставили";
  const today = mine.filter((t) => dayOf(t.placedAt) === dayOf(now));
  if (today.length >= lim.maxBetsPerDay) return `ліміт ${lim.maxBetsPerDay} ставок на день`;
  // Незавершені ставки рахуємо як програні — гірший випадок.
  const loss = (a: Trade[]) => -a.reduce((s, t) => s + (t.pnlUsd ?? -(t.costUsd ?? t.stakeUsd)), 0);
  if (loss(today) >= lim.dailyLossLimitUsd) return `денний ліміт втрат $${lim.dailyLossLimitUsd}`;
  if (loss(mine) >= lim.totalLossLimitUsd) return `загальний ліміт втрат $${lim.totalLossLimitUsd}`;
  return null;
}

/** Підсумок виконання з подій матчів: скільки витратили, скільки акцій отримали після комісії. */
export function summarizeFills(fills: { price: number; shares: number }[], feeRateBps: number) {
  let cost = 0, gross = 0, net = 0;
  for (const f of fills) {
    cost += f.price * f.shares;
    gross += f.shares;
    net += f.shares * (1 - (feeRateBps / 10_000) * Math.min(f.price, 1 - f.price) / f.price);
  }
  return { costUsd: cost, shares: net, fillPrice: gross > 0 ? cost / gross : NaN };
}

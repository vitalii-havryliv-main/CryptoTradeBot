/**
 * Скільки реально отримаєш за ставку: проходимо по книзі заявок і віднімаємо комісію.
 *
 * Комісія тейкера Predict.fun: fee = rate × min(p, 1 − p) × shares (у USDT),
 * rate = feeRateBps / 10000. Списується акціями за ціною купівлі.
 * Перевірено на скріні Binance: $5 по 0.52 при rate 2% → «To Win» 9.43.
 */
import type { Side } from "./signal.ts";

export type Level = [price: number, size: number];

export interface Fill {
  stake: number; // скільки хотіли поставити
  filled: number; // скільки реально купилось (менше stake, якщо книги не вистачило)
  shares: number; // акцій до комісії
  fee: number; // комісія, USDT
  netShares: number; // акцій після комісії = виплата у $, якщо виграли
  avgPrice: number;
  multiplier: number; // netShares / filled — множник «To Win / ставка»
}

/** Ціни Up і Down у книзі. Книга котирується в outcome з indexSet = 1. */
export function sideAsks(asks: Level[], bids: Level[], side: Side, upIsBook: boolean): Level[] {
  const direct = (side === "UP") === upIsBook;
  // Купити протилежний outcome по ціні q = продати книжковий по 1 − q, тож беремо біди.
  const levels: Level[] = direct ? asks : bids.map(([p, s]) => [round4(1 - p), s]);
  return [...levels].filter(([p, s]) => p > 0 && p < 1 && s > 0).sort((a, b) => a[0] - b[0]);
}

export function fillMarketBuy(asks: Level[], stake: number, feeRateBps: number): Fill {
  const rate = feeRateBps / 10_000;
  let left = stake, shares = 0, fee = 0, netShares = 0;
  for (const [p, size] of asks) {
    if (left <= 1e-9) break;
    const cost = Math.min(left, p * size);
    const sh = cost / p;
    const f = rate * Math.min(p, 1 - p) * sh;
    shares += sh; fee += f; netShares += sh - f / p;
    left -= cost;
  }
  const filled = stake - left;
  return {
    stake, filled, shares, fee, netShares,
    avgPrice: shares > 0 ? filled / shares : NaN,
    multiplier: filled > 0 ? netShares / filled : NaN,
  };
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

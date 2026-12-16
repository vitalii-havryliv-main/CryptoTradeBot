import type { Side, SignalResult } from "./signal.ts";
import type { Fill } from "./pricing.ts";

export interface SideQuote {
  bestAsk: number | null; // найкраща ціна покупки цієї сторони
  fills: Record<string, Pick<Fill, "filled" | "avgPrice" | "multiplier">>; // ключ — ставка в $
}

export interface Snapshot {
  offsetMs: number; // скільки минуло від старту раунду
  at: number; // час знімка
  bookTs: number | null; // updateTimestampMs з API
  /** Найкращі рівні книги [ціна Up, акцій]. Немає в старих записах. Черга на купівлю Down по q — це asks на ціні 1 − q. */
  book?: { asks: [number, number][]; bids: [number, number][] };
  UP: SideQuote;
  DOWN: SideQuote;
  error?: string;
}

/** Знімок до старту раунду (offsetMs < 0): книга цього раунду + сигнал за ще не закритою свічкою. */
export interface PreSnapshot extends Snapshot {
  signal: SignalResult | null;
}

/** Один раунд: сигнал на старті + знімки ордербука. */
export interface Observation {
  v: 1;
  asset?: string; // немає в старих записах — тоді це BTC
  roundStart: number;
  roundEnd: number | null;
  roundId: number | null;
  marketId: number | null;
  prevCandle: { open: number; close: number; time: number };
  signal: SignalResult;
  feeRateBps: number | null;
  upIsBook: boolean | null;
  snapshots: Snapshot[];
  pre?: PreSnapshot[]; // немає в записах, зроблених до появи знімків до старту
  errors: string[];
}

/** Результат раунду, дописується пізніше, коли раунд розрахований. */
export interface Result {
  v: 1;
  asset?: string;
  roundStart: number;
  marketId: number | null;
  official: Side | "TIE" | null; // за правилами Predict.fun (Chainlink)
  startPrice: number | null;
  endPrice: number | null;
  binance: Side | "TIE" | null; // за свічкою Binance, як у бектесті
  resolvedAt: number;
}

export const assetOf = (r: { asset?: string }) => r.asset ?? "BTC";

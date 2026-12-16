import { config } from "./config.ts";
import { getJson } from "./http.ts";
import type { Candle } from "./signal.ts";

type RawKline = [number, string, string, string, string, string, number, ...unknown[]];

/** Останні закриті 5-хв свічки пари `symbol` (незакрита поточна відкидається). */
export async function closedCandles(symbol: string, limit = config.sigmaWindow + 5, now = Date.now()): Promise<Candle[]> {
  const raw = await getJson<RawKline[]>(
    `${config.binanceBase}/klines?symbol=${symbol}&interval=5m&limit=${limit + 1}`,
  );
  return raw
    .map((k) => ({ time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], closeTime: k[6] }))
    .filter((c) => c.closeTime < now);
}

/** Те саме, але остання свічка — поточна, ще не закрита (для попереднього сигналу до старту раунду). */
export const liveCandles = (symbol: string) => closedCandles(symbol, config.sigmaWindow + 5, Infinity);

/** Чекає, поки Binance віддасть свічку, що закінчилась у `roundStart` (буває затримка в 1–2 с). */
export async function candlesUpTo(symbol: string, roundStart: number, tries = 10): Promise<Candle[]> {
  for (let i = 0; i < tries; i++) {
    const cs = await closedCandles(symbol);
    const last = cs[cs.length - 1];
    if (last && last.closeTime >= roundStart - 1) return cs;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Binance не віддав свічку ${symbol} до ${new Date(roundStart).toISOString()}`);
}

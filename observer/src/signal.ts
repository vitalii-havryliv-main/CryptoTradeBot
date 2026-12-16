/**
 * Сигнал «розворот після різкого руху» — та сама логіка, що в simulator/src/signals.ts.
 * Раунд = 5-хв свічка пари (BTCUSDT, ETHUSDT). Якщо |close/open − 1| попередньої свічки > K·σ,
 * ставимо на протилежний напрямок у наступному раунді.
 */
export interface Candle { time: number; open: number; high: number; low: number; close: number; closeTime: number }
export type Side = "UP" | "DOWN";

export interface SignalResult {
  triggered: boolean;
  side: Side | null; // куди ставити, якщо triggered
  ret: number; // рух попередньої свічки
  sigma: number; // σ 5-хв дохідностей за вікно
  z: number; // ret / sigma
}

const ret = (c: Candle) => c.close / c.open - 1;

/**
 * σ як у бектесті: популяційне стандартне відхилення останніх `window` дохідностей,
 * включно з останньою закритою свічкою.
 */
export function sigmaOf(candles: Candle[], window: number): number {
  if (candles.length < window) throw new Error(`Потрібно ${window} свічок, є ${candles.length}`);
  const rs = candles.slice(-window).map(ret);
  const mean = rs.reduce((a, b) => a + b, 0) / window;
  const varPop = rs.reduce((a, r) => a + r * r, 0) / window - mean * mean;
  return Math.sqrt(Math.max(varPop, 0));
}

/** `candles` — закриті свічки, остання = раунд, що щойно закінчився. */
export function computeSignal(candles: Candle[], k: number, window: number): SignalResult {
  const last = candles[candles.length - 1];
  const r = ret(last);
  const s = sigmaOf(candles, window);
  const triggered = s > 0 && Math.abs(r) > k * s;
  return { triggered, side: triggered ? (r > 0 ? "DOWN" : "UP") : null, ret: r, sigma: s, z: s > 0 ? r / s : 0 };
}

/** Результат раунду за свічкою Binance: Up, якщо close > open. */
export function candleOutcome(c: Candle): Side | "TIE" {
  return c.close > c.open ? "UP" : c.close < c.open ? "DOWN" : "TIE";
}

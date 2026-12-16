import type { Candle } from "./data.js";

/**
 * Сигнал дивиться ТІЛЬКИ на свічки до i (не включно) і каже,
 * що ставити на раунд i: 1 = Up, -1 = Down, 0 = пропустити раунд.
 */
export type Prediction = 1 | -1 | 0;
export interface Signal {
  name: string;
  predict: (c: Candle[], i: number) => Prediction;
  warmup: number; // скільки свічок потрібно до першого прогнозу
}

const sign = (x: number): Prediction => (x > 0 ? 1 : x < 0 ? -1 : 0);
const ret = (k: Candle) => k.close / k.open - 1;

/** Ковзне стандартне відхилення 5-хв дохідностей; рахуємо один раз для всіх сигналів. */
export function rollingSigma(c: Candle[], n: number): Float64Array {
  const out = new Float64Array(c.length).fill(NaN);
  let s = 0, s2 = 0;
  for (let i = 0; i < c.length; i++) {
    const r = ret(c[i]);
    s += r; s2 += r * r;
    if (i >= n) { const r0 = ret(c[i - n]); s -= r0; s2 -= r0 * r0; }
    if (i >= n - 1) out[i] = Math.sqrt(Math.max(s2 / n - (s / n) ** 2, 0));
  }
  return out;
}

export function buildSignals(c: Candle[]): Signal[] {
  const sigma = rollingSigma(c, 288); // волатильність за останню добу
  const list: Signal[] = [
    { name: "Завжди Up", warmup: 0, predict: () => 1 },
    { name: "Завжди Down", warmup: 0, predict: () => -1 },
  ];

  // Моментум: куди йшла ціна останні n раундів, туди й ставимо
  for (const n of [1, 3, 6, 12]) {
    list.push({ name: `Моментум ${n}`, warmup: n,
      predict: (c, i) => sign(c[i - 1].close - c[i - n].open) });
    list.push({ name: `Розворот ${n}`, warmup: n,
      predict: (c, i) => -sign(c[i - 1].close - c[i - n].open) as Prediction });
  }

  // Розворот лише після різкого руху: |попередній раунд| > k·σ
  for (const k of [1.5, 2, 3]) {
    list.push({ name: `Розворот після ${k}σ`, warmup: 289, predict: (c, i) => {
      const r = ret(c[i - 1]), s = sigma[i - 1];
      return Math.abs(r) > k * s ? (-sign(r) as Prediction) : 0;
    } });
    list.push({ name: `Моментум після ${k}σ`, warmup: 289, predict: (c, i) => {
      const r = ret(c[i - 1]), s = sigma[i - 1];
      return Math.abs(r) > k * s ? sign(r) : 0;
    } });
  }

  // Потік ордерів: частка ринкових покупок у попередньому раунді
  for (const th of [0.55, 0.6, 0.65]) {
    list.push({ name: `Тейкер-покупки > ${th}`, warmup: 1, predict: (c, i) => {
      const k = c[i - 1];
      if (k.volume === 0) return 0;
      const share = k.takerBuy / k.volume;
      return share > th ? 1 : share < 1 - th ? -1 : 0;
    } });
  }

  // Тренд: ціна вище/нижче ковзної середньої за n раундів
  for (const n of [12, 48, 288]) {
    list.push({ name: `Тренд SMA ${n}`, warmup: n, predict: (c, i) => {
      let s = 0;
      for (let j = i - n; j < i; j++) s += c[j].close;
      return sign(c[i - 1].close - s / n);
    } });
  }
  return list;
}

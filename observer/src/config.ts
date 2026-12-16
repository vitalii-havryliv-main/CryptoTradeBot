import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Мінімальний парсер .env, щоб не тягнути залежність. Змінні з оточення мають пріоритет. */
function loadEnv(path: string) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv(join(ROOT, ".env"));

/** Монета: пара Binance для сигналу + серія раундів Predict.fun. */
export interface Asset { name: string; symbol: string; seriesSlug: string }

export const config = {
  predictApiKey: process.env.PREDICT_API_KEY ?? "",
  predictBase: "https://api.predict.fun/v1",
  binanceBase: "https://api.binance.com/api/v3",
  assets: [
    { name: "BTC", symbol: "BTCUSDT", seriesSlug: "btc-updown-5m" },
    { name: "ETH", symbol: "ETHUSDT", seriesSlug: "eth-updown-5m" },
  ] as Asset[],

  roundMs: 5 * 60_000,
  /** Сигнал: |рух попереднього раунду| > K·σ, де σ — за останні SIGMA_WINDOW раундів (як у бектесті). */
  k: Number(process.env.SIGNAL_K ?? 1.5),
  sigmaWindow: 288,

  /** Коли після старту раунду знімати ордербук. */
  snapshotOffsetsMs: [3_000, 15_000, 30_000, 60_000],
  /** Знімки ДО старту: книга наступного раунду + попередній сигнал за ще не закритою свічкою. */
  preOffsetsMs: [-30_000, -10_000, -5_000],
  /** Для яких сум рахувати множник (з урахуванням глибини книги й комісії). */
  stakesUsd: [1, 10, 50],
  /** Скільки найкращих рівнів книги зберігати з обсягами (для оцінки черги лімітних ордерів). */
  bookLevels: 3,

  /** Умови з плану: переходимо на гроші, якщо наживо обидві виконуються. */
  targetAccuracy: 0.54,
  targetMultiplier: 1.88,

  dataDir: join(ROOT, "data"),
};

/**
 * Налаштування бота зі ставками. Усе, що стосується грошей, — тут і в trader/.env.
 * Ключ API Predict береться з observer/.env (його підвантажує конфіг спостерігача).
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { config as observer } from "../../observer/src/config.ts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function loadEnv(path: string) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv(join(ROOT, ".env"));

const num = (name: string, def: number) => {
  const v = Number(process.env[name] ?? def);
  if (!Number.isFinite(v)) throw new Error(`${name} має бути числом`);
  return v;
};
const list = (name: string, def: string) => (process.env[name] ?? def).split(",").map((s) => s.trim()).filter(Boolean);

export const config = {
  /** Справжні ставки лише якщо LIVE=yes. Інакше бот тільки пише, що зробив би. */
  live: process.env.LIVE === "yes",

  /** Гаманець. Приватний ключ ніколи не логувати. */
  privateKey: process.env.WALLET_PRIVATE_KEY ?? "",
  /** Адреса Predict-акаунта (смарт-гаманець із сайту), якщо ставимо з нього; порожньо — звичайний гаманець. */
  predictAccount: process.env.PREDICT_ACCOUNT ?? "",

  /** Стратегія: розворот після різкого руху, лише в ці години UTC. */
  assets: list("ASSETS", "BTC,ETH"),
  hoursUtc: list("HOURS_UTC", "10,11").map(Number),
  /** За скільки до старту раунду ставимо (як у віртуальних ботах спостерігача). */
  entryOffsetMs: -5_000,

  stakeUsd: num("STAKE_USD", 5),
  /** Дорожче за це не купуємо: на історії плюс тримався до 0.58. */
  maxPrice: num("MAX_PRICE", 0.58),
  /** Допуск ціни в ордері: гірше ніж на стільки від ціни в книзі ордер не виконається. */
  slippageBps: num("SLIPPAGE_BPS", 200),

  /** Запобіжники. Рахуються за записаними ставками. */
  dailyLossLimitUsd: num("DAILY_LOSS_LIMIT_USD", 30),
  totalLossLimitUsd: num("TOTAL_LOSS_LIMIT_USD", 100),
  maxBetsPerDay: num("MAX_BETS_PER_DAY", 16),
  /** Якщо цей файл існує — бот не ставить. `touch trader/STOP` зупиняє ставки без зупинки процесу. */
  stopFile: join(ROOT, "STOP"),

  dataDir: join(ROOT, "data"),
  tradesFile: join(ROOT, "data", "trades.jsonl"),
  observer,
};

if (config.stakeUsd < 1) throw new Error("STAKE_USD: мінімальна ставка на Predict.fun — 1 USDT");
if (config.stakeUsd > 100) throw new Error("STAKE_USD > 100: це тестовий бот, такі суми заборонено в коді навмисно");
if (!(config.maxPrice > 0.5 && config.maxPrice < 0.7)) throw new Error("MAX_PRICE має бути між 0.5 і 0.7");

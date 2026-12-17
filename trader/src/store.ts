import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { config } from "./config.ts";
import type { Trade } from "./strategy.ts";

const keyOf = (t: Trade) => `${t.live ? "L" : "D"}|${t.asset}|${t.roundStart}`;

/** Файл лише дописується: оновлення ставки — це новий рядок із тим самим ключем, діє останній. */
export function saveTrade(t: Trade) {
  mkdirSync(config.dataDir, { recursive: true });
  appendFileSync(config.tradesFile, JSON.stringify(t) + "\n");
}

export function loadTrades(): Trade[] {
  if (!existsSync(config.tradesFile)) return [];
  const last = new Map<string, Trade>();
  for (const line of readFileSync(config.tradesFile, "utf8").split("\n")) {
    if (!line) continue;
    try { const t = JSON.parse(line) as Trade; last.set(keyOf(t), t); } catch { /* обрізаний рядок після збою */ }
  }
  return [...last.values()].sort((a, b) => a.roundStart - b.roundStart);
}

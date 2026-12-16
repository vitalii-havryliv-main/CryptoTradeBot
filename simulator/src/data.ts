import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Одна 5-хвилинна свічка = один раунд "BTC Up or Down 5m". */
export interface Candle {
  time: number; // ms, початок раунду
  open: number; // Price to Beat
  high: number;
  low: number;
  close: number; // ціна на кінець раунду
  volume: number; // BTC
  takerBuy: number; // BTC, куплено ринковими ордерами
}

/** Читає CSV-файли Binance (spot klines без заголовка) з папки. */
export function loadCandles(dir: string): Candle[] {
  const files = readdirSync(dir).filter((f) => f.endsWith(".csv")).sort();
  const out: Candle[] = [];
  for (const f of files) {
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      const p = line.split(",");
      const t = Number(p[0]);
      if (p.length < 10 || !Number.isFinite(t)) continue; // заголовок або порожній рядок
      out.push({
        time: t > 1e14 ? Math.floor(t / 1000) : t, // з 2025 Binance віддає мікросекунди
        open: +p[1], high: +p[2], low: +p[3], close: +p[4],
        volume: +p[5], takerBuy: +p[9],
      });
    }
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

/** Результат раунду: Up виграє лише якщо close > open (нічия рахується як Down). */
export const outcome = (c: Candle): 1 | -1 => (c.close > c.open ? 1 : -1);

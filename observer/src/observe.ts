/**
 * Бот-спостерігач. НІЧОГО НЕ СТАВИТЬ.
 * Кожні 5 хвилин, на старті раунду:
 *   1) рахує сигнал за свічкою Binance, що щойно закрилась;
 *   2) знаходить раунд BTC Up/Down 5m на Predict.fun;
 *   3) знімає ордербук на +3/+15/+30/+60 с і рахує реальний множник для $1/$10/$50 з комісією;
 *   4) пізніше дописує, хто виграв.
 * Запуск: npm start (на Mac краще `caffeinate -i npm start`, щоб не засинав).
 */
import { config } from "./config.ts";
import { candlesUpTo, closedCandles } from "./binance.ts";
import { candleOutcome, computeSignal } from "./signal.ts";
import { findRound, getMarket, getOrderbook, getRounds, officialOutcome, upIsBookSide, type Round } from "./predict.ts";
import { fillMarketBuy, sideAsks } from "./pricing.ts";
import { append, files, readAll } from "./store.ts";
import { sleep } from "./http.ts";
import type { Observation, Result, SideQuote, Snapshot } from "./types.ts";

const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const fmt = (x: number | null | undefined, d = 3) => (x == null || !Number.isFinite(x) ? "—" : x.toFixed(d));

async function observeRound(roundStart: number): Promise<Observation> {
  const errors: string[] = [];

  // 1) Сигнал
  const candles = await candlesUpTo(roundStart);
  const prev = candles[candles.length - 1];
  const signal = computeSignal(candles, config.k, config.sigmaWindow);

  // 2) Раунд і ринок
  let round: Round | undefined, upIsBook: boolean | null = null, feeRateBps: number | null = null;
  try {
    for (let i = 0; i < 5 && !round; i++) {
      round = findRound(await getRounds("ACTIVE", 20), roundStart);
      if (!round) await sleep(1500);
    }
    if (!round) throw new Error("раунд не знайдено серед ACTIVE");
    const market = await getMarket(round.markets[0].id);
    upIsBook = upIsBookSide(market);
    feeRateBps = market.feeRateBps;
  } catch (e) { errors.push(`round: ${(e as Error).message}`); }

  const obs: Observation = {
    v: 1, roundStart,
    roundEnd: round ? Date.parse(round.endsAt) : null,
    roundId: round?.id ?? null,
    marketId: round?.markets[0]?.id ?? null,
    prevCandle: { open: prev.open, close: prev.close, time: prev.time },
    signal, feeRateBps, upIsBook, snapshots: [], errors,
  };

  const tag = signal.triggered ? `СИГНАЛ → ${signal.side}` : "без сигналу";
  log(`Раунд ${new Date(roundStart).toISOString().slice(11, 16)} UTC | рух ${(signal.ret * 100).toFixed(3)}% = ${signal.z.toFixed(2)}σ | ${tag}`);

  // 3) Знімки ордербука
  if (obs.marketId != null && upIsBook != null && feeRateBps != null) {
    for (const offset of config.snapshotOffsetsMs) {
      await sleep(roundStart + offset - Date.now());
      obs.snapshots.push(await snapshot(obs.marketId, offset, upIsBook, feeRateBps));
    }
    const s0 = obs.snapshots[0];
    if (s0 && !s0.error) {
      const pick = signal.side ?? "UP";
      log(`  +3с: Up ${fmt(s0.UP.bestAsk, 2)} / Down ${fmt(s0.DOWN.bestAsk, 2)} | множник $10 на ${pick}: ×${fmt(s0[pick].fills["10"]?.multiplier)}`);
    }
  }
  return obs;
}

async function snapshot(marketId: number, offsetMs: number, upIsBook: boolean, feeRateBps: number): Promise<Snapshot> {
  const at = Date.now();
  const empty: SideQuote = { bestAsk: null, fills: {} };
  try {
    const ob = await getOrderbook(marketId);
    const quote = (side: "UP" | "DOWN"): SideQuote => {
      const asks = sideAsks(ob.asks, ob.bids, side, upIsBook);
      const fills: SideQuote["fills"] = {};
      for (const s of config.stakesUsd) {
        const f = fillMarketBuy(asks, s, feeRateBps);
        fills[String(s)] = { filled: f.filled, avgPrice: f.avgPrice, multiplier: f.multiplier };
      }
      return { bestAsk: asks[0]?.[0] ?? null, fills };
    };
    return { offsetMs, at, bookTs: ob.updateTimestampMs ?? null, UP: quote("UP"), DOWN: quote("DOWN") };
  } catch (e) {
    return { offsetMs, at, bookTs: null, UP: empty, DOWN: empty, error: (e as Error).message };
  }
}

/** Дописує результати для раундів, що вже закінчились, але ще без результату. */
async function resolvePending() {
  const done = new Set(readAll<Result>(files.results).map((r) => r.roundStart));
  const pending = readAll<Observation>(files.observations)
    .filter((o) => !done.has(o.roundStart) && o.roundStart + config.roundMs + 60_000 < Date.now());
  if (!pending.length) return;

  const ended = await getRounds("ENDED", 100).catch(() => [] as Round[]);
  const candles = await closedCandles(990).catch(() => []);
  for (const o of pending) {
    const round = findRound(ended, o.roundStart);
    const official = round ? officialOutcome(round) : null;
    const candle = candles.find((c) => c.time === o.roundStart);
    const ageH = (Date.now() - o.roundStart) / 3.6e6;
    // Чекаємо офіційний результат до 6 год, далі пишемо що є
    if (official == null && ageH < 6) continue;
    const ud = round?.variantDetails?.upDown;
    append(files.results, {
      v: 1, roundStart: o.roundStart, marketId: o.marketId, official,
      startPrice: ud?.startPrice ?? null, endPrice: ud?.endPrice ?? null,
      binance: candle ? candleOutcome(candle) : null, resolvedAt: Date.now(),
    } satisfies Result);
    if (o.signal.triggered) {
      const win = official ? official === o.signal.side : null;
      log(`  Результат ${new Date(o.roundStart).toISOString().slice(11, 16)}: ${official ?? "?"} (Binance ${candle ? candleOutcome(candle) : "?"}) → сигнал ${win == null ? "?" : win ? "ВИГРАВ" : "програв"}`);
    }
  }
}

async function main() {
  if (!config.predictApiKey) {
    console.error("Немає PREDICT_API_KEY. Створи файл .env з рядком PREDICT_API_KEY=... (див. .env.example)");
    process.exit(1);
  }
  log(`Спостерігач запущено. Серія ${config.seriesSlug}, сигнал |рух| > ${config.k}σ. Дані: ${files.observations}`);
  for (;;) {
    const next = Math.ceil((Date.now() + 1000) / config.roundMs) * config.roundMs;
    await sleep(next + 1500 - Date.now()); // +1.5 с, щоб Binance закрив свічку
    try {
      append(files.observations, await observeRound(next));
    } catch (e) {
      log(`Помилка раунду: ${(e as Error).message}`);
    }
    await resolvePending().catch((e) => log(`Помилка результатів: ${(e as Error).message}`));
  }
}

main();

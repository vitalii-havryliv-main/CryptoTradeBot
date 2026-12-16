/**
 * Бот-спостерігач. НІЧОГО НЕ СТАВИТЬ.
 * Кожні 5 хвилин, на старті раунду:
 *   1) рахує сигнал за свічкою Binance, що щойно закрилась;
 *   2) знаходить раунд Up/Down 5m цієї монети на Predict.fun;
 *   3) знімає ордербук на +3/+15/+30/+60 с і рахує реальний множник для $1/$10/$50 з комісією;
 *      а ще до старту (−30/−10/−5 с) — книгу цього ж раунду й попередній сигнал за незакритою свічкою;
 *   4) пізніше дописує, хто виграв.
 * Запуск: npm start (на Mac краще `caffeinate -i npm start`, щоб не засинав).
 */
import { config, type Asset } from "./config.ts";
import { candlesUpTo, closedCandles, liveCandles } from "./binance.ts";
import { candleOutcome, computeSignal, type SignalResult } from "./signal.ts";
import { findRound, getMarket, getOrderbook, getRounds, officialOutcome, upIsBookSide, type Round } from "./predict.ts";
import { fillMarketBuy, sideAsks } from "./pricing.ts";
import { append, files, readAll } from "./store.ts";
import { sleep } from "./http.ts";
import { assetOf, type Observation, type PreSnapshot, type Result, type SideQuote, type Snapshot } from "./types.ts";

const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const fmt = (x: number | null | undefined, d = 3) => (x == null || !Number.isFinite(x) ? "—" : x.toFixed(d));

interface MarketRef { round: Round; upIsBook: boolean; feeRateBps: number }
interface PreStart { ref: MarketRef | null; pre: PreSnapshot[]; errors: string[] }

async function findMarket(a: Asset, roundStart: number, tries: number): Promise<MarketRef> {
  let round: Round | undefined;
  for (let i = 0; i < tries && !round; i++) {
    if (i > 0) await sleep(1500);
    round = findRound(await getRounds(a.seriesSlug, "ACTIVE", 20), roundStart);
  }
  if (!round) throw new Error("раунд не знайдено серед ACTIVE");
  const market = await getMarket(round.markets[0].id);
  return { round, upIsBook: upIsBookSide(market), feeRateBps: market.feeRateBps };
}

/** Сигнал за поточною, ще не закритою свічкою — тією, що закінчиться в `roundStart`. */
async function liveSignal(a: Asset, roundStart: number): Promise<SignalResult> {
  const candles = await liveCandles(a.symbol);
  if (candles[candles.length - 1]?.time !== roundStart - config.roundMs) throw new Error("Binance ще не віддав поточну свічку");
  return computeSignal(candles, config.k, config.sigmaWindow);
}

/** До старту раунду: книга цього раунду вже відкрита, а сигнал майже відомий. */
async function observePreStart(a: Asset, roundStart: number): Promise<PreStart> {
  const out: PreStart = { ref: null, pre: [], errors: [] };
  const offsets = config.preOffsetsMs.filter((o) => roundStart + o > Date.now() + 3000); // пропущені після запуску не знімаємо
  if (!offsets.length) return out;
  try {
    await sleep(roundStart + offsets[0] - 3000 - Date.now()); // 3 с запасу на пошук раунду
    const ref = out.ref = await findMarket(a, roundStart, 1);
    for (const offset of offsets) {
      await sleep(roundStart + offset - Date.now());
      const [snap, signal] = await Promise.all([
        snapshot(ref.round.markets[0].id, offset, ref.upIsBook, ref.feeRateBps),
        liveSignal(a, roundStart).catch(() => null),
      ]);
      out.pre.push({ ...snap, signal });
    }
    const last = out.pre[out.pre.length - 1];
    if (last?.signal?.triggered && last.signal.side && !last.error) {
      log(`[${a.name}]   ${last.offsetMs / 1000}с до старту: попередньо СИГНАЛ → ${last.signal.side} (${last.signal.z.toFixed(2)}σ) | множник $10: ×${fmt(last[last.signal.side].fills["10"]?.multiplier)}`);
    }
  } catch (e) { out.errors.push(`pre: ${(e as Error).message}`); }
  return out;
}

async function observeRound(a: Asset, roundStart: number, before: PreStart): Promise<Observation> {
  const errors = [...before.errors];

  // 1) Сигнал
  const candles = await candlesUpTo(a.symbol, roundStart);
  const prev = candles[candles.length - 1];
  const signal = computeSignal(candles, config.k, config.sigmaWindow);

  // 2) Раунд і ринок (якщо не знайшли ще до старту)
  let ref = before.ref;
  try { ref ??= await findMarket(a, roundStart, 5); } catch (e) { errors.push(`round: ${(e as Error).message}`); }

  const obs: Observation = {
    v: 1, asset: a.name, roundStart,
    roundEnd: ref ? Date.parse(ref.round.endsAt) : null,
    roundId: ref?.round.id ?? null,
    marketId: ref?.round.markets[0]?.id ?? null,
    prevCandle: { open: prev.open, close: prev.close, time: prev.time },
    signal, feeRateBps: ref?.feeRateBps ?? null, upIsBook: ref?.upIsBook ?? null,
    snapshots: [], pre: before.pre, errors,
  };

  const tag = signal.triggered ? `СИГНАЛ → ${signal.side}` : "без сигналу";
  log(`[${a.name}] Раунд ${new Date(roundStart).toISOString().slice(11, 16)} UTC | рух ${(signal.ret * 100).toFixed(3)}% = ${signal.z.toFixed(2)}σ | ${tag}`);

  // 3) Знімки ордербука
  if (obs.marketId != null && ref) {
    for (const offset of config.snapshotOffsetsMs) {
      await sleep(roundStart + offset - Date.now());
      obs.snapshots.push(await snapshot(obs.marketId, offset, ref.upIsBook, ref.feeRateBps));
    }
    const s0 = obs.snapshots[0];
    if (s0 && !s0.error) {
      const pick = signal.side ?? "UP";
      log(`[${a.name}]   +3с: Up ${fmt(s0.UP.bestAsk, 2)} / Down ${fmt(s0.DOWN.bestAsk, 2)} | множник $10 на ${pick}: ×${fmt(s0[pick].fills["10"]?.multiplier)}`);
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
    const top = (levels: [number, number][], dir: 1 | -1) =>
      [...levels].sort((a, b) => dir * (a[0] - b[0])).slice(0, config.bookLevels).map(([p, s]): [number, number] => [p, Math.round(s)]);
    return {
      offsetMs, at, bookTs: ob.updateTimestampMs ?? null,
      book: { asks: top(ob.asks, 1), bids: top(ob.bids, -1) },
      UP: quote("UP"), DOWN: quote("DOWN"),
    };
  } catch (e) {
    return { offsetMs, at, bookTs: null, UP: empty, DOWN: empty, error: (e as Error).message };
  }
}

/** Дописує результати для раундів, що вже закінчились, але ще без результату. */
async function resolvePending(a: Asset) {
  const done = new Set(readAll<Result>(files.results).filter((r) => assetOf(r) === a.name).map((r) => r.roundStart));
  const pending = readAll<Observation>(files.observations)
    .filter((o) => assetOf(o) === a.name && !done.has(o.roundStart) && o.roundStart + config.roundMs + 60_000 < Date.now());
  if (!pending.length) return;

  const ended = await getRounds(a.seriesSlug, "ENDED", 100).catch(() => [] as Round[]);
  const candles = await closedCandles(a.symbol, 990).catch(() => []);
  for (const o of pending) {
    const round = findRound(ended, o.roundStart);
    const official = round ? officialOutcome(round) : null;
    const candle = candles.find((c) => c.time === o.roundStart);
    const ageH = (Date.now() - o.roundStart) / 3.6e6;
    // Чекаємо офіційний результат до 6 год, далі пишемо що є
    if (official == null && ageH < 6) continue;
    const ud = round?.variantDetails?.upDown;
    append(files.results, {
      v: 1, asset: a.name, roundStart: o.roundStart, marketId: o.marketId, official,
      startPrice: ud?.startPrice ?? null, endPrice: ud?.endPrice ?? null,
      binance: candle ? candleOutcome(candle) : null, resolvedAt: Date.now(),
    } satisfies Result);
    if (o.signal.triggered) {
      const win = official ? official === o.signal.side : null;
      log(`[${a.name}]   Результат ${new Date(o.roundStart).toISOString().slice(11, 16)}: ${official ?? "?"} (Binance ${candle ? candleOutcome(candle) : "?"}) → сигнал ${win == null ? "?" : win ? "ВИГРАВ" : "програв"}`);
    }
  }
}

async function main() {
  if (!config.predictApiKey) {
    console.error("Немає PREDICT_API_KEY. Створи файл .env з рядком PREDICT_API_KEY=... (див. .env.example)");
    process.exit(1);
  }
  log(`Спостерігач запущено. Серії ${config.assets.map((a) => a.seriesSlug).join(", ")}, сигнал |рух| > ${config.k}σ. Дані: ${files.observations}`);
  for (;;) {
    const next = Math.ceil((Date.now() + 1000) / config.roundMs) * config.roundMs;
    // Монети йдуть паралельно; збій однієї не зупиняє іншу.
    await Promise.all(config.assets.map(async (a) => {
      const before = await observePreStart(a, next);
      await sleep(next + 1500 - Date.now()); // +1.5 с, щоб Binance закрив свічку
      try {
        append(files.observations, await observeRound(a, next, before));
      } catch (e) {
        log(`[${a.name}] Помилка раунду: ${(e as Error).message}`);
      }
      await resolvePending(a).catch((e) => log(`[${a.name}] Помилка результатів: ${(e as Error).message}`));
    }));
  }
}

main();

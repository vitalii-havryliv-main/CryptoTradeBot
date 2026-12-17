/**
 * Бот зі ставками: розворот після різкого руху, лише в задані години UTC.
 * За замовчуванням НІЧОГО НЕ СТАВИТЬ (пише, що зробив би). Справжні ставки — лише з LIVE=yes у trader/.env.
 * Запуск: npm start (на Mac: caffeinate -i npm start). Зупинити ставки, не зупиняючи бота: touch STOP
 */
import { existsSync } from "node:fs";
import { config } from "./config.ts";
import { fillsOf, makerAddress, marketBuy, login, usdtBalance } from "./exchange.ts";
import { loadTrades, saveTrade } from "./store.ts";
import { bookFor, decide, inWindow, pnlOf, riskBlock, summarizeFills, type Trade } from "./strategy.ts";
import type { Asset } from "../../observer/src/config.ts";
import { liveCandles } from "../../observer/src/binance.ts";
import { computeSignal } from "../../observer/src/signal.ts";
import { findRound, getMarket, getOrderbook, getRounds, officialOutcome, upIsBookSide } from "../../observer/src/predict.ts";
import { sleep } from "../../observer/src/http.ts";

const ROUND = config.observer.roundMs;
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(5, 19).replace("T", " "), ...a);
const usd = (x: number) => `${x >= 0 ? "+" : "−"}$${Math.abs(x).toFixed(2)}`;
const assets: Asset[] = config.observer.assets.filter((a) => config.assets.includes(a.name));
const mode = config.live ? "СПРАВЖНІ СТАВКИ" : "без ставок (пробний режим)";

async function handle(a: Asset, roundStart: number) {
  const tag = `[${a.name} ${new Date(roundStart).toISOString().slice(11, 16)}]`;
  try {
    if (existsSync(config.stopFile)) return log(tag, "пропуск: є файл STOP");
    const block = riskBlock(loadTrades(), a.name, roundStart, Date.now(), config.live, config);
    if (block) return log(tag, "пропуск:", block);

    // −8 с: знайти раунд і ринок, перевірити гроші.
    const round = findRound(await getRounds(a.seriesSlug, "ACTIVE", 20), roundStart);
    if (!round) return log(tag, "пропуск: раунд не знайдено");
    const market = await getMarket(round.markets[0].id);
    if (market.tradingStatus !== "OPEN") return log(tag, "пропуск: торгівля закрита —", market.tradingStatus);
    const upIsBook = upIsBookSide(market);
    if (config.live && (await usdtBalance()) < config.stakeUsd) return log(tag, "пропуск: на гаманці менше за ставку — забери виграші (npm run claim) або поповни");

    // −5 с: сигнал за ще не закритою свічкою + книга.
    await sleep(roundStart + config.entryOffsetMs - Date.now());
    const [candles, book] = await Promise.all([liveCandles(a.symbol), getOrderbook(market.id)]);
    if (candles[candles.length - 1]?.time !== roundStart - ROUND) return log(tag, "пропуск: Binance не віддав поточну свічку");
    const signal = computeSignal(candles, config.observer.k, config.observer.sigmaWindow);
    const sideBook = (side: "UP" | "DOWN") => bookFor(book.asks, book.bids, side, upIsBook);
    const d = decide(signal, sideBook, config.stakeUsd, config.maxPrice, market.feeRateBps);
    if (!d.bet) return d.reason === "немає сигналу" ? undefined : log(tag, `сигнал ${signal.side}, але пропуск:`, d.reason);
    if (Date.now() > roundStart - 500) return log(tag, "пропуск: не встигли до старту");

    const trade: Trade = {
      v: 1, asset: a.name, roundStart, marketId: market.id, side: d.side, live: config.live, placedAt: Date.now(),
      stakeUsd: config.stakeUsd, bookPrice: d.price, bookMultiplier: d.multiplier, z: signal.z,
    };
    if (config.live) {
      try {
        const placed = await marketBuy(market, d.side === "UP" ? "Up" : "Down", sideBook(d.side), config.stakeUsd);
        trade.orderHash = placed.orderHash; trade.orderId = placed.orderId;
      } catch (e) { trade.error = (e as Error).message; }
    }
    saveTrade(trade);
    log(tag, trade.error ? `ПОМИЛКА ордера: ${trade.error}` :
      `${config.live ? "СТАВКА" : "зробив би ставку"} $${config.stakeUsd} на ${d.side} по ${d.price.toFixed(3)} (рух ${signal.z.toFixed(2)}σ), виграш дав би ${usd(config.stakeUsd * (d.multiplier - 1))}`);
  } catch (e) { log(tag, "помилка:", (e as Error).message); }
}

/** Після старту: що реально виконалось; після кінця раунду: хто виграв і скільки це в доларах. */
async function settle() {
  const trades = loadTrades().filter((t) => t.live === config.live && !t.error);
  for (const t of trades) {
    try {
      if (t.live && t.orderHash && t.costUsd === undefined && Date.now() > t.roundStart + 3000) {
        const market = await getMarket(t.marketId);
        Object.assign(t, summarizeFills(await fillsOf(t.orderHash), market.feeRateBps));
        saveTrade(t);
        log(`[${t.asset}] виконано: витрачено $${t.costUsd!.toFixed(2)} по ${Number.isFinite(t.fillPrice) ? t.fillPrice!.toFixed(3) : "—"} (у книзі було ${t.bookPrice.toFixed(3)})`);
      }
      if (t.winner === undefined && Date.now() > t.roundStart + ROUND + 20_000) {
        const a = assets.find((x) => x.name === t.asset);
        const round = a && findRound(await getRounds(a.seriesSlug, "ENDED", 30), t.roundStart);
        const winner = round ? officialOutcome(round) : null;
        if (!winner) continue;
        t.winner = winner; t.pnlUsd = pnlOf(t, winner);
        saveTrade(t);
        log(`[${t.asset} ${new Date(t.roundStart).toISOString().slice(11, 16)}] ${winner === t.side ? "ВИГРАШ" : winner === "TIE" ? "нічия" : "програш"} ${usd(t.pnlUsd)}`);
      }
    } catch (e) { log(`[${t.asset}] settle:`, (e as Error).message); }
  }
  const done = loadTrades().filter((t) => t.live === config.live && t.pnlUsd !== undefined);
  if (done.length) log(`Разом (${mode}): ${done.length} ставок, ${done.filter((t) => t.winner === t.side).length} виграно, ${usd(done.reduce((s, t) => s + t.pnlUsd!, 0))}`);
}

async function main() {
  log(`Бот: ${assets.map((a) => a.name).join("+")}, години UTC ${config.hoursUtc.join(",")}, ставка $${config.stakeUsd}, ціна не вище ${config.maxPrice} | режим: ${mode}`);
  log(`Ліміти: −$${config.dailyLossLimitUsd} на день, −$${config.totalLossLimitUsd} загалом, до ${config.maxBetsPerDay} ставок на день. Зупинити ставки: touch STOP`);
  if (!assets.length) throw new Error("ASSETS: немає жодної відомої монети");
  if (config.live) {
    await login();
    log(`Гаманець ${await makerAddress()}, на рахунку $${(await usdtBalance()).toFixed(2)}`);
  }
  let settledFor = 0;
  for (;;) {
    let next = Math.ceil(Date.now() / ROUND) * ROUND;
    if (next + config.entryOffsetMs - 3000 < Date.now()) next += ROUND; // на цей раунд уже не встигаємо
    if (inWindow(next, config.hoursUtc)) {
      await sleep(next + config.entryOffsetMs - 3000 - Date.now());
      await Promise.all(assets.map((a) => handle(a, next)));
    }
    await sleep(next + 5000 - Date.now());
    if (loadTrades().some((t) => t.live === config.live && !t.error && t.winner === undefined) && settledFor !== next) {
      await settle().catch((e) => log("settle:", (e as Error).message));
      settledFor = next;
    }
  }
}

if (process.argv[1]?.endsWith("trade.ts")) main().catch((e) => { console.error("Зупинка:", (e as Error).message); process.exit(1); });

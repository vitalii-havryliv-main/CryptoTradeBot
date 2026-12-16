/**
 * Разова перевірка, що все підключено: ключ, раунди, ринок, книга, сигнал — для кожної монети.
 * Запуск: npm run check
 */
import { config, type Asset } from "./config.ts";
import { closedCandles } from "./binance.ts";
import { computeSignal } from "./signal.ts";
import { getMarket, getOrderbook, getRounds, officialOutcome, upIsBookSide } from "./predict.ts";
import { fillMarketBuy, sideAsks } from "./pricing.ts";

async function step<T>(name: string, fn: () => Promise<T>): Promise<T | undefined> {
  try { const r = await fn(); console.log(`✓ ${name}`); return r; }
  catch (e) { console.log(`✗ ${name}: ${(e as Error).message}`); return undefined; }
}

async function checkAsset(a: Asset) {
  console.log(`\n══════ ${a.name} ══════`);
  const candles = await step(`Binance: свічки ${a.symbol} 5m`, () => closedCandles(a.symbol));
  if (candles) {
    const s = computeSignal(candles, config.k, config.sigmaWindow);
    console.log(`  останній раунд: ${(s.ret * 100).toFixed(3)}% = ${s.z.toFixed(2)}σ → ${s.triggered ? `сигнал ${s.side}` : "без сигналу"}`);
  }

  const rounds = await step(`Predict.fun: активні раунди ${a.seriesSlug}`, () => getRounds(a.seriesSlug, "ACTIVE", 20));
  if (rounds?.length) {
    for (const r of rounds.slice(0, 3)) console.log(`  #${r.id} ${r.startsAt} → ${r.endsAt} | ринків ${r.markets.length} | ${r.title}`);
    const now = Date.now();
    const live = rounds.find((r) => Date.parse(r.startsAt) <= now && now < Date.parse(r.endsAt)) ?? rounds[0];
    const market = await step(`ринок раунду ${live.id}`, () => getMarket(live.markets[0].id));
    if (market) {
      console.log(`  outcomes: ${market.outcomes.map((o) => `${o.name}(indexSet ${o.indexSet})`).join(", ")}`);
      console.log(`  feeRateBps ${market.feeRateBps}, makerFeeBps ${market.makerFeeBps}, feeExponent ${market.feeExponent}, tradingStatus ${market.tradingStatus}`);
      const upIsBook = upIsBookSide(market);
      const ob = await step("ордербук", () => getOrderbook(market.id));
      if (ob) {
        console.log(`  книга: asks ${JSON.stringify(ob.asks.slice(0, 3))} bids ${JSON.stringify(ob.bids.slice(0, 3))}`);
        for (const side of ["UP", "DOWN"] as const) {
          const f = fillMarketBuy(sideAsks(ob.asks, ob.bids, side, upIsBook), 5, market.feeRateBps);
          console.log(`  $5 на ${side}: ціна ${f.avgPrice.toFixed(3)} → To Win ≈ $${(Math.floor(f.netShares * 100 + 1e-6) / 100).toFixed(2)} (×${f.multiplier.toFixed(3)})`);
        }
        console.log("  ↑ Звір з «To Win» у Binance для того ж раунду: має збігатися до цента (округлення вниз, як у Binance).");
      }
    }
  }

  const ended = await step("Predict.fun: завершені раунди", () => getRounds(a.seriesSlug, "ENDED", 5));
  for (const r of ended ?? []) {
    const ud = r.variantDetails?.upDown;
    console.log(`  ${r.startsAt}: start ${ud?.startPrice ?? "?"} end ${ud?.endPrice ?? "?"} → ${officialOutcome(r) ?? "ще не розраховано"}`);
  }
}

if (!config.predictApiKey) { console.log("✗ PREDICT_API_KEY не задано в .env"); process.exit(1); }
for (const a of config.assets) await checkAsset(a);

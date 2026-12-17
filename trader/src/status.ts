/**
 * Підсумок ставок у доларах. npm run status
 * npm run status -- --claim  — забрати виграші завершених раундів (транзакції, коштують трохи BNB за газ)
 */
import { config } from "./config.ts";
import { getBuilder, resolvedPositions, usdtBalance } from "./exchange.ts";
import { loadTrades } from "./store.ts";

const usd = (x: number) => `${x >= 0 ? "+" : "−"}$${Math.abs(x).toFixed(2)}`;

function report(live: boolean) {
  const all = loadTrades().filter((t) => t.live === live);
  const done = all.filter((t) => t.pnlUsd !== undefined && !t.error);
  console.log(`\n${live ? "СПРАВЖНІ СТАВКИ" : "Пробний режим (без грошей)"}: записів ${all.length}, з результатом ${done.length}, помилок ${all.filter((t) => t.error).length}`);
  if (!done.length) return;
  const wins = done.filter((t) => t.winner === t.side).length;
  const spent = done.reduce((s, t) => s + (t.costUsd ?? t.stakeUsd), 0);
  const pnl = done.reduce((s, t) => s + t.pnlUsd!, 0);
  console.log(`  виграно ${wins} із ${done.length} (${(wins / done.length * 100).toFixed(0)} зі 100), поставлено $${spent.toFixed(2)}, результат ${usd(pnl)}`);
  const filled = done.filter((t) => t.fillPrice !== undefined && Number.isFinite(t.fillPrice));
  if (filled.length) {
    const avg = (f: (t: typeof filled[number]) => number) => filled.reduce((s, t) => s + f(t), 0) / filled.length;
    console.log(`  ціна: у книзі ${avg((t) => t.bookPrice).toFixed(3)}, фактично ${avg((t) => t.fillPrice!).toFixed(3)} (різниця — це те, чого не бачить емуляція)`);
  }
  for (const t of done.slice(-10)) {
    console.log(`  ${new Date(t.roundStart).toISOString().slice(5, 16).replace("T", " ")} ${t.asset} ${t.side.padEnd(4)} по ${(t.fillPrice ?? t.bookPrice).toFixed(3)} → ${t.winner === t.side ? "виграш " : "програш"} ${usd(t.pnlUsd!)}`);
  }
  if (done.length < 100) console.log("  До ~100 ставок результат — шум.");
}

async function main() {
  report(false);
  report(true);
  if (!config.privateKey) return;
  console.log(`\nНа рахунку: $${(await usdtBalance()).toFixed(2)} USDT`);
  const won = (await resolvedPositions()).filter((p) => Number(p.amount) > 0);
  const total = won.reduce((s, p) => s + Number(p.valueUsd), 0);
  console.log(`Не забрано виграшів: ${won.length} позицій на ~$${total.toFixed(2)}`);
  if (!won.length || !process.argv.includes("--claim")) return won.length ? console.log("Забрати: npm run status -- --claim") : undefined;
  const b = await getBuilder();
  for (const p of won) {
    const r = await b.redeemPositions({
      conditionId: p.market.conditionId, indexSet: p.outcome.indexSet as 1 | 2,
      isNegRisk: p.market.isNegRisk, isYieldBearing: p.market.isYieldBearing,
    });
    console.log(`  ${p.market.title}: ${r.success ? "забрано" : "не вдалося"}`);
  }
  console.log(`На рахунку тепер: $${(await usdtBalance()).toFixed(2)} USDT`);
}

main().catch((e) => { console.error("Помилка:", (e as Error).message); process.exit(1); });

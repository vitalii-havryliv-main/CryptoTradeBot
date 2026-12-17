/**
 * Перевірка перед першим запуском: ключі, гаманець, баланси, вхід, дозволи контрактам.
 * npm run setup            — лише перевірити, нічого не відправляє
 * npm run setup -- --approve — надіслати транзакції дозволів (разово, коштує трохи BNB за газ)
 */
import { Side } from "@predictdotfun/sdk";
import { config } from "./config.ts";
import { bnbBalance, getBuilder, login, makerAddress, signerAddress, usdtBalance } from "./exchange.ts";

const ok = (b: boolean) => (b ? "✓" : "✗");

async function main() {
  console.log(`${ok(Boolean(config.observer.predictApiKey))} ключ API Predict (observer/.env)`);
  console.log(`${ok(Boolean(config.privateKey))} WALLET_PRIVATE_KEY (trader/.env)`);
  if (!config.privateKey || !config.observer.predictApiKey) return console.log("\nЗаповни ключі й запусти ще раз.");

  const b = await getBuilder();
  const maker = await makerAddress(), signer = await signerAddress();
  console.log(`Гаманець, що підписує: ${signer}`);
  if (maker !== signer) console.log(`Predict-акаунт (з нього ставки): ${maker}`);
  const [usdt, bnb] = [await usdtBalance(), await bnbBalance()];
  console.log(`${ok(usdt >= config.stakeUsd)} USDT на рахунку ставок: $${usdt.toFixed(2)} (ставка $${config.stakeUsd})`);
  console.log(`${ok(bnb > 0.0005)} BNB на газ у гаманці, що підписує: ${bnb.toFixed(5)}`);

  await login();
  console.log("✓ вхід на Predict.fun (JWT) працює");

  // Up/Down 5m: не negRisk, не yield-bearing (перевірено по ринку 17.12.2026). Потрібні дозволи лише на купівлю й забирання виграшу.
  const steps = [
    ...b.getApprovalSteps({ operation: "TRADE", isNegRisk: false, isYieldBearing: false, side: Side.BUY }),
    ...b.getApprovalSteps({ operation: "REDEEM", isNegRisk: false, isYieldBearing: false }),
  ].filter((s, i, a) => a.findIndex((x) => x.id === s.id) === i);
  const checks = await b.checkApprovals(steps);
  for (const c of checks) console.log(`${ok(c.satisfied)} дозвіл: ${c.step.label}`);
  const missing = checks.filter((c) => !c.satisfied).map((c) => c.step);
  if (!missing.length) return console.log("\nУсе готово. Пробний режим: npm start. Справжні ставки: LIVE=yes у trader/.env.");

  if (!process.argv.includes("--approve")) {
    return console.log(`\nБракує дозволів: ${missing.length}. Це разові транзакції, що дозволяють біржі Predict списувати USDT під ордери.\nНадіслати: npm run setup -- --approve`);
  }
  const report = await b.runApprovals(missing, { skipSatisfied: true, stopOnError: true, onProgress: (p) => console.log(`  ${p.step.label}: ${p.status}`) });
  console.log(report.success ? "\n✓ дозволи надано" : "\n✗ не всі дозволи пройшли — дивись вище");
}

main().catch((e) => { console.error("Помилка:", (e as Error).message); process.exit(1); });

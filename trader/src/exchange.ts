/**
 * Усе, що підписує й відправляє: гаманець, вхід (JWT), ринковий ордер на купівлю, перевірка виконання.
 * Документація: https://dev.predict.fun/trading/place-orders , https://github.com/PredictDotFun/sdk
 */
import { Wallet, parseEther, formatEther } from "ethers";
import { ChainId, OrderBuilder, ProviderByChainId, Side as SdkSide } from "@predictdotfun/sdk";
import { config } from "./config.ts";
import type { Level } from "../../observer/src/pricing.ts";
import type { Market } from "../../observer/src/predict.ts";

const base = config.observer.predictBase;
const apiKey = () => ({ "x-api-key": config.observer.predictApiKey });

let builder: OrderBuilder | null = null;
let wallet: Wallet | null = null;
let jwt: { token: string; at: number } | null = null;

export async function getBuilder(): Promise<OrderBuilder> {
  if (builder) return builder;
  if (!config.privateKey) throw new Error("немає WALLET_PRIVATE_KEY у trader/.env");
  wallet = new Wallet(config.privateKey, ProviderByChainId[ChainId.BnbMainnet]);
  builder = await OrderBuilder.make(ChainId.BnbMainnet, wallet, config.predictAccount ? { predictAccount: config.predictAccount } : undefined);
  return builder;
}

/** Адреса, від імені якої ставимо: Predict-акаунт або сам гаманець. */
export async function makerAddress(): Promise<string> {
  await getBuilder();
  return config.predictAccount || wallet!.address;
}
export async function signerAddress(): Promise<string> { await getBuilder(); return wallet!.address; }

async function api<T>(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { ...apiKey(), "content-type": "application/json" };
  if (init.auth) headers.authorization = `Bearer ${await token()}`;
  const r = await fetch(base + path, {
    method: init.method ?? "GET", headers, body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const text = await r.text();
  let json: any;
  try { json = JSON.parse(text); } catch { throw new Error(`${path}: HTTP ${r.status}, не JSON`); }
  if (!r.ok || json.success === false) throw new Error(`${path}: HTTP ${r.status} ${json.error ?? ""} ${json.message ?? ""}`.trim());
  return json as T;
}

/** JWT живе 24 год; оновлюємо раз на 12. */
async function token(): Promise<string> {
  if (jwt && Date.now() - jwt.at < 12 * 3600_000) return jwt.token;
  const b = await getBuilder();
  const { data } = await api<{ data: { message: string } }>("/auth/message");
  const signature = config.predictAccount ? await b.signPredictAccountMessage(data.message) : await wallet!.signMessage(data.message);
  const res = await api<{ data: { token: string } }>("/auth", { method: "POST", body: { signer: await makerAddress(), message: data.message, signature } });
  jwt = { token: res.data.token, at: Date.now() };
  return jwt.token;
}
export const login = token;

export async function usdtBalance(): Promise<number> {
  return Number(formatEther(await (await getBuilder()).balanceOf()));
}
export async function bnbBalance(): Promise<number> {
  await getBuilder();
  return Number(formatEther(await wallet!.provider!.getBalance(wallet!.address)));
}

export interface Placed { orderHash: string; orderId: string; pricePerShare: number }

/**
 * Ринкова купівля на `stakeUsd` доларів. `asks` — книга САМЕ цієї сторони (для Down — уже перевернута).
 * Невиконаний залишок ринкового ордера біржа знімає сама, у книзі він не лишається.
 */
export async function marketBuy(market: Market, outcomeName: "Up" | "Down", asks: Level[], stakeUsd: number): Promise<Placed> {
  const b = await getBuilder();
  const outcome = market.outcomes.find((o) => o.name.trim().toLowerCase() === outcomeName.toLowerCase());
  const tokenId = (outcome as { positionId?: string } | undefined)?.positionId ?? outcome?.onChainId;
  if (!tokenId) throw new Error(`немає id для ${outcomeName}`);

  const amounts = b.getMarketOrderAmounts(
    { side: SdkSide.BUY, valueWei: parseEther(stakeUsd.toFixed(2)), slippageBps: BigInt(config.slippageBps), isMinAmountOut: true },
    { updateTimestampMs: Date.now(), asks, bids: [] },
  );
  // Останній рубіж: ордер не має права витратити більше за ставку.
  if (amounts.makerAmount > parseEther((stakeUsd * 1.001).toFixed(4))) throw new Error("SDK порахував суму більшу за ставку — не відправляю");

  const maker = await makerAddress();
  const order = b.buildOrder("MARKET", {
    maker, signer: maker, side: SdkSide.BUY, tokenId,
    makerAmount: amounts.makerAmount, takerAmount: amounts.takerAmount, nonce: 0n, feeRateBps: market.feeRateBps,
  });
  const typed = b.buildTypedData(order, { isNegRisk: Boolean(market.isNegRisk), isYieldBearing: Boolean(market.isYieldBearing) });
  const signed = await b.signTypedDataOrder(typed);
  const hash = b.buildTypedDataHash(typed);

  const res = await api<{ data: { orderId: string; orderHash: string } }>("/orders", {
    method: "POST", auth: true,
    body: { data: {
      order: { ...signed, hash }, pricePerShare: amounts.pricePerShare.toString(), strategy: "MARKET",
      slippageBps: amounts.slippageBps.toString(), isMinAmountOut: amounts.isMinAmountOut,
    } },
  });
  return { orderHash: res.data.orderHash ?? hash, orderId: res.data.orderId, pricePerShare: Number(formatEther(amounts.pricePerShare)) };
}

/** Фактичні угоди нашого ордера: ціна й кількість акцій кожного виконання. */
export async function fillsOf(orderHash: string): Promise<{ price: number; shares: number }[]> {
  const r = await api<{ data: { priceExecuted: string; amountFilled: string }[] }>(`/orders/matches?orderHashes=${orderHash}&first=150`);
  return r.data.map((m) => ({ price: Number(m.priceExecuted) / 1e18, shares: Number(m.amountFilled) / 1e18 }));
}

export interface Position {
  amount: string;
  valueUsd: string;
  market: { id: number; title: string; conditionId: string; isNegRisk: boolean; isYieldBearing: boolean; status: string };
  outcome: { name: string; indexSet: number };
}
export async function resolvedPositions(): Promise<Position[]> {
  return (await api<{ data: Position[] }>("/positions?isResolved=true&first=100", { auth: true })).data;
}

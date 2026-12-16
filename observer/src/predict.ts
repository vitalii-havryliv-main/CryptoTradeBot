/**
 * Клієнт REST API Predict.fun (лише читання).
 * Документація: https://dev.predict.fun/api — поля нижче взяті з OpenAPI,
 * але парсимо обережно: невідомі поля зберігаємо як є, щоб нічого не загубити.
 */
import { config } from "./config.ts";
import { getJson } from "./http.ts";
import type { Side } from "./signal.ts";

const headers = () => ({ "x-api-key": config.predictApiKey });

interface ApiResponse<T> { success: boolean; data: T; cursor?: string | null }

export interface Outcome { name: string; indexSet: number; onChainId?: string; status?: string }
export interface Market {
  id: number;
  title: string;
  status: string;
  tradingStatus: string;
  feeRateBps: number;
  makerFeeBps?: number;
  feeExponent?: number;
  outcomes: Outcome[];
  resolution?: unknown;
  resolvedAt?: string;
  categorySlug?: string;
  [k: string]: unknown;
}
export interface UpDownDetails { startPrice?: number | null; endPrice?: number | null; [k: string]: unknown }
export interface Round {
  id: number;
  slug: string;
  title: string;
  startsAt: string;
  endsAt: string;
  status: string;
  markets: Market[];
  variantDetails?: { upDown?: UpDownDetails; [k: string]: unknown };
  [k: string]: unknown;
}
export interface Orderbook {
  marketId: number;
  updateTimestampMs: number;
  asks: [number, number][]; // [ціна, кількість акцій], ціни для outcome з indexSet = 1
  bids: [number, number][];
}

export async function getRounds(seriesSlug: string, status: "ACTIVE" | "ENDED", first = 20): Promise<Round[]> {
  const r = await getJson<ApiResponse<Round[]>>(
    `${config.predictBase}/series/${seriesSlug}/rounds?status=${status}&first=${first}`, headers(),
  );
  return r.data;
}

export async function getMarket(id: number): Promise<Market> {
  return (await getJson<ApiResponse<Market>>(`${config.predictBase}/markets/${id}`, headers())).data;
}

export async function getOrderbook(id: number): Promise<Orderbook> {
  return (await getJson<ApiResponse<Orderbook>>(`${config.predictBase}/markets/${id}/orderbook`, headers())).data;
}

/** Раунд, що починається в момент `startMs` (з допуском у кілька секунд). */
export function findRound(rounds: Round[], startMs: number, toleranceMs = 5_000): Round | undefined {
  return rounds.find((r) => Math.abs(Date.parse(r.startsAt) - startMs) <= toleranceMs);
}

/** Чи книга котирується в цінах Up (тобто Up — це outcome з indexSet = 1). */
export function upIsBookSide(m: Market): boolean {
  const up = m.outcomes.find((o) => /^up$/i.test(o.name.trim()));
  if (!up) throw new Error(`Не знайшов outcome "Up" у ринку ${m.id}: ${m.outcomes.map((o) => o.name).join(", ")}`);
  return up.indexSet === 1;
}

/** Офіційний результат: спершу start/endPrice раунду, потім поле resolution ринку. */
export function officialOutcome(round: Round): Side | "TIE" | null {
  const ud = round.variantDetails?.upDown;
  const s = ud?.startPrice, e = ud?.endPrice;
  if (typeof s === "number" && typeof e === "number") return e > s ? "UP" : e < s ? "DOWN" : "TIE";
  const res = round.markets[0]?.resolution as unknown;
  const name = typeof res === "string" ? res
    : res && typeof res === "object" ? String((res as { name?: unknown }).name ?? "") : "";
  if (/^up$/i.test(name)) return "UP";
  if (/^down$/i.test(name)) return "DOWN";
  return null;
}

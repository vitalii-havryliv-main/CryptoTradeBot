/**
 * Звіт по зібраних даних: чи тримається точність і множник, потрібні для плюсу.
 * Запуск: npm run report
 */
import { config } from "./config.ts";
import { files, readAll } from "./store.ts";
import { assetOf, type Observation, type Result, type Snapshot } from "./types.ts";

export interface Row {
  roundStart: number;
  side: "UP" | "DOWN";
  winner: "UP" | "DOWN" | "TIE";
  source: "official" | "binance";
  mult: number | null; // множник на ставку $10 у першому знімку
  multLate: number | null; // те саме через 15 с
}

export function wilson(w: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96, p = w / n, d = 1 + z * z / n;
  const c = (p + z * z / (2 * n)) / d, m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return [c - m, c + m];
}

/** Множник ставки на `side` у знімку; null, якщо знімка немає або книги не вистачило. */
export function multOf(s: Snapshot | undefined, side: "UP" | "DOWN", stake: string): number | null {
  const f = s && !s.error ? s[side].fills[stake] : undefined;
  return f && f.filled >= Number(stake) * 0.99 && Number.isFinite(f.multiplier) ? f.multiplier : null;
}

export function buildRows(obs: Observation[], res: Result[], stake = "10"): Row[] {
  const byStart = new Map(res.map((r) => [r.roundStart, r]));
  const rows: Row[] = [];
  for (const o of obs) {
    if (!o.signal.triggered || !o.signal.side) continue;
    const r = byStart.get(o.roundStart);
    const winner = r?.official ?? r?.binance ?? null;
    if (!winner) continue;
    rows.push({
      roundStart: o.roundStart, side: o.signal.side, winner, source: r?.official ? "official" : "binance",
      mult: multOf(o.snapshots[0], o.signal.side, stake), multLate: multOf(o.snapshots[1], o.signal.side, stake),
    });
  }
  return rows;
}

/** Ті самі рядки, але якби ставили ДО старту: за попереднім сигналом і ціною знімка `offsetMs`. */
export function buildPreRows(obs: Observation[], res: Result[], offsetMs: number, stake = "10"): Row[] {
  const byStart = new Map(res.map((r) => [r.roundStart, r]));
  const rows: Row[] = [];
  for (const o of obs) {
    const snap = o.pre?.find((p) => p.offsetMs === offsetMs);
    const side = snap?.signal?.triggered ? snap.signal.side : null;
    const r = byStart.get(o.roundStart);
    const winner = r?.official ?? r?.binance ?? null;
    if (!snap || !side || !winner) continue;
    rows.push({
      roundStart: o.roundStart, side, winner, source: r?.official ? "official" : "binance",
      mult: multOf(snap, side, stake), multLate: null,
    });
  }
  return rows;
}

/** Наскільки попередній сигнал на `offsetMs` збігається з остаточним (серед раундів, де є обидва). */
export function preAgreement(obs: Observation[], offsetMs: number) {
  let pre = 0, final = 0, both = 0;
  for (const o of obs) {
    const s = o.pre?.find((p) => p.offsetMs === offsetMs)?.signal;
    if (!s) continue;
    if (s.triggered) pre++;
    if (o.signal.triggered) final++;
    if (s.triggered && o.signal.triggered && s.side === o.signal.side) both++;
  }
  return { pre, final, both, kept: pre ? both / pre : NaN, caught: final ? both / final : NaN };
}

export interface Summary {
  n: number; decided: number; wins: number; acc: number; ci: [number, number];
  withMult: number; avgMult: number; medMult: number; shareAboveTarget: number;
  pnl10: number; pnlPerBet: number;
}

/** PnL ставки $10 по реальному множнику першого знімка; нічия — 50/50 виплата. */
export function summarize(rows: Row[]): Summary {
  const decided = rows.filter((r) => r.winner !== "TIE");
  const wins = decided.filter((r) => r.winner === r.side).length;
  const mults = rows.map((r) => r.mult).filter((x): x is number => x != null).sort((a, b) => a - b);
  let pnl = 0, priced = 0;
  for (const r of rows) {
    if (r.mult == null) continue;
    priced++;
    pnl += r.winner === "TIE" ? 10 * (r.mult / 2 - 1) : r.winner === r.side ? 10 * (r.mult - 1) : -10;
  }
  return {
    n: rows.length, decided: decided.length, wins,
    acc: decided.length ? wins / decided.length : NaN,
    ci: wilson(wins, decided.length),
    withMult: mults.length,
    avgMult: mults.length ? mults.reduce((a, b) => a + b, 0) / mults.length : NaN,
    medMult: mults.length ? mults[Math.floor(mults.length / 2)] : NaN,
    shareAboveTarget: mults.length ? mults.filter((m) => m >= config.targetMultiplier).length / mults.length : NaN,
    pnl10: pnl, pnlPerBet: priced ? pnl / priced : NaN,
  };
}

function main() {
  const obs = readAll<Observation>(files.observations);
  const res = readAll<Result>(files.results);
  for (const a of config.assets) {
    const o = obs.filter((x) => assetOf(x) === a.name);
    if (!o.length) continue;
    console.log(`\n══════ ${a.name} ══════`);
    printAsset(o, res.filter((x) => assetOf(x) === a.name));
  }
  if (!obs.length) console.log("Даних ще немає.");
}

function printAsset(obs: Observation[], res: Result[]) {
  const rows = buildRows(obs, res);
  const s = summarize(rows);
  const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : "—");
  const hours = obs.length ? (obs[obs.length - 1].roundStart - obs[0].roundStart) / 3.6e6 : 0;
  const errors = obs.filter((o) => o.errors.length || o.snapshots.some((x) => x.error)).length;
  const agree = res.filter((r) => r.official && r.binance);
  const agreeShare = agree.length ? agree.filter((r) => r.official === r.binance).length / agree.length : NaN;

  console.log(`Спостережень: ${obs.length} раундів за ${hours.toFixed(1)} год, з помилками: ${errors}`);
  console.log(`Результатів: ${res.length}, збіг Predict.fun і свічки Binance: ${pct(agreeShare)} (${agree.length})`);
  console.log(`\nСигналів з результатом: ${s.n} (рішучих ${s.decided})`);
  console.log(`Точність: ${pct(s.acc)} [95% CI ${pct(s.ci[0])}–${pct(s.ci[1])}]   ціль ≥ ${pct(config.targetAccuracy)}`);
  console.log(`Множник $10 на старті: середній ×${s.avgMult.toFixed(3)}, медіана ×${s.medMult.toFixed(3)}, ≥×${config.targetMultiplier}: ${pct(s.shareAboveTarget)} (${s.withMult})`);
  console.log(`Якби ставив $10 на кожен сигнал: PnL ${s.pnl10 >= 0 ? "+" : ""}$${s.pnl10.toFixed(2)}, ${(s.pnlPerBet * 10).toFixed(2)}% на ставку`);

  const late = rows.filter((r) => r.mult != null && r.multLate != null);
  if (late.length) {
    const d = late.reduce((a, r) => a + (r.multLate! - r.mult!), 0) / late.length;
    console.log(`Зміна множника за 12 с (з +3 до +15 с): ${d >= 0 ? "+" : ""}${d.toFixed(3)}`);
  }

  if (obs.some((o) => o.pre?.length)) {
    console.log("\nЯкби ставив ДО старту раунду (попередній сигнал за незакритою свічкою, ціна на той момент):");
    for (const off of config.preOffsetsMs) {
      const a = preAgreement(obs, off), p = summarize(buildPreRows(obs, res, off));
      console.log(`  ${off / 1000}с: сигналів ${p.n}, лишились сигналом на старті ${pct(a.kept)}, спіймано остаточних ${pct(a.caught)} | ` +
        `точність ${pct(p.acc)} | множник $10 ×${p.avgMult.toFixed(3)} | ${(p.pnlPerBet * 10).toFixed(2)}% на ставку`);
    }
  }

  // Черга: скільки акцій уже стоїть на найкращому рівні купівлі сторони сигналу за 5 с до старту.
  const queues = obs.flatMap((o) => {
    const b = o.pre?.find((p) => p.offsetMs === -5000)?.book;
    if (!b || !o.signal.side) return [];
    const level = o.signal.side === "UP" ? b.bids[0] : b.asks[0]; // купівля Down по q стоїть в asks на 1 − q
    return level ? [level[1]] : [];
  }).sort((a, b) => a - b);
  if (queues.length) {
    console.log(`\nЧерга на найкращому рівні купівлі сторони сигналу (−5 с): медіана ${queues[queues.length >> 1]} акцій, ` +
      `25–75%: ${queues[queues.length >> 2]}–${queues[(queues.length * 3) >> 2]} (${queues.length} сигналів)`);
  }

  const ok = s.decided >= 100 && s.acc >= config.targetAccuracy && s.avgMult >= config.targetMultiplier;
  console.log(s.decided < 100
    ? `\nЗамало даних: потрібно ≥100 сигналів, є ${s.decided}. Хай працює далі.`
    : ok ? "\nОбидві умови виконані — можна переходити до ставок." : "\nУмови НЕ виконані — на реальні гроші не переходимо.");
}

if (process.argv[1]?.endsWith("report.ts")) main();

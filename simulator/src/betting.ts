/**
 * Симуляція балансу на послідовності раундів.
 * results[i] = true, якщо ставка в раунді i виграла.
 */
export interface BetConfig {
  mult: number; // виплата разом зі ставкою, напр. 1.922
  bankroll: number; // стартовий баланс
  baseStake: number; // базова ставка
  /** Мартингейл: після програшу ставка росте так, щоб виграш перекрив серію. */
  martingale?: { maxSteps: number };
}

export interface BetResult {
  final: number;
  bets: number;
  turnover: number;
  maxDrawdown: number; // від піку, у частках
  busts: number; // скільки разів програли всі maxSteps ставок поспіль
  ruined: boolean; // не вистачило грошей на наступну ставку
}

/**
 * Ставка мартингейла: виграш має повернути всі програші серії (lost)
 * і дати той самий прибуток, що й перша ставка: base·(mult−1).
 * stake·(mult−1) = lost + base·(mult−1)  →  stake = lost/(mult−1) + base.
 * При mult = 2 це класичне 1, 2, 4, 8…
 */
export const martingaleStake = (lost: number, base: number, mult: number) =>
  lost / (mult - 1) + base;

/** Ставки однієї повної серії і капітал, щоб витримати її до кінця. */
export function martingaleLadder(base: number, mult: number, steps: number) {
  const stakes: number[] = [];
  let lost = 0;
  for (let k = 0; k < steps; k++) {
    const s = martingaleStake(lost, base, mult);
    stakes.push(s);
    lost += s;
  }
  return { stakes, capital: lost };
}

export function simulate(results: Iterable<boolean>, cfg: BetConfig): BetResult {
  let bal = cfg.bankroll, peak = bal, maxDD = 0;
  let step = 0, lost = 0, busts = 0, bets = 0, turnover = 0, ruined = false;
  for (const win of results) {
    const stake = cfg.martingale ? martingaleStake(lost, cfg.baseStake, cfg.mult) : cfg.baseStake;
    if (stake > bal + 1e-9) { ruined = true; break; }
    bets++; turnover += stake;
    if (win) { bal += stake * (cfg.mult - 1); step = 0; lost = 0; }
    else {
      bal -= stake;
      if (cfg.martingale) {
        lost += stake;
        if (++step >= cfg.martingale.maxSteps) { step = 0; lost = 0; busts++; }
      }
    }
    if (bal > peak) peak = bal;
    maxDD = Math.max(maxDD, 1 - bal / peak);
  }
  return { final: bal, bets, turnover, maxDrawdown: maxDD, busts, ruined };
}

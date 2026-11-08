// Piloti: boti, kteří hrají s kartami stejně jako hráč. Rozhodují se podle povahy:
// agresivní riskuje a boostuje, opatrný šetří Heat, taktik hledá předjetí a dojezd.

import {
  canAccelerate,
  canBoost,
  canSalvage,
  canScrap,
  canSlipstream,
  cardPower,
  draftTarget,
  evalCorners,
  isClutteredForGear,
  isDiscardable,
  isPlayable,
  plusCount,
  previewCorners,
  react,
  shiftOptions,
  slipLength,
  sumAbility,
} from './engine';
import { nextRandom } from './rng';
import type { Car, Card, Gear, GameState, Personality } from './types';

interface Style {
  /** Kolik Heat si nechat v motoru jako rezervu. */
  reserve: number;
  /** Váha zaplaceného Heat proti získané rychlosti. */
  heatWeight: number;
  /** Jak moc počítat s nejhorším případem u „+“ (0 = průměr, 1 = maximum). */
  caution: number;
  /** Ochota boostovat (max. Heat, který po boostu do zatáček zaplatí). */
  boostRisk: number;
  slipBonus: number;
}

const STYLES: Record<Personality, Style> = {
  aggressive: { reserve: 0, heatWeight: 0.45, caution: 0.2, boostRisk: 2, slipBonus: 1 },
  cautious: { reserve: 2, heatWeight: 1.1, caution: 1, boostRisk: 0, slipBonus: 0.5 },
  tactician: { reserve: 1, heatWeight: 0.75, caution: 0.6, boostRisk: 1, slipBonus: 2.5 },
};

function combos<T>(a: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (a.length < k) return [];
  const [h, ...t] = a;
  return [...combos(t, k - 1).map((c) => [h, ...c]), ...combos(t, k)];
}

/** Naplánuje převod a karty (krok 1–2). */
export function botPlan(state: GameState, car: Car): { gear: Gear; cardIds: number[] } {
  const p = car.player!;
  const st = STYLES[car.personality ?? 'tactician'];
  const noise = state.settings.botBonus < 0 ? 2.5 : 0;
  const playable = p.hand.filter(isPlayable);
  let best: { score: number; gear: Gear; ids: number[] } | null = null;
  for (const o of shiftOptions(p)) {
    if (!o.allowed || isClutteredForGear(p, o.gear)) continue;
    // Bez duplicitních kombinací stejných hodnot by to bylo rychlejší, ale ruka má max. 8 karet.
    for (const c of combos(playable, o.gear)) {
      const fixed = c.reduce((s, x) => s + (plusCount(x) ? 0 : x.value ?? 0), 0);
      const pl = c.reduce((s, x) => s + plusCount(x), 0);
      const exp = fixed + pl * 2.5;
      const worst = fixed + pl * (2.5 + 1.5 * st.caution);
      const heatCost = c.reduce((s, x) => s + (x.cost?.heat ?? 0), 0);
      const heat = p.engine.length - o.cost - heatCost;
      if (heat < 0) continue;
      const bonus = sumAbility(c, 'limitUp');
      const ev = evalCorners(previewCorners(state, car.pos, car.pos + Math.round(worst), Math.ceil(worst), bonus), Math.max(0, heat - st.reserve));
      let score = exp - ev.cost * st.heatWeight - (o.cost + heatCost) * st.heatWeight;
      if (ev.spin) score -= car.personality === 'aggressive' ? 25 : 100;
      // Zbavit se Stressu z ruky je dobře, nechat si dobré speciální karty taky.
      score += c.filter((x) => x.kind === 'stress').length * 0.8;
      score += c.reduce((s, x) => s + (x.kind === 'special' ? cardPower(x) * 0.15 : 0), 0);
      // Taktik se snaží skončit těsně za autem kvůli předjetí.
      const land = car.pos + Math.round(exp);
      if (state.cars.some((x) => !x.retired && x.id !== car.id && (x.pos === land || x.pos === land + 1))) score += st.slipBonus;
      if (noise) score += (nextRandom(state) - 0.5) * noise;
      if (!best || score > best.score) best = { score, gear: o.gear, ids: c.map((x) => x.id) };
    }
  }
  if (best) return { gear: best.gear, cardIds: best.ids };
  // Ucpaná ruka: nejnižší dosažitelný převod a všechno hratelné.
  const gear = shiftOptions(p).find((o) => o.allowed)!.gear;
  return { gear, cardIds: playable.map((c) => c.id) };
}

/** Kolik by stálo dojet z aktuální jízdy na `extra` polí dál s rychlostí `speed`. */
function costIf(state: GameState, car: Car, extra: number, speed: number) {
  const t = state.turn!;
  return evalCorners(previewCorners(state, t.startPos, car.pos + extra, speed, t.limitBonus), car.player!.engine.length);
}

/** Rozhodnutí po pohybu (krok React a Slipstream). */
export function botReact(state: GameState, car: Car) {
  const st = STYLES[car.personality ?? 'tactician'];
  const t = state.turn!;
  const p = car.player!;
  const base = costIf(state, car, 0, t.speed);

  if (canSalvage(state)) return void react(state, 'salvage');
  if (canScrap(state)) return void react(state, 'scrap');
  const dt = draftTarget(state);
  if (dt !== undefined) {
    const ev = costIf(state, car, dt - car.pos, t.speed);
    if (!ev.spin && ev.cost - base.cost <= st.boostRisk) return void react(state, 'draft');
  }
  if (canAccelerate(state)) {
    const ev = costIf(state, car, t.accel, t.speed + t.accel);
    if (!ev.spin && ev.cost - base.cost <= st.boostRisk) return void react(state, 'accelerate');
  }
  if (t.adrenaline && !t.adrenalineMoveUsed && t.slipCount === 0) {
    const ev = costIf(state, car, 1, t.speed + 1);
    if (!ev.spin && ev.cost - base.cost <= st.boostRisk) return void react(state, 'adrenaline');
  }
  if (canBoost(state) && p.engine.length > st.reserve + 1) {
    // Boost počítá s nejhorším „+4“.
    const ev = evalCorners(previewCorners(state, t.startPos, car.pos + 4, t.speed + 4, t.limitBonus), p.engine.length - 1);
    if (!ev.spin && ev.cost - base.cost <= st.boostRisk) return void react(state, 'boost');
  }
  if (canSlipstream(state)) {
    const ev = costIf(state, car, slipLength(state), t.speed);
    if (!ev.spin && ev.cost - base.cost <= st.boostRisk + (car.personality === 'tactician' ? 1 : 0)) return void react(state, 'slipstream');
  }
  react(state, 'continue');
}

/** Odhoď slabé karty (krok 8). */
export function botDiscard(state: GameState, car: Car): number[] {
  const p = car.player!;
  const limit = car.personality === 'aggressive' ? 2 : 1;
  return p.hand
    .filter((c: Card) => isDiscardable(c) && c.kind !== 'special' && (c.value ?? 0) <= limit && !c.oneTime)
    .map((c) => c.id)
    .slice(0, state.handSize - 4);
}

/** Výběr karty v Garáži: nejsilnější z nabídky. */
export function botDraftPick(offer: Card[]): Card {
  return [...offer].sort((a, b) => cardPower(b) - cardPower(a))[0];
}

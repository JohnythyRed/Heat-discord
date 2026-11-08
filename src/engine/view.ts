// Pohled na hru pro jednoho hráče: cizí ruce, balíčky a naplánované karty jsou skryté,
// stejně jako RNG (aby se nedalo předpovědět míchání). Server posílá klientům jen tohle.

import type { GameState, PlayerState } from './types';

function hide(p: PlayerState, showPlay: boolean): PlayerState {
  return {
    ...p,
    deck: [],
    hand: [],
    discard: [],
    play: showPlay ? p.play : [],
    plan: p.plan ? { gear: p.plan.gear, cardIds: [], cluttered: false } : undefined,
    hidden: { deck: p.deck.length, hand: p.hand.length, discard: p.discard.length, play: p.play.length },
  };
}

/** Kopie stavu, jak ji smí vidět auto `carId` (null = divák, nevidí žádné karty). */
export function viewFor(state: GameState, carId: number | null): GameState {
  const v = structuredClone(state);
  // Zahrané karty jsou skryté jen v plánovací fázi (lícem dolů), po odhalení jsou veřejné.
  const showPlay = state.phase !== 'plan';
  for (const car of v.cars) {
    if (car.player && car.id !== carId) car.player = hide(car.player, showPlay);
  }
  v.drafts = carId !== null && v.drafts[carId] ? { [carId]: v.drafts[carId] } : {};
  v.rng = 0;
  v.settings = { ...v.settings, seed: 0 };
  v.legendsDeck = v.legendsDeck.map(() => -1);
  return v;
}

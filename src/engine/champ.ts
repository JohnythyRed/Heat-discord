// Šampionát: 4 závody na náhodných tratích, body za umístění, rostoucí balíček speciálních karet
// a náhodná událost pro každý závod. Stav je čistý JSON (ukládá se vedle rozehraného závodu).

import { botDraftPick } from './bot';
import { CHAMP_POINTS, CHAMP_RACES, EVENT_TYPES, LONG_TRACKS, TRACKS } from './data';
import { carSpecials, cardPower, createGame, makeOffer } from './engine';
import { shuffle } from './rng';
import type { Card, CarColor, Carry, EventType, GameState, Personality, Settings } from './types';

export const MAX_SPECIALS = 6;

export interface ChampCar {
  id: number;
  name: string;
  color: CarColor;
  isHuman: boolean;
  personality?: Personality;
}

export interface Champ {
  version: 1;
  base: Omit<Settings, 'trackId' | 'seed' | 'event'>;
  tracks: string[];
  events: EventType[];
  /** Index aktuálního (nebo právě dojetého) závodu. */
  idx: number;
  points: number[];
  /** Výsledky dojetých závodů (id aut v cílovém pořadí). */
  history: number[][];
  specials: Record<number, Card[]>;
  cars: ChampCar[];
  stage: 'race' | 'standings' | 'garage' | 'done';
  offer?: Card[];
  rng: number;
  nextCardId: number;
}

export function createChamp(base: Champ['base'], seed: number): Champ {
  const ctx = { rng: seed | 0 };
  const tracks = shuffle(ctx, (base.length === 'long' ? LONG_TRACKS : TRACKS).map((t) => t.id)).slice(0, CHAMP_RACES);
  const events = shuffle(ctx, [...EVENT_TYPES]).slice(0, CHAMP_RACES);
  return {
    version: 1,
    base: { ...base, garage: true },
    tracks,
    events,
    idx: 0,
    points: Array(base.bots + 1).fill(0),
    history: [],
    specials: {},
    cars: [],
    stage: 'race',
    rng: ctx.rng,
    nextCardId: 100000,
  };
}

/** Startovní rošt: kdo má v šampionátu nejméně bodů, startuje vpředu. */
export function champGrid(ch: Champ): number[] {
  const last = ch.history[ch.history.length - 1] ?? [];
  return ch.points
    .map((pts, id) => ({ id, pts, prev: last.indexOf(id) }))
    .sort((a, b) => a.pts - b.pts || b.prev - a.prev)
    .map((x) => x.id);
}

export function champRace(ch: Champ, seed: number): GameState {
  const settings: Settings = { ...ch.base, trackId: ch.tracks[ch.idx], seed, event: ch.events[ch.idx] };
  if (ch.idx === 0) return createGame(settings);
  const carry: Carry = { specials: ch.specials, grid: champGrid(ch) };
  return createGame(settings, carry);
}

export function racePoints(ch: Champ, place: number): number {
  const pts = CHAMP_POINTS[place] ?? 0;
  return ch.events[ch.idx] === 'doublePoints' ? pts * 2 : pts;
}

/** Zapíše dojetý závod: body, karty, další krok. */
export function finishChampRace(ch: Champ, state: GameState) {
  if (ch.history.length > ch.idx) return;
  ch.history.push([...state.results]);
  state.results.forEach((id, place) => (ch.points[id] += racePoints(ch, place)));
  ch.cars = state.cars.map((c) => ({ id: c.id, name: c.name, color: c.color, isHuman: c.isHuman, personality: c.personality }));
  for (const c of state.cars) if (c.player) ch.specials[c.id] = carSpecials(c).map((x) => structuredClone(x));
  ch.stage = ch.idx >= CHAMP_RACES - 1 ? 'done' : 'standings';
}

export function openGarage(ch: Champ) {
  ch.stage = 'garage';
  ch.offer = makeOffer(ch);
}

/** Hráč si vezme kartu z nabídky; `replaceId` = vymění ji za svou starou kartu. Boti si vyberou sami. */
export function champPick(ch: Champ, cardId: number | null, replaceId?: number) {
  const mine = (ch.specials[0] ??= []);
  const card = ch.offer?.find((c) => c.id === cardId);
  if (card) {
    const i = replaceId === undefined ? -1 : mine.findIndex((c) => c.id === replaceId);
    if (i >= 0) mine[i] = card;
    else mine.push(card);
  }
  for (const c of ch.cars) {
    if (!c.personality) continue;
    const list = (ch.specials[c.id] ??= []);
    const pick = botDraftPick(makeOffer(ch));
    if (list.length >= MAX_SPECIALS) {
      list.sort((a, b) => cardPower(a) - cardPower(b));
      if (cardPower(pick) > cardPower(list[0])) list[0] = pick;
    } else list.push(pick);
  }
  ch.offer = undefined;
  ch.idx++;
  ch.stage = 'race';
}

/** Průběžné pořadí šampionátu. */
export function champStandings(ch: Champ): { car: ChampCar; pts: number }[] {
  return ch.cars.map((car) => ({ car, pts: ch.points[car.id] })).sort((a, b) => b.pts - a.pts);
}

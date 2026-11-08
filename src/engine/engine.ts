// Herní engine Heat: kroky kola 1–9, Legendy (core boti), piloti (boti s kartami), spin out, cíl,
// speciality úseků, počasí, události šampionátu, speciální a sponzorské karty, Garáž.
// Stav se mutuje na místě; UI po každé akci překreslí a uloží stav.

import { botDiscard, botDraftPick, botPlan, botReact } from './bot';
import {
  ABILITY_INFO,
  ABILITY_TYPES,
  COLOR_NAMES,
  COLORS,
  DEFAULT_LEGEND_DIST,
  HAND_SIZE,
  LEGEND_CARDS,
  legendStats,
  MAX_CARS,
  MAX_PLAYERS,
  PERSONALITY_INFO,
  SECTOR_TYPES,
  WEATHER_INFO,
  WEATHER_TYPES,
  getTrack,
  type WeatherSectorEffect,
} from './data';
import { nextRandom, shuffle } from './rng';
import type {
  Ability,
  AbilityType,
  Car,
  Card,
  Carry,
  Corner,
  FxEvent,
  Gear,
  GameState,
  LogEntry,
  Personality,
  PlayerState,
  SectorType,
  Settings,
  TurnCtx,
} from './types';

export const DRAFT_PICKS = 3;
const DRAFT_OFFER = 3;
const PERSONALITIES: Personality[] = ['aggressive', 'tactician', 'cautious'];

/** Cokoli s RNG a čítačem id karet (GameState nebo stav šampionátu). */
export interface CardCtx {
  rng: number;
  nextCardId: number;
}

// ---------- Setup ----------

export function createGame(settings: Settings, carry?: Carry): GameState {
  const track = getTrack(settings.trackId, settings.length ?? 'short');
  const state: GameState = {
    version: 4,
    settings,
    track,
    sectors: [],
    handSize: settings.event === 'hand8' ? HAND_SIZE + 1 : HAND_SIZE,
    event: settings.event,
    cars: [],
    round: 0,
    phase: 'plan',
    turnOrder: [],
    turnIdx: 0,
    adrenalineIds: [],
    legendsDeck: [],
    legendsDiscard: [],
    results: [],
    drafts: {},
    votesUsed: [],
    rng: settings.seed | 0,
    nextCardId: 1,
    log: [],
    fx: [],
    fxCounter: 0,
  };
  if (settings.weather) state.weather = WEATHER_TYPES[Math.floor(nextRandom(state) * WEATHER_TYPES.length)];

  // Každý úsek dostane pro tuto hru jednu specialitu (míchaný „pytlík“, aby se moc neopakovaly).
  const n = track.corners.length;
  const bag: SectorType[] = [];
  while (bag.length < n) bag.push(...shuffle(state, [...SECTOR_TYPES]));
  state.sectors = bag.slice(0, n);
  if (state.weather) {
    // Část úseků dostane efekt počasí.
    const k = Math.max(1, Math.round(n / 3));
    for (const i of shuffle(state, [...Array(n).keys()]).slice(0, k)) state.sectors[i] = 'weather';
  }

  // Lidská auta (id 0..n-1) a za nimi boti, celkem nejvýš MAX_CARS.
  const players = settings.players?.length
    ? settings.players.slice(0, MAX_PLAYERS)
    : [{ id: 'local', name: 'Ty', color: settings.playerColor }];
  const cars: Car[] = players.map((pl, id) => ({ id, name: pl.name, color: pl.color, isHuman: true, ownerId: pl.id, pos: 0, spot: 0 }));
  const botColors = COLORS.filter((c) => !players.some((pl) => pl.color === c));
  const botType = settings.botType ?? 'legends';
  const persona = shuffle(state, [...PERSONALITIES]);
  const bots = Math.max(0, Math.min(settings.bots, MAX_CARS - cars.length, botColors.length));
  for (let i = 0; i < bots; i++) {
    const color = botColors[i];
    const id = cars.length;
    const pilot = botType === 'pilots' || (botType === 'mix' && i % 2 === 0);
    if (pilot) {
      const personality = persona[i % persona.length];
      cars.push({ id, name: `Bot ${COLOR_NAMES[color]} (${PERSONALITY_INFO[personality].name})`, color, isHuman: false, personality, pos: 0, spot: 0 });
    } else cars.push({ id, name: `Legenda ${COLOR_NAMES[color]}`, color, isHuman: false, pos: 0, spot: 0 });
  }
  state.cars = cars;
  for (const car of cars) {
    if (car.isHuman || car.personality) car.player = newPlayer(state, car, !!settings.garage || !!carry, carry?.specials[car.id]);
  }

  // Startovní rošt: v šampionátu podle pořadí, jinak náhodně. Dvě auta na pole za startovní čarou.
  const grid = carry?.grid?.length ? [...carry.grid] : shuffle(state, cars.map((c) => c.id));
  grid.forEach((id, i) => {
    const car = cars[id];
    car.pos = -1 - Math.floor(i / 2);
    car.spot = (i % 2) as 0 | 1;
  });
  state.legendsDeck = shuffle(state, LEGEND_CARDS.map((_, i) => i));

  log(state, `Závod: ${track.name}, ${track.laps} kola, ${cars.length} aut.`);
  if (state.weather) log(state, `Počasí: ${WEATHER_INFO[state.weather].name} (${WEATHER_INFO[state.weather].start}).`);

  if (settings.garage && !carry) {
    // Boti si vyberou hned, každý hráč ve své Garáži (všichni najednou).
    for (const car of cars) {
      if (!car.personality) continue;
      for (let i = 0; i < DRAFT_PICKS; i++) car.player!.deck.push(botDraftPick(makeOffer(state)));
    }
    for (const car of cars) if (car.isHuman) state.drafts[car.id] = { pick: 1, offer: makeOffer(state) };
    state.phase = 'draft';
  } else startRace(state);
  return state;
}

function startRace(state: GameState) {
  for (const car of state.cars) {
    const p = car.player;
    if (!p) continue;
    shuffle(state, p.deck);
    if (state.event === 'sponsorStart') p.hand.push(generateSponsor(state));
    refill(state, p);
  }
  beginRound(state);
}

function newPlayer(state: GameState, car: Car, specialsMode: boolean, specials?: Card[]): PlayerState {
  const mk = (kind: Card['kind'], value?: number): Card => ({ id: state.nextCardId++, kind, value });
  const deck: Card[] = [];
  for (let v = 1; v <= 4; v++) for (let i = 0; i < 3; i++) deck.push(mk('basic', v));
  // Starting Upgrades: 0, 5 a jedna Heat karta rovnou do balíčku. V Garáži/šampionátu je nahradí speciální karty.
  if (!specialsMode) deck.push(mk('upgrade', 0), mk('upgrade', 5), mk('heat'));
  for (const c of specials ?? []) deck.push({ ...structuredClone(c), id: state.nextCardId++ });
  let stress = state.track.stress;
  let heat = state.track.heat;
  const discard: Card[] = [];
  switch (state.weather) {
    case 'rain':
      stress++;
      break;
    case 'storm':
      stress = Math.max(0, stress - 1);
      break;
    case 'sunny':
      heat++;
      break;
    case 'frost':
      heat--;
      break;
    case 'heatwave':
      for (let i = 0; i < 3; i++) deck.push(mk('heat'));
      break;
    case 'overcast':
      for (let i = 0; i < 3; i++) discard.push(mk('heat'));
      break;
  }
  if (state.event === 'extraHeat') heat++;
  // Obtížnost pilotů: Heat navíc/méně.
  if (car.personality) heat += state.settings.botBonus;
  for (let i = 0; i < stress; i++) deck.push(mk('stress'));
  const engine: Card[] = [];
  for (let i = 0; i < heat; i++) engine.push(mk('heat'));
  return { deck, hand: [], play: [], discard, engine, gear: state.event === 'startGear2' ? 2 : 1 };
}

// ---------- Speciální karty a Garáž ----------

const randInt = (ctx: CardCtx, a: number, b: number) => a + Math.floor(nextRandom(ctx) * (b - a + 1));

/**
 * Vygeneruje speciální kartu: buď 1 schopnost (X podle rozsahu), nebo 2–3 schopnosti s X 1–2.
 * Rychlost je číslo NEBO 1–2 „+“, nikdy obojí; silnější schopnosti = pomalejší karta.
 * Část karet má povinnou cenu (Heat nebo Koš), za to je rychlejší.
 */
export function generateSpecial(ctx: CardCtx): Card {
  const abilities: Ability[] = [];
  if (nextRandom(ctx) < 0.5) {
    const type = ABILITY_TYPES[randInt(ctx, 0, ABILITY_TYPES.length - 1)];
    const [a, b] = ABILITY_INFO[type].single;
    abilities.push({ type, x: randInt(ctx, a, b) });
  } else {
    const n = nextRandom(ctx) < 0.7 ? 2 : 3;
    const types = shuffle(ctx, [...ABILITY_TYPES]).slice(0, n);
    for (const type of types) abilities.push({ type, x: ABILITY_INFO[type].single[1] === 1 ? 1 : randInt(ctx, 1, 2) });
  }
  abilities.sort((a, b) => ABILITY_TYPES.indexOf(a.type) - ABILITY_TYPES.indexOf(b.type));
  let power = abilities.reduce((s, a) => s + ABILITY_INFO[a.type].weight * a.x, 0);
  const card: Card = { id: ctx.nextCardId++, kind: 'special', abilities };
  if (nextRandom(ctx) < 0.3) {
    card.cost = nextRandom(ctx) < 0.6 ? { heat: 1 } : { scrap: randInt(ctx, 1, 2) };
    power -= card.cost.heat ? 1.8 : 0.6 * card.cost.scrap!;
  }
  if (nextRandom(ctx) < 0.3) card.plus = power <= 2.2 ? randInt(ctx, 1, 2) : 1;
  else card.value = Math.max(0, Math.min(6, Math.round(5 - power * 0.7 + (nextRandom(ctx) - 0.5) * 1.6)));
  return card;
}

/** Sponzorská karta: silná, jednorázová (po použití odchází ze hry). */
export function generateSponsor(ctx: CardCtx): Card {
  const types = shuffle(ctx, ABILITY_TYPES.filter((t) => t !== 'doubleSlip' && t !== 'scrap')).slice(0, 2);
  const abilities = types.map((type) => ({ type, x: ABILITY_INFO[type].single[1] === 1 ? 1 : randInt(ctx, 2, 3) }));
  abilities.sort((a, b) => ABILITY_TYPES.indexOf(a.type) - ABILITY_TYPES.indexOf(b.type));
  const card: Card = { id: ctx.nextCardId++, kind: 'special', abilities, oneTime: true };
  if (nextRandom(ctx) < 0.35) card.plus = 2;
  else card.value = randInt(ctx, 3, 5);
  return card;
}

export function makeOffer(ctx: CardCtx): Card[] {
  return Array.from({ length: DRAFT_OFFER }, () => generateSpecial(ctx));
}

export function pickDraft(state: GameState, carId: number, cardId: number): string | undefined {
  const d = state.drafts[carId];
  const car = state.cars[carId];
  const card = d?.offer.find((c) => c.id === cardId);
  if (state.phase !== 'draft' || !d || !card || !car?.player) return 'Teď nelze vybírat.';
  car.player.deck.push(card);
  say(state, car, `Garáž: ${you(state, car) ? 'bereš' : 'bere'} kartu ${cardName(card)}.`, 'good');
  if (d.pick >= DRAFT_PICKS) delete state.drafts[carId];
  else state.drafts[carId] = { pick: d.pick + 1, offer: makeOffer(state) };
  if (Object.keys(state.drafts).length === 0) startRace(state);
  return undefined;
}

/** Síla karty (pro boty a řazení). */
export function cardPower(c: Card): number {
  const ab = (c.abilities ?? []).reduce((s, a) => s + ABILITY_INFO[a.type].weight * a.x, 0);
  const speed = c.plus ? c.plus * 2.5 : c.value ?? 0;
  const cost = c.cost?.heat ? 1.8 : (c.cost?.scrap ?? 0) * 0.6;
  return speed * 0.6 + ab - cost;
}

export function cardName(c: Card): string {
  if (c.kind === 'basic') return `Rychlost ${c.value}`;
  if (c.kind === 'stress') return 'Stress';
  if (c.kind === 'heat') return 'Heat';
  if (c.kind === 'upgrade') return `Startovní upgrade ${c.value}`;
  const name = (c.abilities ?? []).map((a) => ABILITY_INFO[a.type].name).join(' + ');
  return c.oneTime ? `Sponzor: ${name}` : name;
}

// ---------- Pomocné funkce: trať a auta ----------

export function finishPos(state: GameState): number {
  return state.track.length * state.track.laps;
}

export function activeCars(state: GameState): Car[] {
  return state.cars.filter((c) => !c.retired);
}

/** Auta seřazená od vedoucího (dál na trati, při shodě u Race Line). */
export function raceOrder(state: GameState): Car[] {
  return activeCars(state).sort((a, b) => b.pos - a.pos || a.spot - b.spot);
}

/** Celkové pořadí auta (dojetá auta podle cíle, pak podle pozice na trati). */
export function placeOf(state: GameState, carId: number): number {
  const done = state.results.indexOf(carId);
  if (done >= 0) return done + 1;
  return state.results.length + raceOrder(state).findIndex((c) => c.id === carId) + 1;
}

function occupied(state: GameState, pos: number, spot: number, exceptId: number): boolean {
  return state.cars.some((c) => !c.retired && c.id !== exceptId && c.pos === pos && c.spot === spot);
}

/** Najde první volné místo na `target` nebo za ním (preferuje Race Line). */
function freeSpot(state: GameState, carId: number, target: number, minPos: number): { pos: number; spot: 0 | 1 } {
  for (let p = target; p >= minPos; p--) {
    if (!occupied(state, p, 0, carId)) return { pos: p, spot: 0 };
    if (!occupied(state, p, 1, carId)) return { pos: p, spot: 1 };
  }
  const car = state.cars[carId];
  return { pos: car.pos, spot: car.spot };
}

function placeCar(state: GameState, car: Car, target: number, minPos = car.pos) {
  const s = freeSpot(state, car.id, target, minPos);
  car.pos = s.pos;
  car.spot = s.spot;
}

function moveBy(state: GameState, car: Car, n: number) {
  if (n <= 0) return;
  placeCar(state, car, car.pos + n);
}

export interface CornerRef {
  abs: number;
  idx: number;
  corner: Corner;
}

/** Všechny zatáčky trati v absolutních pozicích (jen před cílem). */
export function allCorners(state: GameState): CornerRef[] {
  const res: CornerRef[] = [];
  for (let lap = 0; lap < state.track.laps; lap++) {
    state.track.corners.forEach((corner, idx) => res.push({ abs: lap * state.track.length + corner.space, idx, corner }));
  }
  return res.sort((a, b) => a.abs - b.abs);
}

/** Nejbližší zatáčka, kterou auto na `pos` ještě neprojelo. */
export function nextCorner(state: GameState, pos: number): CornerRef | undefined {
  return allCorners(state).find((c) => c.abs >= pos);
}

/** Zatáčky projeté při jízdě z `from` na `to`. */
export function cornersBetween(state: GameState, from: number, to: number): CornerRef[] {
  return allCorners(state).filter((c) => c.abs >= from && c.abs < to);
}

/** Limit zatáčky včetně vlivu úseku (mokro −1, nový asfalt +1). */
export function effectiveLimit(state: GameState, idx: number): number {
  const base = state.track.corners[idx].limit;
  const s = state.sectors[idx];
  return Math.max(1, base + (s === 'wet' ? -1 : s === 'fresh' ? 1 : 0));
}

/** Index úseku pro pozici: úsek i končí zatáčkou i. */
export function sectorIndexAt(state: GameState, pos: number): number {
  const L = state.track.length;
  const s = ((pos % L) + L) % L;
  const i = state.track.corners.findIndex((c) => c.space >= s);
  return i < 0 ? 0 : i;
}

export function sectorAt(state: GameState, pos: number): SectorType {
  return state.sectors[sectorIndexAt(state, pos)];
}

/** Efekt počasí v úseku, kde stojí pozice (jen v úsecích typu „počasí“). */
export function weatherAt(state: GameState, pos: number): WeatherSectorEffect | undefined {
  if (!state.weather || sectorAt(state, pos) !== 'weather') return undefined;
  return WEATHER_INFO[state.weather].sector;
}

/** Vzdálenost (v polích) k Corner Line nejbližší zatáčky; pole těsně před zatáčkou = 0. */
export function distToCorner(state: GameState, space: number): number {
  const L = state.track.length;
  let best = Infinity;
  for (const c of state.track.corners) best = Math.min(best, (((c.space - space) % L) + L) % L);
  return best;
}

export function lapOf(state: GameState, pos: number): number {
  return Math.min(state.track.laps, Math.max(1, Math.floor(pos / state.track.length) + 1));
}

// ---------- Karty ----------

function draw(state: GameState, p: PlayerState): Card | undefined {
  if (p.deck.length === 0) {
    if (p.discard.length === 0) return undefined;
    p.deck = shuffle(state, p.discard);
    p.discard = [];
  }
  return p.deck.pop();
}

/** Odhoď kartu; sponzorská karta odchází ze hry. */
function toDiscard(p: PlayerState, c: Card) {
  if (!c.oneTime) p.discard.push(c);
}

/** Mechanika „+“: otáčej z balíčku, ne-Basic do discardu, první Basic do play area. */
function flipPlus(state: GameState, p: PlayerState): number {
  for (let guard = 0; guard < 200; guard++) {
    const c = draw(state, p);
    if (!c) return 0;
    if (c.kind === 'basic') {
      p.play.push(c);
      return c.value ?? 0;
    }
    toDiscard(p, c);
  }
  return 0;
}

function refill(state: GameState, p: PlayerState) {
  while (p.hand.length < state.handSize) {
    const c = draw(state, p);
    if (!c) break;
    p.hand.push(c);
  }
}

function payHeat(p: PlayerState, n: number): number {
  const paid = Math.min(n, p.engine.length);
  for (let i = 0; i < paid; i++) p.discard.push(p.engine.pop()!);
  return paid;
}

/** Přesune až n karet daného druhu z jedné hromádky do druhé. */
function moveKind(from: Card[], to: Card[], kind: Card['kind'], n: number): number {
  let done = 0;
  while (done < n) {
    const i = from.findIndex((c) => c.kind === kind);
    if (i < 0) break;
    to.push(from.splice(i, 1)[0]);
    done++;
  }
  return done;
}

function scrapCards(state: GameState, p: PlayerState, n: number): number {
  let k = 0;
  for (; k < n; k++) {
    const c = draw(state, p);
    if (!c) break;
    toDiscard(p, c);
  }
  return k;
}

export const isPlayable = (c: Card) => c.kind !== 'heat';
export const isDiscardable = (c: Card) => c.kind === 'basic' || c.kind === 'upgrade' || c.kind === 'special';
/** Počet náhodných „+“ na kartě (Stress = 1). */
export const plusCount = (c: Card) => (c.kind === 'stress' ? 1 : c.plus ?? 0);

export function sumAbility(cards: Card[], type: AbilityType): number {
  let s = 0;
  for (const c of cards) for (const a of c.abilities ?? []) if (a.type === type) s += a.x;
  return s;
}

// ---------- Kolo ----------

function log(state: GameState, text: string, kind?: LogEntry['kind'], carId?: number) {
  state.log.push({ round: state.round, text, kind, carId });
  if (state.log.length > 400) state.log.splice(0, state.log.length - 400);
}

/** Je to „tvoje“ auto v lokální hře jednoho hráče? (Jinak se píše ve třetí osobě se jménem.) */
function you(state: GameState, car: Car): boolean {
  return car.isHuman && state.cars.filter((c) => c.isHuman).length === 1;
}

/** Záznam tahu auta: u ostatních aut s předponou jména. */
function say(state: GameState, car: Car, text: string, kind?: LogEntry['kind']) {
  const mine = you(state, car);
  log(state, mine ? text : `${car.name}: ${text}`, car.isHuman ? kind : kind === 'bad' ? 'bad' : undefined, car.id);
}

function fx(state: GameState, type: FxEvent['type'], carId: number, value?: number) {
  state.fx.push({ n: ++state.fxCounter, type, carId, value });
  if (state.fx.length > 30) state.fx.splice(0, state.fx.length - 30);
}

function beginRound(state: GameState) {
  state.round++;
  state.turnOrder = raceOrder(state).map((c) => c.id);
  state.turnIdx = 0;
  state.legendCard = undefined;
  // Adrenalin: poslední auto (při 5+ startujících autech poslední dvě), ne v prvním tahu.
  const n = state.cars.length >= 5 ? 2 : 1;
  state.adrenalineIds = state.round === 1 ? [] : state.turnOrder.slice(-n);
  for (const c of activeCars(state)) if (c.player) c.player.plan = undefined;
  state.phase = 'plan';
  // Boti (a auta na autopilotu) plánují hned, tajně stejně jako hráči.
  for (const c of activeCars(state)) {
    if (!c.player || !botControlled(c)) continue;
    const plan = botPlan(state, c);
    submitPlan(state, c.id, plan.gear, plan.cardIds);
  }
  if (activeCars(state).every((c) => !c.player || c.player.plan)) {
    state.phase = 'resolve';
    state.turnIdx = 0;
  }
}

export interface ShiftOption {
  gear: Gear;
  cost: number;
  allowed: boolean;
}

export function shiftOptions(p: PlayerState): ShiftOption[] {
  return ([1, 2, 3, 4] as Gear[]).map((g) => {
    const d = Math.abs(g - p.gear);
    const cost = d === 2 ? 1 : 0;
    return { gear: g, cost, allowed: d <= 2 && (cost === 0 || p.engine.length >= 1) };
  });
}

/** Ucpaná ruka: nedá se zahrát dost karet pro zvolený převod. */
export function isClutteredForGear(p: PlayerState, gear: Gear): boolean {
  return p.hand.filter(isPlayable).length < gear;
}

export function submitPlan(state: GameState, carId: number, gear: Gear, cardIds: number[]): string | undefined {
  const car = state.cars[carId];
  const p = car.player;
  if (state.phase !== 'plan' || !p) return 'Teď nelze plánovat.';
  const opt = shiftOptions(p).find((o) => o.gear === gear)!;
  if (!opt.allowed) return 'Tento převod nelze zařadit.';
  const cards = cardIds.map((id) => p.hand.find((c) => c.id === id));
  if (cards.some((c) => !c || !isPlayable(c))) return 'Neplatné karty.';
  const cluttered = isClutteredForGear(p, gear);
  if (cluttered) {
    if (cards.length !== p.hand.filter(isPlayable).length) return 'Zahraj všechny hratelné karty.';
  } else if (cards.length !== gear) {
    return `Musíš zahrát přesně ${gear} karty.`;
  }

  if (opt.cost) payHeat(p, opt.cost);
  if (gear !== p.gear && you(state, car)) log(state, `Řadíš ${p.gear} → ${gear}${opt.cost ? ' (1 Heat)' : ''}.`, 'info', carId);
  p.gear = gear;
  const toPlay = cards as Card[];
  if (cluttered) {
    // Doplň Heat kartami do počtu převodu.
    for (const c of p.hand) if (c.kind === 'heat' && toPlay.length < gear) toPlay.push(c);
  }
  p.hand = p.hand.filter((c) => !toPlay.includes(c));
  p.play = toPlay;
  p.plan = { gear, cardIds: toPlay.map((c) => c.id), cluttered };

  if (activeCars(state).every((c) => !c.player || c.player.plan)) {
    state.phase = 'resolve';
    state.turnIdx = 0;
  }
  return undefined;
}

/** Posune vyhodnocení o jeden krok (jedno auto). Vrací false, pokud čeká na vstup nebo není co dělat. */
export function advance(state: GameState): boolean {
  if (state.phase !== 'resolve' || state.pending) return false;
  if (state.turn) {
    continueTurn(state);
    return true;
  }
  if (state.turnIdx >= state.turnOrder.length) {
    endRound(state);
    return true;
  }
  const car = state.cars[state.turnOrder[state.turnIdx]];
  if (car.retired) {
    state.turnIdx++;
    return true;
  }
  if (car.player) {
    startCardTurn(state, car);
    if (botControlled(car)) runBot(state, car);
  } else {
    legendTurn(state, car);
    state.turnIdx++;
  }
  return true;
}

/** Celý tah pilota: rozhodnutí v React a Discard dělá AI. */
function runBot(state: GameState, car: Car) {
  for (let guard = 0; guard < 50 && state.turn?.carId === car.id; guard++) {
    if (state.pending?.type === 'react') botReact(state, car);
    else if (state.pending?.type === 'discard') discardCards(state, botDiscard(state, car));
    else continueTurn(state);
  }
}

function endRound(state: GameState) {
  const finished = activeCars(state)
    .filter((c) => c.finishedRound !== undefined)
    .sort((a, b) => b.pos - a.pos || a.spot - b.spot);
  for (const c of finished) {
    c.retired = true;
    state.results.push(c.id);
    log(state, `${c.name} dojel do cíle jako ${state.results.length}.`, c.isHuman ? 'good' : 'info', c.id);
  }
  if (activeCars(state).length === 0 || state.round >= 200) {
    state.phase = 'gameover';
    return;
  }
  beginRound(state);
}

function checkFinish(state: GameState, car: Car) {
  if (car.finishedRound === undefined && car.pos >= finishPos(state)) {
    car.finishedRound = state.round;
    log(state, `${car.name} projíždí cílem!`, car.isHuman ? 'good' : 'info', car.id);
    fx(state, 'finish', car.id);
  }
}

// ---------- Tah auta s kartami (hráč i pilot) ----------

function startCardTurn(state: GameState, car: Car) {
  const p = car.player!;
  const plan = p.plan!;
  const t: TurnCtx = (state.turn = {
    carId: car.id,
    startPos: car.pos,
    speed: 0,
    boostUsed: false,
    adrenaline: state.adrenalineIds.includes(car.id),
    adrenalineMoveUsed: false,
    draftLeft: 0,
    scrapLeft: 0,
    slipBoost: 0,
    slipMax: 1,
    slipCount: 0,
    limitBonus: 0,
    accel: 0,
    salvageLeft: 0,
    step: 'react',
  });

  if (plan.cluttered) {
    say(state, car, 'Ucpaná ruka! Auto stojí, převod klesá na 1.', 'bad');
    p.gear = 1;
    t.step = 'done';
    continueTurn(state);
    return;
  }

  // Povinné ceny karet: Heat (nezaplacená karta se odhodí a nahradí „+“) a Koš.
  let replaced = 0;
  for (const c of [...p.play]) {
    const heat = c.cost?.heat ?? 0;
    if (heat) {
      if (p.engine.length >= heat) {
        payHeat(p, heat);
        say(state, car, `Cena karty: ${heat} Heat.`, 'warn');
      } else {
        p.play = p.play.filter((x) => x !== c);
        toDiscard(p, c);
        replaced++;
        say(state, car, 'Na cenu karty chybí Heat – karta jde do odhazu, místo ní se otáčí.', 'bad');
      }
    }
    if (c.cost?.scrap && p.play.includes(c)) scrapCards(state, p, c.cost.scrap);
  }
  const played = [...p.play];

  // Krok 3: nejdřív „+“ (Stress, speciální karty s +, nezaplacené karty), pak součet.
  let speed = 0;
  const parts: string[] = [];
  for (let i = 0; i < replaced; i++) {
    const v = flipPlus(state, p);
    speed += v;
    parts.push(`+${v}`);
  }
  for (const c of played) {
    const plus = plusCount(c);
    if (plus) {
      for (let i = 0; i < plus; i++) {
        const v = flipPlus(state, p);
        speed += v;
        parts.push(`+${v}`);
      }
    } else {
      speed += c.value ?? 0;
      parts.push(String(c.value ?? 0));
    }
  }
  t.speed = speed;
  t.draftLeft = sumAbility(played, 'draft');
  t.scrapLeft = sumAbility(played, 'scrap');
  t.slipBoost = sumAbility(played, 'slipBoost');
  t.slipMax = 1 + played.reduce((n, c) => n + (c.abilities ?? []).filter((a) => a.type === 'doubleSlip').length, 0);
  t.limitBonus = sumAbility(played, 'limitUp');
  t.accel = sumAbility(played, 'accelerate') * p.play.length;
  t.salvageLeft = sumAbility(played, 'salvage');
  moveBy(state, car, speed);
  say(state, car, `${you(state, car) ? 'Odhaluješ' : 'odhaluje'} ${parts.join(' · ')} = rychlost ${speed}.`, 'info');

  // Krok 5: schopnosti, které nikdy neuškodí, se uplatní samy.
  const w = weatherAt(state, car.pos);
  let cool = w === 'noCool' ? 0 : (p.gear === 1 ? 3 : p.gear === 2 ? 1 : 0) + (t.adrenaline ? 1 : 0);
  if (w === 'cool1') cool++;
  cool += sumAbility(played, 'coolHand');
  const done = moveKind(p.hand, p.engine, 'heat', cool);
  if (done) say(state, car, `Chlazení: ${done} Heat z ruky zpět do motoru.`, 'good');
  const coolD = moveKind(p.discard, p.engine, 'heat', sumAbility(played, 'coolDiscard'));
  if (coolD) say(state, car, `Chlazení z odhazu: ${coolD} Heat zpět do motoru.`, 'good');
  const rs = sumAbility(played, 'reduceStress');
  if (rs) {
    if (sectorAt(state, car.pos) === 'tunnel') say(state, car, 'V tunelu se Stress odhodit nedá.', 'warn');
    else {
      const n = moveKind(p.hand, p.discard, 'stress', rs);
      if (n) say(state, car, `Zbavení stresu: ${n} Stress do odhazu.`, 'good');
    }
  }
  continueTurn(state);
}

export function boostCost(state: GameState): number {
  const t = state.turn;
  return t && sectorAt(state, state.cars[t.carId].pos) === 'turbo' ? 0 : 1;
}

export function canBoost(state: GameState): boolean {
  const t = state.turn;
  if (!t) return false;
  const p = state.cars[t.carId].player!;
  return !t.boostUsed && t.slipCount === 0 && p.engine.length >= boostCost(state);
}

export function canAdrenalineMove(state: GameState): boolean {
  const t = state.turn;
  return !!t && t.adrenaline && !t.adrenalineMoveUsed && t.slipCount === 0;
}

export function canAccelerate(state: GameState): boolean {
  const t = state.turn;
  return !!t && t.accel > 0 && t.slipCount === 0;
}

export function canSalvage(state: GameState): boolean {
  const t = state.turn;
  return !!t && t.salvageLeft > 0 && state.cars[t.carId].player!.discard.some(isDiscardable);
}

/** Cíl Dojezdu: pole těsně za nejbližším autem před tebou, je-li v dosahu. */
export function draftTarget(state: GameState): number | undefined {
  const t = state.turn;
  if (!t || t.draftLeft <= 0 || t.slipCount > 0) return undefined;
  const car = state.cars[t.carId];
  const ahead = activeCars(state)
    .filter((c) => c.id !== car.id && c.pos > car.pos)
    .map((c) => c.pos);
  if (!ahead.length) return undefined;
  const target = Math.min(...ahead) - 1;
  return target > car.pos && target - car.pos <= t.draftLeft ? target : undefined;
}

export function slipLength(state: GameState): number {
  const t = state.turn;
  if (!t) return 2;
  const pos = state.cars[t.carId].pos;
  return 2 + t.slipBoost + (sectorAt(state, pos) === 'wind' ? 1 : 0) + (weatherAt(state, pos) === 'slip2' ? 2 : 0);
}

export function canSlipstream(state: GameState): boolean {
  const t = state.turn;
  if (!t || t.slipCount >= t.slipMax) return false;
  const car = state.cars[t.carId];
  if (sectorAt(state, car.pos) === 'fog' || weatherAt(state, car.pos) === 'noSlip') return false;
  if (car.pos + slipLength(state) >= finishPos(state)) return false;
  return activeCars(state).some((c) => c.id !== car.id && (c.pos === car.pos || c.pos === car.pos + 1));
}

export function canScrap(state: GameState): boolean {
  return !!state.turn && state.turn.scrapLeft > 0;
}

export function hasReactOptions(state: GameState): boolean {
  return (
    canBoost(state) ||
    canAdrenalineMove(state) ||
    canSlipstream(state) ||
    draftTarget(state) !== undefined ||
    canScrap(state) ||
    canAccelerate(state) ||
    canSalvage(state)
  );
}

function continueTurn(state: GameState) {
  const t = state.turn!;
  const car = state.cars[t.carId];
  const p = car.player!;
  for (;;) {
    switch (t.step) {
      case 'react':
        if (hasReactOptions(state)) {
          state.pending = { type: 'react', carId: car.id };
          return;
        }
        t.step = 'corner';
        break;
      case 'corner':
        checkCorners(state, car);
        checkFinish(state, car);
        t.step = 'discard';
        break;
      case 'discard':
        if (sectorAt(state, car.pos) === 'tunnel' && car.finishedRound === undefined) {
          if (!botControlled(car) && p.hand.some(isDiscardable)) say(state, car, 'Tunel: odhazovat nelze.', 'warn');
        } else if (p.hand.some(isDiscardable)) {
          state.pending = { type: 'discard', carId: car.id };
          return;
        }
        t.step = 'done';
        break;
      case 'done':
        endOfTurnSector(state, car);
        for (const c of p.play) toDiscard(p, c);
        p.play = [];
        refill(state, p);
        state.turn = undefined;
        state.turnIdx++;
        return;
    }
  }
}

function endOfTurnSector(state: GameState, car: Car) {
  if (car.finishedRound !== undefined) return;
  const p = car.player!;
  const s = sectorAt(state, car.pos);
  if (s === 'gravel' && payHeat(p, 1)) say(state, car, 'Štěrk: 1 Heat.', 'warn');
  if (s === 'cool' && moveKind(p.hand, p.engine, 'heat', 1)) say(state, car, 'Chladná zóna: 1 Heat zpět do motoru.', 'good');
}

export type ReactAction = 'boost' | 'adrenaline' | 'slipstream' | 'draft' | 'scrap' | 'accelerate' | 'salvage' | 'continue';

export function react(state: GameState, action: ReactAction): string | undefined {
  const t = state.turn;
  if (!t || state.pending?.type !== 'react') return 'Teď nelze.';
  const car = state.cars[t.carId];
  const p = car.player!;
  switch (action) {
    case 'boost': {
      if (!canBoost(state)) return 'Boost nelze.';
      const cost = boostCost(state);
      payHeat(p, cost);
      const v = flipPlus(state, p);
      t.boostUsed = true;
      t.speed += v;
      moveBy(state, car, v);
      say(state, car, `Boost${cost ? ' za 1 Heat' : ' zdarma (turbo)'}: +${v} (rychlost ${t.speed}).`, 'info');
      fx(state, 'boost', car.id, v);
      return;
    }
    case 'adrenaline':
      if (!canAdrenalineMove(state)) return 'Adrenalin nelze.';
      t.adrenalineMoveUsed = true;
      t.speed += 1;
      moveBy(state, car, 1);
      say(state, car, `Adrenalin: +1 pole (rychlost ${t.speed}).`, 'info');
      return;
    case 'accelerate': {
      if (!canAccelerate(state)) return 'Zrychlení nelze.';
      const v = t.accel;
      t.accel = 0;
      t.speed += v;
      moveBy(state, car, v);
      say(state, car, `Zrychlení: +${v} (rychlost ${t.speed}).`, 'info');
      fx(state, 'boost', car.id, v);
      return;
    }
    case 'draft': {
      const target = draftTarget(state);
      if (target === undefined) return 'Dojezd nelze.';
      const n = target - car.pos;
      placeCar(state, car, target);
      t.draftLeft = 0;
      say(state, car, `Dojezd: +${n} pole za auto vpředu.`, 'info');
      fx(state, 'draft', car.id, n);
      return;
    }
    case 'scrap': {
      if (!canScrap(state)) return 'Koš nelze.';
      const n = scrapCards(state, p, t.scrapLeft);
      t.scrapLeft = 0;
      say(state, car, `Koš: ${n} ${n === 1 ? 'karta' : 'karty'} z balíčku do odhazu.`, 'info');
      return;
    }
    case 'salvage': {
      if (!canSalvage(state)) return 'Recyklace nelze.';
      const best = p.discard
        .filter(isDiscardable)
        .sort((a, b) => cardPower(b) - cardPower(a))
        .slice(0, t.salvageLeft);
      p.discard = p.discard.filter((c) => !best.includes(c));
      p.deck.push(...best);
      shuffle(state, p.deck);
      t.salvageLeft = 0;
      say(state, car, `Recyklace: ${best.length} ${best.length === 1 ? 'karta' : 'karty'} zpět do balíčku.`, 'good');
      return;
    }
    case 'slipstream': {
      if (!canSlipstream(state)) return 'Předjetí nelze.';
      const len = slipLength(state);
      if (t.slipCount === 0) t.slipFrom = car.pos;
      t.slipCount++;
      moveBy(state, car, len);
      say(state, car, `Předjetí (slipstream): +${len} pole.`, 'info');
      fx(state, 'slip', car.id, len);
      return;
    }
    case 'continue':
      break;
  }
  state.pending = undefined;
  t.step = 'corner';
  return;
}

export function discardCards(state: GameState, cardIds: number[]): string | undefined {
  const t = state.turn;
  if (!t || state.pending?.type !== 'discard') return 'Teď nelze.';
  const car = state.cars[t.carId];
  const p = car.player!;
  const cards = p.hand.filter((c) => cardIds.includes(c.id));
  if (cards.some((c) => !isDiscardable(c))) return 'Stress ani Heat odhodit nelze.';
  p.hand = p.hand.filter((c) => !cards.includes(c));
  for (const c of cards) toDiscard(p, c);
  if (cards.length && you(state, car)) log(state, `Odhazuješ ${cards.length} ${cards.length === 1 ? 'kartu' : 'karty'}.`, 'info', t.carId);
  state.pending = undefined;
  t.step = 'done';
  return;
}

export interface CornerCheck {
  abs: number;
  limit: number;
  over: number;
}

/** Náhled zatáček pro danou jízdu (bez placení). `bonus` = úprava limitu z karet. */
export function previewCorners(state: GameState, from: number, to: number, speed: number, bonus = 0): CornerCheck[] {
  return cornersBetween(state, from, to).map((c) => {
    const limit = effectiveLimit(state, c.idx) + bonus;
    return { abs: c.abs, limit, over: Math.max(0, speed - limit) };
  });
}

/** Vyhodnotí náhled: kolik Heat by se zaplatilo a jestli by byl smyk. */
export function evalCorners(checks: CornerCheck[], heat: number): { cost: number; spin: boolean; spinAt?: number } {
  let cost = 0;
  for (const c of checks) {
    if (cost + c.over > heat) return { cost: heat, spin: true, spinAt: c.abs };
    cost += c.over;
  }
  return { cost, spin: false };
}

function checkCorners(state: GameState, car: Car) {
  const t = state.turn!;
  const p = car.player!;
  const sponsorAt = state.event === 'sponsorEasy' ? 1 : 2;
  for (const c of cornersBetween(state, t.startPos, car.pos)) {
    const limit = effectiveLimit(state, c.idx) + t.limitBonus;
    const over = t.speed - limit;
    if (over <= 0) {
      if (you(state, car)) log(state, `Zatáčka (limit ${limit}) v pohodě.`, 'good', car.id);
    } else if (p.engine.length >= over) {
      payHeat(p, over);
      say(state, car, `Zatáčka (limit ${limit}): ${over} Heat.`, 'warn');
      fx(state, 'corner', car.id, over);
    } else {
      // Spin out
      const paid = payHeat(p, over);
      placeCar(state, car, c.abs, -Infinity);
      const stress = p.gear <= 2 ? 1 : 2;
      for (let i = 0; i < stress; i++) p.hand.push({ id: state.nextCardId++, kind: 'stress' });
      p.gear = 1;
      say(state, car, `SMYK v zatáčce (limit ${limit})! ${paid} Heat, ${stress} Stress, převod 1.`, 'bad');
      fx(state, 'spin', car.id);
      break;
    }
    // Sponzorská karta za odvážný průjezd nebo průjezd díky předjetí (max 1 za zatáčku).
    const viaSlip = t.slipFrom !== undefined && c.abs >= t.slipFrom;
    if (over >= sponsorAt || viaSlip) {
      p.hand.push(generateSponsor(state));
      say(state, car, `Sponzorská karta za ${viaSlip ? 'předjetí v zatáčce' : 'odvážný průjezd'}!`, 'good');
      fx(state, 'sponsor', car.id);
    }
  }
}

// ---------- Legendy ----------

export function legendDist(c: Corner): number {
  return c.legendDist ?? DEFAULT_LEGEND_DIST;
}

function legendTurn(state: GameState, car: Car) {
  if (state.legendCard === undefined) {
    if (state.legendsDeck.length === 0) {
      state.legendsDeck = shuffle(state, state.legendsDiscard);
      state.legendsDiscard = [];
    }
    state.legendCard = state.legendsDeck.pop()!;
    state.legendsDiscard.push(state.legendCard);
  }
  const card = legendStats(LEGEND_CARDS[state.legendCard], car.color);
  const top = card.speed + state.settings.botBonus;
  const dia = card.diamond;
  const from = car.pos;
  const next = nextCorner(state, car.pos);
  let target: number;
  if (next && next.abs - car.pos < legendDist(next.corner)) {
    // A) Clearing – projetí zatáčky rychlostí limit + diamant, ne přes další zatáčku.
    target = car.pos + effectiveLimit(state, next.idx) + dia;
    const next2 = nextCorner(state, next.abs + 1);
    if (next2 && target > next2.abs) target = next2.abs;
  } else if (next && car.pos + top > next.abs) {
    // B) Approaching – zastav na poli s číslem diamantu před zatáčkou.
    target = Math.max(car.pos, next.abs - dia);
  } else {
    target = car.pos + top;
  }
  placeCar(state, car, target);
  log(state, `${car.name}: ${car.pos - from} polí.`, undefined, car.id);
  checkFinish(state, car);
}

// ---------- Ostatní ----------

/** Lidské auto hráče (v lokální hře jediné lidské auto). */
export function humanCar(state: GameState, ownerId?: string): Car {
  return state.cars.find((c) => c.isHuman && (ownerId === undefined || c.ownerId === ownerId))!;
}

/** Auto řídí bot: auta botů a lidská auta na autopilotu. */
export function botControlled(car: Car): boolean {
  return !car.isHuman || !!car.autopilot;
}

// ---------- Hra více hráčů: čekání, limit tahu, hlasování ----------

/** Na která auta (lidská, bez autopilotu) se právě čeká. */
export function waitingFor(state: GameState): number[] {
  if (state.phase === 'draft') return Object.keys(state.drafts).map(Number);
  if (state.phase === 'plan') return activeCars(state).filter((c) => c.player && !c.player.plan).map((c) => c.id);
  if (state.phase === 'resolve' && state.pending) return [state.pending.carId];
  return [];
}

/**
 * Za auto rozhodne bot – jen to jedno rozhodnutí, na které se čeká (vypršel limit tahu).
 * Vrací true, pokud bylo co rozhodnout.
 */
export function autoAct(state: GameState, carId: number): boolean {
  const car = state.cars[carId];
  if (!car?.player || !waitingFor(state).includes(carId)) return false;
  const persona = car.personality;
  car.personality ??= 'tactician';
  try {
    if (state.phase === 'draft') {
      while (state.drafts[carId]) pickDraft(state, carId, botDraftPick(state.drafts[carId].offer).id);
    } else if (state.phase === 'plan') {
      const plan = botPlan(state, car);
      submitPlan(state, carId, plan.gear, plan.cardIds);
    } else if (state.pending?.type === 'react') {
      // Celý zbytek tahu (React i Discard) dohraje bot.
      runBot(state, car);
    } else if (state.pending?.type === 'discard') {
      discardCards(state, botDiscard(state, car));
    }
  } finally {
    car.personality = persona;
  }
  return true;
}

/** Zapne/vypne autopilota lidského auta. Když se na auto zrovna čeká, bot hned rozhodne. */
export function setAutopilot(state: GameState, carId: number, on: boolean) {
  const car = state.cars[carId];
  if (!car?.isHuman || !!car.autopilot === on) return;
  car.autopilot = on;
  log(state, on ? `${car.name}: auto převzal bot.` : `${car.name} je zpět a řídí sám.`, on ? 'warn' : 'good', carId);
  if (on) while (autoAct(state, carId)) {
    /* bot dohraje vše, na co se u tohoto auta čeká */
  }
}

/** Kdo hlasuje o nahrazení: lidé (bez autopilotu) kromě toho, o kom se hlasuje. */
export function voters(state: GameState, target: number): number[] {
  return state.cars.filter((c) => c.isHuman && !c.autopilot && c.id !== target).map((c) => c.id);
}

/** Zahájí hlasování o nahrazení hráče botem. Každý hráč může hlasování zahájit jednou za hru. */
export function startVote(state: GameState, initiator: number, target: number): string | undefined {
  const a = state.cars[initiator];
  const t = state.cars[target];
  if (state.phase === 'gameover') return 'Hra skončila.';
  if (state.vote) return 'Už probíhá jiné hlasování.';
  if (!a?.isHuman || a.autopilot) return 'Hlasování může zahájit jen hráč.';
  if (state.votesUsed.includes(initiator)) return 'Své hlasování jsi v této hře už použil.';
  if (!t?.isHuman || t.autopilot || target === initiator) return 'O tomto autě se hlasovat nedá.';
  state.votesUsed.push(initiator);
  state.vote = { initiator, target, yes: [initiator] };
  log(state, `${a.name} navrhuje nahradit hráče ${t.name} botem.`, 'warn', initiator);
  resolveVote(state);
  return undefined;
}

/** Hlas v probíhajícím hlasování. Stačí jedno „ne“ a hlasování neprojde (musí souhlasit všichni). */
export function castVote(state: GameState, voter: number, yes: boolean): string | undefined {
  const v = state.vote;
  if (!v) return 'Žádné hlasování neprobíhá.';
  if (!voters(state, v.target).includes(voter)) return 'V tomto hlasování nehlasuješ.';
  if (!yes) {
    state.vote = undefined;
    log(state, `Hlasování neprošlo: ${state.cars[voter].name} je proti.`, 'info', voter);
    return undefined;
  }
  if (!v.yes.includes(voter)) v.yes.push(voter);
  resolveVote(state);
  return undefined;
}

function resolveVote(state: GameState) {
  const v = state.vote;
  if (!v) return;
  if (voters(state, v.target).every((id) => v.yes.includes(id))) {
    state.vote = undefined;
    log(state, `Hlasování prošlo jednomyslně.`, 'warn', v.target);
    setAutopilot(state, v.target, true);
  }
}

/** Speciální karty auta (pro přenos do dalšího závodu šampionátu; bez sponzorských). */
export function carSpecials(car: Car): Card[] {
  const p = car.player;
  if (!p) return [];
  return [...p.deck, ...p.hand, ...p.play, ...p.discard].filter((c) => c.kind === 'special' && !c.oneTime);
}

export function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

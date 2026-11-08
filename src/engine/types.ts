// Datový model hry. Stav je čistý JSON (kvůli ukládání do localStorage).

export type CardKind = 'basic' | 'stress' | 'heat' | 'upgrade' | 'special';

/** Schopnosti speciálních karet (vyhodnocují se v kroku React). */
export type AbilityType =
  | 'draft' // Dojezd X: dojeď až X polí za auto před sebou
  | 'slipBoost' // Předjetí X: slipstream o X polí delší
  | 'doubleSlip' // Dvojité předjetí: po slipstreamu smíš znovu
  | 'coolHand' // Chlazení z ruky X: Heat z ruky do motoru
  | 'coolDiscard' // Chlazení z odhazu X: Heat z odhazovacího balíčku do motoru
  | 'reduceStress' // Zbavení stresu X: Stress z ruky do odhazu
  | 'scrap' // Koš X: X karet z vrchu balíčku do odhazu
  | 'limitUp' // Limit X: tento tah máš v zatáčkách limit o X vyšší
  | 'accelerate' // Zrychlení: +X rychlosti za každou kartu v play area
  | 'salvage'; // Recyklace X: až X karet z odhazu zpět do balíčku

export interface Ability {
  type: AbilityType;
  x: number;
}

export interface Card {
  id: number;
  kind: CardKind;
  /** Rychlost karty (basic 1–4, startovní upgrady 0 a 5, speciální 0–5). */
  value?: number;
  /** Počet symbolů „+“ (speciální karty místo čísla, 1–2). */
  plus?: number;
  abilities?: Ability[];
  /** Povinná cena při odhalení: Heat z motoru (nezaplatíš-li, karta se nahradí „+“) a Koš z balíčku. */
  cost?: { heat?: number; scrap?: number };
  /** Sponzorská karta: po použití (nebo odhození) odchází ze hry. */
  oneTime?: boolean;
}

export type Gear = 1 | 2 | 3 | 4;

export interface PlayerState {
  deck: Card[];
  hand: Card[];
  play: Card[];
  discard: Card[];
  engine: Card[];
  gear: Gear;
  /** Naplánovaný tah (kroky 1–2), čeká na vyhodnocení. */
  plan?: { gear: Gear; cardIds: number[]; cluttered: boolean };
  /** V pohledu pro jiného hráče: počty skrytých karet (pole jsou pak prázdná). */
  hidden?: { deck: number; hand: number; discard: number; play: number };
}

/** Povaha pilota (bot hrající s kartami). */
export type Personality = 'aggressive' | 'cautious' | 'tactician';

export interface Car {
  id: number;
  name: string;
  color: CarColor;
  isHuman: boolean;
  /** Hráč, kterému auto patří (Discord ID). Jen u lidských aut. */
  ownerId?: string;
  /** Lidské auto řídí bot (hráč byl odhlasován / odpojil se), dokud se hráč nevrátí. */
  autopilot?: boolean;
  /** Bot s kartami (pilot) a jeho povaha; Legendy ani hráč ji nemají. */
  personality?: Personality;
  /** Absolutní pozice (počet polí od startovní čáry, může přesáhnout délku kola). */
  pos: number;
  /** 0 = místo u Race Line (vpředu), 1 = vnější místo. */
  spot: 0 | 1;
  player?: PlayerState;
  /** Kolo (round), ve kterém auto projelo cílem. */
  finishedRound?: number;
  /** Auto už je v Hall of Fame (není na trati). */
  retired?: boolean;
}

export type CarColor =
  | 'red'
  | 'blue'
  | 'green'
  | 'yellow'
  | 'black'
  | 'white'
  | 'orange'
  | 'purple'
  | 'cyan'
  | 'pink'
  | 'lime'
  | 'brown';

/** Barvy, pro které jsou hodnoty na kartách Legend; ostatní barvy se z nich odvozují. */
export type BaseColor = 'red' | 'blue' | 'green' | 'yellow' | 'black' | 'white';

export interface Corner {
  /** Index pole, ZA kterým je Corner Line (auto na tomto poli zatáčku ještě neprojelo). */
  space: number;
  limit: number;
  /** Kolik polí před zatáčkou je Legends Line (pole 0..legendDist-1 jsou „za čarou“). */
  legendDist?: number;
}

/**
 * Úsek trati. Zatáčka s `limit` (nebo bez `corner: false`) dostane Corner Line uprostřed;
 * limit se jinak dopočítá z ostrosti (ostřejší = nižší).
 */
export type TrackSegment = { straight: number } | { turn: number; spaces: number; limit?: number; corner?: false };

export interface TrackDef {
  id: string;
  name: string;
  blurb: string;
  heat: number;
  stress: number;
  /** Otočení tvaru ve stupních. */
  rotate?: number;
  shape: TrackSegment[];
}

export type RaceLength = 'short' | 'long';

export interface Track extends TrackDef {
  variant: RaceLength;
  length: number;
  laps: number;
  /** Zatáčky seřazené podle pole. */
  corners: Corner[];
}

/** Speciality úseků (sektor = pole mezi dvěma zatáčkami, končí zatáčkou se stejným indexem). */
export type SectorType = 'wind' | 'fog' | 'gravel' | 'tunnel' | 'cool' | 'turbo' | 'wet' | 'fresh' | 'weather';

/** Počasí na celý závod: upraví start a úseky typu „weather“. */
export type WeatherType = 'rain' | 'storm' | 'heatwave' | 'sunny' | 'frost' | 'overcast';

/** Událost závodu v šampionátu. */
export type EventType = 'startGear2' | 'hand8' | 'extraHeat' | 'sponsorEasy' | 'doublePoints' | 'sponsorStart';

export type BotType = 'legends' | 'pilots' | 'mix';

/** Jedna karta balíčku Legend: pro každou barvu Top Speed a Diamond (0–3). */
export type LegendCard = Record<BaseColor, { speed: number; diamond: number }>;

/** Lidský hráč u stolu. */
export interface PlayerInfo {
  /** Stabilní ID hráče (Discord user ID, lokálně „local“). */
  id: string;
  name: string;
  color: CarColor;
}

export interface Settings {
  trackId: string;
  bots: number;
  /** Bonus k Top Speed Legend (obtížnost). */
  botBonus: number;
  playerColor: CarColor;
  /** Lidští hráči (2–9). Bez nich hraje jeden lokální hráč barvou playerColor. */
  players?: PlayerInfo[];
  seed: number;
  /** Garáž: místo startovních upgradů draft 3 speciálních karet. */
  garage: boolean;
  /** Krátký (≈16–25 tahů) nebo dlouhý (≈28–36 tahů) závod. */
  length: RaceLength;
  botType?: BotType;
  weather?: boolean;
  event?: EventType;
}

/** Co si auta přinášejí z předchozího závodu šampionátu. */
export interface Carry {
  /** Speciální karty podle id auta (nahradí startovní upgrady i draft). */
  specials: Record<number, Card[]>;
  /** Pořadí na startovním roštu (id aut od pole position). */
  grid: number[];
}

export interface Vote {
  initiator: number;
  target: number;
  yes: number[];
}

export interface TurnCtx {
  carId: number;
  startPos: number;
  speed: number;
  boostUsed: boolean;
  adrenaline: boolean;
  adrenalineMoveUsed: boolean;
  draftLeft: number;
  scrapLeft: number;
  slipBoost: number;
  /** Kolikrát se smí slipstreamovat (1 + Dvojitá předjetí). */
  slipMax: number;
  slipCount: number;
  limitBonus: number;
  /** Rychlost, kterou přidá Zrychlení (0 = už použito / není). */
  accel: number;
  salvageLeft: number;
  /** Pozice před prvním předjetím (pro sponzorské karty za průjezd zatáčkou díky předjetí). */
  slipFrom?: number;
  step: 'react' | 'corner' | 'discard' | 'done';
}

export type Pending = { type: 'react'; carId: number } | { type: 'discard'; carId: number };

export interface LogEntry {
  round: number;
  carId?: number;
  text: string;
  kind?: 'info' | 'warn' | 'bad' | 'good';
}

/** Událost pro UI (animace, efekty). */
export interface FxEvent {
  n: number;
  type: 'spin' | 'finish' | 'boost' | 'slip' | 'corner' | 'draft' | 'sponsor';
  carId: number;
  value?: number;
}

export interface GameState {
  version: 4;
  settings: Settings;
  track: Track;
  sectors: SectorType[];
  weather?: WeatherType;
  event?: EventType;
  handSize: number;
  cars: Car[];
  round: number;
  phase: 'draft' | 'plan' | 'resolve' | 'gameover';
  /** Rozpracovaný výběr v Garáži podle id auta (jen lidská auta). */
  drafts: Record<number, { pick: number; offer: Card[] }>;
  /** Probíhající hlasování o nahrazení hráče botem. */
  vote?: Vote;
  /** Auta, jejichž hráči už své hlasování během hry použili. */
  votesUsed: number[];
  turnOrder: number[];
  turnIdx: number;
  adrenalineIds: number[];
  turn?: TurnCtx;
  pending?: Pending;
  legendsDeck: number[];
  legendsDiscard: number[];
  legendCard?: number;
  /** Pořadí v cíli (id aut). */
  results: number[];
  rng: number;
  nextCardId: number;
  log: LogEntry[];
  fx: FxEvent[];
  fxCounter: number;
}

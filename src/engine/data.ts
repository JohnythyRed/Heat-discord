// Herní data: tratě (vlastní návrhy), speciality úseků, schopnosti karet, karty Legend.

import type { AbilityType, BaseColor, CarColor, Corner, EventType, LegendCard, Personality, RaceLength, SectorType, Track, TrackDef, TrackSegment, WeatherType } from './types';

export const HAND_SIZE = 7;
export const DEFAULT_LEGEND_DIST = 4;
export const LAPS = 3;

/** Max. počet aut v závodě (lidé + boti). */
export const MAX_CARS = 12;
export const MAX_PLAYERS = 9;

export const COLORS: CarColor[] = ['red', 'blue', 'green', 'yellow', 'black', 'white', 'orange', 'purple', 'cyan', 'pink', 'lime', 'brown'];
const BASE_COLORS: BaseColor[] = ['red', 'blue', 'green', 'yellow', 'black', 'white'];

export const COLOR_NAMES: Record<CarColor, string> = {
  red: 'Červený',
  blue: 'Modrý',
  green: 'Zelený',
  yellow: 'Žlutý',
  black: 'Černý',
  white: 'Bílý',
  orange: 'Oranžový',
  purple: 'Fialový',
  cyan: 'Tyrkysový',
  pink: 'Růžový',
  lime: 'Limetkový',
  brown: 'Hnědý',
};

// Kladný úhel = zatáčka doprava (na obrazovce). Součet úhlů musí být 360°.
const TRACK_DEFS: TrackDef[] = [
  {
    id: 'desert',
    name: 'Pouštní ovál',
    blurb: 'Rychlé široké oblouky a dlouhé rovinky.',
    heat: 6,
    stress: 3,
    rotate: 90,
    shape: [
      { straight: 4 },
      { turn: 80, spaces: 4 },
      { straight: 4 },
      { turn: 100, spaces: 4 },
      { straight: 6 },
      { turn: 80, spaces: 4 },
      { straight: 4 },
      { turn: 100, spaces: 4 },
      { straight: 3 },
    ],
  },
  {
    id: 'riviera',
    name: 'Riviéra',
    blurb: 'Pobřežní okruh s ostrou vracečkou a esíčkem.',
    heat: 6,
    stress: 3,
    rotate: 90,
    shape: [
      { straight: 6 },
      { turn: 45, spaces: 2 },
      { straight: 3 },
      { turn: 135, spaces: 3 },
      { straight: 4 },
      { turn: -60, spaces: 3 },
      { straight: 2 },
      { turn: 120, spaces: 3 },
      { straight: 5 },
      { turn: 120, spaces: 4 },
      { straight: 3 },
    ],
  },
  {
    id: 'harbor',
    name: 'Přístav',
    blurb: 'Vlásenka na konci mola a dlouhá cílová rovinka.',
    heat: 6,
    stress: 3,
    rotate: 90,
    shape: [
      { straight: 7 },
      { turn: 180, spaces: 4 },
      { straight: 4 },
      { turn: -90, spaces: 3 },
      { straight: 2 },
      { turn: 90, spaces: 3 },
      { straight: 3 },
      { turn: 60, spaces: 2 },
      { straight: 4 },
      { turn: 120, spaces: 3 },
      { straight: 5 },
    ],
  },
  {
    id: 'forest',
    name: 'Lesní esíčka',
    blurb: 'Plynulé esíčka mezi stromy, skoro žádná rovinka.',
    heat: 7,
    stress: 3,
    rotate: 90,
    shape: [
      { straight: 4 },
      { turn: 60, spaces: 3 },
      { turn: -60, spaces: 3 },
      { straight: 2 },
      { turn: 120, spaces: 3 },
      { straight: 3 },
      { turn: 90, spaces: 3 },
      { straight: 1 },
      { turn: -90, spaces: 3 },
      { straight: 1 },
      { turn: 90, spaces: 3 },
      { straight: 4 },
      { turn: 150, spaces: 4 },
      { straight: 3 },
    ],
  },
  {
    id: 'city',
    name: 'Městský okruh',
    blurb: 'Osm zatáček mezi domy, šikany a krátké rovinky.',
    heat: 7,
    stress: 4,
    shape: [
      { straight: 4 },
      { turn: 90, spaces: 2 },
      { straight: 2 },
      { turn: -45, spaces: 2 },
      { straight: 2 },
      { turn: 45, spaces: 2 },
      { straight: 3 },
      { turn: 90, spaces: 2 },
      { straight: 4 },
      { turn: 90, spaces: 3 },
      { straight: 2 },
      { turn: -90, spaces: 2 },
      { straight: 2 },
      { turn: 90, spaces: 2 },
      { straight: 4 },
      { turn: 90, spaces: 3 },
      { straight: 3 },
    ],
  },
  {
    id: 'alps',
    name: 'Alpský průsmyk',
    blurb: 'Serpentiny s vracečkami. Chce to trpělivost.',
    heat: 7,
    stress: 4,
    shape: [
      { straight: 5 },
      { turn: 90, spaces: 3 },
      { straight: 3 },
      { turn: 150, spaces: 3 },
      { straight: 3 },
      { turn: -150, spaces: 3 },
      { straight: 3 },
      { turn: 150, spaces: 3 },
      { straight: 3 },
      { turn: 60, spaces: 2 },
      { straight: 4 },
      { turn: 60, spaces: 3 },
      { straight: 3 },
    ],
  },
];

/** Dlouhé tratě: vlastní mapy, víc zatáček a delší rovinky. */
const LONG_TRACK_DEFS: TrackDef[] = [
  {
    id: 'canyon',
    name: 'Kaňon',
    blurb: 'Dlouhé táhlé oblouky podél skal a ostrá zatáčka u mostu.',
    heat: 7,
    stress: 3,
    rotate: 90,
    shape: parseShape('S8 T70/3 S5 T-40/2 S4 T110/4 S9 T90/3 S3 T-70/3 S5 T130/4 S6 T70/3 S4'),
  },
  {
    id: 'promenade',
    name: 'Přímořská promenáda',
    blurb: 'Rychlá rovinka u moře a dvě šikany mezi kavárnami.',
    heat: 7,
    stress: 3,
    rotate: 90,
    shape: parseShape('S10 T90/3 S3 T-30/2 S2 T30/2 S6 T120/3 S4 T-60/2 S3 T60/2 S7 T90/3 S5 T60/2 S3'),
  },
  {
    id: 'mountain',
    name: 'Horská smyčka',
    blurb: 'Vlásenka na vrcholu a klikatý sjezd do údolí.',
    heat: 7,
    stress: 4,
    rotate: 90,
    shape: parseShape('S7 T180/4 S5 T-120/3 S4 T120/3 S6 T90/3 S3 T-90/3 S3 T90/3 S7 T90/3 S3'),
  },
  {
    id: 'industry',
    name: 'Průmyslová zóna',
    blurb: 'Devět pravoúhlých zatáček mezi halami. Brzdy budou žhavé.',
    heat: 8,
    stress: 4,
    shape: parseShape('S6 T90/2 S4 T90/2 S3 T-90/2 S4 T90/2 S5 T45/2 S3 T45/2 S6 T90/2 S3 T-90/2 S3 T90/2 S4'),
  },
  {
    id: 'speedway',
    name: 'Velký speedway',
    blurb: 'Obří rovinky, vnitřní okruh a vracečka na konci.',
    heat: 6,
    stress: 3,
    shape: parseShape('S12 T90/4 S4 T90/4 S5 T-60/3 S3 T150/4 S5 T-90/3 S4 T180/5 S10'),
  },
  {
    id: 'island',
    name: 'Ostrovní okruh',
    blurb: 'Kolem celého ostrova, ostrá zatáčka u přístavu.',
    heat: 7,
    stress: 3,
    rotate: 90,
    shape: parseShape('S9 T60/2 S4 T60/2 S4 T-90/3 S3 T120/3 S6 T150/4 S5 T60/3 S6'),
  },
];

/** Limit zatáčky z ostrosti: větší úhel na méně polích = nižší limit. */
export function cornerLimit(angle: number, spaces: number): number {
  return Math.max(2, Math.min(8, Math.round(9.7 - Math.abs(angle) / 22 + (spaces - 3) * 0.7)));
}

/** Převede zápis „S7 T80/4 …“ na úseky trati. */
export function parseShape(text: string): TrackSegment[] {
  return text
    .trim()
    .split(/\s+/)
    .map((tok) => {
      if (tok[0] === 'S') return { straight: Number(tok.slice(1)) };
      const [angle, spaces] = tok.slice(1).split('/').map(Number);
      return { turn: angle, spaces };
    });
}

/** Dlouhé tratě mají o 1 přísnější zatáčky (≈28–36 tahů). */
export function buildTrack(def: TrackDef, variant: RaceLength = 'short'): Track {
  let space = 0;
  const corners: Corner[] = [];
  for (const seg of def.shape) {
    if ('straight' in seg) {
      space += seg.straight;
      continue;
    }
    if (seg.corner !== false) {
      const limit = seg.limit ?? Math.max(2, cornerLimit(seg.turn, seg.spaces) - (variant === 'long' ? 1 : 0));
      corners.push({ space: space + Math.ceil(seg.spaces / 2) - 1, limit });
    }
    space += seg.spaces;
  }
  return { ...def, variant, length: space, laps: LAPS, corners };
}

export const TRACKS: Track[] = TRACK_DEFS.map((d) => buildTrack(d));
export const LONG_TRACKS: Track[] = LONG_TRACK_DEFS.map((d) => buildTrack(d, 'long'));

export function getTrack(id: string, variant: RaceLength = 'short'): Track {
  const list = variant === 'long' ? LONG_TRACKS : TRACKS;
  return list.find((t) => t.id === id) ?? list[0];
}

export interface SectorInfo {
  name: string;
  short: string;
  desc: string;
  color: string;
}

export const SECTOR_INFO: Record<SectorType, SectorInfo> = {
  wind: { name: 'Vítr v zádech', short: 'Vítr', desc: 'Předjetí (slipstream) z tohoto úseku je o 1 pole delší.', color: '#4fc3f7' },
  fog: { name: 'Mlha', short: 'Mlha', desc: 'Z tohoto úseku nelze předjíždět (slipstream).', color: '#b0bec5' },
  gravel: { name: 'Štěrk', short: 'Štěrk', desc: 'Skončíš-li tah v tomto úseku, zaplatíš 1 Heat (máš-li).', color: '#c8a165' },
  tunnel: { name: 'Tunel', short: 'Tunel', desc: 'Dokud jsi v tunelu, nesmíš odhazovat karty ani Stress.', color: '#7e57c2' },
  cool: { name: 'Chladná zóna', short: 'Chlad', desc: 'Skončíš-li tah v tomto úseku, vrátíš 1 Heat z ruky do motoru.', color: '#80deea' },
  turbo: { name: 'Turbo zóna', short: 'Turbo', desc: 'Boost v tomto úseku je zdarma (bez Heat).', color: '#ffca28' },
  wet: { name: 'Mokrý asfalt', short: 'Mokro', desc: 'Zatáčka na konci úseku má limit o 1 nižší.', color: '#42a5f5' },
  fresh: { name: 'Nový asfalt', short: 'Grip', desc: 'Zatáčka na konci úseku má limit o 1 vyšší.', color: '#66bb6a' },
  weather: { name: 'Počasí', short: 'Počasí', desc: 'V tomto úseku platí efekt dnešního počasí.', color: '#ce93d8' },
};

/** Běžné speciality úseků (úseky „počasí“ se přidávají zvlášť, když je počasí zapnuté). */
export const SECTOR_TYPES = (Object.keys(SECTOR_INFO) as SectorType[]).filter((t) => t !== 'weather');

export type WeatherSectorEffect = 'noSlip' | 'slip2' | 'noCool' | 'cool1';

export interface WeatherInfo {
  name: string;
  start: string;
  sector: WeatherSectorEffect;
  sectorDesc: string;
  icon: string;
}

export const WEATHER_INFO: Record<WeatherType, WeatherInfo> = {
  rain: { name: 'Déšť', start: '+1 Stress do balíčku', sector: 'noSlip', sectorDesc: 'Spršky vody: odtud nelze předjíždět.', icon: 'wet' },
  storm: { name: 'Bouřlivý vítr', start: '−1 Stress z balíčku', sector: 'slip2', sectorDesc: 'Poryvy: předjetí je o 2 pole delší.', icon: 'wind' },
  heatwave: { name: 'Vedro', start: '3 Heat zamíchané do balíčku', sector: 'noCool', sectorDesc: 'Rozpálený asfalt: žádné chlazení z převodu ani Adrenalinu.', icon: 'heat' },
  sunny: { name: 'Slunečno', start: '+1 Heat do motoru', sector: 'noCool', sectorDesc: 'Žár: žádné chlazení z převodu ani Adrenalinu.', icon: 'fresh' },
  frost: { name: 'Mráz', start: '−1 Heat z motoru', sector: 'cool1', sectorDesc: 'Studený vzduch: chlazení o 1 navíc.', icon: 'cool' },
  overcast: { name: 'Zataženo', start: '3 Heat do odhazovacího balíčku', sector: 'cool1', sectorDesc: 'Chladno: chlazení o 1 navíc.', icon: 'fog' },
};

export const WEATHER_TYPES = Object.keys(WEATHER_INFO) as WeatherType[];

export const EVENT_INFO: Record<EventType, { name: string; desc: string }> = {
  startGear2: { name: 'Letmý start', desc: 'Všichni začínají na 2. převodu.' },
  hand8: { name: 'Velký box', desc: 'Ruka má 8 karet místo 7.' },
  extraHeat: { name: 'Nové motory', desc: 'Každý má v motoru o 1 Heat navíc.' },
  sponsorEasy: { name: 'Štědří sponzoři', desc: 'Sponzorskou kartu dostaneš už za průjezd zatáčkou o 1 nad limit.' },
  doublePoints: { name: 'Velká cena', desc: 'Za tento závod jsou dvojnásobné body.' },
  sponsorStart: { name: 'Mediální den', desc: 'Každý začíná s jednou sponzorskou kartou v ruce.' },
};

export const EVENT_TYPES = Object.keys(EVENT_INFO) as EventType[];

export const PERSONALITY_INFO: Record<Personality, { name: string; desc: string }> = {
  aggressive: { name: 'agresivní', desc: 'Riskuje, často boostuje a jde do zatáček nad limit.' },
  cautious: { name: 'opatrný', desc: 'Šetří Heat a smyku se vyhýbá za každou cenu.' },
  tactician: { name: 'taktik', desc: 'Hledá předjetí a dojezd, hraje na pozici.' },
};

/** Body za umístění v šampionátu. */
export const CHAMP_POINTS = [9, 6, 4, 3, 2, 1];
export const CHAMP_RACES = 4;

export interface AbilityInfo {
  name: string;
  /** Rozsah X pro kartu s jedinou schopností. */
  single: [number, number];
  /** Síla pro výpočet rychlosti karty. */
  weight: number;
  desc: (x: number) => string;
}

export const ABILITY_INFO: Record<AbilityType, AbilityInfo> = {
  draft: {
    name: 'Dojezd',
    single: [1, 3],
    weight: 1,
    desc: (x) => `Po pohybu dojeď až ${x} pole volnou tratí těsně za auto před sebou. Nezvyšuje rychlost, pak můžeš předjet.`,
  },
  slipBoost: {
    name: 'Předjetí',
    single: [1, 2],
    weight: 1.2,
    desc: (x) => `Tvoje předjetí (slipstream) je o ${x} pole delší.`,
  },
  doubleSlip: {
    name: 'Dvojité předjetí',
    single: [1, 1],
    weight: 1.6,
    desc: () => 'Když po předjetí zase stojíš vedle auta nebo těsně za ním, smíš předjet ještě jednou.',
  },
  coolHand: {
    name: 'Chlazení z ruky',
    single: [1, 3],
    weight: 1,
    desc: (x) => `Vrať až ${x} Heat z ruky zpět do motoru.`,
  },
  coolDiscard: {
    name: 'Chlazení z odhazu',
    single: [1, 3],
    weight: 1.2,
    desc: (x) => `Vrať až ${x} Heat z odhazovacího balíčku zpět do motoru.`,
  },
  reduceStress: {
    name: 'Zbavení stresu',
    single: [1, 3],
    weight: 1,
    desc: (x) => `Odhoď až ${x} Stress z ruky do odhazovacího balíčku.`,
  },
  scrap: {
    name: 'Koš',
    single: [1, 3],
    weight: 0.6,
    desc: (x) => `Vezmi ${x} ${x === 1 ? 'kartu' : 'karty'} z vrchu balíčku a rovnou je odhoď.`,
  },
  limitUp: {
    name: 'Brzdy',
    single: [1, 2],
    weight: 1.4,
    desc: (x) => `V tomto tahu máš ve všech zatáčkách limit o ${x} vyšší.`,
  },
  accelerate: {
    name: 'Zrychlení',
    single: [1, 1],
    weight: 1.5,
    desc: (x) => `Po pohybu můžeš přidat +${x} rychlosti za každou kartu, kterou máš v tomto tahu zahranou (i otočenou). Zvyšuje rychlost i pro zatáčky.`,
  },
  salvage: {
    name: 'Recyklace',
    single: [1, 3],
    weight: 0.8,
    desc: (x) => `Vrať až ${x} ${x === 1 ? 'nejlepší kartu' : 'nejlepší karty'} z odhazu zpět do balíčku a zamíchej ho.`,
  },
};

export const ABILITY_TYPES = Object.keys(ABILITY_INFO) as AbilityType[];

/**
 * 10 karet Legend. Hodnoty jsou odhad – nahradit opisem z fyzických karet.
 * speed = Top Speed (helma), diamond = číslo nad helmou (0–3).
 */
const L = (s: number[], d: number[]): LegendCard => ({
  red: { speed: s[0], diamond: d[0] },
  blue: { speed: s[1], diamond: d[1] },
  green: { speed: s[2], diamond: d[2] },
  yellow: { speed: s[3], diamond: d[3] },
  black: { speed: s[4], diamond: d[4] },
  white: { speed: s[5], diamond: d[5] },
});

export const LEGEND_CARDS: LegendCard[] = [
  L([12, 13, 11, 14, 12, 13], [1, 2, 0, 3, 1, 2]),
  L([13, 11, 14, 12, 13, 12], [2, 0, 3, 1, 2, 1]),
  L([11, 14, 12, 13, 11, 14], [0, 3, 1, 2, 0, 3]),
  L([14, 12, 13, 11, 14, 11], [3, 1, 2, 0, 3, 0]),
  L([12, 12, 12, 12, 13, 13], [2, 2, 1, 1, 3, 0]),
  L([13, 13, 11, 11, 12, 12], [1, 1, 3, 3, 0, 2]),
  L([11, 12, 13, 14, 15, 10], [2, 1, 0, 1, 2, 3]),
  L([15, 10, 12, 13, 11, 14], [1, 3, 2, 0, 1, 1]),
  L([12, 14, 15, 10, 12, 13], [3, 0, 1, 2, 2, 1]),
  L([13, 12, 11, 13, 14, 12], [0, 2, 2, 3, 1, 2]),
];

/** Hodnoty karty Legend pro barvu; barvy navíc si půjčí hodnoty jiné barvy s posunutým diamantem. */
export function legendStats(card: LegendCard, color: CarColor): { speed: number; diamond: number } {
  const i = BASE_COLORS.indexOf(color as BaseColor);
  if (i >= 0) return card[color as BaseColor];
  const extra = COLORS.indexOf(color) - BASE_COLORS.length;
  const base = card[BASE_COLORS[(extra + 3) % BASE_COLORS.length]];
  return { speed: base.speed, diamond: (base.diamond + 1 + (extra % 2)) % 4 };
}

export const DIFFICULTIES = [
  { bonus: -1, label: 'Lehká' },
  { bonus: 0, label: 'Normální' },
  { bonus: 1, label: 'Těžká' },
  { bonus: 2, label: 'Legendární' },
];


import { describe, expect, it } from 'vitest';
import { LONG_TRACKS, TRACKS } from './data';
import {
  advance,
  carSpecials,
  generateSponsor,
  canSlipstream,
  createGame,
  discardCards,
  draftTarget,
  effectiveLimit,
  finishPos,
  generateSpecial,
  humanCar,
  isClutteredForGear,
  isDiscardable,
  isPlayable,
  pickDraft,
  placeOf,
  react,
  sectorIndexAt,
  shiftOptions,
  submitPlan,
} from './engine';
import type { Ability, Card, GameState, Gear, SectorType, Settings } from './types';

const settings = (over: Partial<Settings> = {}): Settings => ({
  trackId: 'desert',
  bots: 3,
  botBonus: 0,
  playerColor: 'red',
  seed: 42,
  garage: false,
  length: 'short',
  ...over,
});

/** Hra na testovací trati: 56 polí, zatáčky za poli 11 (5), 21 (4), 39 (3), 49 (6), všude „vítr“. */
function testGame(over: Partial<Settings> = {}, sector: SectorType = 'wind'): GameState {
  const s = createGame(settings(over));
  s.track = {
    ...s.track,
    length: 56,
    laps: 3,
    corners: [
      { space: 11, limit: 5 },
      { space: 21, limit: 4 },
      { space: 39, limit: 3 },
      { space: 49, limit: 6 },
    ],
  };
  s.sectors = s.track.corners.map(() => sector);
  return s;
}

type HandSpec = number | 'stress' | 'heat' | Card;

function setHand(state: GameState, values: HandSpec[]) {
  const p = humanCar(state).player!;
  p.hand = values.map((v, i): Card => {
    const id = 10000 + i;
    if (typeof v === 'object') return { ...v, id };
    if (v === 'stress') return { id, kind: 'stress' };
    if (v === 'heat') return { id, kind: 'heat' };
    return { id, kind: 'basic', value: v };
  });
  return p.hand;
}

const special = (value: number, ...abilities: Ability[]): Card => ({ id: 0, kind: 'special', value, abilities });

/** Odsune boty z cesty, aby neblokovali a nedávali slipstream. */
function parkBots(state: GameState) {
  state.cars.filter((c) => !c.isHuman).forEach((c, i) => {
    c.pos = -20 - i;
    c.spot = 0;
  });
  state.turnOrder = [0];
  state.adrenalineIds = [];
}

function runUntilPending(state: GameState) {
  let guard = 0;
  while (advance(state) && guard++ < 1000) {
    if (state.pending) return;
  }
}

describe('setup', () => {
  it('rozdá hráči správné karty a 3 kola', () => {
    const s = createGame(settings());
    const p = humanCar(s).player!;
    expect(p.hand.length).toBe(7);
    expect(p.engine.length).toBe(6);
    const all = [...p.hand, ...p.deck];
    expect(all.filter((c) => c.kind === 'basic').length).toBe(12);
    expect(all.filter((c) => c.kind === 'stress').length).toBe(3);
    expect(all.filter((c) => c.kind === 'heat').length).toBe(1);
    expect(all.filter((c) => c.kind === 'upgrade').map((c) => c.value).sort()).toEqual([0, 5]);
    expect(s.cars.length).toBe(4);
    expect(s.phase).toBe('plan');
    expect(s.track.laps).toBe(3);
    expect(s.sectors.length).toBe(s.track.corners.length);
  });

  it('je deterministický podle seedu', () => {
    const a = createGame(settings());
    const b = createGame(settings());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('všechny tratě mají 4+ zatáček a ostřejší zatáčka nižší limit', () => {
    expect(TRACKS.length).toBeGreaterThanOrEqual(5);
    for (const t of [...TRACKS, ...LONG_TRACKS]) {
      expect(t.corners.length).toBeGreaterThanOrEqual(4);
      if (t.variant === 'long') {
        expect(t.corners.length).toBeGreaterThanOrEqual(6);
        expect(TRACKS.some((x) => x.id === t.id)).toBe(false);
      }
      const turns = t.shape.reduce((s, seg) => s + ('turn' in seg ? seg.turn : 0), 0);
      expect(turns).toBe(360);
      // Startovní rošt (3 pole za čarou) musí být bez zatáček.
      expect(t.corners.every((c) => c.space < t.length - 3)).toBe(true);
    }
  });
});

describe('Garáž a speciální karty', () => {
  it('karta má číslo NEBO +, 1 schopnost nebo 2–3 s hodnotou 1–2', () => {
    const s = createGame(settings());
    for (let i = 0; i < 500; i++) {
      const c = generateSpecial(s);
      expect((c.value !== undefined) !== (c.plus !== undefined)).toBe(true);
      if (c.plus !== undefined) expect([1, 2]).toContain(c.plus);
      if (c.value !== undefined) expect(c.value).toBeGreaterThanOrEqual(0);
      const ab = c.abilities!;
      expect(ab.length).toBeGreaterThanOrEqual(1);
      expect(ab.length).toBeLessThanOrEqual(3);
      if (ab.length > 1) for (const a of ab) expect(a.x).toBeLessThanOrEqual(2);
      for (const a of ab) expect(a.x).toBeLessThanOrEqual(a.type === 'slipBoost' ? 2 : 3);
      expect(new Set(ab.map((a) => a.type)).size).toBe(ab.length);
    }
  });

  it('draft 3 karet nahradí startovní upgrady', () => {
    const s = createGame(settings({ garage: true }));
    expect(s.phase).toBe('draft');
    for (let i = 0; i < 3; i++) expect(pickDraft(s, 0, s.drafts[0].offer[1].id)).toBeUndefined();
    expect(s.phase).toBe('plan');
    const p = humanCar(s).player!;
    const all = [...p.hand, ...p.deck];
    expect(all.filter((c) => c.kind === 'special').length).toBe(3);
    expect(all.filter((c) => c.kind === 'upgrade').length).toBe(0);
    expect(all.length).toBe(12 + 3 + s.track.stress);
  });

  it('karta s + otočí kartu z balíčku jako Stress', () => {
    const s = testGame();
    parkBots(s);
    const car = humanCar(s);
    car.pos = 0;
    const p = car.player!;
    p.deck = [{ id: 1, kind: 'basic', value: 3 }, { id: 2, kind: 'heat' }];
    const hand = setHand(s, [{ id: 0, kind: 'special', plus: 1, abilities: [{ type: 'scrap', x: 1 }] }, 1, 1, 1, 1, 1, 1]);
    submitPlan(s, 0, 1, [hand[0].id]);
    runUntilPending(s);
    expect(s.turn!.speed).toBe(3);
    expect(car.pos).toBe(3);
  });

  it('chlazení z ruky i z odhazu a zbavení stresu proběhne samo', () => {
    const s = testGame();
    parkBots(s);
    const p = humanCar(s).player!;
    p.gear = 3;
    p.engine = [];
    p.discard = [{ id: 1, kind: 'heat' }, { id: 2, kind: 'heat' }];
    const hand = setHand(s, [
      special(1, { type: 'coolHand', x: 2 }, { type: 'coolDiscard', x: 1 }),
      special(1, { type: 'reduceStress', x: 2 }),
      1,
      'heat',
      'heat',
      'stress',
      'stress',
    ]);
    submitPlan(s, 0, 3, [hand[0].id, hand[1].id, hand[2].id]);
    runUntilPending(s);
    expect(p.engine.length).toBe(3);
    expect(p.hand.filter((c) => c.kind === 'stress').length).toBe(0);
  });

  it('Dojezd dojede těsně za auto a pak jde předjet', () => {
    const s = testGame();
    parkBots(s);
    const car = humanCar(s);
    car.pos = 0;
    const bot = s.cars[1];
    bot.pos = 6;
    const hand = setHand(s, [special(2, { type: 'draft', x: 3 }), 1, 1, 1, 1, 1, 1]);
    submitPlan(s, 0, 1, [hand[0].id]);
    runUntilPending(s);
    expect(car.pos).toBe(2);
    expect(draftTarget(s)).toBe(5);
    react(s, 'draft');
    expect(car.pos).toBe(5);
    expect(s.turn!.speed).toBe(2);
    expect(canSlipstream(s)).toBe(true);
  });

  it('Předjetí prodlouží slipstream, Dvojité předjetí dovolí druhý', () => {
    const s = testGame({}, 'cool');
    parkBots(s);
    const car = humanCar(s);
    car.pos = 0;
    s.cars[1].pos = 3;
    s.cars[2].pos = 8;
    const hand = setHand(s, [special(2, { type: 'slipBoost', x: 1 }, { type: 'doubleSlip', x: 1 }), 1, 1, 1, 1, 1, 1]);
    submitPlan(s, 0, 1, [hand[0].id]);
    runUntilPending(s);
    expect(car.pos).toBe(2);
    react(s, 'slipstream');
    expect(car.pos).toBe(5);
    expect(canSlipstream(s)).toBe(false); // na poli 6 ani 5 nikdo není
    s.cars[2].pos = 6;
    expect(canSlipstream(s)).toBe(true);
    react(s, 'slipstream');
    expect(car.pos).toBe(8);
    expect(canSlipstream(s)).toBe(false);
  });
});

describe('nové schopnosti a ceny', () => {
  it('Brzdy zvednou limit, Zrychlení přidá rychlost za každou kartu', () => {
    const s = testGame({}, 'cool');
    parkBots(s);
    const car = humanCar(s);
    const p = car.player!;
    car.pos = 8; // zatáčka limit 5 za polem 11
    p.gear = 2;
    const engine = p.engine.length;
    const hand = setHand(s, [special(3, { type: 'limitUp', x: 2 }, { type: 'accelerate', x: 1 }), 4, 1, 1, 1, 1, 1]);
    submitPlan(s, 0, 2, [hand[0].id, hand[1].id]);
    runUntilPending(s);
    expect(s.turn!.speed).toBe(7);
    expect(s.turn!.accel).toBe(2);
    react(s, 'accelerate');
    expect(s.turn!.speed).toBe(9);
    expect(car.pos).toBe(17);
    react(s, 'continue');
    runUntilPending(s);
    expect(p.engine.length).toBe(engine - 2); // limit 5 + 2 = 7, rychlost 9
  });

  it('nezaplacená cena Heat: karta jde do odhazu a místo ní se otáčí', () => {
    const s = testGame();
    parkBots(s);
    const car = humanCar(s);
    const p = car.player!;
    car.pos = 0;
    p.engine = [];
    p.deck = [{ id: 1, kind: 'basic', value: 2 }];
    const hand = setHand(s, [{ id: 0, kind: 'special', value: 6, cost: { heat: 1 }, abilities: [{ type: 'draft', x: 1 }] }, 1, 1, 1, 1, 1, 1]);
    submitPlan(s, 0, 1, [hand[0].id]);
    runUntilPending(s);
    expect(s.turn!.speed).toBe(2);
    expect(s.turn!.draftLeft).toBe(0);
  });

  it('Recyklace vrátí nejlepší karty z odhazu do balíčku', () => {
    const s = testGame();
    parkBots(s);
    const p = humanCar(s).player!;
    p.deck = [];
    p.discard = [{ id: 1, kind: 'basic', value: 1 }, { id: 2, kind: 'basic', value: 4 }, { id: 3, kind: 'heat' }];
    const hand = setHand(s, [special(1, { type: 'salvage', x: 1 }), 1, 1, 1, 1, 1, 1]);
    submitPlan(s, 0, 1, [hand[0].id]);
    runUntilPending(s);
    react(s, 'salvage');
    expect(p.deck.map((c) => c.id)).toEqual([2]);
  });

  it('sponzorská karta za průjezd o 2+ nad limit, po zahrání zmizí', () => {
    const s = testGame({}, 'cool');
    parkBots(s);
    const car = humanCar(s);
    const p = car.player!;
    car.pos = 8;
    p.gear = 2;
    const hand = setHand(s, [4, 4, 1, 1, 1, 1, 1]);
    submitPlan(s, 0, 2, [hand[0].id, hand[1].id]);
    runUntilPending(s);
    react(s, 'continue');
    runUntilPending(s);
    const sponsor = p.hand.find((c) => c.oneTime);
    expect(sponsor).toBeTruthy();
    // zahraj sponzora a ověř, že po tahu není nikde
    discardCards(s, []);
    runUntilPending(s);
    s.phase = 'plan';
    s.turnOrder = [0];
    submitPlan(s, 0, 1, [sponsor!.id]);
    runUntilPending(s);
    while (s.pending) {
      if (s.pending.type === 'react') react(s, 'continue');
      else discardCards(s, []);
      runUntilPending(s);
    }
    expect([...p.deck, ...p.hand, ...p.discard, ...p.play].some((c) => c.id === sponsor!.id)).toBe(false);
    expect(generateSponsor(s).oneTime).toBe(true);
  });
});

describe('počasí, události a šampionát', () => {
  it('počasí upraví start a přidá úseky počasí', () => {
    for (let seed = 1; seed < 30; seed++) {
      const s = createGame(settings({ seed, weather: true }));
      expect(s.weather).toBeTruthy();
      expect(s.sectors.filter((x) => x === 'weather').length).toBeGreaterThanOrEqual(1);
      const p = humanCar(s).player!;
      const all = [...p.hand, ...p.deck, ...p.discard];
      const stress = all.filter((c) => c.kind === 'stress').length;
      if (s.weather === 'rain') expect(stress).toBe(s.track.stress + 1);
      if (s.weather === 'storm') expect(stress).toBe(s.track.stress - 1);
      if (s.weather === 'sunny') expect(p.engine.length).toBe(s.track.heat + 1);
      if (s.weather === 'frost') expect(p.engine.length).toBe(s.track.heat - 1);
      if (s.weather === 'overcast') expect(p.discard.length).toBe(3);
    }
  });

  it('události: 2. převod, ruka 8, Heat navíc', () => {
    expect(humanCar(createGame(settings({ event: 'startGear2' }))).player!.gear).toBe(2);
    expect(humanCar(createGame(settings({ event: 'hand8' }))).player!.hand.length).toBe(8);
    expect(humanCar(createGame(settings({ event: 'extraHeat' }))).player!.engine.length).toBe(7);
  });

  it('přenesené karty a pořadí na roštu', () => {
    const card = special(3, { type: 'draft', x: 2 });
    const s = createGame(settings({ garage: true, bots: 3 }), { specials: { 0: [card] }, grid: [3, 2, 1, 0] });
    expect(s.phase).toBe('plan');
    expect(carSpecials(humanCar(s)).length).toBe(1);
    expect(s.cars[3].pos).toBe(-1);
    expect(humanCar(s).pos).toBe(-2);
    expect(humanCar(s).spot).toBe(1);
  });

  it('piloti dojedou závod a v Garáži dostanou karty', () => {
    for (const seed of [1, 2]) {
      const s = createGame(settings({ seed, botType: 'mix', bots: 5, garage: true, weather: true }));
      const pilots = s.cars.filter((c) => c.personality);
      expect(pilots.length).toBe(3);
      for (const c of pilots) expect(carSpecials(c).length).toBe(3);
      for (let i = 0; i < 3; i++) pickDraft(s, 0, s.drafts[0].offer[0].id);
      let guard = 0;
      while (s.phase !== 'gameover' && guard++ < 30000) {
        if (s.phase === 'plan') {
          const p = humanCar(s).player!;
          const gear = (p.engine.length < 2 ? 1 : 2) as Gear;
          const opt = shiftOptions(p).find((o) => o.gear === gear && o.allowed) ?? shiftOptions(p).find((o) => o.allowed)!;
          const playable = p.hand.filter(isPlayable);
          const ids = isClutteredForGear(p, opt.gear) ? playable.map((c) => c.id) : playable.slice(0, opt.gear).map((c) => c.id);
          submitPlan(s, 0, opt.gear, ids);
        } else if (s.pending?.type === 'react') react(s, 'continue');
        else if (s.pending?.type === 'discard') discardCards(s, []);
        else advance(s);
      }
      expect(s.phase).toBe('gameover');
      expect(s.results.length).toBe(6);
    }
  });
});

describe('speciality úseků', () => {
  it('úsek končí zatáčkou se stejným indexem', () => {
    const s = testGame();
    expect(sectorIndexAt(s, 11)).toBe(0);
    expect(sectorIndexAt(s, 12)).toBe(1);
    expect(sectorIndexAt(s, 50)).toBe(0);
    expect(sectorIndexAt(s, -1)).toBe(0);
  });

  it('mokro sníží a nový asfalt zvýší limit', () => {
    const s = testGame();
    s.sectors = ['wet', 'fresh', 'wind', 'wind'];
    expect(effectiveLimit(s, 0)).toBe(4);
    expect(effectiveLimit(s, 1)).toBe(5);
  });

  it('mlha zakáže slipstream, tunel odhazování, štěrk stojí Heat', () => {
    const s = testGame({}, 'fog');
    parkBots(s);
    const car = humanCar(s);
    car.pos = 0;
    s.cars[1].pos = 3;
    const hand = setHand(s, [2, 1, 1, 1, 1, 1, 1]);
    submitPlan(s, 0, 1, [hand[0].id]);
    runUntilPending(s);
    expect(canSlipstream(s)).toBe(false);

    const t = testGame({}, 'tunnel');
    parkBots(t);
    humanCar(t).pos = 0;
    const h2 = setHand(t, [2, 1, 1, 1, 1, 1, 1]);
    submitPlan(t, 0, 1, [h2[0].id]);
    runUntilPending(t);
    if (t.pending?.type === 'react') react(t, 'continue');
    runUntilPending(t);
    expect(t.pending).toBeUndefined();

    const g = testGame({}, 'gravel');
    parkBots(g);
    humanCar(g).pos = 0;
    const p = humanCar(g).player!;
    const h3 = setHand(g, [2, 1, 1, 1, 1, 1, 1]);
    submitPlan(g, 0, 1, [h3[0].id]);
    runUntilPending(g);
    if (g.pending?.type === 'react') react(g, 'continue');
    runUntilPending(g);
    if (g.pending?.type === 'discard') discardCards(g, []);
    runUntilPending(g);
    expect(p.engine.length).toBe(5);
  });
});

describe('adrenalin', () => {
  it('v prvním tahu nikdo, pak poslední auta', () => {
    const s = createGame(settings({ bots: 5 }));
    expect(s.adrenalineIds).toEqual([]);
    let guard = 0;
    while (s.round === 1 && guard++ < 100) {
      if (s.phase === 'plan') {
        const p = humanCar(s).player!;
        submitPlan(s, 0, 1, [p.hand.filter(isPlayable)[0].id]);
      } else if (s.pending?.type === 'react') react(s, 'continue');
      else if (s.pending?.type === 'discard') discardCards(s, []);
      else advance(s);
    }
    expect(s.round).toBe(2);
    expect(s.adrenalineIds).toEqual(s.turnOrder.slice(-2));
  });
});

describe('řazení a hraní karet', () => {
  it('±2 stojí Heat, ±3 nejde', () => {
    const s = createGame(settings());
    const p = humanCar(s).player!;
    p.gear = 1;
    const opts = shiftOptions(p);
    expect(opts.map((o) => o.allowed)).toEqual([true, true, true, false]);
    expect(opts[2].cost).toBe(1);
    p.engine = [];
    expect(shiftOptions(p)[2].allowed).toBe(false);
  });

  it('vyžaduje přesný počet karet a zakazuje Heat', () => {
    const s = createGame(settings());
    const hand = setHand(s, [1, 2, 3, 4, 'heat', 'stress', 2]);
    expect(submitPlan(s, 0, 2, [hand[0].id])).toBeTruthy();
    expect(submitPlan(s, 0, 2, [hand[0].id, hand[4].id])).toBeTruthy();
    expect(submitPlan(s, 0, 2, [hand[0].id, hand[1].id])).toBeUndefined();
    expect(s.phase).toBe('resolve');
  });

  it('ucpaná ruka: auto stojí a převod je 1', () => {
    const s = testGame();
    parkBots(s);
    const p = humanCar(s).player!;
    p.gear = 3;
    const hand = setHand(s, ['heat', 'heat', 'heat', 'heat', 'heat', 'heat', 2]);
    expect(isClutteredForGear(p, 2)).toBe(true);
    const pos = humanCar(s).pos;
    expect(submitPlan(s, 0, 2, [hand[6].id])).toBeUndefined();
    runUntilPending(s);
    expect(humanCar(s).pos).toBe(pos);
    expect(p.gear).toBe(1);
  });
});

describe('pohyb a zatáčky', () => {
  it('pojede o součet karet a zaplatí Heat za překročení', () => {
    const s = testGame();
    parkBots(s);
    const car = humanCar(s);
    const p = car.player!;
    car.pos = 8; // zatáčka limit 5 je za polem 11
    p.gear = 2;
    const hand = setHand(s, [4, 3, 1, 1, 1, 1, 1]);
    submitPlan(s, 0, 2, [hand[0].id, hand[1].id]);
    runUntilPending(s);
    expect(s.pending?.type).toBe('react');
    expect(car.pos).toBe(15);
    react(s, 'continue');
    runUntilPending(s);
    expect(p.engine.length).toBe(4); // 6 - 2 Heat
    expect(s.pending?.type).toBe('discard');
    discardCards(s, []);
    runUntilPending(s);
    expect(p.hand.length).toBe(7);
  });

  it('spin out: vrátí auto před zatáčku, dá Stress a převod 1', () => {
    const s = testGame();
    parkBots(s);
    const car = humanCar(s);
    const p = car.player!;
    car.pos = 30; // zatáčka limit 3 za polem 39
    p.gear = 4;
    p.engine = p.engine.slice(0, 2);
    const hand = setHand(s, [4, 4, 4, 4, 1, 1, 1]);
    submitPlan(s, 0, 4, hand.slice(0, 4).map((c) => c.id));
    runUntilPending(s);
    react(s, 'continue');
    runUntilPending(s);
    expect(car.pos).toBe(39);
    expect(p.engine.length).toBe(0);
    expect(p.gear).toBe(1);
    expect(p.hand.filter((c) => c.kind === 'stress').length).toBe(2);
  });

  it('plné pole: zastaví se za blokujícími auty', () => {
    const s = testGame({}, 'cool');
    parkBots(s);
    const car = humanCar(s);
    car.pos = 0;
    const [b1, b2] = s.cars.filter((c) => !c.isHuman);
    b1.pos = 4;
    b1.spot = 0;
    b2.pos = 4;
    b2.spot = 1;
    const hand = setHand(s, [4, 1, 1, 1, 1, 1, 1]);
    humanCar(s).player!.gear = 1;
    submitPlan(s, 0, 1, [hand[0].id]);
    runUntilPending(s);
    expect(car.pos).toBe(3);
    expect(car.spot).toBe(0);
    expect(canSlipstream(s)).toBe(true);
    react(s, 'slipstream');
    expect(car.pos).toBe(5);
  });

  it('slipstream nejde přes cíl', () => {
    const s = testGame();
    parkBots(s);
    const car = humanCar(s);
    const b = s.cars[1];
    car.pos = finishPos(s) - 2;
    b.pos = finishPos(s) - 1;
    s.turn = {
      carId: 0, startPos: car.pos, speed: 3, boostUsed: false, adrenaline: false, adrenalineMoveUsed: false,
      draftLeft: 0, scrapLeft: 0, slipBoost: 0, slipMax: 1, slipCount: 0, limitBonus: 0, accel: 0, salvageLeft: 0, step: 'react',
    };
    expect(canSlipstream(s)).toBe(false);
  });

  it('pořadí je vždy celé číslo z počtu aut', () => {
    const s = createGame(settings({ bots: 5 }));
    const places = s.cars.map((c) => placeOf(s, c.id)).sort((a, b) => a - b);
    expect(places).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('celý závod', () => {
  it('jednoduchá strategie dojede a hra skončí na všech tratích', () => {
    for (const seed of [1, 2, 3]) {
      for (const track of [...TRACKS, ...LONG_TRACKS]) {
        const s = createGame(settings({ seed, trackId: track.id, bots: 5, garage: true, length: track.variant }));
        let guard = 0;
        while (s.phase !== 'gameover' && guard++ < 30000) {
          if (s.phase === 'draft') {
            pickDraft(s, 0, s.drafts[0].offer[0].id);
          } else if (s.phase === 'plan') {
            const p = humanCar(s).player!;
            const opts = shiftOptions(p).filter((o) => o.allowed && o.cost === 0);
            const gear = (p.engine.length < 2 ? opts[0].gear : opts[opts.length - 1].gear) as Gear;
            const playable = p.hand.filter(isPlayable).sort((a, b) => (b.value ?? 2) - (a.value ?? 2));
            const ids = isClutteredForGear(p, gear) ? playable.map((c) => c.id) : playable.slice(0, gear).map((c) => c.id);
            expect(submitPlan(s, 0, gear, ids)).toBeUndefined();
          } else if (s.pending?.type === 'react') {
            react(s, canSlipstream(s) ? 'slipstream' : draftTarget(s) !== undefined ? 'draft' : 'continue');
          } else if (s.pending?.type === 'discard') {
            const p = humanCar(s).player!;
            discardCards(s, p.hand.filter((c) => isDiscardable(c) && (c.value ?? 0) <= 1).map((c) => c.id));
          } else {
            advance(s);
          }
        }
        expect(s.phase).toBe('gameover');
        expect(s.results.length).toBe(6);
        expect(s.round).toBeLessThan(120);
      }
    }
  });
});

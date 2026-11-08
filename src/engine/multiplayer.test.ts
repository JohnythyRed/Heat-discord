import { describe, expect, it } from 'vitest';
import {
  advance,
  autoAct,
  castVote,
  createGame,
  humanCar,
  pickDraft,
  setAutopilot,
  startVote,
  submitPlan,
  voters,
  waitingFor,
} from './engine';
import { COLORS } from './data';
import type { GameState, PlayerInfo, Settings } from './types';
import { viewFor } from './view';

const players = (n: number): PlayerInfo[] =>
  Array.from({ length: n }, (_, i) => ({ id: `u${i}`, name: `Hráč ${i + 1}`, color: COLORS[i] }));

const settings = (over: Partial<Settings> = {}): Settings => ({
  trackId: 'desert',
  bots: 3,
  botBonus: 0,
  playerColor: 'red',
  seed: 7,
  garage: false,
  length: 'short',
  botType: 'mix',
  players: players(3),
  ...over,
});

/** Odehraje hru tak, že za každého, na koho se čeká, rozhodne bot (jako by všem vypršel limit). */
function playOut(s: GameState, guard = 50000) {
  while (s.phase !== 'gameover' && guard-- > 0) {
    const w = waitingFor(s);
    if (w.length) autoAct(s, w[0]);
    else advance(s);
  }
}

describe('hra více hráčů', () => {
  it('vytvoří lidská auta podle hráčů a boty do max. 12 aut', () => {
    const s = createGame(settings({ players: players(9), bots: 5 }));
    expect(s.cars.length).toBe(12);
    expect(s.cars.filter((c) => c.isHuman).map((c) => c.ownerId)).toEqual(players(9).map((p) => p.id));
    expect(new Set(s.cars.map((c) => c.color)).size).toBe(12);
    expect(humanCar(s, 'u4').name).toBe('Hráč 5');
  });

  it('plánovací fáze čeká na všechny hráče, boti plánují sami', () => {
    const s = createGame(settings());
    expect(s.phase).toBe('plan');
    expect(waitingFor(s)).toEqual([0, 1, 2]);
    const p = s.cars[1].player!;
    submitPlan(s, 1, 1, [p.hand.find((c) => c.kind !== 'heat')!.id]);
    expect(waitingFor(s)).toEqual([0, 2]);
    expect(s.phase).toBe('plan');
    autoAct(s, 0);
    autoAct(s, 2);
    expect(s.phase).toBe('resolve');
  });

  it('Garáž: každý hráč vybírá najednou, závod začne, až vyberou všichni', () => {
    const s = createGame(settings({ garage: true }));
    expect(s.phase).toBe('draft');
    expect(waitingFor(s)).toEqual([0, 1, 2]);
    for (let i = 0; i < 3; i++) pickDraft(s, 1, s.drafts[1].offer[0].id);
    expect(waitingFor(s)).toEqual([0, 2]);
    autoAct(s, 0);
    expect(s.phase).toBe('draft');
    autoAct(s, 2);
    expect(s.phase).toBe('plan');
    for (const c of s.cars.filter((x) => x.player)) {
      expect([...c.player!.deck, ...c.player!.hand].filter((x) => x.kind === 'special').length).toBe(3);
    }
  });

  it('závod 9 hráčů + 3 botů dojede do konce', () => {
    for (const seed of [1, 2, 3]) {
      const s = createGame(settings({ seed, players: players(9), bots: 3, garage: true, weather: true }));
      playOut(s);
      expect(s.phase).toBe('gameover');
      expect(s.results.length).toBe(12);
    }
  });

  it('pohled hráče skrývá cizí karty a RNG', () => {
    const s = createGame(settings());
    const v = viewFor(s, 1);
    expect(v.cars[1].player!.hand.length).toBe(7);
    expect(v.cars[0].player!.hand.length).toBe(0);
    expect(v.cars[0].player!.hidden!.hand).toBe(7);
    expect(v.cars[0].player!.deck.length).toBe(0);
    expect(v.rng).toBe(0);
    // Naplánované karty soupeře v plánovací fázi nejsou vidět.
    autoAct(s, 0);
    const v2 = viewFor(s, 1);
    expect(v2.cars[0].player!.play.length).toBe(0);
    expect(v2.cars[0].player!.plan!.cardIds).toEqual([]);
  });
});

describe('hlasování o nahrazení botem', () => {
  it('projde jen jednomyslně a bot hned převezme auto', () => {
    const s = createGame(settings({ players: players(4) }));
    expect(voters(s, 3)).toEqual([0, 1, 2]);
    expect(startVote(s, 0, 3)).toBeUndefined();
    castVote(s, 1, true);
    expect(s.cars[3].autopilot).toBeFalsy();
    castVote(s, 2, true);
    expect(s.vote).toBeUndefined();
    expect(s.cars[3].autopilot).toBe(true);
    // Bot za auto rovnou naplánoval, na hráče 3 se už nečeká.
    expect(waitingFor(s)).not.toContain(3);
  });

  it('jedno „ne“ hlasování zruší a každý hráč může hlasovat zahájit jen jednou', () => {
    const s = createGame(settings({ players: players(3) }));
    startVote(s, 0, 2);
    castVote(s, 1, false);
    expect(s.vote).toBeUndefined();
    expect(s.cars[2].autopilot).toBeFalsy();
    expect(startVote(s, 0, 2)).toBeTruthy();
    expect(startVote(s, 1, 2)).toBeUndefined();
  });

  it('hlasovat nesmí bot ani hráč na autopilotu; vrácený hráč zase řídí', () => {
    const s = createGame(settings({ players: players(3), bots: 2 }));
    expect(startVote(s, 0, 3)).toBeTruthy(); // auto 3 je bot
    setAutopilot(s, 2, true);
    expect(voters(s, 1)).toEqual([0]);
    expect(startVote(s, 2, 1)).toBeTruthy();
    setAutopilot(s, 2, false);
    expect(s.cars[2].autopilot).toBe(false);
    playOut(s);
    expect(s.phase).toBe('gameover');
  });

  it('při dvou hráčích stačí hlas iniciátora', () => {
    const s = createGame(settings({ players: players(2), bots: 1 }));
    startVote(s, 0, 1);
    expect(s.cars[1].autopilot).toBe(true);
  });

  it('autopilot dohraje rozehraný tah hráče', () => {
    const s = createGame(settings({ players: players(2), bots: 0 }));
    autoAct(s, 0);
    autoAct(s, 1);
    let guard = 0;
    while (!s.pending && guard++ < 50) advance(s);
    const target = s.pending!.carId;
    const other = target === 0 ? 1 : 0;
    startVote(s, other, target);
    expect(s.pending?.carId).not.toBe(target);
  });
});

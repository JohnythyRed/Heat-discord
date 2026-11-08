import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameMsg, ServerMsg } from '../src/net/protocol';
import { Room, type Conn } from './room';

class FakeConn implements Conn {
  msgs: ServerMsg[] = [];
  send(m: ServerMsg) {
    this.msgs.push(structuredClone(m));
  }
  last<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> | undefined {
    return [...this.msgs].reverse().find((m) => m.t === t) as Extract<ServerMsg, { t: T }> | undefined;
  }
}

function setup(n: number, opts = {}) {
  const room = new Room('test', { stepMs: 10, turnSeconds: 180, ...opts });
  const conns = Array.from({ length: n }, () => new FakeConn());
  conns.forEach((c, i) => room.join({ id: `u${i}`, name: `Hráč ${i + 1}` }, c));
  return { room, conns };
}

function startRace(room: Room, conns: FakeConn[], settings = {}) {
  room.handle('u0', conns[0], { t: 'settings', settings: { garage: false, bots: 2, ...settings } });
  conns.forEach((c, i) => i && room.handle(`u${i}`, c, { t: 'ready', ready: true }));
  room.handle('u0', conns[0], { t: 'start' });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('lobby', () => {
  it('první hráč je hostitel, barvy jsou různé, start chce připravené hráče', () => {
    const { room, conns } = setup(3);
    const lobby = conns[2].last('lobby')!;
    expect(lobby.players.map((p) => p.isHost)).toEqual([true, false, false]);
    expect(new Set(lobby.players.map((p) => p.color)).size).toBe(3);
    room.handle('u1', conns[1], { t: 'color', color: lobby.players[0].color });
    expect(conns[1].last('error')!.message).toMatch(/barvu/i);
    room.handle('u1', conns[1], { t: 'settings', settings: { bots: 5 } });
    expect(conns[1].last('error')).toBeTruthy();
    room.handle('u0', conns[0], { t: 'start' });
    expect(conns[0].last('error')!.message).toMatch(/připravení/);
    expect(room.game).toBeNull();
  });

  it('jeden hráč nestačí (min. 2)', () => {
    const { room, conns } = setup(1);
    room.handle('u0', conns[0], { t: 'start' });
    expect(room.game).toBeNull();
  });
});

describe('závod', () => {
  it('každý dostane jen svůj pohled a závod jde odehrát přes limity tahu', async () => {
    const { room, conns } = setup(3);
    startRace(room, conns);
    expect(room.game).toBeTruthy();
    const g0 = conns[0].last('game') as GameMsg;
    expect(g0.carId).toBe(0);
    expect(g0.view.cars[0].player!.hand.length).toBe(7);
    expect(g0.view.cars[1].player!.hand.length).toBe(0);
    expect(g0.deadline).toBeGreaterThan(Date.now());
    expect(g0.waiting).toEqual([0, 1, 2]);

    // Nikdo nehraje: po každých 180 s odehraje tah bot, závod dojede.
    for (let i = 0; i < 400 && room.game?.phase !== 'gameover'; i++) await vi.advanceTimersByTimeAsync(180_000);
    expect(room.game!.phase).toBe('gameover');
    expect(room.game!.log.some((l) => l.text.includes('vypršel čas'))).toBe(true);
    // Hráči zůstali hráči (vypršení nezapíná autopilota natrvalo).
    expect(room.game!.cars.filter((c) => c.isHuman).every((c) => !c.autopilot)).toBe(true);
  });

  it('hráč odehraje tah sám a limit se pro další rozhodnutí obnoví', async () => {
    const { room, conns } = setup(2);
    startRace(room, conns, { bots: 0 });
    const g = room.game!;
    for (const [i, c] of conns.entries()) {
      const p = (c.last('game') as GameMsg).view.cars[i].player!;
      room.handle(`u${i}`, c, { t: 'plan', gear: 1, cardIds: [p.hand.find((x) => x.kind !== 'heat')!.id] });
    }
    expect(g.phase).toBe('resolve');
    await vi.advanceTimersByTimeAsync(50);
    expect(g.pending).toBeTruthy();
    const last = conns[0].last('game') as GameMsg;
    expect(last.waiting).toEqual([g.pending!.carId]);
  });

  it('hlasování: odpojený hráč je jednomyslně nahrazen botem a po návratu zase řídí', async () => {
    const { room, conns } = setup(3);
    startRace(room, conns);
    room.leave(conns[2]);
    expect((conns[0].last('game') as GameMsg).connected[2]).toBe(false);
    room.handle('u0', conns[0], { t: 'voteStart', target: 2 });
    expect(room.game!.vote).toBeTruthy();
    room.handle('u1', conns[1], { t: 'vote', yes: true });
    expect(room.game!.cars[2].autopilot).toBe(true);
    expect((conns[0].last('game') as GameMsg).waiting).not.toContain(2);
    // Druhé hlasování stejného hráče už nejde.
    room.handle('u0', conns[0], { t: 'voteStart', target: 1 });
    expect(conns[0].last('error')!.message).toMatch(/už použil/);
    // Návrat hráče
    const back = new FakeConn();
    room.join({ id: 'u2', name: 'Hráč 3' }, back);
    expect(room.game!.cars[2].autopilot).toBe(false);
    expect((back.last('game') as GameMsg).carId).toBe(2);
  });

  it('kdo se připojí během hry, je divák a nevidí karty', () => {
    const { room, conns } = setup(2);
    startRace(room, conns);
    const spect = new FakeConn();
    room.join({ id: 'x', name: 'Divák' }, spect);
    const g = spect.last('game') as GameMsg;
    expect(g.carId).toBeNull();
    expect(g.view.cars.every((c) => !c.player || c.player.hand.length === 0)).toBe(true);
    room.handle('x', spect, { t: 'voteStart', target: 0 });
    expect(spect.last('error')).toBeTruthy();
  });

  it('po závodě vrátí hostitel všechny do lobby', async () => {
    const { room, conns } = setup(2);
    startRace(room, conns);
    for (let i = 0; i < 400 && room.game?.phase !== 'gameover'; i++) await vi.advanceTimersByTimeAsync(180_000);
    room.handle('u0', conns[0], { t: 'toLobby' });
    expect(room.game).toBeNull();
    expect(conns[1].last('lobby')!.players.every((p) => !p.ready)).toBe(true);
  });

  it('stav místnosti jde uložit a obnovit (restart serveru)', () => {
    const { room, conns } = setup(2);
    startRace(room, conns);
    const snap = JSON.parse(JSON.stringify(room.snapshot()));
    const again = new Room('test', { stepMs: 10 }, snap);
    const c = new FakeConn();
    again.join({ id: 'u1', name: 'Hráč 2' }, c);
    expect((c.last('game') as GameMsg).carId).toBe(1);
    again.dispose();
  });
});

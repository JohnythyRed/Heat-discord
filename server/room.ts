// Herní místnost: jedna aktivita v jednom hlasovém kanálu. Drží lobby a stav hry,
// přijímá akce hráčů, hlídá limit tahu, hlasování a znovupřipojení. Stav hry má jen server.

import { COLORS, getTrack, MAX_CARS, MAX_PLAYERS } from '../src/engine/data';
import {
  advance,
  autoAct,
  castVote,
  createGame,
  discardCards,
  pickDraft,
  react,
  setAutopilot,
  startVote,
  submitPlan,
  waitingFor,
  type ReactAction,
} from '../src/engine/engine';
import type { CarColor, GameState, Gear } from '../src/engine/types';
import { viewFor } from '../src/engine/view';
import {
  DEFAULT_SETTINGS,
  MIN_PLAYERS,
  TURN_SECONDS,
  type ClientMsg,
  type GameMsg,
  type LobbyPlayer,
  type LobbySettings,
  type ServerMsg,
} from '../src/net/protocol';

/** Spojení s jedním klientem (jedna záložka / zařízení). */
export interface Conn {
  send(msg: ServerMsg): void;
}

export interface User {
  id: string;
  name: string;
  avatar?: string;
}

interface Slot extends User {
  color: CarColor;
  ready: boolean;
  conns: Set<Conn>;
}

/** Uložitelný stav místnosti (bez spojení a časovačů). */
export interface RoomSnapshot {
  id: string;
  settings: LobbySettings;
  players: { id: string; name: string; avatar?: string; color: CarColor; ready: boolean }[];
  hostId: string | null;
  game: GameState | null;
  carOf: Record<string, number>;
}

export interface RoomOptions {
  /** Pauza mezi tahy jednotlivých aut při vyhodnocení (kvůli animaci u klientů). */
  stepMs?: number;
  turnSeconds?: number;
  minPlayers?: number;
  /** Zavolá se po každé změně, kterou stojí za to uložit. */
  persist?: (snap: RoomSnapshot) => void;
  now?: () => number;
}

export class Room {
  readonly id: string;
  settings: LobbySettings = { ...DEFAULT_SETTINGS };
  private slots = new Map<string, Slot>();
  private spectators = new Map<Conn, User>();
  private hostId: string | null = null;
  game: GameState | null = null;
  private carOf = new Map<string, number>();
  private deadline: number | null = null;
  private decisionKey = '';
  private decisionTimer: ReturnType<typeof setTimeout> | null = null;
  private stepTimer: ReturnType<typeof setTimeout> | null = null;
  private opts: Required<Omit<RoomOptions, 'persist'>> & Pick<RoomOptions, 'persist'>;

  constructor(id: string, opts: RoomOptions = {}, snap?: RoomSnapshot) {
    this.id = id;
    this.opts = {
      stepMs: opts.stepMs ?? 700,
      turnSeconds: opts.turnSeconds ?? TURN_SECONDS,
      minPlayers: opts.minPlayers ?? MIN_PLAYERS,
      now: opts.now ?? Date.now,
      persist: opts.persist,
    };
    if (snap) this.restore(snap);
  }

  // ---------- Připojení ----------

  /** Hráč (nebo divák) se připojil. */
  join(user: User, conn: Conn) {
    let slot = this.slots.get(user.id);
    const inGame = !!this.game;
    if (!slot && (inGame || this.slots.size >= MAX_PLAYERS)) {
      // Hra už běží nebo je plno: divák.
      this.spectators.set(conn, user);
    } else {
      if (!slot) {
        slot = { ...user, color: this.freeColor(), ready: false, conns: new Set() };
        this.slots.set(user.id, slot);
      }
      slot.name = user.name;
      slot.avatar = user.avatar;
      slot.conns.add(conn);
      this.hostId ??= user.id;
      // Vrácený hráč zase řídí své auto sám.
      const carId = this.carOf.get(user.id);
      if (this.game && carId !== undefined && this.game.cars[carId]?.autopilot) {
        setAutopilot(this.game, carId, false);
      }
    }
    conn.send({ t: 'welcome', you: user.id, name: user.name });
    this.changed();
  }

  /** Spojení se zavřelo. Hráč zůstává ve hře (může se vrátit), jen je odpojený. */
  leave(conn: Conn) {
    this.spectators.delete(conn);
    for (const slot of this.slots.values()) {
      if (!slot.conns.delete(conn)) continue;
      if (!this.game && slot.conns.size === 0) {
        // V lobby odpojený hráč odchází úplně.
        this.slots.delete(slot.id);
        if (this.hostId === slot.id) this.hostId = [...this.slots.keys()][0] ?? null;
      }
    }
    this.changed();
  }

  get connectedCount(): number {
    return [...this.slots.values()].filter((s) => s.conns.size > 0).length + this.spectators.size;
  }

  // ---------- Zprávy ----------

  handle(userId: string, conn: Conn, msg: ClientMsg) {
    const err = this.apply(userId, msg);
    if (err) conn.send({ t: 'error', message: err });
    this.changed();
  }

  private apply(userId: string, msg: ClientMsg): string | undefined {
    const slot = this.slots.get(userId);
    const g = this.game;
    const carId = this.carOf.get(userId);
    switch (msg.t) {
      case 'color': {
        if (!slot || g) return 'Barvu jde měnit jen v lobby.';
        if (!COLORS.includes(msg.color)) return 'Neznámá barva.';
        if ([...this.slots.values()].some((s) => s !== slot && s.color === msg.color)) return 'Tuhle barvu už má někdo jiný.';
        slot.color = msg.color;
        return;
      }
      case 'ready':
        if (!slot || g) return;
        slot.ready = !!msg.ready;
        return;
      case 'settings':
        if (userId !== this.hostId || g) return 'Nastavení mění jen hostitel v lobby.';
        this.settings = sanitizeSettings({ ...this.settings, ...msg.settings });
        return;
      case 'start':
        if (userId !== this.hostId) return 'Závod spouští hostitel.';
        return this.startGame();
      case 'toLobby':
        if (userId !== this.hostId) return 'Do lobby vrací hostitel.';
        if (g && g.phase !== 'gameover') return 'Závod ještě běží.';
        this.endGame();
        return;
    }
    if (!g) return 'Hra neběží.';
    if (carId === undefined) return 'Jsi divák.';
    const car = g.cars[carId];
    switch (msg.t) {
      case 'draft':
        return pickDraft(g, carId, num(msg.cardId));
      case 'plan':
        if (car.autopilot) return 'Tvoje auto teď řídí bot.';
        return submitPlan(g, carId, num(msg.gear) as Gear, nums(msg.cardIds));
      case 'react':
        if (g.pending?.carId !== carId) return 'Teď nejsi na tahu.';
        return react(g, msg.action as ReactAction);
      case 'discard':
        if (g.pending?.carId !== carId) return 'Teď nejsi na tahu.';
        return discardCards(g, nums(msg.cardIds));
      case 'voteStart':
        return startVote(g, carId, num(msg.target));
      case 'vote':
        return castVote(g, carId, !!msg.yes);
    }
    return 'Neznámá zpráva.';
  }

  // ---------- Průběh hry ----------

  private startGame(): string | undefined {
    if (this.game) return 'Závod už běží.';
    const slots = [...this.slots.values()].filter((s) => s.conns.size > 0);
    if (slots.length < this.opts.minPlayers) return `Na start jsou potřeba aspoň ${this.opts.minPlayers} hráči.`;
    if (slots.some((s) => !s.ready && s.id !== this.hostId)) return 'Ještě nejsou všichni připravení.';
    const s = this.settings;
    this.game = createGame({
      trackId: s.trackId,
      length: s.length,
      bots: Math.min(s.bots, MAX_CARS - slots.length),
      botBonus: s.botBonus,
      botType: s.botType,
      weather: s.weather,
      garage: s.garage,
      playerColor: slots[0].color,
      players: slots.map((sl) => ({ id: sl.id, name: sl.name, color: sl.color })),
      seed: Math.floor(Math.random() * 2 ** 31),
    });
    this.carOf.clear();
    for (const car of this.game.cars) if (car.ownerId) this.carOf.set(car.ownerId, car.id);
    // Kdo se mezitím odpojil, toho rovnou řídí bot (po návratu převezme).
    for (const sl of this.slots.values()) {
      const id = this.carOf.get(sl.id);
      if (id !== undefined && sl.conns.size === 0) setAutopilot(this.game, id, true);
    }
    this.decisionKey = '';
    return undefined;
  }

  private endGame() {
    this.game = null;
    this.carOf.clear();
    this.clearTimers();
    for (const [id, sl] of this.slots) {
      sl.ready = false;
      if (sl.conns.size === 0) this.slots.delete(id);
    }
    if (this.hostId && !this.slots.has(this.hostId)) this.hostId = [...this.slots.keys()][0] ?? null;
  }

  /** Po každé změně: posuň vyhodnocení, přenastav limit tahu, rozešli stav, ulož. */
  private changed() {
    if (this.game) {
      this.scheduleStep();
      this.updateDecision();
    }
    this.broadcast();
    this.opts.persist?.(this.snapshot());
  }

  /** Vyhodnocení kola jde auto po autu s pauzou, aby klienti stihli animovat. */
  private scheduleStep() {
    const g = this.game;
    if (!g || this.stepTimer || g.phase !== 'resolve' || g.pending) return;
    this.stepTimer = setTimeout(() => {
      this.stepTimer = null;
      if (!this.game) return;
      const before = positions(this.game);
      advance(this.game);
      const moved = positions(this.game) !== before;
      this.updateDecision();
      this.broadcast();
      if (this.game.phase === 'resolve' && !this.game.pending) {
        this.stepTimer = setTimeout(() => {
          this.stepTimer = null;
          this.changed();
        }, moved ? this.opts.stepMs : 0);
      } else this.changed();
    }, 0);
  }

  /** Limit tahu: každé nové rozhodnutí dostane 180 s. Po vypršení rozhodne bot (jen tento tah). */
  private updateDecision() {
    const g = this.game;
    const waiting = g ? waitingFor(g) : [];
    if (!g || waiting.length === 0) {
      this.deadline = null;
      this.decisionKey = '';
      if (this.decisionTimer) clearTimeout(this.decisionTimer);
      this.decisionTimer = null;
      return;
    }
    const key = `${g.phase}|${g.round}|${g.turnIdx}|${g.pending?.type ?? ''}|${g.pending?.carId ?? ''}`;
    if (key === this.decisionKey) return;
    this.decisionKey = key;
    this.deadline = this.opts.now() + this.opts.turnSeconds * 1000;
    if (this.decisionTimer) clearTimeout(this.decisionTimer);
    this.decisionTimer = setTimeout(() => this.timeout(), this.opts.turnSeconds * 1000);
  }

  private timeout() {
    this.decisionTimer = null;
    const g = this.game;
    if (!g) return;
    for (const id of waitingFor(g)) {
      g.log.push({ round: g.round, carId: id, text: `${g.cars[id].name}: vypršel čas, tah odehrál bot.`, kind: 'warn' });
      autoAct(g, id);
    }
    this.decisionKey = '';
    this.changed();
  }

  private clearTimers() {
    if (this.decisionTimer) clearTimeout(this.decisionTimer);
    if (this.stepTimer) clearTimeout(this.stepTimer);
    this.decisionTimer = this.stepTimer = null;
    this.deadline = null;
    this.decisionKey = '';
  }

  dispose() {
    this.clearTimers();
  }

  // ---------- Rozesílání ----------

  private broadcast() {
    if (this.game) {
      const g = this.game;
      const waiting = waitingFor(g);
      const connected: Record<number, boolean> = {};
      const avatars: Record<number, string | undefined> = {};
      for (const [uid, id] of this.carOf) {
        const sl = this.slots.get(uid);
        connected[id] = !!sl && sl.conns.size > 0;
        avatars[id] = sl?.avatar;
      }
      const base = { t: 'game' as const, deadline: this.deadline, waiting, connected, avatars, hostId: this.hostId };
      for (const sl of this.slots.values()) {
        const carId = this.carOf.get(sl.id) ?? null;
        const msg: GameMsg = { ...base, view: viewFor(g, carId), carId };
        for (const c of sl.conns) c.send(msg);
      }
      if (this.spectators.size) {
        const msg: GameMsg = { ...base, view: viewFor(g, null), carId: null };
        for (const c of this.spectators.keys()) c.send(msg);
      }
      return;
    }
    const players = this.lobbyPlayers();
    const online = players.filter((p) => p.connected);
    const canStart = online.length >= this.opts.minPlayers && online.every((p) => p.ready || p.isHost);
    const msg: ServerMsg = { t: 'lobby', players, settings: this.settings, canStart, minPlayers: this.opts.minPlayers };
    for (const sl of this.slots.values()) for (const c of sl.conns) c.send(msg);
    for (const c of this.spectators.keys()) c.send(msg);
  }

  private lobbyPlayers(): LobbyPlayer[] {
    return [...this.slots.values()].map((s) => ({
      id: s.id,
      name: s.name,
      avatar: s.avatar,
      color: s.color,
      ready: s.ready,
      connected: s.conns.size > 0,
      isHost: s.id === this.hostId,
    }));
  }

  private freeColor(): CarColor {
    const used = new Set([...this.slots.values()].map((s) => s.color));
    return COLORS.find((c) => !used.has(c)) ?? COLORS[0];
  }

  // ---------- Uložení a obnova ----------

  snapshot(): RoomSnapshot {
    return {
      id: this.id,
      settings: this.settings,
      players: [...this.slots.values()].map(({ id, name, avatar, color, ready }) => ({ id, name, avatar, color, ready })),
      hostId: this.hostId,
      game: this.game,
      carOf: Object.fromEntries(this.carOf),
    };
  }

  private restore(snap: RoomSnapshot) {
    this.settings = sanitizeSettings(snap.settings);
    this.hostId = snap.hostId;
    this.game = snap.game;
    this.carOf = new Map(Object.entries(snap.carOf));
    for (const p of snap.players) this.slots.set(p.id, { ...p, conns: new Set() });
    // Po restartu serveru jsou všichni odpojení; bot jejich auta neřídí, dokud o tom nerozhodne hlasování.
    if (!this.game) for (const [id] of this.slots) this.slots.delete(id);
  }
}

function positions(g: GameState): string {
  return g.cars.map((c) => `${c.pos}:${c.spot}`).join();
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : -1;
}

function nums(v: unknown): number[] {
  return Array.isArray(v) ? v.slice(0, 12).map(num) : [];
}

export function sanitizeSettings(s: Partial<LobbySettings>): LobbySettings {
  const d = DEFAULT_SETTINGS;
  const length = s.length === 'long' ? 'long' : 'short';
  const track = getTrack(String(s.trackId ?? d.trackId), length);
  return {
    mode: s.mode === 'champ' ? 'champ' : 'race',
    trackId: track.id,
    length,
    bots: Math.max(0, Math.min(MAX_CARS - 2, Math.round(Number(s.bots ?? d.bots)) || 0)),
    botType: s.botType === 'legends' || s.botType === 'pilots' ? s.botType : 'mix',
    botBonus: Math.max(-1, Math.min(2, Math.round(Number(s.botBonus ?? 0)) || 0)),
    weather: s.weather === undefined ? d.weather : !!s.weather,
    garage: s.garage === undefined ? d.garage : !!s.garage,
  };
}

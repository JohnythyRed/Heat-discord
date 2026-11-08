// Zprávy mezi klientem (hra v Discordu) a serverem. Sdílí je obě strany.

import type { BotType, CarColor, GameState, Gear, RaceLength } from '../engine/types';
import type { ReactAction } from '../engine/engine';

/** Limit na jedno rozhodnutí hráče. */
export const TURN_SECONDS = 180;
export const MIN_PLAYERS = 2;

export interface LobbySettings {
  mode: 'race' | 'champ';
  trackId: string;
  length: RaceLength;
  bots: number;
  botType: BotType;
  botBonus: number;
  weather: boolean;
  garage: boolean;
}

export interface LobbyPlayer {
  id: string;
  name: string;
  avatar?: string;
  color: CarColor;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
}

export type ClientMsg =
  | { t: 'hello'; room: string; token?: string; dev?: { id: string; name: string } }
  | { t: 'color'; color: CarColor }
  | { t: 'ready'; ready: boolean }
  | { t: 'settings'; settings: Partial<LobbySettings> }
  | { t: 'start' }
  | { t: 'draft'; cardId: number }
  | { t: 'plan'; gear: Gear; cardIds: number[] }
  | { t: 'react'; action: ReactAction }
  | { t: 'discard'; cardIds: number[] }
  | { t: 'voteStart'; target: number }
  | { t: 'vote'; yes: boolean }
  | { t: 'toLobby' };

export interface GameMsg {
  t: 'game';
  /** Stav hry, jak ho smí vidět tento hráč. */
  view: GameState;
  /** Auto tohoto hráče (null = divák). */
  carId: number | null;
  /** Kdy vyprší limit aktuálního rozhodnutí (ms od epochy), null = na nikoho se nečeká. */
  deadline: number | null;
  /** Na která auta se čeká. */
  waiting: number[];
  /** Které lidské auto má připojeného hráče. */
  connected: Record<number, boolean>;
  /** Discord avatary podle id auta. */
  avatars: Record<number, string | undefined>;
  /** Hostitel místnosti (ID hráče). */
  hostId: string | null;
}

export type ServerMsg =
  | { t: 'welcome'; you: string; name: string }
  | { t: 'lobby'; players: LobbyPlayer[]; settings: LobbySettings; canStart: boolean; minPlayers: number }
  | GameMsg
  | { t: 'error'; message: string };

export const DEFAULT_SETTINGS: LobbySettings = {
  mode: 'race',
  trackId: 'desert',
  length: 'short',
  bots: 2,
  botType: 'mix',
  botBonus: 0,
  weather: true,
  garage: true,
};

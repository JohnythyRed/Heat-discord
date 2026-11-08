// Spojení hry se serverem: WebSocket s automatickým znovupřipojením.

import type { ClientMsg, GameMsg, ServerMsg } from './protocol';

export interface NetAuth {
  token?: string;
  dev?: { id: string; name: string };
}

export interface NetHandlers {
  onMessage(msg: ServerMsg): void;
  onStatus(status: 'connecting' | 'online' | 'offline'): void;
}

/** Discord pouští požadavky aktivity přes proxy s předponou /.proxy. */
export function apiBase(): string {
  return location.hostname.endsWith('discordsays.com') ? '/.proxy' : '';
}

export class Net {
  you = '';
  game: GameMsg | null = null;
  private ws: WebSocket | null = null;
  private retry = 0;
  private closed = false;

  constructor(
    readonly room: string,
    private auth: NetAuth,
    private handlers: NetHandlers,
  ) {}

  connect() {
    this.handlers.onStatus('connecting');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = (this.ws = new WebSocket(`${proto}://${location.host}${apiBase()}/ws`));
    ws.onopen = () => {
      this.retry = 0;
      this.send({ t: 'hello', room: this.room, ...this.auth });
      this.handlers.onStatus('online');
    };
    ws.onmessage = (ev) => {
      let msg: ServerMsg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.t === 'welcome') this.you = msg.you;
      if (msg.t === 'game') this.game = msg;
      if (msg.t === 'lobby') this.game = null;
      this.handlers.onMessage(msg);
    };
    ws.onclose = () => {
      this.ws = null;
      if (this.closed) return;
      this.handlers.onStatus('offline');
      // Výpadek spojení: zkusíme to znovu (1 s, 2 s, … max. 10 s).
      const delay = Math.min(10_000, 1000 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }

  send(msg: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }
}

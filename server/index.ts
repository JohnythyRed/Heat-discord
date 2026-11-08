// HTTP + WebSocket server hry Heat pro Discord. Servíruje sestavenou hru (dist/),
// /api/token pro přihlášení přes Discord a /ws pro herní místnosti.

import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMsg, ServerMsg } from '../src/net/protocol';
import { authConfigFromEnv, devUser, exchangeCode, verifyToken } from './auth';
import { Room, type Conn, type RoomSnapshot, type User } from './room';

const PORT = Number(process.env.PORT ?? 8787);
const STATIC_DIR = resolve(process.env.STATIC_DIR ?? 'dist');
const DATA_DIR = resolve(process.env.DATA_DIR ?? 'data');
const auth = authConfigFromEnv();
const allowSolo = process.env.ALLOW_SOLO === '1';

mkdirSync(join(DATA_DIR, 'rooms'), { recursive: true });

const rooms = new Map<string, Room>();
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();

function roomFile(id: string) {
  return join(DATA_DIR, 'rooms', `${id}.json`);
}

function persist(snap: RoomSnapshot) {
  // Ukládání s malým zpožděním, ať se při rychlém vyhodnocení nezapisuje pořád.
  clearTimeout(saveTimers.get(snap.id));
  saveTimers.set(
    snap.id,
    setTimeout(() => {
      try {
        if (snap.game) writeFileSync(roomFile(snap.id), JSON.stringify(snap));
      } catch (e) {
        console.error('Uložení místnosti selhalo', e);
      }
    }, 500),
  );
}

function getRoom(id: string): Room {
  let room = rooms.get(id);
  if (!room) {
    let snap: RoomSnapshot | undefined;
    try {
      if (existsSync(roomFile(id))) snap = JSON.parse(readFileSync(roomFile(id), 'utf8'));
    } catch {
      snap = undefined;
    }
    room = new Room(id, { persist, minPlayers: allowSolo ? 1 : undefined }, snap);
    rooms.set(id, room);
  }
  return room;
}

// Prázdné místnosti po čase uvolníme z paměti (rozehraná hra zůstává uložená na disku).
setInterval(() => {
  for (const [id, room] of rooms) {
    if (room.connectedCount === 0) {
      room.dispose();
      rooms.delete(id);
    }
  }
}, 10 * 60 * 1000).unref();

// ---------- HTTP ----------

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

async function readBody(req: IncomingMessage, limit = 4096): Promise<string> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new Error('Příliš velký požadavek.');
  }
  return body;
}

/** Discord posílá požadavky přes proxy s předponou /.proxy – tu odřízneme. */
function cleanPath(url: string): string {
  const path = decodeURIComponent(new URL(url, 'http://x').pathname);
  return path.startsWith('/.proxy/') ? path.slice('/.proxy'.length) : path;
}

const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  const path = cleanPath(req.url ?? '/');
  try {
    if (path === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
      return;
    }
    if (path === '/api/token' && req.method === 'POST') {
      const { code } = JSON.parse(await readBody(req)) as { code?: string };
      const access_token = await exchangeCode(auth, String(code ?? ''));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ access_token }));
      return;
    }
    // Statické soubory hry
    let file = normalize(join(STATIC_DIR, path));
    if (!file.startsWith(STATIC_DIR)) {
      res.writeHead(403).end();
      return;
    }
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(STATIC_DIR, 'index.html');
    if (!existsSync(file)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Hra není sestavená (npm run build).');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: (e as Error).message }));
  }
});

// ---------- WebSocket ----------

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

server.on('upgrade', (req, socket, head) => {
  if (cleanPath(req.url ?? '') !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => onSocket(ws));
});

function onSocket(ws: WebSocket) {
  const conn: Conn = {
    send(msg: ServerMsg) {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    },
  };
  let user: User | null = null;
  let room: Room | null = null;
  let busy = false;

  ws.on('message', async (raw) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!room || !user) {
      if (msg.t !== 'hello' || busy) return;
      busy = true;
      try {
        if (!/^[\w-]{1,64}$/.test(String(msg.room))) throw new Error('Neplatná místnost.');
        if (msg.token) user = await verifyToken(auth, msg.token);
        else if (auth.devAuth && msg.dev) user = devUser(msg.dev);
        else throw new Error('Chybí přihlášení přes Discord.');
        room = getRoom(msg.room);
        room.join(user, conn);
      } catch (e) {
        conn.send({ t: 'error', message: (e as Error).message });
        ws.close();
      } finally {
        busy = false;
      }
      return;
    }
    room.handle(user.id, conn, msg);
  });

  ws.on('close', () => room?.leave(conn));
}

server.listen(PORT, () => {
  console.log(`Heat server běží na portu ${PORT} (statické soubory: ${STATIC_DIR}, data: ${DATA_DIR})`);
  if (auth.devAuth) console.warn('POZOR: DEV_AUTH=1 – přihlášení bez Discordu, jen pro testování!');
  if (!auth.allowedGuildId && !auth.devAuth) console.warn('POZOR: není nastavené ALLOWED_GUILD_ID – hrát by mohl kdokoli s aplikací.');
});

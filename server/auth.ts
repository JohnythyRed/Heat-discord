// Přihlášení přes Discord: výměna autorizačního kódu za token a ověření hráče.
// Hra je jen pro náš server: hráč musí být členem serveru ALLOWED_GUILD_ID.

import type { User } from './room';

const API = 'https://discord.com/api/v10';

export interface AuthConfig {
  clientId?: string;
  clientSecret?: string;
  /** ID Discord serveru, na kterém se smí hrát. */
  allowedGuildId?: string;
  /** Vývojový režim bez Discordu: hráč se představí jménem (jen pro lokální testování!). */
  devAuth: boolean;
}

export function authConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  return {
    clientId: env.DISCORD_CLIENT_ID,
    clientSecret: env.DISCORD_CLIENT_SECRET,
    allowedGuildId: env.ALLOWED_GUILD_ID,
    devAuth: env.DEV_AUTH === '1',
  };
}

/** Vymění kód z `discordSdk.commands.authorize` za access token. */
export async function exchangeCode(cfg: AuthConfig, code: string): Promise<string> {
  if (!cfg.clientId || !cfg.clientSecret) throw new Error('Server nemá nastavené DISCORD_CLIENT_ID a DISCORD_CLIENT_SECRET.');
  const res = await fetch(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      grant_type: 'authorization_code',
      code,
    }),
  });
  if (!res.ok) throw new Error(`Discord odmítl kód (${res.status}).`);
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error('Discord nevrátil token.');
  return data.access_token;
}

/** Ověří token u Discordu a zkontroluje, že je hráč členem povoleného serveru. */
export async function verifyToken(cfg: AuthConfig, token: string): Promise<User> {
  const headers = { Authorization: `Bearer ${token}` };
  const me = await fetch(`${API}/users/@me`, { headers });
  if (!me.ok) throw new Error('Neplatné přihlášení.');
  const u = (await me.json()) as { id: string; username: string; global_name?: string | null; avatar?: string | null };
  if (cfg.allowedGuildId) {
    const gr = await fetch(`${API}/users/@me/guilds`, { headers });
    if (!gr.ok) throw new Error('Nepodařilo se ověřit členství na serveru.');
    const guilds = (await gr.json()) as { id: string }[];
    if (!guilds.some((g) => g.id === cfg.allowedGuildId)) throw new Error('Tahle hra je jen pro členy našeho serveru.');
  }
  return {
    id: u.id,
    name: (u.global_name || u.username).slice(0, 32),
    avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : undefined,
  };
}

/** Vývojové přihlášení: libovolné jméno, ID odvozené z klienta. */
export function devUser(dev: { id?: unknown; name?: unknown }): User {
  const id = String(dev.id ?? '').replace(/[^\w-]/g, '').slice(0, 40) || `dev-${Math.random().toString(36).slice(2, 8)}`;
  const name = String(dev.name ?? '').trim().slice(0, 32) || 'Hráč';
  return { id: `dev:${id}`, name };
}

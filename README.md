# Heat pro Discord

Verze hry Heat pro hraní více lidí (2–9 hráčů + boti, max. 12 aut) jako Discord Activity
na našem serveru. Vychází z jednohráčové verze v repozitáři `Heat-game`, která zůstává beze změny.

> Pouze pro soukromé použití na našem Discord serveru. Pravidla a název Heat patří Days of Wonder.

## Jak to funguje

- **Server** (`server/`) drží stav každé hry, míchá karty a vyhodnocuje tahy. Každý hráč dostane
  jen svůj pohled (cizí karty a plány jsou skryté).
- **Hra** (`src/`) je webová stránka, která běží v okně aktivity v Discordu a se serverem mluví přes WebSocket.
- **Engine** (`src/engine/`) jsou herní pravidla, sdílená klientem i serverem. Boti jsou pevná
  pravidla v kódu (žádná AI).

### Pravidla hry více hráčů

- Na každé rozhodnutí je **180 sekund**. Když vyprší, tah za hráče odehraje bot (jen ten jeden tah).
- **Hlasování o náhradě**: každý hráč může jednou za hru navrhnout nahrazení jiného hráče botem
  (třeba když mu spadl internet). Hlasují jen lidé a musí souhlasit všichni ostatní. Bot pak auto
  převezme hned. Když se hráč vrátí, auto zase řídí sám.
- Kdo se připojí během závodu, je divák.

## Vývoj

```bash
npm install
npm test             # testy enginu i serveru
npm run build        # sestaví hru (dist/) i server (dist-server/)
npm run dev:server   # lokální server bez Discordu (DEV_AUTH=1) na http://localhost:8787
```

Online hru bez Discordu vyzkoušíš ve více záložkách: `http://localhost:8787/?room=test&name=Alice`
a `…&name=Bob`. Bez `?room=` se spustí jednohráčová verze.

## Nastavení serveru (proměnné prostředí)

| Proměnná | Význam |
|---|---|
| `PORT` | Port serveru (výchozí 8787). |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Údaje aplikace z Discord Developer Portalu (tajné!). |
| `ALLOWED_GUILD_ID` | ID našeho Discord serveru – jen jeho členové smí hrát. |
| `DATA_DIR` | Kam se ukládají rozehrané hry (výchozí `data/`). |
| `DEV_AUTH=1` | Jen pro testování: přihlášení bez Discordu. Nikdy ne na veřejném serveru. |
| `ALLOW_SOLO=1` | Jen pro testování: závod jde spustit i s jedním hráčem. |

## Nasazení

Server běží jako jeden Docker kontejner (`Dockerfile`), stačí ~200 MB RAM. Discord se na něj musí
dostat přes veřejnou HTTPS adresu (zdarma např. Tailscale Funnel nebo Cloudflare Tunnel).
Podrobný postup přibude s napojením na Discord.

## Stav

- [x] Engine pro více hráčů, limit tahu, hlasování, skryté karty
- [x] Server: lobby, místnosti, znovupřipojení, ukládání rozehraných her
- [x] Hra v prohlížeči napojená na server (lobby, jména a avatary, odpočet, hlasování)
- [ ] Rozložení na šířku pro Discord na počítači
- [ ] Šampionát pro více hráčů
- [ ] Napojení na Discord (Embedded App SDK) a nasazení

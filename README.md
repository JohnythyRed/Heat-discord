# Heat – digitální verze pro mobil

Neoficiální fanouškovská digitalizace deskové hry **Heat: Pedal to the Metal** pro hru
jednoho hráče proti botům (Legendy). Běží v prohlížeči, ovládání je stavěné na telefon.

> Pouze pro osobní použití. Názvy, pravidla a herní data patří Days of Wonder.
> Tratě a karty Legend jsou zatím vymyšlené – skutečná data je potřeba opsat z krabice.

## Spuštění

```bash
npm install
npm run dev      # vývojový server (--host, takže jde otevřít i z telefonu ve stejné síti)
npm test         # unit testy enginu
npm run build    # produkční build do dist/
```

Na GitHub Pages se nasazuje workflow `.github/workflows/pages.yml` při pushi do `main`
(v nastavení repozitáře: Settings → Pages → Source: GitHub Actions).

## Struktura

- `src/engine/` – čistý herní engine bez UI (stav = JSON, seedovaný RNG)
  - `types.ts` – datový model
  - `data.ts` – tratě, karty Legend, obtížnosti (sem patří data z krabice)
  - `engine.ts` – 9 kroků kola, zatáčky, spin out, slipstream, adrenalin, Legendy
  - `engine.test.ts` – testy edge cases
- `src/ui/` – vykreslení trati (SVG), styly
- `src/main.ts` – obrazovky, ovládání, ukládání rozehrané hry do localStorage

## Stav

Hotovo (MVP): základní pravidla se Starting Upgrades, 1 hráč vs 1–5 Legend (core boti),
2 cvičné tratě, náhled rychlosti a ceny zatáček, automatické ukládání.

Další kroky: skutečné tratě a karty Legend, Garáž (upgrady), Počasí, Šampionát,
rozšíření Tunelové vidění a Kamenité cesty, chytřejší boti.

## Formát trati

```ts
{
  id: 'usa', name: 'USA', length: 56, laps: 2, heat: 6, stress: 3,
  shape: [{ straight: 10 }, { turn: 90, spaces: 4 }, ...], // jen pro vykreslení
  corners: [{ space: 11, limit: 5, legendDist: 4 }, ...],   // Corner Line je ZA polem `space`
}
```

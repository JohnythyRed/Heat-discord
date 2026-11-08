// Vzhled a popisy karet.

import { ABILITY_INFO } from '../engine/data';
import { cardName } from '../engine/engine';
import type { Card } from '../engine/types';
import { icon } from './icons';

const ABBR: Record<string, string> = {
  draft: 'Dojezd',
  slipBoost: 'Předj.',
  doubleSlip: '2× předj.',
  coolHand: 'Chlaz.',
  coolDiscard: 'Chl. odh.',
  reduceStress: 'Stres −',
  scrap: 'Koš',
  limitUp: 'Brzdy',
  accelerate: 'Zrychl.',
  salvage: 'Recykl.',
};

function speedBadge(c: Card): string {
  if (c.plus) return `<b class="pl">${'+'.repeat(c.plus)}</b>`;
  return `<b>${c.value ?? 0}</b>`;
}

export function cardFace(c: Card): string {
  switch (c.kind) {
    case 'heat':
      return `${icon('heat', 'ic big')}<i class="lbl">Heat</i>`;
    case 'stress':
      return `<span class="corner-v">+</span>${icon('stress', 'ic big')}<i class="lbl">Stress</i>`;
    case 'upgrade':
      return `<span class="corner-v">${c.value}</span><b>${c.value}</b><i class="lbl">Start</i>`;
    case 'basic':
      return `<span class="corner-v">${c.value}</span><b>${c.value}</b><i class="lbl">Rychlost</i>`;
    case 'special': {
      const cost = c.cost ? `<span class="cost">${icon(c.cost.heat ? 'heat' : 'scrap')}${c.cost.heat ?? c.cost.scrap}</span>` : '';
      const star = c.oneTime ? `<span class="star">${icon('sponsor')}</span>` : '';
      return `${star}${cost}${speedBadge(c)}<span class="abil">${(c.abilities ?? [])
        .map((a) => `<span class="ab">${icon(a.type)}${a.type === 'doubleSlip' || a.type === 'accelerate' ? '' : `<em>${a.x}</em>`}</span>`)
        .join('')}</span>`;
    }
  }
}

export function cardHtml(c: Card, cls = '', attrs = ''): string {
  // Statická karta (uvnitř jiného tlačítka) nesmí být <button> – vnořená tlačítka prohlížeč rozbije.
  const tag = cls.includes('static') ? 'div' : 'button';
  return `<${tag} class="card ${c.kind}${c.oneTime ? ' sponsor' : ''} ${cls}" data-card="${c.id}" ${attrs}>${cardFace(c)}</${tag}>`;
}

/** Krátký textový popis řádků schopností (pro draft a detail). */
export function abilityRows(c: Card): string {
  return (c.abilities ?? [])
    .map(
      (a) => `<div class="abrow">${icon(a.type)}<div><b>${ABILITY_INFO[a.type].name}${a.type === 'doubleSlip' ? '' : ` ${a.x}`}</b>
        <span>${ABILITY_INFO[a.type].desc(a.x)}</span></div></div>`,
    )
    .join('');
}

export function cardShort(c: Card): string {
  return (c.abilities ?? []).map((a) => `${ABBR[a.type]}${a.type === 'doubleSlip' ? '' : ' ' + a.x}`).join(' · ');
}

/** Detail karty po dlouhém podržení. */
export function cardDetail(c: Card): string {
  let speed = '';
  let body = '';
  switch (c.kind) {
    case 'basic':
      speed = `Rychlost ${c.value}`;
      body = 'Základní karta. Posune tě o tolik polí, kolik je na ní číslo. Můžeš ji na konci tahu odhodit.';
      break;
    case 'upgrade':
      speed = `Rychlost ${c.value}`;
      body =
        'Startovní upgrade. Hraje se jako základní karta, ale když se otočí kvůli „+“ (Stress, Boost), jde rovnou do odhazu.';
      break;
    case 'stress':
      speed = 'Rychlost +';
      body =
        'Stress: po odhalení se z balíčku otáčí karty, dokud nepadne základní karta 1–4, a ta se přičte. Odhodit ho nejde, z ruky se ho zbavíš jen zahráním (nebo kartou Zbavení stresu).';
      break;
    case 'heat':
      speed = 'Nehratelná';
      body =
        'Heat ucpává ruku: nedá se zahrát ani odhodit. Zpět do motoru ji vrátí chlazení (1. převod 3, 2. převod 1, karty s Chlazením, Adrenalin).';
      break;
    case 'special':
      speed = c.plus ? `Rychlost ${'+'.repeat(c.plus)} (${c.plus === 1 ? 'jedna náhodná karta' : 'dvě náhodné karty'} 1–4)` : `Rychlost ${c.value}`;
      body =
        (c.oneTime ? '<p>Sponzorská karta: po zahrání (nebo odhození) odchází ze hry.</p>' : '') +
        (c.cost
          ? `<div class="abrow cost">${icon(c.cost.heat ? 'heat' : 'scrap')}<div><b>Povinná cena</b><span>${c.cost.heat ? `Při odhalení zaplatíš ${c.cost.heat} Heat. Když nemáš, karta jde do odhazu a místo ní se otočí náhodná karta (+).` : `Při odhalení odhodíš ${c.cost.scrap} ${c.cost.scrap === 1 ? 'kartu' : 'karty'} z vrchu balíčku.`}</span></div></div>`
          : '') +
        abilityRows(c);
      break;
  }
  return `<div class="detail">
    <div class="detail-card">${cardHtml(c, 'static big')}</div>
    <div class="detail-text"><h3>${cardName(c)}</h3><p class="spd">${speed}</p>${c.kind === 'special' ? body : `<p>${body}</p>`}</div>
  </div>`;
}

/** Velká karta pro výběr v Garáži: všechno, co karta umí, je vidět přímo na ní. */
export function bigCardHtml(c: Card): string {
  const speed = c.plus
    ? `<span class="bc-speed plus">${'+'.repeat(c.plus)}</span>`
    : `<span class="bc-speed">${c.value ?? 0}</span>`;
  const cost = c.cost
    ? `<span class="bc-cost">${icon(c.cost.heat ? 'heat' : 'scrap')}${c.cost.heat ? `${c.cost.heat} Heat` : `Koš ${c.cost.scrap}`}</span>`
    : '';
  const rows = (c.abilities ?? [])
    .map(
      (a) =>
        `<li>${icon(a.type)}<span>${ABILITY_INFO[a.type].name}<small>${ABILITY_INFO[a.type].desc(a.x)}</small></span>${a.type === 'doubleSlip' || a.type === 'accelerate' ? '' : `<b>${a.x}</b>`}</li>`,
    )
    .join('');
  const costRow = c.cost
    ? `<li class="costli">${icon(c.cost.heat ? 'heat' : 'scrap')}<span>Povinná cena<small>${c.cost.heat ? `Při odhalení zaplatíš ${c.cost.heat} Heat. Když nemáš, karta se nahradí náhodnou (+).` : `Při odhalení odhodíš ${c.cost.scrap} ${c.cost.scrap === 1 ? 'kartu' : 'karty'} z balíčku.`}</small></span></li>`
    : '';
  const plusRow = c.plus
    ? `<li class="plusli">${icon('plus')}<span>Náhodná rychlost<small>Za každé + se z balíčku otočí karta 1–4.</small></span></li>`
    : '';
  const oneRow = c.oneTime ? `<li class="plusli">${icon('sponsor')}<span>Jednorázová<small>Po zahrání nebo odhození odchází ze hry.</small></span></li>` : '';
  return `<div class="bigcard${c.oneTime ? ' sponsor' : ''}">
    <div class="bc-top">${speed}<span class="bc-kind">${c.oneTime ? 'Sponzor' : 'Speciální'}<small>${c.plus ? 'náhodná rychlost' : 'rychlost'}</small></span>${cost}</div>
    <ul class="bc-abil">${rows}${costRow}${plusRow}${oneRow}</ul>
    <div class="bc-name">${cardName(c)}</div>
  </div>`;
}

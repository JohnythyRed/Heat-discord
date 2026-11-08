// SVG mapa trati: krajina, úseky, čísla polí, auta s animací, kamera (sledování / volný pohyb,
// tažení jedním prstem, pinch zoom dvěma prsty, kolečko myši) a ťuknutí na pole/úsek/zatáčku.

import { SECTOR_INFO, WEATHER_INFO } from '../engine/data';
import { distToCorner, effectiveLimit } from '../engine/engine';
import type { CarColor, GameState } from '../engine/types';
import { bandPath, buildGeometry, nearestSpace, offsetPath, pointAt, spotPoint, type TrackGeometry } from './geometry';

const NS = 'http://www.w3.org/2000/svg';

export const CAR_FILL: Record<CarColor, string> = {
  red: '#e8352b',
  blue: '#1f7fe0',
  green: '#2fa84f',
  yellow: '#f5c518',
  black: '#2a2f36',
  white: '#eef1f4',
  orange: '#ff8a1f',
  purple: '#8e5bd8',
  cyan: '#22c3d6',
  pink: '#f06aa8',
  lime: '#9ad62a',
  brown: '#8a5a3c',
};

const CAR_TRIM: Record<CarColor, string> = {
  red: '#ffffff',
  blue: '#ffd54f',
  green: '#e8f5e9',
  yellow: '#1b1b1b',
  black: '#ff6d00',
  white: '#d32f2f',
  orange: '#1b1b1b',
  purple: '#ffd54f',
  cyan: '#0d3b44',
  pink: '#ffffff',
  lime: '#1b1b1b',
  brown: '#ffcc80',
};

interface CarSprite {
  el: SVGGElement;
  s: number;
  lane: number;
  from: { s: number; lane: number };
  to: { s: number; lane: number };
  t0: number;
  dur: number;
}

export interface TrackViewEvents {
  onTapSpace?: (space: number) => void;
  onTapSector?: (idx: number) => void;
  onTapCorner?: (idx: number) => void;
  onCameraMode?: (mode: 'follow' | 'free') => void;
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, parent?: Element) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

/** Deterministický pseudo-náhodný generátor pro dekorace (stromy). */
function prng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function carSvg(color: CarColor, human = false): string {
  const c = CAR_FILL[color];
  const trim = CAR_TRIM[color];
  return `
    <ellipse cx="0.04" cy="0.06" rx="0.44" ry="0.23" fill="rgba(0,0,0,.35)"/>
    <rect x="-0.42" y="-0.21" width="0.1" height="0.42" rx="0.03" fill="#15181c"/>
    <rect x="-0.33" y="-0.24" width="0.15" height="0.1" rx="0.03" fill="#0d0f12"/>
    <rect x="-0.33" y="0.14" width="0.15" height="0.1" rx="0.03" fill="#0d0f12"/>
    <rect x="0.13" y="-0.22" width="0.13" height="0.08" rx="0.03" fill="#0d0f12"/>
    <rect x="0.13" y="0.14" width="0.13" height="0.08" rx="0.03" fill="#0d0f12"/>
    <path d="M-0.36,-0.1 L-0.12,-0.16 L0.08,-0.13 L0.36,-0.045 L0.4,0 L0.36,0.045 L0.08,0.13 L-0.12,0.16 L-0.36,0.1 Z" fill="${c}" stroke="${human ? '#fff' : 'rgba(0,0,0,.6)'}" stroke-width="${human ? 0.04 : 0.025}"/>
    <path d="M-0.3,0 L0.34,0" stroke="${trim}" stroke-width="0.05" opacity=".85"/>
    <rect x="0.33" y="-0.2" width="0.07" height="0.4" rx="0.02" fill="${c}" stroke="rgba(0,0,0,.5)" stroke-width="0.02"/>
    <ellipse cx="-0.03" cy="0" rx="0.09" ry="0.065" fill="#0d0f12"/>
    <circle cx="-0.04" cy="0" r="0.04" fill="${trim}"/>`;
}

export class TrackView {
  private geo!: TrackGeometry;
  private carLayer!: SVGGElement;
  private planLayer!: SVGGElement;
  private pinLayer!: SVGGElement;
  private fxLayer!: SVGGElement;
  private sprites = new Map<number, CarSprite>();
  private key = '';
  private raf = 0;
  private focusId = 0;

  /** Kamera: střed ve světových souřadnicích a zoom (jednotek na CSS pixel). */
  private cam = { x: 0, y: 0, z: 0.05 };
  private camGoal: { x: number; y: number; z: number } | null = null;
  private followZ = 0;
  mode: 'follow' | 'free' = 'follow';
  animSpeed = 1;

  private pointers = new Map<number, { x: number; y: number }>();
  private gesture: { moved: boolean; startX: number; startY: number; target: Element | null; pinch?: { d: number; z: number; wx: number; wy: number } } | null =
    null;

  constructor(
    private svg: SVGSVGElement,
    private events: TrackViewEvents = {},
  ) {
    new ResizeObserver(() => this.kick()).observe(svg);
    svg.addEventListener('pointerdown', this.onDown);
    svg.addEventListener('pointermove', this.onMove);
    svg.addEventListener('pointerup', this.onUp);
    svg.addEventListener('pointercancel', this.onUp);
    svg.addEventListener('wheel', this.onWheel, { passive: false });
  }

  // ---------- Statická scéna ----------

  setTrack(state: GameState) {
    // Klíč hry bez seedu (klient ho v online hře nedostane): trať, úseky a auta.
    const key = `${state.track.id}:${state.sectors.join()}:${state.cars.map((c) => c.color).join()}`;
    if (this.key === key && this.geo) return;
    this.key = key;
    this.sprites.clear();
    this.svg.innerHTML = '';
    const track = state.track;
    const L = track.length;
    const g = (this.geo = buildGeometry(track));
    const b = g.bounds;

    const defs = el('defs', {}, this.svg);
    defs.innerHTML = `
      <pattern id="grass" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
        <rect width="3" height="3" fill="#2f5d34"/><rect width="1.5" height="3" fill="#356a3a"/>
      </pattern>
      <pattern id="gravelpat" width="0.5" height="0.5" patternUnits="userSpaceOnUse">
        <rect width="0.5" height="0.5" fill="#cdb27c"/><circle cx="0.12" cy="0.15" r="0.05" fill="#a88b57"/><circle cx="0.36" cy="0.38" r="0.04" fill="#e0c995"/>
      </pattern>
      <radialGradient id="tree" cx="40%" cy="35%"><stop offset="0" stop-color="#4f8f45"/><stop offset="1" stop-color="#1d3d1f"/></radialGradient>`;

    const root = el("g", {}, this.svg);
    el('rect', { x: b.minX - 40, y: b.minY - 40, width: b.maxX - b.minX + 80, height: b.maxY - b.minY + 80, fill: 'url(#grass)' }, root);

    // Stromy mimo trať
    const rnd = prng(track.id.length * 977 + L);
    const trees = el('g', {}, root);
    for (let i = 0, placed = 0; i < 900 && placed < 90; i++) {
      const x = b.minX - 6 + rnd() * (b.maxX - b.minX + 12);
      const y = b.minY - 6 + rnd() * (b.maxY - b.minY + 12);
      if (g.dense.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < 5.2)) continue;
      const r = 0.45 + rnd() * 0.5;
      el('circle', { cx: x + 0.12, cy: y + 0.15, r, fill: 'rgba(0,0,0,.25)' }, trees);
      el('circle', { cx: x, cy: y, r, fill: 'url(#tree)' }, trees);
      placed++;
    }

    // Úseky trati podle zatáček (úsek i končí zatáčkou i)
    const turns: { start: number; spaces: number; corner: boolean }[] = [];
    {
      let sp = 0;
      for (const seg of track.shape) {
        if ('straight' in seg) sp += seg.straight;
        else {
          turns.push({ start: sp, spaces: seg.spaces, corner: seg.corner !== false });
          sp += seg.spaces;
        }
      }
    }

    // Únikové zóny (štěrk) vně zatáček
    for (const t of turns) {
      if (!t.corner) continue;
      const turnSign = Math.sign(this.turnAngle(track, t.start));
      const out = turnSign >= 0 ? [-0.75, -1.9] : [0.75, 1.9];
      el('path', { d: bandPath(g, t.start - 0.5, t.start + t.spaces + 0.8, out[0], out[1]), fill: 'url(#gravelpat)', opacity: 0.9 }, root);
    }

    const full = offsetPath(g, 0, L, 0, true);
    el('path', { d: full, fill: 'none', stroke: '#5b8a4c', 'stroke-width': 1.75, 'stroke-linejoin': 'round' }, root);
    el('path', { d: full, fill: 'none', stroke: '#f2f2f2', 'stroke-width': 1.3, 'stroke-linejoin': 'round' }, root);
    el('path', { d: full, fill: 'none', stroke: '#3d4249', 'stroke-width': 1.18, 'stroke-linejoin': 'round' }, root);
    // Race Line (vnitřní pruh) je o něco světlejší
    el('path', { d: bandPath(g, 0, L, 0.02, 0.56), fill: 'rgba(255,255,255,.055)' }, root);

    // Zabarvení úseků podle speciality
    const corners = track.corners;
    corners.forEach((c, i) => {
      const prev = corners[(i - 1 + corners.length) % corners.length].space;
      let s0 = prev + 1;
      const s1 = c.space + 1;
      if (s0 > s1) s0 -= L;
      const type = state.sectors[i];
      const info = SECTOR_INFO[type];
      if (type === 'tunnel') {
        el('path', { d: bandPath(g, s0, s1, -0.72, 0.72), fill: 'rgba(20,10,30,.55)' }, root);
        for (const s of [s0, s1]) {
          const { p, n } = pointAt(g, s);
          el('line', { x1: p.x + n.x * 0.85, y1: p.y + n.y * 0.85, x2: p.x - n.x * 0.85, y2: p.y - n.y * 0.85, stroke: '#8d6e63', 'stroke-width': 0.28, 'stroke-linecap': 'round' }, root);
        }
      } else if (type === 'gravel') {
        el('path', { d: bandPath(g, s0, s1, -0.66, -1.05), fill: 'url(#gravelpat)' }, root);
        el('path', { d: bandPath(g, s0, s1, 0.66, 1.05), fill: 'url(#gravelpat)' }, root);
      } else {
        el('path', { d: bandPath(g, s0, s1, -0.58, 0.58), fill: info.color, opacity: type === 'fog' ? 0.22 : 0.13 }, root);
      }
      // Barevný pásek na vnitřní hraně
      el('path', { d: offsetPath(g, s0 + 0.1, s1 - 0.1, 0.72), fill: 'none', stroke: info.color, 'stroke-width': 0.13, 'stroke-linecap': 'round', opacity: 0.95 }, root);
    });

    // Obrubníky v zatáčkách
    for (const t of turns) {
      for (const off of [0.64, -0.64]) {
        const d = offsetPath(g, t.start, t.start + t.spaces, off);
        el('path', { d, fill: 'none', stroke: '#fff', 'stroke-width': 0.16 }, root);
        el('path', { d, fill: 'none', stroke: '#d32f2f', 'stroke-width': 0.16, 'stroke-dasharray': '0.25 0.25' }, root);
      }
    }

    // Dělicí čára pruhů, hranice polí, čísla polí
    el('path', { d: full, fill: 'none', stroke: 'rgba(255,255,255,.55)', 'stroke-width': 0.035, 'stroke-dasharray': '0.18 0.16' }, root);
    const nums = el('g', { 'font-size': 0.36, 'text-anchor': 'middle', 'dominant-baseline': 'central', class: 'spacenum' }, root);
    for (let i = 0; i < L; i++) {
      const { p, n } = pointAt(g, i);
      el('line', { x1: p.x + n.x * 0.58, y1: p.y + n.y * 0.58, x2: p.x - n.x * 0.58, y2: p.y - n.y * 0.58, stroke: 'rgba(255,255,255,.22)', 'stroke-width': 0.03 }, root);
      const d = distToCorner(state, i);
      const c = pointAt(g, i + 0.5);
      const t = el('text', { x: c.p.x - c.n.x * 0.92, y: c.p.y - c.n.y * 0.92, fill: d <= 3 ? '#ffcc80' : 'rgba(255,255,255,.78)', 'font-weight': d <= 3 ? 800 : 600 }, nums);
      t.textContent = String(d);
    }

    // Startovní rošt a cíl
    for (let k = 1; k <= 3; k++) {
      for (const lane of [0, 1]) {
        const sp = spotPoint(g, -k, lane);
        const gEl = el('g', { transform: `translate(${sp.x},${sp.y}) rotate(${sp.angle})` }, root);
        el('path', { d: 'M0.3,-0.2 L0.4,-0.2 L0.4,0.2 L0.3,0.2', fill: 'none', stroke: 'rgba(255,255,255,.7)', 'stroke-width': 0.035 }, gEl);
      }
    }
    {
      const { p, n } = pointAt(g, 0);
      const tx = -n.y;
      const ty = n.x;
      for (let k = 0; k < 6; k++) {
        for (let r = 0; r < 2; r++) {
          const a = -0.6 + k * 0.2;
          const o = (r ? 0.07 : -0.07) * 1;
          el('line', {
            x1: p.x + n.x * a + tx * o, y1: p.y + n.y * a + ty * o,
            x2: p.x + n.x * (a + 0.2) + tx * o, y2: p.y + n.y * (a + 0.2) + ty * o,
            stroke: (k + r) % 2 ? '#111' : '#fff', 'stroke-width': 0.14,
          }, root);
        }
      }
    }

    // Zatáčky: čára + značka s (efektivním) limitem
    corners.forEach((c, i) => {
      const { p, n } = pointAt(g, c.space + 1);
      el('line', { x1: p.x + n.x * 0.6, y1: p.y + n.y * 0.6, x2: p.x - n.x * 0.6, y2: p.y - n.y * 0.6, stroke: '#ff3d00', 'stroke-width': 0.13 }, root);
      const turn = turns.find((t) => c.space >= t.start && c.space < t.start + t.spaces);
      const sign = turn ? Math.sign(this.turnAngle(track, turn.start)) || 1 : 1;
      const sx = p.x - n.x * 1.45 * sign;
      const sy = p.y - n.y * 1.45 * sign;
      const gEl = el('g', { class: 'tap', 'data-corner': i }, root);
      el('line', { x1: sx, y1: sy, x2: p.x - n.x * 0.7 * sign, y2: p.y - n.y * 0.7 * sign, stroke: '#fff', 'stroke-width': 0.06 }, gEl);
      el('circle', { cx: sx, cy: sy, r: 0.58, fill: '#fff', stroke: '#d50000', 'stroke-width': 0.16 }, gEl);
      const lim = effectiveLimit(state, i);
      const t = el('text', { x: sx, y: sy + 0.03, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 0.68, 'font-weight': 800, fill: '#111', class: 'signnum' }, gEl);
      t.textContent = String(lim);
      if (lim !== c.limit) {
        el('circle', { cx: sx + 0.45, cy: sy - 0.45, r: 0.24, fill: lim < c.limit ? '#1e88e5' : '#43a047' }, gEl);
        const m = el('text', { x: sx + 0.45, y: sy - 0.43, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 0.3, 'font-weight': 800, fill: '#fff' }, gEl);
        m.textContent = lim < c.limit ? '−' : '+';
      }
    });

    // Odznaky úseků (ťuknutím popis)
    corners.forEach((c, i) => {
      const prev = corners[(i - 1 + corners.length) % corners.length].space;
      let s0 = prev + 1;
      if (s0 > c.space + 1) s0 -= L;
      const mid = (s0 + c.space + 1) / 2;
      const { p, n } = pointAt(g, mid);
      // Odznak dej tam, kde nepřekáží trati (vnitřek, vnějšek, nebo dál).
      const clear = (x: number, y: number) => g.dense.every((q) => (q.x - x) ** 2 + (q.y - y) ** 2 > 1.25 ** 2);
      const off = [1.5, -1.6, 2.2, -2.3, 3].find((o) => clear(p.x + n.x * o, p.y + n.y * o)) ?? 1.5;
      const x = p.x + n.x * off;
      const y = p.y + n.y * off;
      const type = state.sectors[i];
      const gEl = el('g', { class: 'tap sector-badge', 'data-sector': i }, root);
      el('circle', { cx: x, cy: y, r: 0.52, fill: '#14171a', stroke: SECTOR_INFO[type].color, 'stroke-width': 0.12 }, gEl);
      const iconId = type === 'weather' && state.weather ? WEATHER_INFO[state.weather].icon : type;
      el('use', { href: `#i-${iconId}`, x: x - 0.32, y: y - 0.32, width: 0.64, height: 0.64, color: SECTOR_INFO[type].color }, gEl);
    });

    this.planLayer = el('g', {}, this.svg);
    this.pinLayer = el('g', {}, this.svg);
    this.carLayer = el('g', {}, this.svg);
    this.fxLayer = el('g', {}, this.svg);
    for (const car of state.cars) {
      const gEl = el('g', { class: `car${car.isHuman ? ' me' : ''}` }, this.carLayer);
      el('rect', { class: 'streak', x: -1.4, y: -0.12, width: 1.1, height: 0.24, rx: 0.12, fill: CAR_FILL[car.color] }, gEl);
      if (car.isHuman) el('circle', { r: 0.62, fill: 'none', stroke: '#fff', 'stroke-width': 0.07, class: 'halo' }, gEl);
      const body = el('g', { class: 'body' }, gEl);
      body.innerHTML = carSvg(car.color, car.isHuman);
      this.sprites.set(car.id, { el: gEl, s: car.pos, lane: car.spot, from: { s: car.pos, lane: car.spot }, to: { s: car.pos, lane: car.spot }, t0: 0, dur: 0 });
    }
    this.focusId = state.cars.find((c) => c.isHuman)?.id ?? 0;
    this.update(state, true);
    this.followZ = this.defaultFollowZ();
    this.cam = { ...this.followGoal() };
    this.kick();
  }

  private turnAngle(track: GameState['track'], start: number): number {
    let sp = 0;
    for (const seg of track.shape) {
      if ('straight' in seg) sp += seg.straight;
      else {
        if (sp === start) return seg.turn;
        sp += seg.spaces;
      }
    }
    return 1;
  }

  // ---------- Dynamika ----------

  update(state: GameState, instant = false) {
    const now = performance.now();
    for (const car of state.cars) {
      const sp = this.sprites.get(car.id);
      if (!sp) continue;
      sp.el.style.display = car.retired ? 'none' : '';
      if (sp.to.s === car.pos && sp.to.lane === car.spot && !instant) continue;
      sp.from = { s: sp.s, lane: sp.lane };
      sp.to = { s: car.pos, lane: car.spot };
      sp.t0 = now;
      const dist = Math.abs(sp.to.s - sp.from.s);
      sp.dur = instant ? 0 : Math.min(1200, 260 + dist * 60) / this.animSpeed;
    }
    const human = state.cars.find((c) => c.isHuman);
    if (human && !human.retired) this.focusId = human.id;
    this.kick();
  }

  /** Náhled plánovaného tahu: zvýrazněná cesta a průhledná auta v místě dojezdu. */
  setPlan(plan: { from: number; min: number; max: number; color: CarColor } | null) {
    if (!this.planLayer) return;
    this.planLayer.innerHTML = '';
    if (!plan || plan.max <= 0) return;
    const g = this.geo;
    el('path', { d: bandPath(g, plan.from + 0.5, plan.from + plan.max + 0.5, -0.5, 0.5), fill: '#ff9800', opacity: 0.18 }, this.planLayer);
    el('path', { d: offsetPath(g, plan.from + 0.5, plan.from + plan.max + 0.5, 0), fill: 'none', stroke: '#ffb74d', 'stroke-width': 0.07, 'stroke-dasharray': '0.2 0.12' }, this.planLayer);
    const ghosts = plan.min === plan.max ? [plan.max] : [plan.min, plan.max];
    for (const d of ghosts) {
      const sp = spotPoint(g, plan.from + d, 0.5);
      const gEl = el('g', { transform: `translate(${sp.x},${sp.y}) rotate(${sp.angle})`, opacity: 0.5, class: 'ghost' }, this.planLayer);
      gEl.innerHTML = carSvg(plan.color);
    }
  }

  /** Špendlík na ťuknuté pole. */
  setPin(space: number | null, label = '') {
    if (!this.pinLayer) return;
    this.pinLayer.innerHTML = '';
    if (space === null) return;
    const g = this.geo;
    el('path', { d: bandPath(g, space, space + 1, -0.6, 0.6), fill: '#29b6f6', opacity: 0.35 }, this.pinLayer);
    const { p } = pointAt(g, space + 0.5);
    const gEl = el('g', { transform: `translate(${p.x},${p.y - 0.95})` }, this.pinLayer);
    el('rect', { x: -0.6, y: -0.3, width: 1.2, height: 0.6, rx: 0.3, fill: '#0277bd' }, gEl);
    const t = el('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 0.4, 'font-weight': 800, fill: '#fff', class: 'signnum' }, gEl);
    t.textContent = label;
  }

  /** Efekty (smyk, boost, cíl, Heat za zatáčku) – zobrazí se po doběhnutí animace auta. */
  playFx(type: string, carId: number, value?: number) {
    const sp = this.sprites.get(carId);
    if (!sp) return;
    const delay = Math.max(0, sp.t0 + sp.dur - performance.now());
    window.setTimeout(() => {
      const { x, y } = spotPoint(this.geo, sp.to.s, sp.to.lane);
      const gEl = el('g', { transform: `translate(${x},${y})` }, this.fxLayer);
      const inner = el('g', { class: `fx fx-${type}` }, gEl);
      if (type === 'spin') {
        el('circle', { r: 0.9, fill: 'none', stroke: '#ff1744', 'stroke-width': 0.14 }, inner);
        this.label(inner, 'SMYK!', '#ff5252');
        sp.el.querySelector('.body')?.classList.add('spinning');
        window.setTimeout(() => sp.el.querySelector('.body')?.classList.remove('spinning'), 900);
      } else if (type === 'corner') this.label(inner, `−${value} 🔥`, '#ffab40');
      else if (type === 'boost') {
        el('circle', { r: 0.7, fill: 'rgba(255,152,0,.35)' }, inner);
        this.label(inner, `Boost +${value}`, '#ffd180');
      } else if (type === 'slip') this.label(inner, `Předjetí +${value}`, '#80d8ff');
      else if (type === 'draft') this.label(inner, `Dojezd +${value}`, '#b9f6ca');
      else if (type === 'finish') {
        el('circle', { r: 1, fill: 'none', stroke: '#fff', 'stroke-width': 0.12, 'stroke-dasharray': '0.2 0.2' }, inner);
        this.label(inner, 'CÍL!', '#fff');
      }
      window.setTimeout(() => gEl.remove(), 1500);
    }, delay);
  }

  private label(parent: Element, text: string, color: string) {
    const t = el('text', { y: -0.8, 'text-anchor': 'middle', 'font-size': 0.5, 'font-weight': 800, fill: color, stroke: '#000', 'stroke-width': 0.08, 'paint-order': 'stroke', class: 'signnum' }, parent);
    t.textContent = text;
  }

  isAnimating(): boolean {
    const now = performance.now();
    return [...this.sprites.values()].some((s) => now < s.t0 + s.dur);
  }

  // ---------- Kamera ----------

  private size() {
    const r = this.svg.getBoundingClientRect();
    return { w: Math.max(1, r.width), h: Math.max(1, r.height), left: r.left, top: r.top };
  }

  private defaultFollowZ() {
    // Na malé mapě (vnější displej) ukaž méně polí, ať jsou auta čitelná.
    const w = this.size().w;
    return Math.min(13, Math.max(8, w / 24)) / w;
  }

  private fitZ() {
    const b = this.geo.bounds;
    const { w, h } = this.size();
    const m = 3.2;
    return Math.max((b.maxX - b.minX + 2 * m) / w, (b.maxY - b.minY + 2 * m) / h);
  }

  private followGoal() {
    const sp = this.sprites.get(this.focusId);
    const c = sp ? spotPoint(this.geo, sp.s, 0.5) : { x: 0, y: 0 };
    return { x: c.x, y: c.y, z: this.followZ || this.defaultFollowZ() };
  }

  /** Sleduj svoje auto. */
  follow() {
    // Zachovej přiblížení, které si hráč nastavil, pokud není úplně oddálené.
    this.followZ = Math.min(this.cam.z, this.defaultFollowZ() * 2.2);
    this.mode = 'follow';
    this.camGoal = null;
    this.events.onCameraMode?.('follow');
    this.kick();
  }

  /** Ukaž celou trať. */
  fit() {
    const b = this.geo.bounds;
    this.mode = 'free';
    this.camGoal = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, z: this.fitZ() };
    this.events.onCameraMode?.('free');
    this.kick();
  }

  private toFree() {
    if (this.mode !== 'free') {
      this.mode = 'free';
      this.events.onCameraMode?.('free');
    }
    this.camGoal = null;
  }

  private clampZ(z: number) {
    return Math.max(0.008, Math.min(this.fitZ() * 1.6, z));
  }

  private world(sx: number, sy: number) {
    const { w, h, left, top } = this.size();
    return { x: this.cam.x + (sx - left - w / 2) * this.cam.z, y: this.cam.y + (sy - top - h / 2) * this.cam.z };
  }

  private onDown = (e: PointerEvent) => {
    this.svg.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) {
      this.gesture = { moved: false, startX: e.clientX, startY: e.clientY, target: e.target as Element };
    } else if (this.pointers.size === 2 && this.gesture) {
      const [a, b] = [...this.pointers.values()];
      const mid = this.world((a.x + b.x) / 2, (a.y + b.y) / 2);
      this.gesture.moved = true;
      this.gesture.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: this.cam.z, wx: mid.x, wy: mid.y };
      this.toFree();
    }
  };

  private onMove = (e: PointerEvent) => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev || !this.gesture) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = this.gesture;
    if (g.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      this.cam.z = this.clampZ((g.pinch.z * g.pinch.d) / d);
      // Bod pod prsty zůstává pod prsty.
      const { w, h, left, top } = this.size();
      const mx = (a.x + b.x) / 2 - left - w / 2;
      const my = (a.y + b.y) / 2 - top - h / 2;
      this.cam.x = g.pinch.wx - mx * this.cam.z;
      this.cam.y = g.pinch.wy - my * this.cam.z;
      this.kick();
      return;
    }
    if (!g.moved && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) < 7) return;
    if (!g.moved) {
      g.moved = true;
      this.toFree();
    }
    this.cam.x -= (e.clientX - prev.x) * this.cam.z;
    this.cam.y -= (e.clientY - prev.y) * this.cam.z;
    this.kick();
  };

  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (this.pointers.size === 0) {
      this.gesture = null;
      if (g && !g.moved) this.tap(e.clientX, e.clientY, g.target);
    } else if (g?.pinch && this.pointers.size === 1) {
      g.pinch = undefined;
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const before = this.world(e.clientX, e.clientY);
    this.toFree();
    this.cam.z = this.clampZ(this.cam.z * Math.exp(e.deltaY * 0.0015));
    const after = this.world(e.clientX, e.clientY);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
    this.kick();
  };

  private tap(sx: number, sy: number, target: Element | null) {
    const sector = target?.closest('[data-sector]') as SVGElement | null;
    if (sector) return this.events.onTapSector?.(Number(sector.dataset.sector));
    const corner = target?.closest('[data-corner]') as SVGElement | null;
    if (corner) return this.events.onTapCorner?.(Number(corner.dataset.corner));
    const w = this.world(sx, sy);
    const s = nearestSpace(this.geo, w.x, w.y);
    if (s !== undefined) this.events.onTapSpace?.(s);
  }

  // ---------- Snímek ----------

  private kick() {
    if (!this.raf && this.geo) this.raf = requestAnimationFrame(this.frame);
  }

  private frame = () => {
    this.raf = 0;
    const now = performance.now();
    let busy = false;
    for (const sp of this.sprites.values()) {
      const k = sp.dur ? Math.min(1, (now - sp.t0) / sp.dur) : 1;
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      sp.s = sp.from.s + (sp.to.s - sp.from.s) * e;
      sp.lane = sp.from.lane + (sp.to.lane - sp.from.lane) * e;
      const moving = k < 1 && sp.to.s !== sp.from.s;
      if (k < 1) busy = true;
      sp.el.classList.toggle('moving', moving);
      const { x, y, angle } = spotPoint(this.geo, sp.s, sp.lane);
      sp.el.setAttribute('transform', `translate(${x.toFixed(3)},${y.toFixed(3)}) rotate(${angle.toFixed(1)})`);
    }

    const goal = this.mode === 'follow' ? this.followGoal() : this.camGoal;
    if (goal) {
      const c = this.cam;
      const d = Math.abs(goal.x - c.x) + Math.abs(goal.y - c.y) + Math.abs(goal.z - c.z) * 200;
      if (d > 0.005) {
        const f = 0.2;
        c.x += (goal.x - c.x) * f;
        c.y += (goal.y - c.y) * f;
        c.z += (goal.z - c.z) * f;
        busy = true;
      } else if (this.mode === 'free') this.camGoal = null;
    }
    const { w, h } = this.size();
    const vw = w * this.cam.z;
    const vh = h * this.cam.z;
    this.svg.setAttribute('viewBox', `${(this.cam.x - vw / 2).toFixed(3)} ${(this.cam.y - vh / 2).toFixed(3)} ${vw.toFixed(3)} ${vh.toFixed(3)}`);
    // Při oddálení schovej čísla polí, ať je mapa čitelná.
    this.svg.classList.toggle('far', this.cam.z > 1 / 20);
    if (busy) this.raf = requestAnimationFrame(this.frame);
  };
}

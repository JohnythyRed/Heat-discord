// Převod popisu trati (rovinky/zatáčky) na souřadnice. Jednotka = délka jednoho pole.

import type { Track } from '../engine/types';

export interface Pt {
  x: number;
  y: number;
}

export interface TrackGeometry {
  /** Hranice polí 0..length (poslední = první). */
  boundaries: Pt[];
  /** Hustá vyhlazená středová čára, SUB bodů na pole. */
  dense: Pt[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

const SUB = 8;

export function buildGeometry(track: Track): TrackGeometry {
  // Želví grafika: každé pole posune o 1 jednotku, v zatáčce se směr mění postupně.
  const pts: Pt[] = [{ x: 0, y: 0 }];
  let heading = 0;
  let x = 0;
  let y = 0;
  for (const seg of track.shape) {
    const n = 'straight' in seg ? seg.straight : seg.spaces;
    const dh = 'turn' in seg ? (seg.turn * Math.PI) / 180 / seg.spaces : 0;
    for (let i = 0; i < n; i++) {
      heading += dh / 2;
      x += Math.cos(heading);
      y += Math.sin(heading);
      heading += dh / 2;
      pts.push({ x, y });
    }
  }
  // Uzavření smyčky: rozpočítej případnou mezeru rovnoměrně.
  const L = pts.length - 1;
  const gap = { x: pts[L].x - pts[0].x, y: pts[L].y - pts[0].y };
  const rot = ((track.rotate ?? 0) * Math.PI) / 180;
  const boundaries = pts.map((p, i) => {
    const cx = p.x - (gap.x * i) / L;
    const cy = p.y - (gap.y * i) / L;
    return { x: cx * Math.cos(rot) - cy * Math.sin(rot), y: cx * Math.sin(rot) + cy * Math.cos(rot) };
  });
  boundaries[L] = boundaries[0];

  // Catmull-Rom vyhlazení přes uzavřenou smyčku.
  const dense: Pt[] = [];
  const P = (i: number) => boundaries[((i % L) + L) % L];
  for (let i = 0; i < L; i++) {
    const p0 = P(i - 1);
    const p1 = P(i);
    const p2 = P(i + 1);
    const p3 = P(i + 2);
    for (let k = 0; k < SUB; k++) {
      const t = k / SUB;
      const t2 = t * t;
      const t3 = t2 * t;
      dense.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }

  const xs = boundaries.map((p) => p.x);
  const ys = boundaries.map((p) => p.y);
  return {
    boundaries,
    dense,
    bounds: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) },
  };
}

/** Bod a jednotková normála (směrem dovnitř zatáček) na pozici `s` (v polích, může být desetinná). */
export function pointAt(g: TrackGeometry, s: number): { p: Pt; n: Pt; angle: number } {
  const N = g.dense.length;
  const f = (((s * SUB) % N) + N) % N;
  const i = Math.floor(f);
  const a = g.dense[i];
  const b = g.dense[(i + 1) % N];
  const t = f - i;
  const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return { p, n: { x: -dy / len, y: dx / len }, angle: (Math.atan2(dy, dx) * 180) / Math.PI };
}

/** Střed místa na trati: pole `pos`, místo 0 = Race Line (vnitřní), 1 = vnější. */
export function spotPoint(g: TrackGeometry, pos: number, lane: number): { x: number; y: number; angle: number } {
  const { p, n, angle } = pointAt(g, pos + 0.5);
  const off = 0.25 - lane * 0.5;
  return { x: p.x + n.x * off, y: p.y + n.y * off, angle };
}

export function densePath(g: TrackGeometry): string {
  return 'M' + g.dense.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join('L') + 'Z';
}

/** Lomená čára podél trati od pole s0 do s1 (může přetéct přes start) posunutá o `off` po normále. */
export function offsetPath(g: TrackGeometry, s0: number, s1: number, off: number, closed = false): string {
  const pts: string[] = [];
  const steps = Math.max(1, Math.round((s1 - s0) * 8));
  for (let k = 0; k <= steps; k++) {
    const { p, n } = pointAt(g, s0 + ((s1 - s0) * k) / steps);
    pts.push(`${(p.x + n.x * off).toFixed(3)},${(p.y + n.y * off).toFixed(3)}`);
  }
  return 'M' + pts.join('L') + (closed ? 'Z' : '');
}

/** Pás trati mezi dvěma odsazeními (pro zbarvení úseku). */
export function bandPath(g: TrackGeometry, s0: number, s1: number, offA: number, offB: number): string {
  const a: string[] = [];
  const b: string[] = [];
  const steps = Math.max(1, Math.round((s1 - s0) * 8));
  for (let k = 0; k <= steps; k++) {
    const { p, n } = pointAt(g, s0 + ((s1 - s0) * k) / steps);
    a.push(`${(p.x + n.x * offA).toFixed(3)},${(p.y + n.y * offA).toFixed(3)}`);
    b.unshift(`${(p.x + n.x * offB).toFixed(3)},${(p.y + n.y * offB).toFixed(3)}`);
  }
  return 'M' + a.join('L') + 'L' + b.join('L') + 'Z';
}

/** Nejbližší pole k bodu (v souřadnicích trati), nebo undefined, je-li bod daleko od trati. */
export function nearestSpace(g: TrackGeometry, x: number, y: number, maxDist = 1.4): number | undefined {
  let best = Infinity;
  let bi = -1;
  g.dense.forEach((p, i) => {
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < best) {
      best = d;
      bi = i;
    }
  });
  if (bi < 0 || Math.sqrt(best) > maxDist) return undefined;
  return Math.floor(bi / 8);
}

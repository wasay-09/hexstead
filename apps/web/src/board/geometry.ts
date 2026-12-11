import type { Board, Edge, Tile, Vertex } from '../game/types';
import { TERRAIN_LABEL } from '../game/labels';

export function hexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let k = 0; k < 6; k++) {
    const a = ((-90 + 60 * k) * Math.PI) / 180;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(4)},${(cy + r * Math.sin(a)).toFixed(4)}`);
  }
  return pts.join(' ');
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function boardBounds(board: Board): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const t of board.tiles) {
    minX = Math.min(minX, t.x - 0.9);
    maxX = Math.max(maxX, t.x + 0.9);
    minY = Math.min(minY, t.y - 1);
    maxY = Math.max(maxY, t.y + 1);
  }
  for (const p of board.ports) {
    minX = Math.min(minX, p.x - 0.4);
    maxX = Math.max(maxX, p.x + 0.4);
    minY = Math.min(minY, p.y - 0.4);
    maxY = Math.max(maxY, p.y + 0.4);
  }
  return { minX, minY, maxX, maxY };
}

/** Clockwise outline of the island built from its coastal edges. */
export function coastline(board: Board): { x: number; y: number }[] {
  const coastal = board.edges.filter((e) => e.tiles.length === 1);
  if (!coastal.length) return [];
  const adj = new Map<number, number[]>();
  for (const e of coastal) {
    const [a, b] = e.vertices;
    adj.set(a, [...(adj.get(a) ?? []), b]);
    adj.set(b, [...(adj.get(b) ?? []), a]);
  }
  const start = coastal[0].vertices[0];
  const out: number[] = [start];
  let prev = -1;
  let cur = start;
  for (let i = 0; i < coastal.length; i++) {
    const nexts = (adj.get(cur) ?? []).filter((n) => n !== prev);
    const next = nexts[0];
    if (next === undefined || next === start) break;
    out.push(next);
    prev = cur;
    cur = next;
  }
  return out.map((v) => ({ x: board.vertices[v].x, y: board.vertices[v].y }));
}

export function edgeMid(board: Board, e: Edge) {
  const a = board.vertices[e.vertices[0]];
  const b = board.vertices[e.vertices[1]];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI };
}

function tileName(t: Tile) {
  return t.number ? `${TERRAIN_LABEL[t.kind]} ${t.number}` : TERRAIN_LABEL[t.kind];
}

export function vertexLabel(board: Board, v: Vertex) {
  const names = v.tiles.map((id) => tileName(board.tiles[id]));
  return `corner by ${names.join(', ')}${v.port ? `, ${v.port === 'generic' ? '3 to 1' : `${v.port} 2 to 1`} harbour` : ''}`;
}
export function edgeLabel(board: Board, e: Edge) {
  return `edge by ${e.tiles.map((id) => tileName(board.tiles[id])).join(' and ')}`;
}
export function tileLabel(t: Tile) {
  return tileName(t);
}

/** Small deterministic hash for per-tile art variation. */
export function hash(n: number) {
  let x = (n + 1) * 2654435761;
  x ^= x >>> 13;
  return (x >>> 0) % 1000;
}

/** Convex hull (monotone chain), for smooth sea contour rings. */
export function convexHull(pts: { x: number; y: number }[]): { x: number; y: number }[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: typeof p = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: typeof p = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Closed path through points with rounded corners (quadratic joins). */
export function roundedPath(pts: { x: number; y: number }[], r: number): string {
  const n = pts.length;
  if (n < 3) return '';
  let d = '';
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const l1 = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
    const l2 = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
    const k1 = Math.min(r, l1 / 2) / l1;
    const k2 = Math.min(r, l2 / 2) / l2;
    const a = { x: p1.x + (p0.x - p1.x) * k1, y: p1.y + (p0.y - p1.y) * k1 };
    const b = { x: p1.x + (p2.x - p1.x) * k2, y: p1.y + (p2.y - p1.y) * k2 };
    d += `${i === 0 ? 'M' : 'L'}${a.x.toFixed(3)} ${a.y.toFixed(3)}Q${p1.x.toFixed(3)} ${p1.y.toFixed(3)} ${b.x.toFixed(3)} ${b.y.toFixed(3)}`;
  }
  return d + 'Z';
}

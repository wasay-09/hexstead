import type { Board, Edge, MapLayout, Port, PortKind, Resource, Tile, TileKind, Vertex } from './types';
import { shuffle, type Rng } from './rng';

const SQRT3 = Math.sqrt(3);

/** Hexes per row, top to bottom. */
export const LAYOUT_ROWS: Record<MapLayout, number[]> = {
  base: [3, 4, 5, 4, 3],
  extended: [3, 4, 5, 6, 5, 4, 3],
};

export const TILE_COUNTS: Record<MapLayout, Record<TileKind, number>> = {
  base: { brick: 3, lumber: 4, wool: 4, grain: 4, ore: 3, desert: 1 },
  extended: { brick: 5, lumber: 6, wool: 6, grain: 6, ore: 5, desert: 2 },
};

export const NUMBER_TOKENS: Record<MapLayout, number[]> = {
  base: [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12],
  extended: [2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 8, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12],
};

export const PORT_KINDS: Record<MapLayout, PortKind[]> = {
  base: ['generic', 'generic', 'generic', 'generic', 'brick', 'lumber', 'wool', 'grain', 'ore'],
  extended: ['generic', 'generic', 'generic', 'generic', 'generic', 'brick', 'lumber', 'wool', 'wool', 'grain', 'ore'],
};

interface Geometry {
  tiles: Omit<Tile, 'kind' | 'number'>[];
  vertices: Omit<Vertex, 'port'>[];
  edges: Edge[];
  /** Coastal edges in clockwise order around the island. */
  coast: number[];
}

const geometryCache = new Map<MapLayout, Geometry>();

/** Pure geometry for a layout: ids are stable for a given layout. */
export function buildGeometry(layout: MapLayout): Geometry {
  const cached = geometryCache.get(layout);
  if (cached) return cached;
  const rows = LAYOUT_ROWS[layout];
  const tiles: Geometry['tiles'] = [];
  const W = SQRT3; // hex width for circumradius 1
  rows.forEach((w, i) => {
    const y = (i - (rows.length - 1) / 2) * 1.5;
    for (let j = 0; j < w; j++) {
      const x = (j - (w - 1) / 2) * W;
      tiles.push({ id: tiles.length, x, y, vertices: [], edges: [], neighbors: [] });
    }
  });

  const key = (x: number, y: number) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
  const vIndex = new Map<string, number>();
  const vertices: Geometry['vertices'] = [];
  const eIndex = new Map<string, number>();
  const edges: Edge[] = [];

  for (const t of tiles) {
    // Pointy-top corners, clockwise from the top.
    for (let k = 0; k < 6; k++) {
      const ang = ((-90 + 60 * k) * Math.PI) / 180;
      const vx = t.x + Math.cos(ang);
      const vy = t.y + Math.sin(ang);
      const kk = key(vx, vy);
      let vid = vIndex.get(kk);
      if (vid === undefined) {
        vid = vertices.length;
        vIndex.set(kk, vid);
        vertices.push({ id: vid, x: round(vx), y: round(vy), tiles: [], edges: [], neighbors: [] });
      }
      t.vertices.push(vid);
      vertices[vid].tiles.push(t.id);
    }
    for (let k = 0; k < 6; k++) {
      const a = t.vertices[k];
      const b = t.vertices[(k + 1) % 6];
      const ek = a < b ? `${a}-${b}` : `${b}-${a}`;
      let eid = eIndex.get(ek);
      if (eid === undefined) {
        eid = edges.length;
        eIndex.set(ek, eid);
        edges.push({ id: eid, vertices: a < b ? [a, b] : [b, a], tiles: [] });
        vertices[a].edges.push(eid);
        vertices[b].edges.push(eid);
        vertices[a].neighbors.push(b);
        vertices[b].neighbors.push(a);
      }
      t.edges.push(eid);
      edges[eid].tiles.push(t.id);
    }
  }
  for (const t of tiles) {
    const n = new Set<number>();
    for (const e of t.edges) for (const o of edges[e].tiles) if (o !== t.id) n.add(o);
    t.neighbors = [...n].sort((a, b) => a - b);
  }

  // Coastal edges, ordered clockwise by angle around the centre (top first).
  const coast = edges
    .filter((e) => e.tiles.length === 1)
    .map((e) => {
      const [a, b] = e.vertices;
      const mx = (vertices[a].x + vertices[b].x) / 2;
      const my = (vertices[a].y + vertices[b].y) / 2;
      let ang = Math.atan2(mx, -my); // 0 at top, increasing clockwise
      if (ang < 0) ang += 2 * Math.PI;
      return { id: e.id, ang };
    })
    .sort((p, q) => p.ang - q.ang)
    .map((p) => p.id);

  const g = { tiles, vertices, edges, coast };
  geometryCache.set(layout, g);
  return g;
}

function round(n: number) {
  return Math.round(n * 1e6) / 1e6;
}

/** Evenly spaced coastal edges for ports; never two ports sharing a vertex. */
function portEdges(g: Geometry, count: number): number[] {
  const n = g.coast.length;
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(g.coast[Math.floor((i * n) / count + 0.5) % n]);
  return out;
}

export interface GenerateOptions {
  layout: MapLayout;
  rng: Rng;
}

/**
 * Random board: shuffled terrain, number tokens placed so no two red numbers
 * (6/8) touch and no identical numbers touch; shuffled port kinds on evenly
 * spaced coastal edges.
 */
export function generateBoard({ layout, rng }: GenerateOptions): Board {
  const g = buildGeometry(layout);
  const kinds: TileKind[] = [];
  for (const [k, c] of Object.entries(TILE_COUNTS[layout]) as [TileKind, number][]) for (let i = 0; i < c; i++) kinds.push(k);

  let assignment: { kind: TileKind; number: number | null }[] | null = null;
  for (let attempt = 0; attempt < 1000 && !assignment; attempt++) {
    shuffle(rng, kinds);
    const nums = shuffle(rng, [...NUMBER_TOKENS[layout]]);
    let ni = 0;
    const a = kinds.map((kind) => ({ kind, number: kind === 'desert' ? null : nums[ni++] }));
    if (numbersOk(g, a)) assignment = a;
  }
  // Rare (≈0.7% of extended boards): rejection sampling gave up. Fall back to a
  // randomised backtracking placement of the number tokens on a fresh terrain shuffle.
  for (let attempt = 0; attempt < 200 && !assignment; attempt++) {
    shuffle(rng, kinds);
    const nums = backtrackNumbers(g, kinds, NUMBER_TOKENS[layout], rng);
    if (nums) assignment = kinds.map((kind, i) => ({ kind, number: nums[i] }));
  }
  if (!assignment) throw new Error('board generation failed');

  const tiles: Tile[] = g.tiles.map((t, i) => ({
    ...t,
    vertices: [...t.vertices],
    edges: [...t.edges],
    neighbors: [...t.neighbors],
    kind: assignment![i].kind,
    number: assignment![i].number,
  }));
  const vertices: Vertex[] = g.vertices.map((v) => ({ ...v, tiles: [...v.tiles], edges: [...v.edges], neighbors: [...v.neighbors], port: null }));
  const edges: Edge[] = g.edges.map((e) => ({ ...e, vertices: [...e.vertices] as [number, number], tiles: [...e.tiles] }));

  const portKinds = shuffle(rng, [...PORT_KINDS[layout]]);
  const ports: Port[] = portEdges(g, portKinds.length).map((eid, i) => {
    const e = edges[eid];
    const [a, b] = e.vertices;
    const t = tiles[e.tiles[0]];
    const mx = (vertices[a].x + vertices[b].x) / 2;
    const my = (vertices[a].y + vertices[b].y) / 2;
    // push the marker outward from the tile centre
    const dx = mx - t.x;
    const dy = my - t.y;
    const len = Math.hypot(dx, dy) || 1;
    vertices[a].port = portKinds[i];
    vertices[b].port = portKinds[i];
    return { kind: portKinds[i], edge: eid, vertices: [a, b], x: round(mx + (dx / len) * 0.6), y: round(my + (dy / len) * 0.6) };
  });

  return { layout, tiles, vertices, edges, ports };
}

function numberFits(g: Geometry, nums: (number | null)[], tile: number, n: number): boolean {
  for (const o of g.tiles[tile].neighbors) {
    const m = nums[o];
    if (m === null) continue;
    if (m === n) return false;
    if ((n === 6 || n === 8) && (m === 6 || m === 8)) return false;
  }
  return true;
}

function backtrackNumbers(g: Geometry, kinds: TileKind[], tokens: number[], rng: Rng): (number | null)[] | null {
  const nums: (number | null)[] = kinds.map(() => null);
  const order = g.tiles.map((t) => t.id).filter((id) => kinds[id] !== 'desert');
  const left = new Map<number, number>();
  for (const t of tokens) left.set(t, (left.get(t) ?? 0) + 1);
  let budget = 50_000;
  const go = (i: number): boolean => {
    if (i === order.length) return true;
    if (--budget < 0) return false;
    const tile = order[i];
    const options = shuffle(rng, [...left.keys()].filter((n) => left.get(n)! > 0));
    for (const n of options) {
      if (!numberFits(g, nums, tile, n)) continue;
      nums[tile] = n;
      left.set(n, left.get(n)! - 1);
      if (go(i + 1)) return true;
      left.set(n, left.get(n)! + 1);
      nums[tile] = null;
    }
    return false;
  };
  return go(0) ? nums : null;
}

function numbersOk(g: Geometry, a: { number: number | null }[]): boolean {
  for (const t of g.tiles) {
    const n = a[t.id].number;
    if (n === null) continue;
    for (const o of t.neighbors) {
      const m = a[o].number;
      if (m === null) continue;
      if (m === n) return false;
      if ((n === 6 || n === 8) && (m === 6 || m === 8)) return false;
    }
  }
  return true;
}

export function tileResource(kind: TileKind): Resource | null {
  return kind === 'desert' ? null : kind;
}

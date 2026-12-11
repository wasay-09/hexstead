import { seedFrom, type Rng } from '../src/rng';
import { describe, it, expect } from 'vitest';
import { buildGeometry, generateBoard } from '../src/board';

describe('geometry', () => {
  it('base board has 19 tiles, 54 vertices, 72 edges, 30 coastal edges', () => {
    const g = buildGeometry('base');
    expect([g.tiles.length, g.vertices.length, g.edges.length, g.coast.length]).toEqual([19, 54, 72, 30]);
  });
  it('extended board counts', () => {
    const g = buildGeometry('extended');
    console.log('extended', g.tiles.length, g.vertices.length, g.edges.length, g.coast.length);
    expect(g.tiles.length).toBe(30);
  });
  it('generates valid boards', () => {
    for (const layout of ['base', 'extended'] as const) {
      for (let s = 1; s < 50; s++) {
        const b = generateBoard({ layout, rng: { rng: seedFrom(s) } });
        expect(b.ports.length).toBe(layout === 'base' ? 9 : 11);
        const pv = b.ports.flatMap((p) => p.vertices);
        expect(new Set(pv).size).toBe(pv.length);
        for (const t of b.tiles) for (const n of t.neighbors) {
          const a = t.number, c = b.tiles[n].number;
          if (a && c) { expect(a).not.toBe(c); expect([6,8].includes(a) && [6,8].includes(c)).toBe(false); }
        }
      }
    }
  });
});

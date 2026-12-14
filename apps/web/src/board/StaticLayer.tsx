import { memo } from 'react';
import type { Board, Port, Tile, TileKind } from '../game/types';
import { ResourceGlyph } from '../ui/art';
import { coastline, convexHull, hash, hexPoints, roundedPath } from './geometry';
import { pips } from '../game/labels';

const FILL: Record<TileKind, string> = {
  brick: 'var(--t-brick)',
  lumber: 'var(--t-lumber)',
  wool: 'var(--t-wool)',
  grain: 'var(--t-grain)',
  ore: 'var(--t-ore)',
  desert: 'var(--t-desert)',
};
const INK: Record<TileKind, string> = {
  brick: 'var(--t-brick-ink)',
  lumber: 'var(--t-lumber-ink)',
  wool: 'var(--t-wool-ink)',
  grain: 'var(--t-grain-ink)',
  ore: 'var(--t-ore-ink)',
  desert: 'var(--t-desert-ink)',
};

/** Motif slots around the token (tile-local). */
const SLOTS = [
  [-0.5, -0.34],
  [0.5, -0.36],
  [-0.56, 0.34],
  [0.54, 0.34],
  [0, -0.66],
  [0.02, 0.66],
] as const;

function Tree({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <rect x="-0.022" y="0.1" width="0.044" height="0.08" fill="#5b3b22" />
      <path d="M0 -0.24 0.17 0.04H-0.17Z" fill="var(--t-lumber-ink)" />
      <path d="M0 -0.13 0.2 0.15H-0.2Z" fill="var(--t-lumber-ink)" />
      <path d="M0 -0.24 0.17 0.04H0Z" fill="#5d9a6e" opacity=".55" />
      <path d="M0 -0.13 0.2 0.15H0Z" fill="#5d9a6e" opacity=".55" />
    </g>
  );
}
function Bricks({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} fill="var(--t-brick-ink)">
      <rect x="-0.21" y="0.01" width="0.2" height="0.1" rx="0.02" />
      <rect x="0.01" y="0.01" width="0.2" height="0.1" rx="0.02" />
      <rect x="-0.1" y="-0.11" width="0.2" height="0.1" rx="0.02" />
      <rect x="-0.1" y="-0.11" width="0.2" height="0.035" rx="0.015" fill="#e4936d" opacity=".55" />
    </g>
  );
}
function Sheep({ x, y, flip }: { x: number; y: number; flip?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${flip ? -1 : 1} 1)`}>
      <rect x="-0.08" y="0.04" width="0.03" height="0.08" fill="#3b3a36" />
      <rect x="0.05" y="0.04" width="0.03" height="0.08" fill="#3b3a36" />
      <ellipse cx="0" cy="0" rx="0.15" ry="0.1" fill="#fbf6ea" />
      <circle cx="-0.07" cy="-0.06" r="0.06" fill="#fbf6ea" />
      <circle cx="0.06" cy="-0.06" r="0.065" fill="#fbf6ea" />
      <ellipse cx="0.16" cy="-0.04" rx="0.05" ry="0.045" fill="#3b3a36" />
    </g>
  );
}
function Tuft({ x, y }: { x: number; y: number }) {
  return (
    <path
      d={`M${x - 0.08} ${y + 0.05}q.03-.1.05-.13M${x} ${y + 0.05}v-.14M${x + 0.08} ${y + 0.05}q-.03-.1-.05-.13`}
      stroke="var(--t-wool-ink)"
      strokeWidth="0.035"
      strokeLinecap="round"
      fill="none"
    />
  );
}
/** A heap of ore chunks: the ore glyph in steel tones, on a soft shadow. */
function OreHeap({ x, y, s = 1, glint }: { x: number; y: number; s?: number; glint?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <ellipse cy="0.19" rx="0.28" ry="0.055" fill="#3f485c" opacity=".35" />
      <g transform="scale(0.024) translate(-12 -13.2)">
        <ResourceGlyph resource="ore" color="#d3d9e4" cut="#2e3648" glint={!!glint} />
      </g>
    </g>
  );
}
function Sheaf({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(0.0155) translate(-12 -12)`}>
      <ResourceGlyph resource="grain" color="var(--t-grain-ink)" />
    </g>
  );
}
function Dune({ x, y, w = 0.42 }: { x: number; y: number; w?: number }) {
  return <path d={`M${x - w / 2} ${y}q${w / 2} -.16 ${w} 0`} stroke="var(--t-desert-ink)" strokeWidth="0.045" strokeLinecap="round" fill="none" />;
}

function Motif({ tile }: { tile: Tile }) {
  const h = hash(tile.id);
  const flip = h % 2 === 1;
  const slots = SLOTS.filter((_, i) => (h >> i) % 5 !== 0 || i < 2);
  let inner: React.ReactNode = null;
  switch (tile.kind) {
    case 'lumber':
      inner = slots.map(([x, y], i) => (
        <g key={i}>
          <Tree x={x - 0.07} y={y} s={0.85} />
          <Tree x={x + 0.1} y={y + 0.06} s={0.7} />
        </g>
      ));
      break;
    case 'brick':
      inner = slots.slice(0, 4).map(([x, y], i) => <Bricks key={i} x={x} y={y} s={i % 2 ? 0.85 : 1} />);
      break;
    case 'wool':
      inner = (
        <>
          <Sheep x={SLOTS[0][0]} y={SLOTS[0][1]} flip={flip} />
          <Sheep x={SLOTS[3][0]} y={SLOTS[3][1]} flip={!flip} />
          <Tuft x={SLOTS[1][0]} y={SLOTS[1][1]} />
          <Tuft x={SLOTS[2][0]} y={SLOTS[2][1]} />
          <Tuft x={SLOTS[4][0]} y={SLOTS[4][1]} />
          <Tuft x={SLOTS[5][0]} y={SLOTS[5][1]} />
        </>
      );
      break;
    case 'grain':
      inner = (
        <>
          {[-0.62, -0.42, 0.42, 0.62].map((y) => {
            const w = Math.abs(y) > 0.5 ? 0.62 : 0.76;
            return <path key={y} d={`M${-w} ${y}q${w} ${y < 0 ? -0.12 : 0.12} ${2 * w} 0`} stroke="var(--t-grain-ink)" strokeWidth="0.04" strokeLinecap="round" fill="none" opacity=".8" />;
          })}
          <Sheaf x={-0.58} y={0.02} />
          <Sheaf x={0.58} y={0.02} />
        </>
      );
      break;
    case 'ore':
      inner = (
        <>
          <OreHeap x={-0.48} y={-0.3} s={1.1} glint />
          <OreHeap x={0.5} y={-0.32} s={0.9} />
          <OreHeap x={0.52} y={0.36} s={1} glint />
          <OreHeap x={-0.52} y={0.38} s={0.85} />
          <OreHeap x={0} y={0.66} s={0.62} />
        </>
      );
      break;
    case 'desert':
      inner = (
        <>
          <Dune x={-0.45} y={-0.3} />
          <Dune x={0.45} y={-0.42} w={0.34} />
          <Dune x={0.5} y={0.42} />
          <Dune x={-0.5} y={0.4} w={0.3} />
          <Dune x={0} y={0.68} w={0.3} />
          <g transform="translate(.02 -.02)">
            <rect x="-0.035" y="-0.2" width="0.07" height="0.3" rx="0.035" fill="#6f9a5a" />
            <path d="M-0.035 -0.02h-.07v-.1M.035 -.06h.07v-.08" stroke="#6f9a5a" strokeWidth="0.05" strokeLinecap="round" fill="none" />
          </g>
        </>
      );
      break;
  }
  return <g transform={flip ? 'scale(-1 1)' : undefined}>{inner}</g>;
}

function NumberToken({ n }: { n: number }) {
  const hot = n === 6 || n === 8;
  const dots = pips(n);
  const color = hot ? 'var(--token-hot)' : 'var(--token-ink)';
  return (
    <g className="token">
      <circle cy="0.035" r="0.33" fill="rgba(0,0,0,.22)" />
      <circle r="0.33" fill="var(--token-face)" />
      <circle r="0.285" fill="none" stroke={INK_TOKEN} strokeWidth="0.012" />
      <text
        y="0.06"
        textAnchor="middle"
        fontFamily="var(--font-display)"
        fontWeight={hot ? 800 : 700}
        fontSize={n >= 10 ? 0.27 : 0.3}
        fill={color}
        style={{ fontVariationSettings: "'SOFT' 100, 'opsz' 72" }}
      >
        {n}
      </text>
      {Array.from({ length: dots }, (_, i) => (
        <circle key={i} cx={(i - (dots - 1) / 2) * 0.062} cy="0.17" r="0.024" fill={color} />
      ))}
    </g>
  );
}
const INK_TOKEN = 'rgba(80,60,30,.25)';

function PortMark({ port, board }: { port: Port; board: Board }) {
  const [a, b] = port.vertices.map((v) => board.vertices[v]);
  const piers = [a, b].map((v, i) => {
    const sx = v.x + (port.x - v.x) * 0.12;
    const sy = v.y + (port.y - v.y) * 0.12;
    const ex = v.x + (port.x - v.x) * 0.62;
    const ey = v.y + (port.y - v.y) * 0.62;
    return (
      <g key={i}>
        <line x1={sx} y1={sy} x2={ex} y2={ey} stroke="#7a5a37" strokeWidth="0.1" strokeLinecap="round" />
        <line x1={sx} y1={sy} x2={ex} y2={ey} stroke="#b08a5c" strokeWidth="0.06" strokeDasharray="0.03 0.05" />
      </g>
    );
  });
  const generic = port.kind === 'generic';
  return (
    <g className="port">
      {piers}
      <g transform={`translate(${port.x} ${port.y})`}>
        <circle cy="0.03" r="0.3" fill="rgba(0,0,0,.2)" />
        <circle r="0.3" fill="var(--token-face)" stroke={generic ? '#7a5a37' : FILL[port.kind as TileKind]} strokeWidth="0.05" />
        {generic ? (
          <>
            <text y="-0.02" textAnchor="middle" fontFamily="var(--font-ui)" fontWeight="800" fontSize="0.17" fill="#3a3128">
              3:1
            </text>
            <text y="0.15" textAnchor="middle" fontFamily="var(--font-ui)" fontWeight="700" fontSize="0.09" fill="#6d6150" letterSpacing="0.01">
              ANY
            </text>
          </>
        ) : (
          <>
            <g transform="translate(-0.13 -0.22) scale(0.0108)">
              <ResourceGlyph resource={port.kind as Exclude<typeof port.kind, 'generic'>} color={INK[port.kind as TileKind]} cut="var(--token-face)" />
            </g>
            <text y="0.2" textAnchor="middle" fontFamily="var(--font-ui)" fontWeight="800" fontSize="0.13" fill="#3a3128">
              2:1
            </text>
          </>
        )}
      </g>
    </g>
  );
}

function StaticLayerImpl({ board }: { board: Board }) {
  const coast = coastline(board);
  const coastPath = coast.length ? `M${coast.map((p) => `${p.x.toFixed(3)} ${p.y.toFixed(3)}`).join('L')}Z` : '';
  const hull = convexHull(coast);
  const ring = (grow: number) => {
    // push each hull point outward from the centre by a fixed distance
    const pts = hull.map((p) => {
      const l = Math.hypot(p.x, p.y) || 1;
      return { x: p.x + (p.x / l) * grow, y: p.y + (p.y / l) * grow };
    });
    return roundedPath(pts, 1.2 + grow * 0.6);
  };
  return (
    <g className="board-static">
      {/* chart-style contour rings in the sea */}
      {[3.3, 2.5, 1.8, 1.2].map((s, i) => (
        <path key={s} d={ring(s)} fill="none" stroke="var(--sea-line)" strokeWidth={0.04 + i * 0.008} strokeLinejoin="round" />
      ))}
      <path d={coastPath} fill="var(--sea-deep)" opacity="0.0" />
      <path d={coastPath} fill="none" stroke="color-mix(in oklab, var(--sea) 70%, white)" strokeOpacity="0.55" strokeWidth="0.9" strokeLinejoin="round" />
      <path d={coastPath} fill="var(--shore)" stroke="var(--shore)" strokeWidth="0.42" strokeLinejoin="round" />
      {board.ports.map((p) => (
        <PortMark key={p.edge} port={p} board={board} />
      ))}
      {board.tiles.map((t) => (
        <g key={t.id} className={`tile tile--${t.kind}`}>
          <polygon points={hexPoints(t.x, t.y, 0.955)} fill={FILL[t.kind]} />
          <polygon points={hexPoints(t.x, t.y, 0.86)} fill="none" stroke="rgba(255,255,255,.16)" strokeWidth="0.03" />
          <g transform={`translate(${t.x} ${t.y})`}>
            <Motif tile={t} />
            {t.number != null && <NumberToken n={t.number} />}
          </g>
        </g>
      ))}
    </g>
  );
}

export const StaticLayer = memo(StaticLayerImpl, (a, b) => a.board === b.board);

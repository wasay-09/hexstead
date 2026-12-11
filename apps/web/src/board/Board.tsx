import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Board as BoardData, EdgeId, GameView, PlayerColor, PlayerId, TileId, VertexId } from '../game/types';
import { StaticLayer } from './StaticLayer';
import { BanditFigure, CityPiece, RoadPiece, SettlementPiece } from './Pieces';
import { boardBounds, edgeLabel, edgeMid, hexPoints, tileLabel, vertexLabel } from './geometry';
import { usePanZoom } from './usePanZoom';
import { anchors, useFx } from '../anim/fx';
import { Maximize2, Minus, Plus, Check, X } from 'lucide-react';

export type TargetSet =
  | { kind: 'vertex'; ids: VertexId[]; piece: 'settlement' | 'city' }
  | { kind: 'edge'; ids: EdgeId[] }
  | { kind: 'tile'; ids: TileId[] };

export interface BoardProps {
  view: GameView;
  targets: TargetSet | null;
  onPick: (kind: TargetSet['kind'], id: number) => void;
  myColor: PlayerColor | null;
  insets?: { top: number; bottom: number };
  children?: ReactNode;
  /** Short verb for the confirm bar, e.g. "Build settlement". */
  pickLabel?: string;
}

/** Keep one board object per game so the static layer never re-renders. */
function useStableBoard(view: GameView): BoardData {
  const ref = useRef<{ key: string; board: BoardData } | null>(null);
  const key = `${view.id}:${view.board.layout}:${view.board.tiles.map((t) => t.kind[0] + (t.number ?? 0)).join('')}`;
  if (!ref.current || ref.current.key !== key) ref.current = { key, board: view.board };
  return ref.current.board;
}

export function Board({ view, targets, onPick, myColor, insets, children, pickLabel }: BoardProps) {
  const board = useStableBoard(view);
  const viewportRef = useRef<HTMLDivElement>(null);
  const camRef = useRef<SVGGElement>(null);
  const bounds = useMemo(() => boardBounds(board), [board]);
  const pz = usePanZoom(viewportRef, camRef, bounds, insets);

  useEffect(() => {
    anchors.setBoardProjector((id) => {
      const t = board.tiles[id];
      return t ? pz.toClient(t.x, t.y) : null;
    });
    return () => anchors.setBoardProjector(null);
  }, [board, pz]);

  // touch: first tap arms a spot, second tap (or the confirm bar) builds it
  const [armed, setArmed] = useState<{ kind: TargetSet['kind']; id: number } | null>(null);
  const lastPointer = useRef<string>('mouse');
  useEffect(() => setArmed(null), [targets]);

  const pick = useCallback(
    (kind: TargetSet['kind'], id: number, viaKey = false) => {
      if (!viaKey && lastPointer.current === 'touch') {
        if (!armed || armed.kind !== kind || armed.id !== id) {
          setArmed({ kind, id });
          return;
        }
      }
      setArmed(null);
      onPick(kind, id);
    },
    [armed, onPick],
  );

  return (
    <div
      className="board-viewport"
      ref={viewportRef}
      onPointerDownCapture={(e) => (lastPointer.current = e.pointerType)}
      role="application"
      aria-label="Game board. Drag to pan, pinch or scroll to zoom."
    >
      <svg className="board-svg" width="100%" height="100%">
        <g ref={camRef}>
          <StaticLayer board={board} />
          <DynamicLayer view={view} board={board} />
          {targets && <Targets targets={targets} board={board} myColor={myColor} onPick={pick} armed={armed} />}
          <BanditLayer view={view} board={board} />
        </g>
      </svg>
      <div className="board-zoom" role="group" aria-label="Zoom">
        <button type="button" className="board-zoom__btn" onClick={() => pz.zoomBy(1.35)} aria-label="Zoom in">
          <Plus size={18} />
        </button>
        <button type="button" className="board-zoom__btn" onClick={() => pz.zoomBy(1 / 1.35)} aria-label="Zoom out">
          <Minus size={18} />
        </button>
        <button type="button" className="board-zoom__btn" onClick={() => pz.fit(true)} aria-label="Fit board to screen">
          <Maximize2 size={16} />
        </button>
      </div>
      {armed && (
        <div className="board-confirm" role="group" aria-label="Confirm placement">
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => setArmed(null)}>
            <X size={16} /> Cancel
          </button>
          <button
            type="button"
            className="btn btn--sm btn--primary"
            onClick={() => {
              const a = armed;
              setArmed(null);
              onPick(a.kind, a.id);
            }}
          >
            <Check size={16} /> {pickLabel ?? 'Place here'}
          </button>
        </div>
      )}
      {children}
    </div>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────

const DynamicLayer = memo(function DynamicLayer({ view, board }: { view: GameView; board: BoardData }) {
  const colors = useMemo(() => {
    const m = new Map<PlayerId, PlayerColor>();
    for (const p of view.players) m.set(p.id, p.color);
    return m;
  }, [view.players]);
  const seen = useRef<Set<string> | null>(null);
  const fresh = (key: string) => seen.current !== null && !seen.current.has(key);

  const roads = Object.entries(view.roads).map(([eid, owner]) => {
    const e = board.edges[Number(eid)];
    if (!e) return null;
    const m = edgeMid(board, e);
    const key = `r${eid}`;
    return (
      <g key={key} transform={`translate(${m.x} ${m.y}) rotate(${m.angle})`}>
        <g className={fresh(key) ? 'drop drop--road' : undefined}>
          <RoadPiece color={colors.get(owner) ?? 'white'} />
        </g>
      </g>
    );
  });
  const buildings = Object.entries(view.buildings).map(([vid, b]) => {
    const v = board.vertices[Number(vid)];
    if (!v) return null;
    const key = `${b.kind[0]}${vid}`;
    const color = colors.get(b.owner) ?? 'white';
    return (
      <g key={key} transform={`translate(${v.x} ${v.y})`}>
        <g className={fresh(key) ? 'drop' : undefined}>{b.kind === 'city' ? <CityPiece color={color} /> : <SettlementPiece color={color} />}</g>
      </g>
    );
  });

  useEffect(() => {
    const s = new Set<string>();
    for (const k of Object.keys(view.roads)) s.add(`r${k}`);
    for (const [k, b] of Object.entries(view.buildings)) s.add(`${b.kind[0]}${k}`);
    seen.current = s;
  });

  return (
    <g className="board-pieces">
      <GlowLayer board={board} />
      {roads}
      {buildings}
    </g>
  );
});

function GlowLayer({ board }: { board: BoardData }) {
  const glow = useFx((s) => s.glow);
  if (!glow) return null;
  return (
    <g key={glow.id} className="glow-layer" pointerEvents="none">
      {glow.tiles.map((id) => {
        const t = board.tiles[id];
        return (
          <g key={`g${id}`}>
            <polygon className="tile-glow" points={hexPoints(t.x, t.y, 0.93)} />
            <circle className="token-glow" cx={t.x} cy={t.y} r="0.36" />
          </g>
        );
      })}
      {glow.blocked.map((id) => {
        const t = board.tiles[id];
        return <polygon key={`b${id}`} className="tile-blocked" points={hexPoints(t.x, t.y, 0.93)} />;
      })}
    </g>
  );
}

function BanditLayer({ view, board }: { view: GameView; board: BoardData }) {
  const override = useFx((s) => s.robberTile);
  const glow = useFx((s) => s.glow);
  const tileId = override ?? view.robber;
  const t = board.tiles[tileId];
  const inner = useRef<SVGGElement>(null);
  const prev = useRef<TileId>(tileId);
  const lifted = view.phase === 'moveRobber' || (view.rush?.robber?.step === 'move');

  useLayoutEffect(() => {
    const from = board.tiles[prev.current];
    prev.current = tileId;
    const el = inner.current;
    if (!from || !el || from.id === tileId || !t) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const dx = from.x - t.x;
    const dy = from.y - t.y;
    const lift = Math.min(1.6, 0.6 + Math.hypot(dx, dy) * 0.18);
    el.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(1)` },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - lift}px) scale(1.18)`, offset: 0.5 },
        { transform: 'translate(0px, 0px) scale(1)' },
      ],
      { duration: 560, easing: 'cubic-bezier(.45,.05,.3,1)' },
    );
  }, [tileId, board, t]);

  if (!t) return null;
  const shaking = !!glow?.blocked.includes(tileId);
  return (
    <g transform={`translate(${t.x - 0.4} ${t.y - 0.08})`} pointerEvents="none" aria-hidden="true">
      <g ref={inner}>
        <g className={`bandit ${lifted ? 'bandit--lifted' : ''} ${shaking ? 'bandit--shake' : ''}`}>
          <BanditFigure />
        </g>
      </g>
    </g>
  );
}

// ── Targets (legal spots) ───────────────────────────────────────────────

function Targets({
  targets,
  board,
  myColor,
  onPick,
  armed,
}: {
  targets: TargetSet;
  board: BoardData;
  myColor: PlayerColor | null;
  onPick: (kind: TargetSet['kind'], id: number, viaKey?: boolean) => void;
  armed: { kind: TargetSet['kind']; id: number } | null;
}) {
  const color = myColor ?? 'white';
  const key = (kind: TargetSet['kind'], id: number) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPick(kind, id, true);
    }
  };
  const isArmed = (kind: TargetSet['kind'], id: number) => armed?.kind === kind && armed.id === id;

  if (targets.kind === 'vertex') {
    return (
      <g className="targets">
        {targets.ids.map((id) => {
          const v = board.vertices[id];
          const a = isArmed('vertex', id);
          return (
            <g
              key={id}
              className={`target target--vertex ${a ? 'is-armed' : ''}`}
              transform={`translate(${v.x} ${v.y})`}
              role="button"
              tabIndex={0}
              aria-label={`${targets.piece === 'city' ? 'Upgrade to city' : 'Build settlement'}: ${vertexLabel(board, v)}`}
              onClick={() => onPick('vertex', id)}
              onKeyDown={key('vertex', id)}
            >
              <circle className="target-hit" r="0.48" />
              <g className="target-ghost">{targets.piece === 'city' ? <CityPiece color={color} ghost /> : <SettlementPiece color={color} ghost />}</g>
              <circle className="target-dot" r="0.15" style={{ ['--pc' as string]: `var(--pc-${color})` }} />
            </g>
          );
        })}
      </g>
    );
  }
  if (targets.kind === 'edge') {
    return (
      <g className="targets">
        {targets.ids.map((id) => {
          const e = board.edges[id];
          const m = edgeMid(board, e);
          const a = isArmed('edge', id);
          return (
            <g
              key={id}
              className={`target target--edge ${a ? 'is-armed' : ''}`}
              transform={`translate(${m.x} ${m.y}) rotate(${m.angle})`}
              role="button"
              tabIndex={0}
              aria-label={`Build road: ${edgeLabel(board, e)}`}
              onClick={() => onPick('edge', id)}
              onKeyDown={key('edge', id)}
            >
              <rect className="target-hit" x="-0.3" y="-0.24" width="0.6" height="0.48" rx="0.2" />
              <g className="target-ghost">
                <RoadPiece color={color} ghost />
              </g>
              <rect className="target-dot" x="-0.22" y="-0.055" width="0.44" height="0.11" rx="0.055" style={{ ['--pc' as string]: `var(--pc-${color})` }} />
            </g>
          );
        })}
      </g>
    );
  }
  return (
    <g className="targets">
      {targets.ids.map((id) => {
        const t = board.tiles[id];
        const a = isArmed('tile', id);
        return (
          <g
            key={id}
            className={`target target--tile ${a ? 'is-armed' : ''}`}
            role="button"
            tabIndex={0}
            aria-label={`Move the bandit to ${tileLabel(t)}`}
            onClick={() => onPick('tile', id)}
            onKeyDown={key('tile', id)}
          >
            <polygon className="target-hit" points={hexPoints(t.x, t.y, 0.9)} />
            <polygon className="target-ring" points={hexPoints(t.x, t.y, 0.82)} />
            <g className="target-ghost" transform={`translate(${t.x - 0.4} ${t.y - 0.08})`}>
              <BanditFigure />
            </g>
          </g>
        );
      })}
    </g>
  );
}

// Transient animation state: everything here is presentation only and is
// cleared/overridden whenever a snapshot is committed.
import { useSyncExternalStore } from 'react';
import type { DevCard, PlayerId, Resource, TileId } from '../game/types';

export interface Pt {
  x: number;
  y: number;
}

export type FlightFace = { kind: 'res'; resource: Resource } | { kind: 'back' } | { kind: 'devBack' } | { kind: 'dev'; card: DevCard };

export interface Flight {
  id: number;
  from: Pt;
  to: Pt;
  face: FlightFace;
  delay: number;
  duration: number;
  /** Bigger arc for long trips. */
  lift: number;
}

export interface FxState {
  flights: Flight[];
  /** Dice currently tumbling (null when idle). */
  roll: { dice: [number, number]; id: number } | null;
  glow: { tiles: TileId[]; blocked: TileId[]; id: number } | null;
  /** Where the bandit is drawn while an event is playing (null → from the view). */
  robberTile: TileId | null;
  devShow: { card: DevCard; player: PlayerId; mine: boolean; id: number } | null;
  banner: { text: string; sub?: string; tone: 'me' | 'info' | 'warn'; id: number } | null;
  badges: { id: number; kind: 'road' | 'army'; from: Pt; to: Pt }[];
}

let state: FxState = { flights: [], roll: null, glow: null, robberTile: null, devShow: null, banner: null, badges: [] };
const listeners = new Set<() => void>();
let nextId = 1;

function set(patch: Partial<FxState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export const fx = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  id: () => nextId++,
  addFlights(fl: Omit<Flight, 'id'>[]) {
    if (!fl.length) return;
    set({ flights: [...state.flights, ...fl.map((f) => ({ ...f, id: nextId++ }))] });
  },
  removeFlight(id: number) {
    set({ flights: state.flights.filter((f) => f.id !== id) });
  },
  roll(dice: [number, number]) {
    set({ roll: { dice, id: nextId++ } });
  },
  endRoll() {
    if (state.roll) set({ roll: null });
  },
  glow(tiles: TileId[], blocked: TileId[], ms: number) {
    const id = nextId++;
    set({ glow: { tiles, blocked, id } });
    setTimeout(() => {
      if (state.glow?.id === id) set({ glow: null });
    }, ms);
  },
  robber(tile: TileId | null) {
    set({ robberTile: tile });
  },
  devShow(card: DevCard, player: PlayerId, mine: boolean, ms: number) {
    const id = nextId++;
    set({ devShow: { card, player, mine, id } });
    setTimeout(() => {
      if (state.devShow?.id === id) set({ devShow: null });
    }, ms);
  },
  banner(text: string, tone: 'me' | 'info' | 'warn' = 'info', sub?: string, ms = 1600) {
    const id = nextId++;
    set({ banner: { text, sub, tone, id } });
    setTimeout(() => {
      if (state.banner?.id === id) set({ banner: null });
    }, ms);
  },
  badge(kind: 'road' | 'army', from: Pt, to: Pt) {
    const id = nextId++;
    set({ badges: [...state.badges, { id, kind, from, to }] });
    setTimeout(() => set({ badges: state.badges.filter((b) => b.id !== id) }), 1400);
  },
  clearBanner() {
    if (state.banner) set({ banner: null });
  },
  /** Drop every in-flight effect (fast-forward). */
  clearMotion() {
    set({ flights: [], roll: null, robberTile: null });
  },
  reset() {
    set({ flights: [], roll: null, glow: null, robberTile: null, devShow: null, banner: null, badges: [] });
  },
};

export function useFx<T>(sel: (s: FxState) => T): T {
  return useSyncExternalStore(
    fx.subscribe,
    () => sel(state),
    () => sel(state),
  );
}

// ── Anchors: DOM elements and board points that flights travel between ──

const elements = new Map<string, HTMLElement>();
let boardProjector: ((tile: TileId) => Pt | null) | null = null;

export const anchors = {
  ref(key: string) {
    return (el: HTMLElement | null) => {
      if (el) elements.set(key, el);
      else if (elements.get(key)) elements.delete(key);
    };
  },
  setBoardProjector(fn: ((tile: TileId) => Pt | null) | null) {
    boardProjector = fn;
  },
  center(key: string): Pt | null {
    const el = elements.get(key);
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  },
  rect(key: string): DOMRect | null {
    const el = elements.get(key);
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    return r.width === 0 && r.height === 0 ? null : r;
  },
  tile(id: TileId): Pt | null {
    return boardProjector ? boardProjector(id) : null;
  },
  screenCenter(): Pt {
    return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  },
};

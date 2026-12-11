import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Action, ActionType, ChatMessage, GameView, PlayerId } from './types';
import { net, type FeedItem } from '../net/client';
import { Director } from '../anim/director';

/** What the game screen needs, whether the game runs on the server or in this tab. */
export interface GameSource {
  kind: 'net' | 'local' | 'mock';
  subscribe(l: () => void): () => void;
  getView(): GameView | null;
  getChat(): ChatMessage[];
  getPending(): Record<number, ActionType>;
  onFeed(l: (item: FeedItem) => void): () => void;
  act(action: Action): number;
  chat(text: string): void;
  isHost(): boolean;
  rematch(): void;
  leave(): void;
  roomCode(): string | null;
}

export const netSource: GameSource = {
  kind: 'net',
  subscribe: net.subscribe,
  getView: () => net.state.view,
  getChat: () => net.state.chat,
  getPending: () => net.state.pending,
  onFeed: (l) => net.onFeed(l),
  act: (a) => net.act(a),
  chat: (t) => net.chat(t),
  isHost: () => !!net.state.room && net.state.room.hostId === net.state.you,
  rematch: () => net.rematch(),
  leave: () => net.leaveRoom(),
  roomCode: () => net.state.room?.code ?? null,
};

export function useSource<T>(src: GameSource, sel: (s: GameSource) => T): T {
  return useSyncExternalStore(
    src.subscribe,
    () => sel(src),
    () => sel(src),
  );
}

/** The view the board shows: lags the truth while events animate. */
export function useDirectedView(src: GameSource): { shown: GameView | null; director: Director } {
  const director = useMemo(() => new Director(), [src]);
  const [shown, setShown] = useState<GameView | null>(() => src.getView());
  useEffect(() => {
    director.reset(src.getView());
    const unsub1 = director.subscribe(setShown);
    const unsub2 = src.onFeed((item) => director.push(item));
    return () => {
      unsub1();
      unsub2();
    };
  }, [director, src]);
  return { shown, director };
}

export function useMedia(q: string): boolean {
  return useSyncExternalStore(
    (l) => {
      const m = window.matchMedia(q);
      m.addEventListener('change', l);
      return () => m.removeEventListener('change', l);
    },
    () => window.matchMedia(q).matches,
    () => false,
  );
}

export type Layout = 'wide' | 'mid' | 'phone' | 'phoneLand';
export function useLayout(): Layout {
  const wide = useMedia('(min-width: 1100px) and (min-height: 620px)');
  const short = useMedia('(max-height: 520px)');
  const narrow = useMedia('(max-width: 720px)');
  if (wide) return 'wide';
  if (short) return 'phoneLand';
  if (narrow) return 'phone';
  return 'mid';
}

export function useNow(intervalMs = 250, active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs, active]);
  return now;
}

export function isMe(view: GameView | null, id: PlayerId) {
  return !!view && view.me === id;
}

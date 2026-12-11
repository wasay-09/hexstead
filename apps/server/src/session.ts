import type { PlayerId, ServerMsg } from './types';
import { WindowLimiter } from './util';

/** A transport connection (a WebSocket in production, a stub in unit tests). */
export interface Conn {
  readonly id: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface Session {
  token: string;
  clientId: string;
  name: string;
  /** Room the session is a member of (as player or spectator). */
  roomCode: string | null;
  /** Seat in that room; null while spectating or not in a room. */
  seatId: PlayerId | null;
  conn: Conn | null;
  lastSeen: number;
  chatLimiter: WindowLimiter;
}

export function sendTo(session: Session | null | undefined, msg: ServerMsg): void {
  const conn = session?.conn;
  if (!conn) return;
  try {
    conn.send(JSON.stringify(msg));
  } catch {
    /* socket already closing */
  }
}

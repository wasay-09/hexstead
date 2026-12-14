// WebSocket protocol between apps/web and apps/server. JSON messages.
import type { Action, BotLevel, GameEvent, GameSettings, GameView, PlayerColor, PlayerId } from './types';

export interface RoomPlayer {
  id: PlayerId; // seat id inside the room, e.g. "p0"
  name: string;
  color: PlayerColor;
  isHost: boolean;
  ready: boolean;
  connected: boolean;
  /** Set for computer players (always ready and connected). */
  bot?: BotLevel;
}

export interface RoomInfo {
  code: string; // short shareable code, e.g. "K7QX2"
  hostId: PlayerId;
  settings: GameSettings;
  players: RoomPlayer[];
  status: 'lobby' | 'playing' | 'finished';
  spectators: number;
}

export interface PublicRoomSummary {
  code: string;
  hostName: string;
  players: number;
  maxPlayers: number;
  settings: Pick<GameSettings, 'mode' | 'map' | 'victoryPoints' | 'dice'>;
}

export interface ChatMessage {
  id: string;
  from: PlayerId | 'system';
  name: string;
  text: string;
  at: number;
}

export type ClientMsg =
  /** Resume a session (token from localStorage). Sent first on every connect. */
  | { t: 'hello'; token: string | null; name?: string }
  | { t: 'createRoom'; name: string; settings?: Partial<GameSettings> }
  | { t: 'joinRoom'; code: string; name: string }
  | { t: 'spectate'; code: string }
  | { t: 'leaveRoom' }
  | { t: 'listRooms' }
  | { t: 'updateSettings'; settings: Partial<GameSettings> } // host only, lobby only
  | { t: 'setColor'; color: PlayerColor }
  | { t: 'setReady'; ready: boolean }
  | { t: 'kick'; player: PlayerId } // host only (also removes a bot)
  | { t: 'addBot'; level: BotLevel } // host only, lobby only
  | { t: 'setBotLevel'; player: PlayerId; level: BotLevel } // host only, lobby only
  | { t: 'startGame' } // host only
  | { t: 'action'; action: Action; seq: number }
  | { t: 'chat'; text: string }
  | { t: 'rematch' }; // host only, after game over: back to lobby with same players

export type ServerMsg =
  | { t: 'welcome'; token: string; clientId: string }
  | { t: 'error'; message: string; seq?: number }
  | { t: 'rooms'; rooms: PublicRoomSummary[] }
  | { t: 'room'; room: RoomInfo; you: PlayerId | null }
  | { t: 'leftRoom' }
  /** Full snapshot (on join/reconnect and after each action). */
  | { t: 'game'; view: GameView }
  /** Redacted events of the last action, sent before the matching `game` snapshot. */
  | { t: 'events'; events: GameEvent[] }
  | { t: 'actionAck'; seq: number; ok: boolean; error?: string }
  | { t: 'chat'; message: ChatMessage }
  | { t: 'chatHistory'; messages: ChatMessage[] };

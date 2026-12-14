// Sounds that follow the clock or the chat rather than game events:
// timer ticks in the last seconds of *your* timer, and a soft tick for chat.
import { useEffect, useRef } from 'react';
import type { ChatMessage, GameView } from '../game/types';
import { timedPlayers } from '../game/status';
import { sound } from './sound';

const TICK_FROM = 5;

export function useGameSounds(view: GameView, chat: ChatMessage[]) {
  const me = view.me;
  const deadline = view.deadline;
  const mine = !!me && !!deadline && view.phase !== 'gameOver' && timedPlayers(view).includes(me);

  useEffect(() => {
    if (!mine || !deadline) return;
    let last = Math.ceil((deadline - Date.now()) / 1000);
    const t = setInterval(() => {
      const left = Math.ceil((deadline - Date.now()) / 1000);
      if (left < last && left >= 1 && left <= TICK_FROM) sound.play('tick', { urgent: left === 1 });
      last = left;
      if (left <= 0) clearInterval(t);
    }, 100);
    return () => clearInterval(t);
  }, [mine, deadline]);

  const lastId = useRef<string | null>(chat.length ? chat[chat.length - 1].id : null);
  useEffect(() => {
    const last = chat[chat.length - 1];
    if (!last || last.id === lastId.current) return;
    lastId.current = last.id;
    if (last.from !== me && last.from !== 'system') sound.play('chat');
  }, [chat, me]);
}

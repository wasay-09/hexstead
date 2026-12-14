import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bot, Route, Shield, WifiOff, Layers, ScrollText, Trash2 } from 'lucide-react';
import type { BotLevel, GameView, PublicPlayer } from '../game/types';
import { anchors } from '../anim/fx';
import { Avatar } from '../ui/controls';
import { ARMY_LABEL, ROAD_LABEL } from '../game/labels';
import { timedPlayers } from '../game/status';
import { useNet } from '../net/client';

const BOT_LEVEL_LABEL: Record<BotLevel, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

/** Bot level of a seat (from the room info; null for humans and in local games). */
function useBotLevel(id: string): BotLevel | null {
  return useNet((s) => s.room?.players.find((p) => p.id === id)?.bot ?? null);
}

function BotBadge({ level, size }: { level: BotLevel; size: number }) {
  return (
    <span className="pbot" title={`Bot · ${BOT_LEVEL_LABEL[level]}`} aria-label={`Bot, ${BOT_LEVEL_LABEL[level]}`} role="img">
      <Bot size={size} />
    </span>
  );
}

/** Changes key when the number goes up, so a CSS bump replays. */
export function useBump(value: number): number {
  const prev = useRef(value);
  const [k, setK] = useState(0);
  useEffect(() => {
    if (value > prev.current) setK((x) => x + 1);
    prev.current = value;
  }, [value]);
  return k;
}

export function TimerRing({ deadline, totalMs, size }: { deadline: number | null; totalMs: number; size: number }) {
  const ref = useRef<SVGCircleElement>(null);
  const [urgent, setUrgent] = useState(false);
  const r = size / 2 - 2;
  const C = 2 * Math.PI * r;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !deadline) return;
    const remaining = Math.max(0, deadline - Date.now());
    const total = Math.max(remaining, totalMs);
    const start = C * (1 - remaining / total);
    el.style.strokeDashoffset = String(start);
    const a = el.animate([{ strokeDashoffset: start }, { strokeDashoffset: C }], { duration: remaining, easing: 'linear', fill: 'forwards' });
    setUrgent(remaining < 10000);
    const t = setTimeout(() => setUrgent(true), Math.max(0, remaining - 10000));
    return () => {
      a.cancel();
      clearTimeout(t);
    };
  }, [deadline, totalMs, C]);
  if (!deadline) return null;
  return (
    <svg className={`timer-ring ${urgent ? 'is-urgent' : ''}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} className="timer-ring__track" />
      <circle ref={ref} cx={size / 2} cy={size / 2} r={r} className="timer-ring__bar" strokeDasharray={C} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    </svg>
  );
}

function timerTotal(view: GameView): number {
  const t = view.settings.turnTimer;
  if (view.settings.mode === 'rush') return 15000;
  if (Object.keys(view.pendingDiscards).length || ['moveRobber', 'steal', 'roadBuilding', 'specialBuild'].includes(view.phase)) return Math.max(15, t / 2) * 1000;
  return (t || 60) * 1000;
}

function Stat({ icon, value, label, anchor, bump }: { icon: React.ReactNode; value: number | string; label: string; anchor?: string; bump?: number }) {
  return (
    <span className="pstat" title={label} aria-label={`${label}: ${value}`} ref={anchor ? anchors.ref(anchor) : undefined}>
      {icon}
      <span key={bump} className={`num ${bump ? 'bump' : ''}`}>
        {value}
      </span>
    </span>
  );
}

export function PlayerRow({ view, p, compact, badge }: { view: GameView; p: PublicPlayer; compact?: boolean; badge?: React.ReactNode }) {
  const active = timedPlayers(view).includes(p.id) || (view.phase !== 'rush' && view.players[view.currentPlayer]?.id === p.id && view.phase !== 'gameOver');
  const mine = p.id === view.me;
  const cardsBump = useBump(p.resourceCount);
  const devBump = useBump(p.devCardCount);
  const vp = mine && view.hand ? view.hand.victoryPoints : p.publicVictoryPoints;
  const owes = view.pendingDiscards[p.id];
  const showTimer = !!view.deadline && timedPlayers(view).includes(p.id);
  const avatarSize = compact ? 30 : 40;
  const bot = useBotLevel(p.id);
  const name = bot ? p.name.replace(/ \(bot\)$/, '') : p.name;

  if (compact) {
    return (
      <li className={`pchip ${active ? 'is-active' : ''} ${mine ? 'is-me' : ''} ${!p.connected ? 'is-offline' : ''}`} style={{ ['--pc' as string]: `var(--pc-${p.color})` }}>
        <span className="pchip__avatar">
          <Avatar name={p.name} color={p.color} size={avatarSize} dim={!p.connected} />
          {showTimer && <TimerRing deadline={view.deadline} totalMs={timerTotal(view)} size={avatarSize + 8} />}
          {badge}
          {!p.connected && <WifiOff className="pchip__off" size={12} aria-label="Disconnected" />}
        </span>
        <span className="pchip__body">
          <span className="pchip__name">
            {bot && <BotBadge level={bot} size={11} />}
            {mine ? 'You' : name}
          </span>
          <span className="pchip__stats">
            <Stat icon={<Layers size={12} />} value={p.resourceCount} label="Resource cards" anchor={mine ? undefined : `player:${p.id}`} bump={cardsBump} />
            <Stat icon={<ScrollText size={12} />} value={p.devCardCount} label="Development cards" bump={devBump} />
          </span>
        </span>
        <span className="pchip__vp num" aria-label={`${vp} points`}>
          {vp}
        </span>
        {(p.hasLongestRoad || p.hasLargestArmy) && (
          <span className="pchip__badges">
            {p.hasLongestRoad && <Route size={11} aria-label={ROAD_LABEL} />}
            {p.hasLargestArmy && <Shield size={11} aria-label={ARMY_LABEL} />}
          </span>
        )}
        {owes ? <span className="pchip__owes">−{owes}</span> : null}
      </li>
    );
  }

  return (
    <li className={`prow ${active ? 'is-active' : ''} ${mine ? 'is-me' : ''} ${!p.connected ? 'is-offline' : ''}`} style={{ ['--pc' as string]: `var(--pc-${p.color})` }}>
      <span className="prow__avatar">
        <Avatar name={p.name} color={p.color} size={avatarSize} dim={!p.connected} />
        {showTimer && <TimerRing deadline={view.deadline} totalMs={timerTotal(view)} size={avatarSize + 10} />}
        {badge}
      </span>
      <span className="prow__main">
        <span className="prow__name">
          <span className="prow__nametext">{name}</span>
          {bot && <BotBadge level={bot} size={12} />}
          {mine && <span className="chip chip--accent">you</span>}
          {!p.connected && (
            <span className="prow__offline">
              <WifiOff size={12} /> away
            </span>
          )}
        </span>
        <span className="prow__stats">
          <Stat icon={<Layers size={13} />} value={p.resourceCount} label="Resource cards" anchor={`player:${p.id}`} bump={cardsBump} />
          <Stat icon={<ScrollText size={13} />} value={p.devCardCount} label="Development cards" bump={devBump} />
          <Stat icon={<Shield size={13} />} value={p.playedKnights} label="Rangers played" />
          <Stat icon={<Route size={13} />} value={p.longestRoadLength} label="Longest road length" />
        </span>
        {(p.hasLongestRoad || p.hasLargestArmy || owes) && (
          <span className="prow__badges">
            {p.hasLongestRoad && (
              <span className="award award--road">
                <Route size={12} /> {ROAD_LABEL}
              </span>
            )}
            {p.hasLargestArmy && (
              <span className="award award--army">
                <Shield size={12} /> {ARMY_LABEL}
              </span>
            )}
            {owes ? (
              <span className="award award--warn">
                <Trash2 size={12} /> discarding {owes}
              </span>
            ) : null}
          </span>
        )}
      </span>
      <span className="prow__vp" aria-label={`${vp} points${mine && vp !== p.publicVictoryPoints ? ' including hidden landmarks' : ''}`}>
        <span className="prow__vpnum display num">{vp}</span>
        <span className="prow__vplabel">pts</span>
      </span>
    </li>
  );
}

export function PlayersPanel({ view, compact, badges }: { view: GameView; compact?: boolean; badges?: Record<string, React.ReactNode> }) {
  // seat order, starting from me so my row is predictable
  return (
    <ul className={compact ? 'pstrip' : 'plist'} aria-label="Players" ref={anchors.ref('players') as unknown as React.Ref<HTMLUListElement>}>
      {view.players.map((p) => (
        <PlayerRow key={p.id} view={view} p={p} compact={compact} badge={badges?.[p.id]} />
      ))}
    </ul>
  );
}

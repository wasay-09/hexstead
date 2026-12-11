import { useEffect, type ReactNode } from 'react';
import { ArrowLeftRight, Dices, Hourglass, Hammer, ScrollText, SkipForward, Zap } from 'lucide-react';
import type { Action, ActionType, GameView, PlayerColor, ResourceCounts } from '../game/types';
import { RESOURCES } from '../game/types';
import { COSTS, type Abilities } from '../game/engine';
import { CityGlyph, RoadGlyph, SettlementGlyph, resBg } from '../ui/art';
import { RESOURCE_LABEL } from '../game/labels';
import { Spinner } from '../ui/controls';

export type BuildMode = 'road' | 'settlement' | 'city' | null;

function CostDots({ cost }: { cost: ResourceCounts }) {
  const dots: string[] = [];
  for (const r of RESOURCES) for (let i = 0; i < cost[r]; i++) dots.push(r);
  return (
    <span className="cost-dots" aria-hidden="true">
      {dots.map((r, i) => (
        <i key={i} style={{ background: resBg(r as (typeof RESOURCES)[number]) }} />
      ))}
    </span>
  );
}
function costText(cost: ResourceCounts) {
  return RESOURCES.filter((r) => cost[r])
    .map((r) => `${cost[r]} ${RESOURCE_LABEL[r]}`)
    .join(', ');
}

function ABtn({
  label,
  icon,
  onClick,
  disabled,
  pressed,
  busy,
  cost,
  hint,
  tone,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  busy?: boolean;
  cost?: ResourceCounts;
  hint?: string;
  tone?: 'primary' | 'ink';
}) {
  return (
    <button
      type="button"
      className={`abtn ${tone ? `abtn--${tone}` : ''} ${pressed ? 'is-pressed' : ''}`}
      onClick={onClick}
      disabled={disabled || busy}
      aria-pressed={pressed === undefined ? undefined : pressed}
      aria-busy={busy || undefined}
      title={`${label}${cost ? ` (${costText(cost)})` : ''}${hint ? ` [${hint}]` : ''}`}
    >
      <span className="abtn__icon">{busy ? <Spinner size={18} /> : icon}</span>
      <span className="abtn__label">{label}</span>
      {cost && <CostDots cost={cost} />}
    </button>
  );
}

export interface ActionBarProps {
  view: GameView;
  can: Abilities;
  mode: BuildMode;
  setMode: (m: BuildMode) => void;
  act: (a: Action) => void;
  pending: Set<ActionType>;
  onTrade: () => void;
  myColor: PlayerColor;
  compact?: boolean;
}

export function ActionBar({ view, can, mode, setMode, act, pending, onTrade, myColor, compact }: ActionBarProps) {
  const rush = view.settings.mode === 'rush';
  const me = view.me;
  const ink = `var(--pc-${myColor}-ink)`;
  const col = `var(--pc-${myColor})`;
  const toggle = (m: Exclude<BuildMode, null>) => setMode(mode === m ? null : m);
  const votes = view.rush?.votes.length ?? 0;
  const needed = view.players.filter((p) => p.connected).length;
  const iVoted = !!me && !!view.rush?.votes.includes(me);

  // desktop shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, [role="dialog"]') || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'r' && can.canRoll) act({ type: 'rollDice' });
      else if (k === 'e' && can.canEndTurn) act({ type: 'endTurn' });
      else if (k === '1' && can.canBuildRoad) toggle('road');
      else if (k === '2' && can.canBuildSettlement) toggle('settlement');
      else if (k === '3' && can.canBuildCity) toggle('city');
      else if (k === '4' && can.canBuyDevCard) act({ type: 'buyDevCard' });
      else if (k === 't' && (can.canBankTrade || can.canOfferTrade)) onTrade();
      else if (k === 'v' && can.canVoteRoll) act({ type: 'voteRoll' });
      else if (k === 'escape') setMode(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const primary = can.canRoll ? (
    <ABtn tone="primary" label="Roll" icon={<Dices size={22} />} onClick={() => act({ type: 'rollDice' })} busy={pending.has('rollDice')} hint="R" />
  ) : rush ? (
    <ABtn
      tone={iVoted ? 'ink' : 'primary'}
      label={iVoted ? `Voted ${votes}/${needed}` : `Roll now ${votes}/${needed}`}
      icon={<Zap size={20} />}
      onClick={() => act({ type: 'voteRoll' })}
      disabled={!can.canVoteRoll}
      busy={pending.has('voteRoll')}
      hint="V"
    />
  ) : (
    <ABtn
      tone={can.canEndTurn ? 'primary' : undefined}
      label={view.phase === 'specialBuild' ? 'Finish' : 'End turn'}
      icon={<SkipForward size={20} />}
      onClick={() => {
        setMode(null);
        act({ type: 'endTurn' });
      }}
      disabled={!can.canEndTurn}
      busy={pending.has('endTurn')}
      hint="E"
    />
  );

  return (
    <div className={`abar ${compact ? 'abar--compact' : ''}`} role="toolbar" aria-label="Actions">
      <ABtn label="Road" icon={<RoadGlyph color={col} ink={ink} size={22} />} onClick={() => toggle('road')} disabled={!can.canBuildRoad} pressed={mode === 'road'} cost={COSTS.road} hint="1" busy={pending.has('placeRoad') && mode === null} />
      <ABtn
        label="Settle"
        icon={<SettlementGlyph color={col} ink={ink} size={22} />}
        onClick={() => toggle('settlement')}
        disabled={!can.canBuildSettlement}
        pressed={mode === 'settlement'}
        cost={COSTS.settlement}
        hint="2"
      />
      <ABtn label="City" icon={<CityGlyph color={col} ink={ink} size={22} />} onClick={() => toggle('city')} disabled={!can.canBuildCity} pressed={mode === 'city'} cost={COSTS.city} hint="3" />
      <ABtn label="Card" icon={<ScrollText size={20} />} onClick={() => act({ type: 'buyDevCard' })} disabled={!can.canBuyDevCard} busy={pending.has('buyDevCard')} cost={COSTS.devCard} hint="4" />
      <ABtn label="Trade" icon={<ArrowLeftRight size={20} />} onClick={onTrade} disabled={!(can.canBankTrade || can.canOfferTrade)} hint="T" />
      {view.settings.map === 'extended' && !rush && view.me && view.players[view.currentPlayer]?.id !== view.me && (
        <ABtn
          label={view.specialBuildQueue.includes(view.me) ? 'Queued' : 'Build break'}
          icon={view.specialBuildQueue.includes(view.me) ? <Hourglass size={20} /> : <Hammer size={20} />}
          onClick={() => act({ type: 'requestSpecialBuild' })}
          disabled={!can.canRequestSpecialBuild}
          busy={pending.has('requestSpecialBuild')}
        />
      )}
      <span className="abar__sep" aria-hidden="true" />
      {primary}
    </div>
  );
}

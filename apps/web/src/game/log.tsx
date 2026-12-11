import type { ReactNode } from 'react';
import type { ActionType, GameEvent, GameView, PlayerId, Resource, ResourceCounts } from './types';
import { RESOURCES } from './types';
import { ResIcon } from '../ui/art';
import { DEV_LABEL, RESOURCE_LABEL, ROAD_LABEL, ARMY_LABEL } from './labels';
import { totalCards } from './engine';

export function Who({ view, id }: { view: GameView; id: PlayerId }) {
  const p = view.players.find((x) => x.id === id);
  if (!p) return <b>someone</b>;
  return (
    <b className={`who who--${p.color}`}>
      {id === view.me ? 'You' : p.name}
    </b>
  );
}

export function Cards({ counts }: { counts: ResourceCounts | Partial<ResourceCounts> }) {
  const parts = RESOURCES.filter((r) => (counts[r] ?? 0) > 0);
  if (!parts.length) return <span>nothing</span>;
  return (
    <span className="cards-inline">
      {parts.map((r) => (
        <span key={r} className="cards-inline__item">
          {(counts[r] ?? 0) > 1 && <span className="num">{counts[r]}×</span>}
          <ResIcon resource={r} size={16} />
        </span>
      ))}
    </span>
  );
}

function Res({ r, n }: { r: Resource; n?: number }) {
  return (
    <span className="cards-inline__item">
      {n && n > 1 ? <span className="num">{n}×</span> : null}
      <ResIcon resource={r} size={16} />
    </span>
  );
}

const ACTION_WORDS: Partial<Record<ActionType, string>> = {
  rollDice: 'rolled',
  endTurn: 'ended the turn',
  placeSettlement: 'placed a settlement',
  placeRoad: 'placed a road',
  discard: 'discarded',
  moveRobber: 'moved the bandit',
  steal: 'picked a target',
};

/** One log line in our own words; null = not worth a line. */
export function describe(view: GameView, e: GameEvent): ReactNode | null {
  const W = (id: PlayerId) => <Who view={view} id={id} />;
  const me = view.me;
  switch (e.type) {
    case 'gameStarted':
      return <>The island awaits. Place your first homestead.</>;
    case 'turnStarted':
      return null;
    case 'diceRolled': {
      const s = e.dice[0] + e.dice[1];
      return (
        <>
          {W(e.player)} rolled <span className={`roll-chip ${s === 7 ? 'roll-chip--seven' : ''}`}>{s}</span>
        </>
      );
    }
    case 'resourcesProduced': {
      const by = new Map<PlayerId, Partial<ResourceCounts>>();
      for (const p of e.payouts) {
        const c = by.get(p.player) ?? {};
        c[p.resource] = (c[p.resource] ?? 0) + p.count;
        by.set(p.player, c);
      }
      if (!by.size && !e.blocked.length) return <>Nobody collected anything.</>;
      return (
        <>
          {[...by.entries()].map(([pid, c], i) => (
            <span key={pid}>
              {i > 0 && ' · '}
              {W(pid)} got <Cards counts={c} />
            </span>
          ))}
          {e.blocked.length > 0 && <span className="muted">{by.size ? ' · ' : ''}the bandit held back a tile</span>}
        </>
      );
    }
    case 'setupResources': {
      const c: Partial<ResourceCounts> = {};
      for (const p of e.payouts) c[p.resource] = (c[p.resource] ?? 0) + p.count;
      return (
        <>
          {W(e.player)} started with <Cards counts={c} />
        </>
      );
    }
    case 'built': {
      const what = e.piece === 'road' ? 'a road' : e.piece === 'settlement' ? 'a settlement' : 'a city';
      return (
        <>
          {W(e.player)} {e.piece === 'city' ? 'upgraded to' : 'built'} {what}
          {e.free && e.piece === 'road' && view.phase !== 'setup' ? <span className="muted"> (free)</span> : null}
        </>
      );
    }
    case 'discardRequired': {
      const ids = Object.keys(e.players);
      if (!ids.length) return null;
      return (
        <>
          Seven! {ids.map((id, i) => (
            <span key={id}>
              {i > 0 && ', '}
              {W(id)} ({e.players[id]})
            </span>
          ))}{' '}
          must discard.
        </>
      );
    }
    case 'discarded':
      return (
        <>
          {W(e.player)} discarded {e.resources ? <Cards counts={e.resources} /> : <span className="num">{e.count} cards</span>}
        </>
      );
    case 'robberMoved':
      return (
        <>
          {W(e.player)} sent the bandit to{' '}
          <b>
            {(() => {
              const t = view.board.tiles[e.tile];
              return t ? `${t.kind === 'desert' ? 'the dunes' : RESOURCE_LABEL[t.kind as Resource]}${t.number ? ` ${t.number}` : ''}` : 'a tile';
            })()}
          </b>
        </>
      );
    case 'stolen':
      return (
        <>
          {W(e.thief)} took {e.resource ? <Res r={e.resource} /> : 'a card'} from {W(e.victim)}
        </>
      );
    case 'nothingToSteal':
      return <>{W(e.player)} found nobody to rob.</>;
    case 'devCardBought':
      return (
        <>
          {W(e.player)} bought a development card{e.card && e.player === me ? <> ({DEV_LABEL[e.card]})</> : null}
        </>
      );
    case 'devCardPlayed':
      return (
        <>
          {W(e.player)} played <b>{DEV_LABEL[e.card]}</b>
        </>
      );
    case 'yearOfPlenty': {
      const c: Partial<ResourceCounts> = {};
      for (const r of e.resources) c[r] = (c[r] ?? 0) + 1;
      return (
        <>
          {W(e.player)} took <Cards counts={c} /> from the bank
        </>
      );
    }
    case 'monopoly':
      return (
        <>
          {W(e.player)} cornered the market: <Res r={e.resource} n={e.total} /> collected
        </>
      );
    case 'bankTraded':
      return (
        <>
          {W(e.player)} traded <Cards counts={e.give} /> → <Cards counts={e.get} /> with the bank
        </>
      );
    case 'tradeOffered':
      return e.offer.counterTo ? (
        <>
          {W(e.offer.from)} countered: <Cards counts={e.offer.give} /> for <Cards counts={e.offer.get} />
        </>
      ) : (
        <>
          {W(e.offer.from)} offered <Cards counts={e.offer.give} /> for <Cards counts={e.offer.get} />
        </>
      );
    case 'tradeResponded':
      return null;
    case 'tradeCompleted':
      return (
        <>
          {W(e.from)} and {W(e.to)} swapped <Cards counts={e.give} /> ⇄ <Cards counts={e.get} />
        </>
      );
    case 'tradeCancelled':
      return null;
    case 'longestRoad':
      return e.player ? (
        <>
          {W(e.player)} {e.player === me ? 'hold' : 'holds'} the <b>{ROAD_LABEL}</b> ({e.length})
        </>
      ) : (
        <>Nobody holds the {ROAD_LABEL} now.</>
      );
    case 'largestArmy':
      return e.player ? (
        <>
          {W(e.player)} {e.player === me ? 'lead' : 'leads'} the <b>{ARMY_LABEL}</b> ({e.knights} rangers)
        </>
      ) : null;
    case 'turnEnded':
      return null;
    case 'autoAction':
      return (
        <span className="muted">
          Time ran out: {W(e.player)} {ACTION_WORDS[e.action] ?? 'acted'} automatically.
        </span>
      );
    case 'specialBuildRequested':
      return <>{W(e.player)} asked for a build break.</>;
    case 'specialBuildStarted':
      return <>Build break for {W(e.player)}.</>;
    case 'rollVoted':
      return (
        <span className="muted">
          {W(e.player)} wants to roll ({e.votes}/{e.needed})
        </span>
      );
    case 'robberTurn':
      return (
        <>
          {W(e.player)} {e.player === me ? 'move' : 'moves'} the bandit{e.reason === 'knight' ? ' (ranger)' : ''}.
        </>
      );
    case 'friendlyRobberNoTiles':
      return <span className="muted">No tile is open to the bandit, so it stays put.</span>;
    case 'bankShortage':
      return (
        <span className="muted">
          The bank is short of <Res r={e.resource} />, so it stays put.
        </span>
      );
    case 'gameOver':
      return (
        <>
          {W(e.winner)} {e.winner === me ? 'win' : 'wins'} the island!
        </>
      );
  }
  return null;
}

export function handSummary(c: ResourceCounts | null) {
  return totalCards(c);
}

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, MessageSquare, Hammer } from 'lucide-react';
import type { Action, DevCard, GameView, TradeOffer } from '../game/types';
import { Board, type TargetSet } from '../board/Board';
import { FxOverlay, DiceTray } from '../anim/Overlay';
import { useDirectedView, useLayout, useSource, type GameSource } from '../game/source';
import {
  currentPlayerId,
  legalCityVertices,
  legalRoadEdges,
  legalRobberTiles,
  legalSettlementVertices,
  robberCandidates,
  whatCanIDo,
  playerById,
} from '../game/engine';
import { statusLine } from '../game/status';
import { PlayersPanel } from '../game-ui/Players';
import { Hand } from '../game-ui/Hand';
import { ActionBar, type BuildMode } from '../game-ui/ActionBar';
import { Offers, TradeComposer, hasVisibleOffers, type ComposerSeed } from '../game-ui/Trade';
import { DiscardDialog, MonopolyDialog, PlentyDialog, StealDialog } from '../game-ui/Dialogs';
import { BankPanel, ChatBox, DiscardLock, LogChat, LogList, RushHud, useUnread } from '../game-ui/Panels';
import { GameOver } from '../game-ui/GameOver';
import { Dialog, Segmented, Sheet } from '../ui/controls';
import { LogoMark } from '../ui/art';
import { anchors } from '../anim/fx';
import type { AutoLogEntry } from '../anim/director';
import '../styles/game.css';

export default function GameScreen({ source, extraTop, onLeave }: { source: GameSource; extraTop?: ReactNode; onLeave: () => void }) {
  const truth = useSource(source, (s) => s.getView());
  const chat = useSource(source, (s) => s.getChat());
  const pendingMap = useSource(source, (s) => s.getPending());
  const { shown: directed, director } = useDirectedView(source);
  const autoLog = useSyncExternalStore(director.subscribeAuto, () => director.autoLog);
  const shown = directed ?? truth;
  if (!truth || !shown) {
    return (
      <div className="game-loading">
        <LogoMark size={56} />
        <p className="muted">Laying out the island…</p>
      </div>
    );
  }
  return <GameInner source={source} truth={truth} shown={shown} autoLog={autoLog} chat={chat} pendingMap={pendingMap} extraTop={extraTop} onLeave={onLeave} />;
}

function GameInner({
  source,
  truth,
  shown,
  autoLog,
  chat,
  pendingMap,
  extraTop,
  onLeave,
}: {
  source: GameSource;
  truth: GameView;
  shown: GameView;
  autoLog: AutoLogEntry[];
  chat: ReturnType<GameSource['getChat']>;
  pendingMap: ReturnType<GameSource['getPending']>;
  extraTop?: ReactNode;
  onLeave: () => void;
}) {
  const layout = useLayout();
  const wide = layout === 'wide';
  const me = truth.me;
  const myPlayer = playerById(truth, me);
  const myColor = myPlayer?.color ?? 'white';
  const rush = truth.settings.mode === 'rush';
  const pending = useMemo(() => new Set(Object.values(pendingMap)), [pendingMap]);
  const can = useMemo(() => {
    const c = whatCanIDo(truth, me ?? '');
    // setup placements are driven by the board, not the build buttons
    return truth.phase === 'setup' ? { ...c, canBuildRoad: false, canBuildSettlement: false, canBuildCity: false } : c;
  }, [truth, me]);
  const lastDice = useMemo(() => {
    if (shown.dice) return shown.dice;
    for (let i = shown.log.length - 1; i >= 0; i--) {
      const e = shown.log[i].event;
      if (e.type === 'diceRolled') return e.dice;
    }
    return null;
  }, [shown.dice, shown.log]);

  const [mode, setMode] = useState<BuildMode>(null);
  const [composer, setComposer] = useState<ComposerSeed | null>(null);
  const [plenty, setPlenty] = useState(false);
  const [mono, setMono] = useState(false);
  const [sheet, setSheet] = useState<null | 'log' | 'chat'>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [sheetTab, setSheetTab] = useState<'log' | 'chat'>('log');

  const act = useCallback((a: Action) => source.act(a), [source]);

  // drop a build mode we can no longer use
  useEffect(() => {
    if (mode === 'road' && !can.canBuildRoad) setMode(null);
    if (mode === 'settlement' && !can.canBuildSettlement) setMode(null);
    if (mode === 'city' && !can.canBuildCity) setMode(null);
  }, [mode, can]);

  // close the trade composer when trading becomes impossible
  useEffect(() => {
    if (composer && !composer.counterTo && !(can.canBankTrade || can.canOfferTrade)) setComposer(null);
  }, [composer, can]);

  // Prompts that react to what just happened (bandit targets, setup spots, discard/steal dialogs,
  // status line) follow the *shown* view, so a seven isn't given away while the dice still tumble.
  // `shown` catches up with the snapshot as soon as the animation batch finishes.
  const shownCur = currentPlayerId(shown);
  const forced: { targets: TargetSet; label: string } | null = useMemo(() => {
    if (!me) return null;
    const v = shown;
    const cur = shownCur;
    if (Object.keys(v.pendingDiscards).length) return null;
    if (v.phase === 'setup' && cur === me && v.setup) {
      return v.setup.step === 'settlement'
        ? { targets: { kind: 'vertex', ids: legalSettlementVertices(v, me), piece: 'settlement' }, label: 'Settle here' }
        : { targets: { kind: 'edge', ids: legalRoadEdges(v, me) }, label: 'Build road' };
    }
    if (!rush && v.phase === 'moveRobber' && cur === me) return { targets: { kind: 'tile', ids: legalRobberTiles(v, me) }, label: 'Move bandit' };
    if (rush && v.rush?.robber?.player === me && v.rush.robber.step === 'move') return { targets: { kind: 'tile', ids: legalRobberTiles(v, me) }, label: 'Move bandit' };
    if (!rush && v.phase === 'roadBuilding' && cur === me) return { targets: { kind: 'edge', ids: legalRoadEdges(v, me) }, label: 'Free road' };
    if (rush && (v.freeRoads[me] ?? 0) > 0) return { targets: { kind: 'edge', ids: legalRoadEdges(v, me) }, label: 'Free road' };
    return null;
  }, [shown, me, shownCur, rush]);

  const targets: TargetSet | null = useMemo(() => {
    if (forced) return forced.targets;
    if (!me || !mode) return null;
    if (mode === 'road') return { kind: 'edge', ids: legalRoadEdges(truth, me) };
    if (mode === 'settlement') return { kind: 'vertex', ids: legalSettlementVertices(truth, me), piece: 'settlement' };
    return { kind: 'vertex', ids: legalCityVertices(truth, me), piece: 'city' };
  }, [forced, mode, truth, me]);

  const onPick = useCallback(
    (kind: TargetSet['kind'], id: number) => {
      if (!targets) return;
      if (kind === 'vertex') act(targets.kind === 'vertex' && targets.piece === 'city' ? { type: 'placeCity', vertex: id } : { type: 'placeSettlement', vertex: id });
      else if (kind === 'edge') act({ type: 'placeRoad', edge: id });
      else act({ type: 'moveRobber', tile: id });
      if (!forced) setMode(null);
    },
    [act, targets, forced],
  );

  const onPlay = useCallback(
    (card: DevCard) => {
      if (card === 'knight') act({ type: 'playKnight' });
      else if (card === 'roadBuilding') act({ type: 'playRoadBuilding' });
      else if (card === 'yearOfPlenty') setPlenty(true);
      else if (card === 'monopoly') setMono(true);
    },
    [act],
  );

  const onCounter = useCallback((o: TradeOffer) => setComposer({ tab: 'players', give: { ...o.get }, get: { ...o.give }, counterTo: o.id, to: [o.from] }), []);
  const openTrade = useCallback(() => setComposer({ tab: can.canOfferTrade && !can.canBankTrade ? 'players' : 'bank' }), [can]);

  const owed = me ? shown.pendingDiscards[me] ?? 0 : 0;
  const stealCandidates = useMemo(() => {
    if (!me) return null;
    if (!rush && shown.phase === 'steal' && shownCur === me) return robberCandidates(shown, me, shown.robber);
    if (rush && shown.rush?.robber?.player === me && shown.rush.robber.step === 'steal') return shown.rush.robber.candidates;
    return null;
  }, [shown, me, shownCur, rush]);

  const status = statusLine(shown);
  const unread = useUnread(chat, wide || sheet === 'chat');
  const offersVisible = hasVisibleOffers(truth);
  const showOver = truth.phase === 'gameOver' && shown.phase === 'gameOver';
  const sbActive = truth.phase === 'specialBuild';

  const modeLabel = forced?.label ?? (mode === 'road' ? 'Build road' : mode === 'settlement' ? 'Build settlement' : mode === 'city' ? 'Upgrade to city' : undefined);
  const boardInsets = useMemo(() => ({ top: wide ? 56 : 52, bottom: 8 }), [wide]);

  const composerUi = composer && truth.hand && (
    <TradeComposer
      key={`${composer.tab}${composer.counterTo ?? ''}`}
      view={truth}
      seed={composer}
      act={act}
      busy={pending.has('bankTrade') || pending.has('offerTrade')}
      onDone={() => setComposer(null)}
    />
  );

  const hand = <Hand view={shown.hand ? { ...truth, hand: shown.hand } : truth} onPlay={onPlay} compact={!wide} />;
  const actionBar = me ? (
    <ActionBar view={truth} can={can} mode={forced ? null : mode} setMode={setMode} act={act} pending={pending} onTrade={openTrade} myColor={myColor} compact={!wide} />
  ) : (
    <div className="abar abar--spectator">You are watching this game.</div>
  );

  return (
    <div className={`game game--${layout} ${rush ? 'game--rush' : ''}`}>
      <header className="game__top">
        <button type="button" className="btn btn--ghost btn--icon btn--sm" onClick={() => setConfirmLeave(true)} aria-label="Leave game">
          <ArrowLeft size={18} />
        </button>
        <LogoMark size={26} />
        {source.roomCode() && <span className="game__code num">{source.roomCode()}</span>}
        <span className="game__mode chip">{rush ? 'Rush' : 'Classic'} · {truth.settings.victoryPoints} pts</span>
        <span style={{ flex: 1 }} />
        {extraTop}
        {!wide && (
          <button type="button" className="btn btn--ghost btn--sm game__logbtn" onClick={() => setSheet('log')} aria-label={`Log and chat${unread ? `, ${unread} unread` : ''}`}>
            <MessageSquare size={18} />
            {unread > 0 && <span className="unread">{unread}</span>}
          </button>
        )}
      </header>

      {wide ? (
        <aside className="game__left">
          <PlayersPanel view={shown} />
          <BankPanel view={shown} />
        </aside>
      ) : (
        <div className="game__strip">
          <PlayersPanel view={shown} compact />
        </div>
      )}

      <main className="game__board" ref={anchors.ref('board') as (el: HTMLElement | null) => void}>
        <Board view={shown} targets={targets} onPick={onPick} myColor={myColor} insets={boardInsets} pickLabel={modeLabel}>
          <div className="hud hud--top">
            <AnimatePresence mode="wait">
              <motion.div
                key={status.text}
                className={`status-pill ${status.mine ? 'is-mine' : ''}`}
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.18 }}
                role="status"
              >
                {status.mine && <span className="status-pill__dot" />}
                {status.text}
              </motion.div>
            </AnimatePresence>
          </div>
          <div className="hud hud--dice">{rush ? <RushHud view={truth} /> : null}<DiceTray dice={lastDice} size={wide ? 42 : 34} compact={!wide} /></div>
          {!wide && (
            <div className="hud hud--bank">
              <BankPanel view={shown} compact />
            </div>
          )}
          {sbActive && (
            <div className="sb-banner" role="status">
              <Hammer size={16} /> Build break · {playerById(truth, truth.specialBuilder)?.name ?? ''}
              {truth.specialBuildQueue.length > 0 && <span className="muted"> · next: {truth.specialBuildQueue.map((id) => playerById(truth, id)?.name).join(', ')}</span>}
            </div>
          )}
          {modeLabel && !forced && (
            <div className="mode-hint" role="status">
              {modeLabel}: tap a glowing spot
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => setMode(null)}>
                Cancel
              </button>
            </div>
          )}
        </Board>
      </main>

      {wide && (
        <aside className="game__right">
          {offersVisible && (
            <section className="panel panel--offers">
              <h2 className="panel__h">Trades</h2>
              <Offers view={truth} act={act} onCounter={onCounter} />
            </section>
          )}
          <section className="panel panel--logchat">
            <LogChat view={truth} extra={autoLog} chat={chat} send={(t) => source.chat(t)} unread={unread} />
          </section>
        </aside>
      )}

      <section className="game__dock">
        {!wide && offersVisible && (
          <div className="dock__offers">
            <Offers view={truth} act={act} onCounter={onCounter} />
          </div>
        )}
        <div className="dock__hand">{hand}</div>
        <div className="dock__actions">
          {actionBar}
          <DiscardLock view={shown} />
        </div>
      </section>

      {/* dialogs */}
      {owed > 0 && <DiscardDialog view={shown} owed={owed} act={act} busy={pending.has('discard')} />}
      {stealCandidates && stealCandidates.length > 0 && <StealDialog view={shown} candidates={stealCandidates} act={act} busy={pending.has('steal')} />}
      <PlentyDialog view={truth} open={plenty} onClose={() => setPlenty(false)} act={act} />
      <MonopolyDialog open={mono} onClose={() => setMono(false)} act={act} />
      {wide ? (
        <Dialog open={!!composer} onClose={() => setComposer(null)} title={composer?.counterTo ? 'Counter-offer' : 'Trade'}>
          {composerUi}
        </Dialog>
      ) : (
        <Sheet open={!!composer} onClose={() => setComposer(null)} title={composer?.counterTo ? 'Counter-offer' : 'Trade'}>
          {composerUi}
        </Sheet>
      )}
      {!wide && (
        <Sheet open={sheet !== null} onClose={() => setSheet(null)} title="Table talk">
          <Segmented
            label="Show"
            value={sheetTab}
            onChange={(t) => {
              setSheetTab(t);
              setSheet(t);
            }}
            options={[
              { value: 'log', label: 'Log' },
              { value: 'chat', label: 'Chat' },
            ]}
          />
          <div className="sheet-logchat">{sheetTab === 'log' ? <LogList view={truth} extra={autoLog} /> : <ChatBox chat={chat} send={(t) => source.chat(t)} colorOf={(id) => truth.players.find((p) => p.id === id)?.color} />}</div>
        </Sheet>
      )}
      <Dialog open={confirmLeave} onClose={() => setConfirmLeave(false)} title="Leave this game?" sub={truth.phase === 'gameOver' ? undefined : 'You can come back with the room link while the game is running.'}>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={() => setConfirmLeave(false)}>
            Stay
          </button>
          <button
            type="button"
            className="btn btn--danger"
            onClick={() => {
              setConfirmLeave(false);
              onLeave();
            }}
          >
            Leave
          </button>
        </div>
      </Dialog>

      {showOver && <GameOver view={truth} isHost={source.isHost()} onRematch={() => source.rematch()} onLeave={onLeave} />}
      <FxOverlay view={shown} />
    </div>
  );
}

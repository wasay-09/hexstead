import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Bot, Check, Copy, Crown, Link2, Plus, Share2, UserX, Lock, Eye, Info, Play, Users } from 'lucide-react';
import type { BotLevel, ChatMessage, GameSettings, PlayerColor, RoomInfo } from '../game/types';
import { PLAYER_COLORS } from '../game/types';
import { net, useNet } from '../net/client';
import { storage } from '../lib/storage';
import { netSource } from '../game/source';
import { Avatar, Segmented, Spinner, Stepper, Toggle } from '../ui/controls';
import { COLOR_LABEL, RUSH_INTERVALS, TURN_TIMERS } from '../game/labels';
import { ChatBox } from '../game-ui/Panels';
import { LogoMark } from '../ui/art';
import { ConnBadge, ThemeToggle } from './Home';
import { toast } from '../ui/toast';
import '../styles/screens.css';
// avatars, chat and log styles live with the game styles; the lobby needs them before any game loads
import '../styles/game.css';

const GameScreen = lazy(() => import('./GameScreen'));

export interface LobbyActions {
  leave(): void;
  setColor(c: PlayerColor): void;
  setReady(r: boolean): void;
  kick(id: string): void;
  start(): void;
  update(s: Partial<GameSettings>): void;
  chat(t: string): void;
  addBot?(level: BotLevel): void;
  setBotLevel?(id: string, level: BotLevel): void;
}

const BOT_LEVEL_OPTIONS: { value: BotLevel; label: string }[] = [
  { value: 'easy', label: 'Easy' },
  { value: 'medium', label: 'Medium' },
  { value: 'hard', label: 'Hard' },
];
const BOT_LEVEL_LABEL: Record<BotLevel, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

/** Bots are named "Juniper (bot)"; the badge already says it. */
export function botDisplayName(name: string): string {
  return name.replace(/ \(bot\)$/, '');
}

function SettingRow({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="setting">
      <div className="setting__text">
        <span className="setting__label">{label}</span>
        {help && <span className="setting__help">{help}</span>}
      </div>
      <div className="setting__ctl">{children}</div>
    </div>
  );
}

function SettingsPanel({ s, host, playerCount, update }: { s: GameSettings; host: boolean; playerCount: number; update: (p: Partial<GameSettings>) => void }) {
  const ro = !host;
  const rush = s.mode === 'rush';
  const sizes = s.map === 'extended' ? [5, 6] : [2, 3, 4];
  return (
    <section className="lobby__settings card" aria-labelledby="settings-h">
      <div className="lobby__sectionhead">
        <h2 id="settings-h" className="display">
          Table rules
        </h2>
        {ro && (
          <span className="chip">
            <Lock size={12} /> host decides
          </span>
        )}
      </div>
      <SettingRow label="Mode" help={rush ? 'No turns: dice roll on a timer and everyone builds at once.' : 'Players take turns in order.'}>
        <Segmented
          label="Mode"
          value={s.mode}
          disabled={ro}
          onChange={(mode) => update(mode === 'rush' ? { mode, map: 'base', maxPlayers: Math.min(4, Math.max(s.maxPlayers, playerCount, 2)), discardLimit: 9 } : { mode, discardLimit: 7 })}
          options={[
            { value: 'classic', label: 'Classic' },
            { value: 'rush', label: 'Rush' },
          ]}
        />
      </SettingRow>
      <SettingRow label="Map" help={s.map === 'extended' ? '30 tiles for 5–6 players, with build breaks between turns.' : '19 tiles for 2–4 players.'}>
        <Segmented
          label="Map"
          value={s.map}
          disabled={ro}
          onChange={(map) => update({ map, maxPlayers: map === 'extended' ? Math.max(5, Math.min(6, s.maxPlayers)) : Math.min(4, s.maxPlayers) })}
          options={[
            { value: 'base', label: 'Base' },
            { value: 'extended', label: 'Big', disabled: rush || playerCount > 6 },
          ]}
        />
      </SettingRow>
      <SettingRow label="Seats">
        <Segmented label="Seats" value={s.maxPlayers} disabled={ro} onChange={(maxPlayers) => update({ maxPlayers })} options={sizes.map((n) => ({ value: n, label: String(n), disabled: n < playerCount }))} />
      </SettingRow>
      <SettingRow label="Points to win">
        <Stepper label="Points to win" value={s.victoryPoints} min={3} max={20} disabled={ro} onChange={(victoryPoints) => update({ victoryPoints })} />
      </SettingRow>
      <SettingRow label="Hand limit on a seven" help={`Hold more than ${s.discardLimit} and you discard half.`}>
        <Stepper label="Hand limit" value={s.discardLimit} min={5} max={20} disabled={ro} onChange={(discardLimit) => update({ discardLimit })} />
      </SettingRow>
      <SettingRow label="Dice" help={s.dice === 'balanced' ? 'Balanced: rolls follow the odds closely over a game, with fewer streaks, and sevens are shared out fairly between players.' : 'Random: two plain dice. Anything can happen.'}>
        <Segmented
          label="Dice"
          value={s.dice}
          disabled={ro}
          onChange={(dice) => update({ dice })}
          options={[
            { value: 'balanced', label: 'Balanced' },
            { value: 'random', label: 'Random' },
          ]}
        />
      </SettingRow>
      <SettingRow label="Friendly bandit" help="The bandit can't block or steal from players under 3 points.">
        <Toggle label="Friendly bandit" checked={s.friendlyRobber} disabled={ro} onChange={(friendlyRobber) => update({ friendlyRobber })} />
      </SettingRow>
      {rush ? (
        <SettingRow label="Dice every" help="Seconds between automatic rolls. Everyone can vote to roll sooner.">
          <Segmented label="Dice interval" value={s.rushDiceInterval} disabled={ro} onChange={(rushDiceInterval) => update({ rushDiceInterval })} options={RUSH_INTERVALS.map((n) => ({ value: n, label: `${n}s` }))} />
        </SettingRow>
      ) : (
        <SettingRow label="Turn timer" help={s.turnTimer ? 'When time runs out the game acts for you.' : 'No clock. Be kind to each other.'}>
          <Segmented label="Turn timer" value={s.turnTimer} disabled={ro} onChange={(turnTimer) => update({ turnTimer })} options={TURN_TIMERS.map((n) => ({ value: n, label: n ? `${n}s` : 'Off' }))} />
        </SettingRow>
      )}
      <SettingRow label="Hide bank cards" help="Nobody sees how many cards the bank holds.">
        <Toggle label="Hide bank cards" checked={s.hideBankCards} disabled={ro} onChange={(hideBankCards) => update({ hideBankCards })} />
      </SettingRow>
      <SettingRow label="Private room" help={s.privateRoom ? 'Only people with the link can join.' : 'Listed on the home page for anyone.'}>
        <Toggle label="Private room" checked={s.privateRoom} disabled={ro} onChange={(privateRoom) => update({ privateRoom })} />
      </SettingRow>
    </section>
  );
}

export function LobbyView({ room, you, chat, actions }: { room: RoomInfo; you: string | null; chat: ChatMessage[]; actions: LobbyActions }) {
  const me = room.players.find((p) => p.id === you);
  const host = room.hostId === you;
  const [copied, setCopied] = useState(false);
  const link = `${location.origin}/room/${room.code}`;
  const others = room.players.filter((p) => !p.isHost);
  const notReady = others.filter((p) => !p.ready);
  const canStart = host && room.players.length >= 2 && notReady.length === 0;
  const startWhy = room.players.length < 2 ? 'Waiting for at least one more player' : notReady.length ? `Waiting for ${notReady.map((p) => p.name).join(', ')} to get ready` : '';
  const takenBy = new Map(room.players.map((p) => [p.color, p.id] as const));
  const [starting, setStarting] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = link;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Join my Hexstead table', text: `Room ${room.code}`, url: link });
      } catch {
        /* dismissed */
      }
    } else void copy();
  };

  return (
    <div className="lobby">
      <header className="topbar">
        <button type="button" className="btn btn--ghost btn--icon btn--sm" onClick={actions.leave} aria-label="Leave room">
          <ArrowLeft size={18} />
        </button>
        <LogoMark size={28} />
        <span className="topbar__title display">{host ? 'Your table' : `${room.players.find((p) => p.isHost)?.name ?? 'Host'}'s table`}</span>
        <span style={{ flex: 1 }} />
        <ConnBadge />
        <ThemeToggle />
      </header>

      <main className="lobby__main">
        <section className="lobby__invite card">
          <div className="lobby__code">
            <span className="lobby__codelabel">Room code</span>
            <span className="lobby__codeval display num" aria-label={`Room code ${room.code.split('').join(' ')}`}>
              {room.code}
            </span>
          </div>
          <div className="lobby__link">
            <Link2 size={16} className="muted" />
            <span className="lobby__linktext">{link.replace(/^https?:\/\//, '')}</span>
            <button type="button" className="btn btn--sm" onClick={copy} aria-live="polite">
              {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Copied' : 'Copy'}
            </button>
            {'share' in navigator && (
              <button type="button" className="btn btn--sm btn--ghost btn--icon" onClick={share} aria-label="Share invite link">
                <Share2 size={16} />
              </button>
            )}
          </div>
        </section>

        <section className="lobby__seats card" aria-labelledby="seats-h">
          <div className="lobby__sectionhead">
            <h2 id="seats-h" className="display">
              Players <span className="muted num">{room.players.length}/{room.settings.maxPlayers}</span>
            </h2>
            {room.spectators > 0 && (
              <span className="chip">
                <Eye size={12} /> {room.spectators} watching
              </span>
            )}
          </div>
          <ul className="seats">
            <AnimatePresence initial={false}>
              {room.players.map((p) => (
                <motion.li key={p.id} layout className={`seat ${p.id === you ? 'is-me' : ''} ${p.bot ? 'seat--bot' : ''}`} style={{ ['--pc' as string]: `var(--pc-${p.color})` }} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 20 }}>
                  <span className="seat__avatar">
                    <Avatar name={p.bot ? botDisplayName(p.name) : p.name} color={p.color} size={40} dim={!p.connected} />
                    {p.bot ? (
                      <span className="seat__botmark" aria-hidden="true">
                        <Bot size={12} />
                      </span>
                    ) : (
                      <span className={`seat__dot ${p.connected ? 'is-on' : ''}`} aria-label={p.connected ? 'online' : 'offline'} />
                    )}
                  </span>
                  <span className="seat__name">
                    <span className="seat__nametext">{p.bot ? botDisplayName(p.name) : p.name}</span>
                    {p.id === you && <span className="chip chip--accent">you</span>}
                    {p.bot && (
                      <span className="chip chip--bot" title={`Computer player, ${BOT_LEVEL_LABEL[p.bot]}`}>
                        <Bot size={12} /> bot
                      </span>
                    )}
                  </span>
                  {p.bot ? (
                    host && actions.setBotLevel ? (
                      <span className="seat__level">
                        <Segmented label={`${botDisplayName(p.name)} level`} value={p.bot} onChange={(level) => actions.setBotLevel?.(p.id, level)} options={BOT_LEVEL_OPTIONS} />
                      </span>
                    ) : (
                      <span className="seat__state seat__state--bot">{BOT_LEVEL_LABEL[p.bot]}</span>
                    )
                  ) : p.isHost ? (
                    <span className="seat__state seat__state--host">
                      <Crown size={14} /> host
                    </span>
                  ) : p.ready ? (
                    <span className="seat__state seat__state--ready">
                      <Check size={14} /> ready
                    </span>
                  ) : (
                    <span className="seat__state">not ready</span>
                  )}
                  {host && !p.isHost && (
                    <button type="button" className="btn btn--ghost btn--icon btn--sm" onClick={() => actions.kick(p.id)} aria-label={`Remove ${p.bot ? botDisplayName(p.name) : p.name}`}>
                      <UserX size={16} />
                    </button>
                  )}
                </motion.li>
              ))}
              {Array.from({ length: Math.max(0, room.settings.maxPlayers - room.players.length) }, (_, i) => (
                <motion.li key={`empty${i}`} layout className={`seat seat--empty ${i === 0 && host && actions.addBot ? 'seat--addbot' : ''}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <span className="seat__avatar seat__avatar--empty">
                    <Users size={16} />
                  </span>
                  <span className="seat__name muted">Open seat</span>
                  {i === 0 && host && actions.addBot && (
                    <span className="seat__addbot" role="group" aria-label="Add a bot">
                      <span className="seat__addbotlabel">
                        <Bot size={14} /> Add bot
                      </span>
                      {BOT_LEVEL_OPTIONS.map((o) => (
                        <button key={o.value} type="button" className="btn btn--sm" onClick={() => actions.addBot?.(o.value)} aria-label={`Add ${o.label.toLowerCase()} bot`}>
                          <Plus size={14} /> {o.label}
                        </button>
                      ))}
                    </span>
                  )}
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
          {me && (
            <div className="colors" role="radiogroup" aria-label="Your colour">
              {PLAYER_COLORS.map((c) => {
                const owner = takenBy.get(c);
                const taken = !!owner && owner !== you;
                return (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={me.color === c}
                    aria-label={`${COLOR_LABEL[c]}${taken ? ' (taken)' : ''}`}
                    className={`swatch swatch--${c} ${me.color === c ? 'is-on' : ''}`}
                    disabled={taken}
                    onClick={() => actions.setColor(c)}
                  >
                    {me.color === c && <Check size={16} />}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <SettingsPanel s={room.settings} host={host} playerCount={room.players.length} update={actions.update} />

        <section className="lobby__chat card" aria-label="Chat">
          <h2 className="display lobby__chath">Chat</h2>
          <ChatBox chat={chat} send={actions.chat} colorOf={(id) => room.players.find((p) => p.id === id)?.color} />
        </section>
      </main>

      <footer className="lobby__bar">
        {host ? (
          <>
            <span className="lobby__why">{startWhy || 'Everyone is ready.'}</span>
            <button
              type="button"
              className="btn btn--primary btn--lg"
              disabled={!canStart || starting}
              onClick={() => {
                setStarting(true);
                actions.start();
                setTimeout(() => setStarting(false), 4000);
              }}
            >
              {starting ? <Spinner /> : <Play size={18} />} Start game
            </button>
          </>
        ) : me ? (
          <>
            <span className="lobby__why">
              <Info size={14} /> The host starts the game once everyone is ready.
            </span>
            <button type="button" className={`btn btn--lg ${me.ready ? 'btn--ink' : 'btn--primary'}`} onClick={() => actions.setReady(!me.ready)} aria-pressed={me.ready}>
              <Check size={18} /> {me.ready ? 'Ready!' : "I'm ready"}
            </button>
          </>
        ) : (
          <span className="lobby__why">
            <Eye size={14} /> You are watching this table.
          </span>
        )}
      </footer>
    </div>
  );
}

function NamePrompt({ code, onDone }: { code: string; onDone: (n: string) => void }) {
  const [name, setName] = useState('');
  return (
    <div className="nameprompt">
      <form
        className="card nameprompt__card"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onDone(name.trim());
        }}
      >
        <LogoMark size={48} />
        <h1 className="display">You're invited to table {code}</h1>
        <label className="field">
          <span className="field__label">Your name</span>
          <input className="input" autoFocus value={name} maxLength={24} onChange={(e) => setName(e.target.value)} placeholder="e.g. Juniper" autoComplete="nickname" />
        </label>
        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={!name.trim()}>
          Take a seat
        </button>
      </form>
    </div>
  );
}

export default function Room() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const room = useNet((s) => s.room);
  const you = useNet((s) => s.you);
  const chat = useNet((s) => s.chat);
  const view = useNet((s) => s.view);
  const leftAt = useNet((s) => s.leftAt);
  const [name, setName] = useState(storage.name());
  const joined = useRef(false);
  const mountedAt = useRef(Date.now());

  useEffect(() => {
    net.connect();
  }, []);

  useEffect(() => {
    if (!name || joined.current) return;
    if (room?.code === code.toUpperCase()) {
      joined.current = true;
      return;
    }
    joined.current = true;
    net.joinRoom(code, name);
  }, [code, name, room]);

  useEffect(() => {
    if (leftAt > mountedAt.current) {
      toast.info('You left the table.');
      navigate('/');
    }
  }, [leftAt, navigate]);

  if (!name) return <NamePrompt code={code.toUpperCase()} onDone={(n) => { storage.setName(n); setName(n); }} />;

  if (!room || room.code !== code.toUpperCase()) {
    return (
      <div className="game-loading">
        <LogoMark size={56} />
        <p className="muted">Finding table {code.toUpperCase()}…</p>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => navigate('/')}>
          Back home
        </button>
      </div>
    );
  }

  const leave = () => {
    net.leaveRoom();
    navigate('/');
  };

  if (room.status !== 'lobby' && view) {
    return (
      <Suspense fallback={<div className="game-loading"><LogoMark size={56} /></div>}>
        <GameScreen source={netSource} onLeave={leave} />
      </Suspense>
    );
  }

  return (
    <LobbyView
      room={room}
      you={you}
      chat={chat}
      actions={{
        leave,
        setColor: (c) => net.setColor(c),
        setReady: (r) => net.setReady(r),
        kick: (id) => net.kick(id),
        start: () => net.startGame(),
        update: (s) => net.updateSettings(s),
        chat: (t) => net.chat(t),
        addBot: (level) => net.addBot(level),
        setBotLevel: (id, level) => net.setBotLevel(id, level),
      }}
    />
  );
}

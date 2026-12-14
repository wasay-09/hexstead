import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion } from 'motion/react';
import { ArrowRight, Hourglass, RefreshCw, Users, Zap, Moon, Sun, WifiOff, FlaskConical, Swords } from 'lucide-react';
import { net, useNet } from '../net/client';
import { storage } from '../lib/storage';
import { Logo } from '../ui/art';
import { StaticLayer } from '../board/StaticLayer';
import { boardBounds } from '../board/geometry';
import { SettlementPiece, CityPiece, RoadPiece } from '../board/Pieces';
import { generateBoard, seedFrom } from '../game/engine';
import { edgeMid } from '../board/geometry';
import type { GameMode } from '../game/types';
import { Spinner } from '../ui/controls';
import { SoundButton } from '../ui/SoundControl';
import { toast } from '../ui/toast';
import '../styles/screens.css';

export function IslandArt({ seed = 11 }: { seed?: number }) {
  const board = useMemo(() => generateBoard({ layout: 'base', rng: { rng: seedFrom(seed) } }), [seed]);
  const b = boardBounds(board);
  const pad = 1.5;
  // a few pieces to make it feel lived in
  const v = board.vertices;
  const picks = [
    { vid: board.tiles[4].vertices[1], kind: 'settlement' as const, color: 'red' as const },
    { vid: board.tiles[8].vertices[3], kind: 'city' as const, color: 'blue' as const },
    { vid: board.tiles[14].vertices[0], kind: 'settlement' as const, color: 'orange' as const },
    { vid: board.tiles[11].vertices[4], kind: 'settlement' as const, color: 'white' as const },
  ];
  return (
    <svg className="island-art" viewBox={`${b.minX - pad} ${b.minY - pad} ${b.maxX - b.minX + pad * 2} ${b.maxY - b.minY + pad * 2}`} aria-hidden="true">
      <StaticLayer board={board} />
      {picks.map((p, i) => {
        const e = board.edges[v[p.vid].edges[0]];
        const m = edgeMid(board, e);
        return (
          <g key={i}>
            <g transform={`translate(${m.x} ${m.y}) rotate(${m.angle})`}>
              <RoadPiece color={p.color} />
            </g>
            <g transform={`translate(${v[p.vid].x} ${v[p.vid].y})`}>{p.kind === 'city' ? <CityPiece color={p.color} /> : <SettlementPiece color={p.color} />}</g>
          </g>
        );
      })}
    </svg>
  );
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<'light' | 'dark' | null>(storage.theme());
  const sysDark = typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const effective = theme ?? (sysDark ? 'dark' : 'light');
  return (
    <button
      type="button"
      className="btn btn--ghost btn--icon btn--sm"
      aria-label={`Switch to ${effective === 'dark' ? 'light' : 'dark'} theme`}
      onClick={() => {
        const next = effective === 'dark' ? 'light' : 'dark';
        storage.setTheme(next);
        setTheme(next);
      }}
    >
      {effective === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}

export function ConnBadge() {
  const status = useNet((s) => s.status);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (status === 'open') {
      setLate(false);
      return;
    }
    const t = setTimeout(() => setLate(true), 2500);
    return () => clearTimeout(t);
  }, [status]);
  if (status === 'open' || !late) return null;
  return (
    <span className="conn-badge" role="status">
      <WifiOff size={14} /> Reconnecting…
    </span>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const [name, setName] = useState(storage.name());
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<null | GameMode | 'join'>(null);
  const room = useNet((s) => s.room);
  const rooms = useNet((s) => s.rooms);
  const status = useNet((s) => s.status);
  const nameRef = useRef<HTMLInputElement>(null);
  const wanted = useRef(false);

  useEffect(() => {
    net.connect();
    net.listRooms();
    const t = setInterval(() => net.listRooms(), 10000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (room && wanted.current) {
      wanted.current = false;
      setBusy(null);
      navigate(`/room/${room.code}`);
    }
  }, [room, navigate]);

  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => {
      setBusy(null);
      toast.error("The server didn't answer. Try again in a moment.");
    }, 7000);
    return () => clearTimeout(t);
  }, [busy]);

  const needName = () => {
    if (name.trim()) return false;
    nameRef.current?.focus();
    toast.info('Pick a name first');
    return true;
  };
  const create = (mode: GameMode) => {
    if (needName()) return;
    wanted.current = true;
    setBusy(mode);
    net.createRoom(name.trim(), { mode, ...(mode === 'rush' ? { map: 'base', maxPlayers: 4, discardLimit: 9 } : {}) });
  };
  const join = (c: string) => {
    const clean = c.trim().toUpperCase();
    if (!clean) return;
    if (needName()) return;
    storage.setName(name.trim());
    navigate(`/room/${clean}`);
  };

  return (
    <div className="home">
      <header className="topbar">
        <Logo size={34} withWord />
        <span style={{ flex: 1 }} />
        <ConnBadge />
        {import.meta.env.DEV && (
          <>
            <Link className="btn btn--ghost btn--sm" to="/sandbox">
              <FlaskConical size={16} /> Sandbox
            </Link>
            <Link className="btn btn--ghost btn--sm" to="/design">
              Design
            </Link>
          </>
        )}
        <SoundButton />
        <ThemeToggle />
      </header>

      <main className="home__main">
        <motion.div className="home__art" initial={{ opacity: 0, y: 16, rotate: -4 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}>
          <IslandArt />
        </motion.div>
        <section className="home__hero">
          <div className="home__copy">
            <h1 className="display home__title">
              Settle the island.
              <br />
              <em>Out-trade your friends.</em>
            </h1>
            <p className="home__lede">Claim hex land, gather timber, grain and ore, and haggle your way to ten points. Free, in the browser, on any screen.</p>
          </div>
        </section>

        <section className="home__panel card" aria-label="Play">
          <label className="field">
            <span className="field__label">Your name</span>
            <input
              ref={nameRef}
              className="input"
              value={name}
              maxLength={24}
              autoComplete="nickname"
              placeholder="e.g. Juniper"
              onChange={(e) => setName(e.target.value)}
              onBlur={() => name.trim() && storage.setName(name)}
            />
          </label>

          <div className="home__create">
            <button type="button" className="modecard modecard--classic" onClick={() => create('classic')} disabled={!!busy}>
              <span className="modecard__icon">{busy === 'classic' ? <Spinner size={22} /> : <Swords size={22} />}</span>
              <span className="modecard__title">New Classic game</span>
              <span className="modecard__sub">Take turns. 2–6 players, base or big map.</span>
              <ArrowRight className="modecard__go" size={20} />
            </button>
            <button type="button" className="modecard modecard--rush" onClick={() => create('rush')} disabled={!!busy}>
              <span className="modecard__icon">{busy === 'rush' ? <Spinner size={22} /> : <Zap size={22} />}</span>
              <span className="modecard__title">New Rush game</span>
              <span className="modecard__sub">No turns. Dice roll on a timer, everyone builds at once.</span>
              <ArrowRight className="modecard__go" size={20} />
            </button>
          </div>

          <form
            className="home__join"
            onSubmit={(e) => {
              e.preventDefault();
              join(code);
            }}
          >
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">Have a room code?</span>
              <input
                className="input input--code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 8))}
                placeholder="K7QX2"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                aria-label="Room code"
              />
            </label>
            <button type="submit" className="btn btn--ink" disabled={!code.trim()}>
              Join
            </button>
          </form>
        </section>

        <section className="home__rooms" aria-labelledby="rooms-h">
          <div className="home__roomshead">
            <h2 id="rooms-h" className="display">
              Open tables
            </h2>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => net.listRooms()} aria-label="Refresh room list">
              <RefreshCw size={16} />
            </button>
          </div>
          {rooms === null ? (
            <ul className="rooms">
              {status !== 'open' ? (
                <li className="rooms__empty">
                  <Hourglass size={18} /> Connecting to the server…
                </li>
              ) : (
                [0, 1, 2].map((i) => <li key={i} className="room-row room-row--skeleton" aria-hidden="true" />)
              )}
            </ul>
          ) : rooms.length === 0 ? (
            <p className="rooms__empty">No open tables right now. Start one and share the link.</p>
          ) : (
            <ul className="rooms">
              {rooms.map((r) => (
                <li key={r.code} className="room-row">
                  <span className={`room-row__mode room-row__mode--${r.settings.mode}`}>{r.settings.mode === 'rush' ? <Zap size={16} /> : <Swords size={16} />}</span>
                  <span className="room-row__main">
                    <span className="room-row__host">{r.hostName}'s table</span>
                    <span className="room-row__meta">
                      {r.settings.mode === 'rush' ? 'Rush' : 'Classic'} · {r.settings.map === 'extended' ? 'big map' : 'base map'} · {r.settings.victoryPoints} pts · {r.settings.dice} dice
                    </span>
                  </span>
                  <span className="room-row__count num">
                    <Users size={14} /> {r.players}/{r.maxPlayers}
                  </span>
                  <button type="button" className="btn btn--sm" onClick={() => join(r.code)} disabled={r.players >= r.maxPlayers}>
                    {r.players >= r.maxPlayers ? 'Full' : 'Join'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
      <footer className="home__foot muted">Hexstead is an independent game. Made for friends who argue about wool.</footer>
    </div>
  );
}

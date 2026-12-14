import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { Play, Sparkles } from 'lucide-react';
import { RESOURCES, DEV_CARDS, PLAYER_COLORS } from '../game/types';
import { Logo, ResIcon, ResCardArt, DevCardArt, CardBack, SettlementGlyph, CityGlyph, RoadGlyph } from '../ui/art';
import { Avatar, Dialog, Segmented, Stepper, Toggle } from '../ui/controls';
import { toast } from '../ui/toast';
import { Die } from '../anim/Overlay';
import { DEV_LABEL, RESOURCE_LABEL, COLOR_LABEL } from '../game/labels';
import { MockSource, demoBatches, mockRoom, mockView, MOCK_CHAT } from './mock';
import GameScreen from '../screens/GameScreen';
import { LobbyView } from '../screens/Room';
import { IslandArt, ThemeToggle } from '../screens/Home';
import type { GameSettings } from '../game/types';
import '../styles/screens.css';
import { SoundButton } from '../ui/SoundControl';
import { sound } from '../sound/sound';
import { SOUND_CATALOG } from '../sound/synth';

function Gallery() {
  const [seg, setSeg] = useState<'a' | 'b' | 'c'>('a');
  const [tog, setTog] = useState(true);
  const [n, setN] = useState(10);
  const [dlg, setDlg] = useState(false);
  const [roll, setRoll] = useState<{ id: number; d: [number, number] }>({ id: 0, d: [3, 5] });
  return (
    <div className="design">
      <header className="topbar">
        <Logo size={34} withWord />
        <span style={{ flex: 1 }} />
        <Link className="btn btn--ghost btn--sm" to="/">
          Home
        </Link>
        <SoundButton />
        <ThemeToggle />
      </header>
      <main className="design__main">
        <h1 className="display design__h1">Design system</h1>
        <p className="muted">Primitives and game art. Mock screens:</p>
        <div className="design__links">
          {[
            ['/design/lobby', 'Lobby (host)'],
            ['/design/lobby?guest=1', 'Lobby (guest)'],
            ['/design/game', 'Game · classic'],
            ['/design/game?phase=preRoll', 'Game · pre-roll'],
            ['/design/game?mode=rush', 'Game · rush'],
            ['/design/game?players=6', 'Game · 6 players'],
            ['/design/game?dialog=discard', 'Discard dialog'],
            ['/design/game?dialog=steal', 'Steal dialog'],
            ['/design/over', 'Game over'],
          ].map(([to, label]) => (
            <Link key={to} className="btn btn--sm" to={to}>
              {label}
            </Link>
          ))}
        </div>

        <section className="design__sec">
          <h2 className="display">Buttons</h2>
          <div className="design__row">
            <button className="btn btn--primary">Primary</button>
            <button className="btn btn--ink">Ink</button>
            <button className="btn">Default</button>
            <button className="btn btn--ghost">Ghost</button>
            <button className="btn btn--danger">Danger</button>
            <button className="btn btn--primary" disabled>
              Disabled
            </button>
            <button className="btn btn--primary btn--lg">
              <Play size={18} /> Large
            </button>
            <button className="btn btn--sm" onClick={() => toast.info('Saved to the ledger')}>
              Toast
            </button>
            <button className="btn btn--sm" onClick={() => toast.error('That road would cross a rival settlement')}>
              Error toast
            </button>
            <button className="btn btn--sm" onClick={() => setDlg(true)}>
              Dialog
            </button>
          </div>
          <div className="design__row">
            <Segmented label="demo" value={seg} onChange={setSeg} options={[{ value: 'a', label: 'Classic' }, { value: 'b', label: 'Rush' }, { value: 'c', label: 'Off', disabled: true }]} />
            <Toggle label="demo toggle" checked={tog} onChange={setTog} />
            <Stepper label="demo" value={n} min={3} max={20} onChange={setN} />
            <input className="input" placeholder="Input" style={{ maxWidth: 220 }} />
            <span className="chip">chip</span>
            <span className="chip chip--accent">accent chip</span>
          </div>
        </section>

        <section className="design__sec">
          <h2 className="display">Resources</h2>
          <div className="design__row">
            {RESOURCES.map((r) => (
              <figure key={r} className="design__fig">
                <ResCardArt resource={r} style={{ width: 60 }} />
                <figcaption>
                  <ResIcon resource={r} /> {RESOURCE_LABEL[r]}
                </figcaption>
              </figure>
            ))}
            <figure className="design__fig">
              <CardBack style={{ width: 60 }} />
              <figcaption>back</figcaption>
            </figure>
          </div>
        </section>
        <section className="design__sec">
          <h2 className="display">Development cards</h2>
          <div className="design__row">
            {DEV_CARDS.map((c) => (
              <figure key={c} className="design__fig">
                <DevCardArt card={c} style={{ width: 72 }} />
                <figcaption>{DEV_LABEL[c]}</figcaption>
              </figure>
            ))}
            <figure className="design__fig">
              <CardBack kind="dev" style={{ width: 72 }} />
              <figcaption>deck</figcaption>
            </figure>
          </div>
        </section>
        <section className="design__sec">
          <h2 className="display">Players &amp; pieces</h2>
          <div className="design__row">
            {PLAYER_COLORS.map((c) => (
              <figure key={c} className="design__fig">
                <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <Avatar name={COLOR_LABEL[c]} color={c} size={36} />
                  <RoadGlyph color={`var(--pc-${c})`} ink={`var(--pc-${c}-ink)`} size={28} />
                  <SettlementGlyph color={`var(--pc-${c})`} ink={`var(--pc-${c}-ink)`} size={28} />
                  <CityGlyph color={`var(--pc-${c})`} ink={`var(--pc-${c}-ink)`} size={28} />
                </span>
                <figcaption>{COLOR_LABEL[c]}</figcaption>
              </figure>
            ))}
          </div>
        </section>
        <section className="design__sec">
          <h2 className="display">Dice</h2>
          <div className="design__row" style={{ perspective: 600 }}>
            <Die value={roll.d[0]} rollId={roll.id || null} size={48} />
            <Die value={roll.d[1]} rollId={roll.id || null} delay={70} size={48} />
            <button className="btn btn--primary" onClick={() => {
                sound.play('dice');
                setRoll({ id: roll.id + 1, d: [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)] });
              }}>
              Roll
            </button>
          </div>
        </section>
        <section className="design__sec">
          <h2 className="display">Sounds</h2>
          <p className="muted">Synthesised live with Web Audio (no files). Click to hear each one; the speaker button above sets volume.</p>
          <div className="sound-grid">
            {SOUND_CATALOG.map((s, i) => (
              <button key={i} type="button" className="btn btn--sm" data-sound={s.id} onClick={() => sound.play(s.id, s.opts)}>
                {s.label}
                <span className="sound-grid__when">{s.when}</span>
              </button>
            ))}
          </div>
        </section>
        <section className="design__sec">
          <h2 className="display">Board art</h2>
          <div className="design__island">
            <IslandArt seed={3} />
          </div>
        </section>
      </main>
      <Dialog open={dlg} onClose={() => setDlg(false)} title="A dialog" sub="Blocking decisions live here.">
        <button className="btn btn--primary btn--block" onClick={() => setDlg(false)}>
          Got it
        </button>
      </Dialog>
    </div>
  );
}

function DemoGame() {
  const [q] = useSearchParams();
  const navigate = useNavigate();
  const players = Number(q.get('players') ?? 4);
  const mode = (q.get('mode') as 'classic' | 'rush') ?? 'classic';
  const phase = (q.get('phase') as 'main' | 'preRoll' | null) ?? 'main';
  const dialog = q.get('dialog');
  const over = location.pathname.endsWith('/over');
  const source = useMemo(() => {
    const v = mockView({ players, mode, phase, over });
    if (dialog === 'discard') {
      v.pendingDiscards = { p0: 3, p2: 4 };
      v.phase = 'discard';
      v.hand = { ...v.hand!, resources: { brick: 2, lumber: 1, wool: 1, grain: 2, ore: 1 } };
    }
    if (dialog === 'steal') {
      v.phase = 'steal';
      const t = v.board.tiles.find((t) => new Set(t.vertices.map((x) => v.buildings[x]?.owner).filter((o) => o && o !== 'p0')).size >= 1);
      if (t) v.robber = t.id;
    }
    return new MockSource(v);
  }, [players, mode, phase, dialog, over]);
  const demos = useMemo(() => demoBatches(source.view), [source]);
  // e2e hook, like window.__sandbox: lets scripts replay batches and check the sounds they trigger
  (window as unknown as { __mock?: MockSource }).__mock = source;
  const [open, setOpen] = useState(!q.has('clean'));
  return (
    <>
      <GameScreen source={source} onLeave={() => navigate('/design')} />
      {open && !over && (
        <div className="demo-panel" role="group" aria-label="Animation demos">
          <span className="demo-panel__title">
            <Sparkles size={14} /> Demo
          </span>
          {demos.map((d) => (
            <button key={d.label} type="button" className="btn btn--sm" onClick={() => d.run(source)}>
              {d.label}
            </button>
          ))}
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => setOpen(false)}>
            Hide
          </button>
        </div>
      )}
    </>
  );
}

function DemoLobby() {
  const [q] = useSearchParams();
  const navigate = useNavigate();
  const guest = q.has('guest');
  const [room, setRoom] = useState(() => mockRoom(undefined));
  const [chat, setChat] = useState(MOCK_CHAT);
  const you = guest ? 'p1' : 'p0';
  return (
    <LobbyView
      room={room}
      you={you}
      chat={chat}
      actions={{
        leave: () => navigate('/design'),
        setColor: (c) => setRoom({ ...room, players: room.players.map((p) => (p.id === you ? { ...p, color: c } : p)) }),
        setReady: (r) => setRoom({ ...room, players: room.players.map((p) => (p.id === you ? { ...p, ready: r } : p)) }),
        kick: (id) => setRoom({ ...room, players: room.players.filter((p) => p.id !== id) }),
        start: () => toast.info('Starting…'),
        update: (s: Partial<GameSettings>) => setRoom({ ...room, settings: { ...room.settings, ...s } }),
        chat: (t) => setChat([...chat, { id: String(chat.length + 1), from: you, name: guest ? 'Tomasz' : 'Wren', text: t, at: Date.now() }]),
      }}
    />
  );
}

export default function DesignPage() {
  const { screen } = useParams();
  if (screen === 'lobby') return <DemoLobby />;
  if (screen === 'game' || screen === 'over') return <DemoGame />;
  return <Gallery />;
}

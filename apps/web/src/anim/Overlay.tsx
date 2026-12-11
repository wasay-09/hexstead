import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Route, Shield } from 'lucide-react';
import { anchors, fx, useFx, type Flight } from './fx';
import { CardBack, DevCardArt, ResCardArt } from '../ui/art';
import { DEV_LABEL, DEV_BLURB } from '../game/labels';
import type { GameView } from '../game/types';

const CW = 30;
const CH = 42;

const FlightCard = memo(function FlightCard({ f }: { f: Flight }) {
  const x0 = f.from.x - CW / 2;
  const y0 = f.from.y - CH / 2;
  const x1 = f.to.x - CW / 2;
  const y1 = f.to.y - CH / 2;
  const midY = Math.min(y0, y1) - f.lift;
  const d = f.duration / 1000;
  const delay = f.delay / 1000;
  return (
    <motion.div
      className="flight"
      initial={{ x: x0, y: y0, opacity: 0, scale: 0.55, rotate: -10 }}
      animate={{ x: x1, y: [y0, midY, y1], opacity: [0, 1, 1, 0.9], scale: [0.6, 1.08, 0.72], rotate: [-10, 4, 0] }}
      transition={{
        x: { duration: d, delay, ease: [0.45, 0.05, 0.3, 1] },
        y: { duration: d, delay, ease: ['easeOut', 'easeIn'], times: [0, 0.42, 1] },
        opacity: { duration: d, delay, times: [0, 0.12, 0.85, 1] },
        scale: { duration: d, delay },
        rotate: { duration: d, delay },
      }}
      onAnimationComplete={() => fx.removeFlight(f.id)}
    >
      {f.face.kind === 'res' ? (
        <ResCardArt resource={f.face.resource} />
      ) : f.face.kind === 'dev' ? (
        <DevCardArt card={f.face.card} showTitle={false} />
      ) : (
        <CardBack kind={f.face.kind === 'devBack' ? 'dev' : 'res'} />
      )}
    </motion.div>
  );
});

function Flights() {
  const flights = useFx((s) => s.flights);
  return (
    <>
      {flights.map((f) => (
        <FlightCard key={f.id} f={f} />
      ))}
    </>
  );
}

function Badges() {
  const badges = useFx((s) => s.badges);
  return (
    <>
      {badges.map((b) => (
        <motion.div
          key={b.id}
          className={`badge-flight badge-flight--${b.kind}`}
          initial={{ x: b.from.x - 20, y: b.from.y - 20, scale: 0.4, opacity: 0 }}
          animate={{ x: [b.from.x - 20, (b.from.x + b.to.x) / 2 - 20, b.to.x - 20], y: [b.from.y - 20, Math.min(b.from.y, b.to.y) - 90, b.to.y - 20], scale: [0.4, 1.5, 0.8], opacity: [0, 1, 0] }}
          transition={{ duration: 1.2, ease: 'easeInOut', times: [0, 0.45, 1] }}
        >
          {b.kind === 'road' ? <Route size={22} /> : <Shield size={22} />}
        </motion.div>
      ))}
    </>
  );
}

function DevShow({ view }: { view: GameView | null }) {
  const show = useFx((s) => s.devShow);
  const who = show && view ? (show.player === view.me ? 'You' : view.players.find((p) => p.id === show.player)?.name ?? 'Someone') : '';
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key={show.id}
          className="devshow"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.25 } }}
        >
          <motion.div
            className="devshow__card"
            initial={{ scale: 0.35, rotateY: 180, y: 60 }}
            animate={{ scale: 1, rotateY: 0, y: 0 }}
            exit={{ scale: 0.6, y: -40 }}
            transition={{ type: 'spring', stiffness: 260, damping: 22 }}
          >
            <DevCardArt card={show.card} />
          </motion.div>
          <motion.div className="devshow__text" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.18, duration: 0.25 }}>
            <div className="devshow__title display">{DEV_LABEL[show.card]}</div>
            <div className="devshow__sub">
              {who} played it · {DEV_BLURB[show.card].split('.')[0]}.
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Banner({ over }: { over: boolean }) {
  const banner = useFx((s) => s.banner);
  // sit at the top of the board area, below the header / phone player strip
  const board = banner ? anchors.rect('board') : null;
  const top = board ? Math.max(board.top + 12, 8) : undefined;
  return (
    <AnimatePresence>
      {banner && !over && (
        <motion.div
          key={banner.id}
          className={`fx-banner fx-banner--${banner.tone}`}
          style={top !== undefined ? { top } : undefined}
          role="status"
          initial={{ opacity: 0, y: -18, scale: 0.92, x: '-50%' }}
          animate={{ opacity: 1, y: 0, scale: 1, x: '-50%' }}
          exit={{ opacity: 0, y: -10, scale: 0.98, x: '-50%' }}
          transition={{ type: 'spring', stiffness: 500, damping: 32 }}
        >
          <span className="fx-banner__text display">{banner.text}</span>
          {banner.sub && <span className="fx-banner__sub">{banner.sub}</span>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function FxOverlay({ view }: { view: GameView | null }) {
  useEffect(() => () => fx.reset(), []);
  const over = view?.phase === 'gameOver';
  // nothing may sit on top of the game-over card (BUG-006)
  useEffect(() => {
    if (over) fx.clearBanner();
  }, [over]);
  return createPortal(
    <div className="fx-layer" aria-hidden="false">
      <Flights />
      <Badges />
      {!over && <DevShow view={view} />}
      <Banner over={over} />
    </div>,
    document.body,
  );
}

// ── Dice ────────────────────────────────────────────────────────────────

const FACE_ROT: Record<number, [number, number]> = {
  1: [0, 0],
  6: [0, 180],
  2: [0, -90],
  5: [0, 90],
  3: [-90, 0],
  4: [90, 0],
};
const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[26, 26], [50, 50], [74, 74]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[27, 27], [73, 27], [50, 50], [27, 73], [73, 73]],
  6: [[28, 25], [72, 25], [28, 50], [72, 50], [28, 75], [72, 75]],
};

function Face({ n }: { n: number }) {
  return (
    <div className={`die__face die__face--${n}`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        {PIPS[n].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={n === 1 ? 12 : 9.5} className={n === 1 ? 'pip pip--one' : 'pip'} />
        ))}
      </svg>
    </div>
  );
}

export function Die({ value, rollId, delay = 0, size = 40 }: { value: number; rollId: number | null; delay?: number; size?: number }) {
  const cube = useRef<HTMLDivElement>(null);
  const hop = useRef<HTMLDivElement>(null);
  const [rx, ry] = FACE_ROT[value] ?? [0, 0];
  const finalT = `rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(0deg)`;

  useLayoutEffect(() => {
    const el = cube.current;
    if (!el) return;
    el.style.transform = finalT;
    if (rollId == null || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const sx = rx + 360 * (2 + (rollId % 2)) + 37;
    const sy = ry - 360 * 2 - 53;
    const a = el.animate(
      [
        { transform: `rotateX(${sx}deg) rotateY(${sy}deg) rotateZ(${120 + (rollId % 3) * 40}deg)` },
        { transform: `rotateX(${rx + 25}deg) rotateY(${ry - 18}deg) rotateZ(-8deg)`, offset: 0.78 },
        { transform: finalT },
      ],
      { duration: 820, delay, easing: 'cubic-bezier(.2,.7,.25,1)', fill: 'backwards' },
    );
    const h = hop.current?.animate(
      [
        { transform: 'translateY(-26px) scale(1.15)' },
        { transform: 'translateY(0) scale(1)', offset: 0.45 },
        { transform: 'translateY(-9px) scale(1.04)', offset: 0.66 },
        { transform: 'translateY(0) scale(1)', offset: 0.84 },
        { transform: 'translateY(-2px)', offset: 0.92 },
        { transform: 'translateY(0)' },
      ],
      { duration: 820, delay, easing: 'ease-out', fill: 'backwards' },
    );
    return () => {
      a.cancel();
      h?.cancel();
      el.style.transform = finalT;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rollId]);

  useLayoutEffect(() => {
    if (cube.current && !cube.current.getAnimations().length) cube.current.style.transform = finalT;
  }, [finalT]);

  return (
    <div className="die" style={{ ['--die' as string]: `${size}px` }} role="img" aria-label={`Die showing ${value}`}>
      <div className="die__hop" ref={hop}>
        <div className="die__cube" ref={cube}>
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <Face key={n} n={n} />
          ))}
        </div>
      </div>
      <div className="die__shadow" />
    </div>
  );
}

export function DiceTray({ dice, size = 40, compact }: { dice: [number, number] | null; size?: number; compact?: boolean }) {
  const roll = useFx((s) => s.roll);
  const shown = roll?.dice ?? dice;
  const rollId = roll?.id ?? null;
  const sum = shown ? shown[0] + shown[1] : null;
  return (
    <div className={`dice-tray ${roll ? 'is-rolling' : ''} ${compact ? 'dice-tray--compact' : ''}`} aria-live="polite">
      {shown ? (
        <>
          <Die value={shown[0]} rollId={rollId} size={size} />
          <Die value={shown[1]} rollId={rollId} delay={70} size={size} />
          <motion.span
            key={`${rollId ?? 'still'}-${sum}`}
            className={`dice-sum ${sum === 7 ? 'dice-sum--seven' : ''}`}
            initial={roll ? { scale: 0.4, opacity: 0 } : false}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: roll ? 0.78 : 0, type: 'spring', stiffness: 600, damping: 20 }}
            aria-label={`Rolled ${sum}`}
          >
            {sum}
          </motion.span>
        </>
      ) : (
        <span className="dice-tray__empty">No roll yet</span>
      )}
    </div>
  );
}

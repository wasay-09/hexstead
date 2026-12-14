// Speaker button + small popover: sound on/off and volume (saved in localStorage).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Volume1, Volume2, VolumeX } from 'lucide-react';
import { sound, useSoundSettings } from '../sound/sound';
import { Toggle } from './controls';
import '../styles/sound.css';

export function SoundButton({ className }: { className?: string }) {
  const s = useSoundSettings();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const off = s.muted || s.volume === 0;
  const Icon = off ? VolumeX : s.volume < 0.45 ? Volume1 : Volume2;

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const place = () => {
      const r = btn.current!.getBoundingClientRect();
      setPos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right - 4) });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (pop.current?.contains(t) || btn.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btn.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`btn btn--ghost btn--icon btn--sm sound-btn ${className ?? ''}`}
        aria-label={`Sound ${off ? 'off' : 'on'}: settings`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Sound"
        onClick={() => setOpen((o) => !o)}
      >
        <Icon size={18} />
      </button>
      {open &&
        pos &&
        createPortal(
          <div ref={pop} className="sound-pop" role="dialog" aria-label="Sound settings" style={{ top: pos.top, right: pos.right }}>
            <div className="sound-pop__row">
              <span className="sound-pop__title">Sound</span>
              <Toggle
                label="Sound on"
                checked={!s.muted}
                onChange={(on) => {
                  sound.setMuted(!on);
                  if (on) {
                    if (s.volume === 0) sound.setVolume(0.5);
                    sound.play('click');
                  }
                }}
              />
            </div>
            <label className="sound-pop__vol">
              <VolumeX size={14} aria-hidden="true" className="muted" />
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={Math.round((s.muted ? 0 : s.volume) * 100)}
                aria-label="Volume"
                aria-valuetext={`${Math.round(s.volume * 100)}%`}
                onChange={(e) => sound.setVolume(Number(e.target.value) / 100)}
                // a soft knock on release, so you can hear the new level
                onPointerUp={() => sound.play('gain', { resource: 'wool' })}
                onKeyUp={() => sound.play('click')}
              />
              <Volume2 size={14} aria-hidden="true" className="muted" />
            </label>
          </div>,
          document.body,
        )}
    </>
  );
}

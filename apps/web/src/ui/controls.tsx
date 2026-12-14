import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Minus, Plus, X, Loader2 } from 'lucide-react';
import type { PlayerColor } from '../game/types';

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  disabled,
  label,
}: {
  value: T;
  options: { value: T; label: ReactNode; disabled?: boolean }[];
  onChange: (v: T) => void;
  disabled?: boolean;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    const i = options.findIndex((o) => o.value === value);
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    for (let s = 1; s <= options.length; s++) {
      const o = options[(i + dir * s + options.length) % options.length];
      if (!o.disabled) {
        onChange(o.value);
        const btns = ref.current?.querySelectorAll<HTMLButtonElement>('button');
        btns?.[options.indexOf(o)]?.focus();
        break;
      }
    }
  };
  return (
    <div className="seg" role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} ref={ref} onKeyDown={onKey}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          className="seg__opt"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          disabled={disabled || o.disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return <button type="button" role="switch" className="toggle" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />;
}

export function Stepper({
  value,
  min,
  max,
  step = 1,
  onChange,
  disabled,
  label,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={`Fewer: ${label}`} disabled={disabled || value - step < min} onClick={() => onChange(value - step)}>
        <Minus size={16} />
      </button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label={`More: ${label}`} disabled={disabled || value + step > max} onClick={() => onChange(value + step)}>
        <Plus size={16} />
      </button>
    </div>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <Loader2 size={size} className="spin" aria-hidden="true" />;
}

function useFocusOnOpen(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      const el = ref.current?.querySelector<HTMLElement>('[data-autofocus], button:not(:disabled), input, [tabindex="0"]');
      el?.focus({ preventScroll: true });
    }, 30);
    return () => {
      clearTimeout(t);
      prev?.focus?.({ preventScroll: true });
    };
  }, [open]);
  return ref;
}

function trapTab(e: React.KeyboardEvent, root: HTMLElement | null) {
  if (e.key !== 'Tab' || !root) return;
  const items = [...root.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select, textarea, [tabindex="0"]')];
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

/** Centered modal. `onClose` undefined = blocking (no escape, no scrim close). */
export function Dialog({ open, onClose, title, sub, children, labelledBy }: { open: boolean; onClose?: () => void; title: ReactNode; sub?: ReactNode; children: ReactNode; labelledBy?: string }) {
  const id = useId();
  const ref = useFocusOnOpen(open);
  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="scrim" key="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} onClick={onClose} />
          <motion.div
            key="dlg"
            ref={ref}
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={labelledBy ?? id}
            initial={{ opacity: 0, scale: 0.94, x: '-50%', y: '-46%' }}
            animate={{ opacity: 1, scale: 1, x: '-50%', y: '-50%' }}
            exit={{ opacity: 0, scale: 0.97, x: '-50%', y: '-48%' }}
            transition={{ type: 'spring', stiffness: 520, damping: 36 }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && onClose) onClose();
              trapTab(e, ref.current);
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
              <div style={{ flex: 1 }}>
                <h2 className="dialog__title" id={id}>
                  {title}
                </h2>
                {sub && <p className="dialog__sub">{sub}</p>}
              </div>
              {onClose && (
                <button type="button" className="btn btn--ghost btn--icon btn--sm" onClick={onClose} aria-label="Close">
                  <X size={18} />
                </button>
              )}
            </div>
            <div style={{ marginTop: 18 }}>{children}</div>
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  const id = useId();
  const ref = useFocusOnOpen(open);
  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="scrim" key="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={onClose} />
          <motion.div
            key="sheet"
            ref={ref}
            className="sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={id}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 420, damping: 40 }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            dragListener={false}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              trapTab(e, ref.current);
            }}
          >
            <div className="sheet__grab" aria-hidden="true" />
            <div className="sheet__head">
              <h2 id={id} className="display" style={{ fontSize: 'var(--fs-lg)', fontWeight: 650 }}>
                {title}
              </h2>
              <button type="button" className="btn btn--ghost btn--icon btn--sm" onClick={onClose} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="sheet__body">{children}</div>
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function Avatar({ name, color, size = 36, dim }: { name: string; color: PlayerColor; size?: number; dim?: boolean }) {
  const initials = name
    .replace(/\s*\(bot\)$/, '') // computer players are named "Juniper (bot)"
    .trim()
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return (
    <span
      className={`avatar avatar--${color} ${dim ? 'avatar--dim' : ''}`}
      style={{ width: size, height: size, fontSize: size * 0.38 }}
      aria-hidden="true"
    >
      {initials || '?'}
    </span>
  );
}

import { useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, Info } from 'lucide-react';

interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error';
}
let toasts: Toast[] = [];
const ls = new Set<() => void>();
let n = 1;
const emit = () => ls.forEach((l) => l());

function push(text: string, tone: Toast['tone']) {
  // collapse duplicates fired in quick succession
  if (toasts.some((t) => t.text === text)) return;
  const id = n++;
  toasts = [...toasts, { id, text, tone }].slice(-3);
  emit();
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    emit();
  }, tone === 'error' ? 4200 : 2800);
}

export const toast = {
  info: (t: string) => push(t, 'info'),
  error: (t: string) => push(t, 'error'),
};

export function Toaster() {
  const list = useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => toasts,
  );
  return (
    <div className="toasts" role="status" aria-live="polite">
      <AnimatePresence initial={false}>
        {list.map((t) => (
          <motion.div
            key={t.id}
            className={`toast toast--${t.tone}`}
            initial={{ opacity: 0, y: -12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            {t.tone === 'error' ? <AlertTriangle size={18} /> : <Info size={18} />}
            <span>{t.text}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useSyncExternalStore } from 'react';
import s from './toast.module.css';

export interface Toasted { say: string; act?: { label: string; run(): void }; bad?: boolean }
let shown: (Toasted & { n: number }) | null = null, n = 0; const listeners = new Set<() => void>();
const tell = () => { for (const f of listeners) f(); };
/** One short line at a time, near the bottom. A new one replaces the old. */
export const toast = (t: Toasted) => { shown = { ...t, n: ++n }; tell(); };
export const clearToast = () => { shown = null; tell(); };

export function Toaster() {
  const t = useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => shown);
  useEffect(() => { if (!t) return; const id = setTimeout(clearToast, t.act ? 7000 : 4500); return () => clearTimeout(id); }, [t]);
  return <div className={s.place} role="status" aria-live="polite">
    <AnimatePresence>{t && <motion.div key={t.n} className={s.toast} initial={{ opacity: 0, y: 16, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, transition: { duration: .14 } }} transition={{ duration: .24, ease: [.23, 1, .32, 1] }}
      drag="y" dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: .6 }} onDragEnd={(_, i) => { if (i.offset.y > 24 || i.velocity.y > 200) clearToast(); }}>
      <span>{t.say}</span>{t.act && <button type="button" onClick={() => { t.act!.run(); clearToast(); }}>{t.act.label}</button>}
    </motion.div>}</AnimatePresence>
  </div>;
}

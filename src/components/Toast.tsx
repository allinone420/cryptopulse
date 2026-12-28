import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2, AlertCircle, Info } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info';

interface ToastPayload {
  id: number;
  text: string;
  type: ToastType;
}

type Listener = (toast: ToastPayload | null) => void;

const listeners = new Set<Listener>();
let activeTimer: ReturnType<typeof setTimeout> | null = null;

export function showToast(text: string, type: ToastType = 'info', durationMs = 3400) {
  const clean = String(text || '').trim();
  if (!clean) return;
  if (activeTimer) clearTimeout(activeTimer);

  const payload: ToastPayload = { id: Date.now() + Math.random(), text: clean, type };
  listeners.forEach((fn) => fn(payload));

  activeTimer = setTimeout(() => {
    listeners.forEach((fn) => fn(null));
    activeTimer = null;
  }, durationMs);
}

export function dismissToast() {
  if (activeTimer) {
    clearTimeout(activeTimer);
    activeTimer = null;
  }
  listeners.forEach((fn) => fn(null));
}

export function AppToast() {
  const [toast, setToast] = useState<ToastPayload | null>(null);

  useEffect(() => {
    const handler: Listener = (next) => setToast(next);
    listeners.add(handler);
    return () => {
      listeners.delete(handler);
    };
  }, []);

  const styles =
    toast?.type === 'success'
      ? 'bg-[#17211d]/95 border-emerald-500/40 text-emerald-200'
      : toast?.type === 'error'
        ? 'bg-[#261619]/95 border-red-500/40 text-red-200'
        : 'bg-[#1c212b]/95 border-accent-gold/40 text-white';

  const Icon =
    toast?.type === 'success'
      ? CheckCircle2
      : toast?.type === 'error'
        ? AlertCircle
        : Info;

  const iconColor =
    toast?.type === 'success'
      ? 'text-emerald-400'
      : toast?.type === 'error'
        ? 'text-red-400'
        : 'text-accent-gold';

  return (
    <AnimatePresence>
      {toast && (
        <motion.button
          key={toast.id}
          type="button"
          onClick={dismissToast}
          initial={{ opacity: 0, y: 18, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.96 }}
          transition={{ duration: 0.18 }}
          className={`fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-[220] max-w-[calc(100vw-2rem)] w-auto px-4 py-3 rounded-2xl border shadow-2xl backdrop-blur-md flex items-center gap-2.5 text-left ${styles}`}
        >
          <Icon size={17} className={`shrink-0 ${iconColor}`} />
          <span className="text-xs font-semibold leading-snug break-words">{toast.text}</span>
        </motion.button>
      )}
    </AnimatePresence>
  );
}

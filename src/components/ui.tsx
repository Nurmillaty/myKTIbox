import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SectionStatus } from '../types/kti';

/* ------------------------------------------------------------------ */
/* Toast                                                               */
/* ------------------------------------------------------------------ */

const ToastCtx = createContext<(msg: string, durationMs?: number) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<number>();
  const show = useCallback((m: string, durationMs = 2600) => {
    setMsg(m);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(null), durationMs);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && (
        <div
          role="status"
          className="no-print fixed bottom-5 left-1/2 -translate-x-1/2 z-[80] bg-ink text-paper text-xs font-semibold px-4 py-2.5 rounded-full shadow-lg max-w-[90vw] text-center"
        >
          {msg}
        </div>
      )}
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

/* ------------------------------------------------------------------ */
/* Modal & Drawer                                                      */
/* ------------------------------------------------------------------ */

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <div
      className="no-print fixed inset-0 z-[60] bg-ink/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`bg-paper w-full ${wide ? 'sm:max-w-3xl' : 'sm:max-w-xl'} rounded-t-3xl sm:rounded-2xl border border-warm shadow-2xl flex flex-col max-h-[92vh]`}
      >
        <div className="px-4 py-3 bg-ivory border-b border-warm flex items-start justify-between gap-3 rounded-t-3xl sm:rounded-t-2xl">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-ink">{title}</h3>
            {subtitle && <p className="text-xs text-ink-muted mt-0.5">{subtitle}</p>}
          </div>
          <IconButton label="Tutup" onClick={onClose}>
            ✕
          </IconButton>
        </div>
        <div className="p-4 overflow-y-auto flex-1">{children}</div>
        {footer && <div className="px-4 py-3 border-t border-warm bg-ivory flex flex-wrap justify-end gap-2 sm:rounded-b-2xl">{footer}</div>}
      </div>
    </div>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  width = 'sm:w-[480px]',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  width?: string;
}) {
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="absolute inset-0 bg-ink/30" onMouseDown={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        className={`relative h-full w-full ${width} bg-paper border-l border-warm shadow-2xl flex flex-col`}
      >
        <div className="px-4 py-3 bg-ivory border-b border-warm flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-ink">{title}</h2>
            {subtitle && <p className="text-xs text-ink-muted mt-0.5">{subtitle}</p>}
          </div>
          <IconButton label="Tutup" onClick={onClose}>
            ✕
          </IconButton>
        </div>
        <div className="flex-1 overflow-y-auto">{children}</div>
      </aside>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Buttons & inputs                                                    */
/* ------------------------------------------------------------------ */

type BtnVariant = 'primary' | 'secondary' | 'dark' | 'danger' | 'ghost' | 'outline';
const VARIANTS: Record<BtnVariant, string> = {
  primary: 'bg-coffee text-paper hover:bg-coffee-dark',
  secondary: 'bg-paper border border-warm text-ink hover:bg-coffee-light',
  dark: 'bg-ink text-paper hover:bg-[#3a332e]',
  danger: 'bg-red-50 border border-red-200 text-red-700 hover:bg-red-100',
  ghost: 'text-ink-muted hover:text-ink hover:bg-coffee-light',
  outline: 'bg-paper border border-coffee text-coffee hover:bg-coffee hover:text-paper',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md' }) {
  const sz = size === 'sm' ? 'px-2.5 py-1.5 text-[11px]' : 'px-3.5 py-2 text-xs sm:text-sm';
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex items-center justify-center gap-1.5 rounded-xl font-semibold active:scale-[0.98] transition disabled:opacity-50 disabled:pointer-events-none ${sz} ${VARIANTS[variant]} ${className}`}
    />
  );
}

export function IconButton({
  label,
  className = '',
  active,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      {...rest}
      className={`min-w-9 h-9 px-2 rounded-xl text-sm font-semibold border flex items-center justify-center shrink-0 active:scale-[0.97] transition disabled:opacity-40 ${
        active ? 'bg-coffee text-paper border-coffee' : 'bg-paper border-warm text-ink hover:bg-coffee-light'
      } ${className}`}
    />
  );
}

export const inputCls =
  'w-full px-3 py-2 rounded-xl text-sm bg-paper border border-warm text-ink placeholder-[#8c7b6e] focus:outline-none focus:border-coffee focus:ring-2 focus:ring-coffee/15';

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-semibold text-ink">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-ink-muted">{hint}</span>}
    </label>
  );
}

/* ------------------------------------------------------------------ */
/* Status pill                                                         */
/* ------------------------------------------------------------------ */

export const STATUS_META: Record<SectionStatus, { label: string; cls: string; dot: string }> = {
  DRAF: { label: 'Draf', cls: 'bg-stone-100 text-stone-700 border-stone-200', dot: 'bg-stone-400' },
  MENUNGGU_REVIEW: { label: 'Menunggu Review', cls: 'bg-sky-50 text-sky-800 border-sky-200', dot: 'bg-sky-500' },
  REVISI: { label: 'Revisi', cls: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-500' },
  DISETUJUI: { label: 'Disetujui', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', dot: 'bg-emerald-500' },
};

export function StatusPill({ status, compact }: { status: SectionStatus; compact?: boolean }) {
  const m = STATUS_META[status];
  if (compact) return <span title={m.label} className={`inline-block w-2 h-2 rounded-full ${m.dot} shrink-0`} />;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold whitespace-nowrap ${m.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${m.dot}`} />
      {m.label}
    </span>
  );
}

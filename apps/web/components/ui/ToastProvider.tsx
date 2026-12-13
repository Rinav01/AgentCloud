"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { AlertCircle, CheckCircle2, Info, AlertTriangle, X } from "lucide-react";

export type ToastTone = "success" | "error" | "info" | "warning";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  durationMs?: number;
  action?: ToastAction;
}

interface ToastItem extends ToastOptions {
  id: string;
  tone: ToastTone;
}

interface ToastContextValue {
  toast: (opts: ToastOptions) => string;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const NOOP_CONTEXT: ToastContextValue = {
  toast: () => "",
  dismiss: () => {},
};

const TONE_STYLES: Record<
  ToastTone,
  { border: string; bg: string; title: string; icon: React.ReactNode }
> = {
  success: {
    border: "border-emerald-500/40",
    bg: "bg-[#0e1a15]/95",
    title: "text-emerald-200",
    icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />,
  },
  error: {
    border: "border-rose-500/40",
    bg: "bg-[#1a1014]/95",
    title: "text-rose-200",
    icon: <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />,
  },
  warning: {
    border: "border-amber-500/40",
    bg: "bg-[#1b160d]/95",
    title: "text-amber-200",
    icon: <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />,
  },
  info: {
    border: "border-indigo-500/40",
    bg: "bg-[#12131c]/95",
    title: "text-indigo-100",
    icon: <Info className="h-4 w-4 shrink-0 text-indigo-400" />,
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (opts: ToastOptions) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const tone: ToastTone = opts.tone ?? "info";
      const durationMs = opts.durationMs ?? (tone === "error" ? 7000 : 5000);

      setItems((prev) => [...prev.slice(-3), { ...opts, id, tone }]);

      if (durationMs > 0) {
        const timer = setTimeout(() => {
          dismiss(id);
        }, durationMs);
        timersRef.current.set(id, timer);
      }
      return id;
    },
    [dismiss]
  );

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        role="region"
        aria-label="Notifications"
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 z-[90] flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0"
      >
        {items.map((item) => {
          const style = TONE_STYLES[item.tone];
          return (
            <div
              key={item.id}
              role={item.tone === "error" ? "alert" : "status"}
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border ${style.border} ${style.bg} p-3.5 shadow-2xl backdrop-blur-md`}
            >
              <div className="mt-0.5">{style.icon}</div>
              <div className="min-w-0 flex-1">
                <p className={`text-xs font-semibold ${style.title}`}>
                  {item.title}
                </p>
                {item.description && (
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-300">
                    {item.description}
                  </p>
                )}
                {item.action && (
                  <button
                    type="button"
                    onClick={() => {
                      item.action?.onClick();
                      dismiss(item.id);
                    }}
                    className="mt-2 inline-flex items-center rounded-md border border-white/15 bg-white/10 px-2.5 py-1 font-mono text-[11px] font-medium text-white hover:bg-white/20 cursor-pointer"
                  >
                    {item.action.label}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(item.id)}
                aria-label="Dismiss notification"
                className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext) ?? NOOP_CONTEXT;
}

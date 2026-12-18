"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AlertCircle, CheckCircle2, Info, AlertTriangle, X } from "lucide-react";
import {
  DURATIONS,
  EASE_OUT_EXPO,
  SPRING_MICRO,
  SPRING_SNAPPY,
  animateElement,
  animateSpring,
  cancelElementAnimations,
  supportsWaapi,
  useFlipList,
  useMotionEngine,
} from "@/lib/motion-engine";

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
  exiting?: boolean;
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

function ToastCard({
  item,
  registerFlip,
  onRequestDismiss,
  onFinalizeDismiss,
}: {
  item: ToastItem;
  registerFlip: (el: HTMLElement | null) => void;
  onRequestDismiss: (id: string) => void;
  onFinalizeDismiss: (id: string) => void;
}) {
  const { reducedMotion } = useMotionEngine();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const finalizeRef = useRef(onFinalizeDismiss);

  useLayoutEffect(() => {
    finalizeRef.current = onFinalizeDismiss;
  }, [onFinalizeDismiss]);

  useLayoutEffect(() => {
    const el = cardRef.current;
    animateSpring(
      el,
      { x: 20, scaleX: 0.96, scaleY: 0.96, opacity: 0 },
      { x: 0, scaleX: 1, scaleY: 1, opacity: 1 },
      {
        spring: SPRING_MICRO,
        channel: "enter",
        reducedMotion,
      }
    );
    return () => cancelElementAnimations(el, "enter");
  }, [reducedMotion]);

  useLayoutEffect(() => {
    if (!item.exiting) return;
    const el = cardRef.current;
    animateElement(
      el,
      [
        { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        { opacity: 0, transform: "translate3d(20px, 0, 0) scale(0.96)" },
      ],
      {
        duration: DURATIONS.exit,
        easing: EASE_OUT_EXPO,
        fill: "forwards",
        channel: "exit",
        reducedMotion,
        onFinish: () => finalizeRef.current(item.id),
      }
    );
    return () => cancelElementAnimations(el, "exit");
  }, [item.exiting, item.id, reducedMotion]);

  const setRefs = (node: HTMLDivElement | null) => {
    cardRef.current = node;
    registerFlip(node);
  };

  const style = TONE_STYLES[item.tone];

  return (
    <div
      ref={setRefs}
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
              onRequestDismiss(item.id);
            }}
            className="mt-2 inline-flex items-center rounded-md border border-white/15 bg-white/10 px-2.5 py-1 font-mono text-[11px] font-medium text-white hover:bg-white/20 cursor-pointer"
          >
            {item.action.label}
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => onRequestDismiss(item.id)}
        aria-label="Dismiss notification"
        className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { reducedMotion } = useMotionEngine();
  const [items, setItems] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const itemKeys = items.map((i) => i.id).join("|");
  const flip = useFlipList([itemKeys], {
    spring: SPRING_SNAPPY,
    scale: false,
  });

  const finalizeDismiss = useCallback(
    (id: string) => {
      flip.capture();
      setItems((prev) => prev.filter((item) => item.id !== id));
    },
    [flip]
  );

  const dismiss = useCallback(
    (id: string) => {
      const timer = timersRef.current.get(id);
      if (timer) {
        clearTimeout(timer);
        timersRef.current.delete(id);
      }
      if (reducedMotion || !supportsWaapi()) {
        finalizeDismiss(id);
        return;
      }
      setItems((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, exiting: true } : item
        )
      );
    },
    [finalizeDismiss, reducedMotion]
  );

  const toast = useCallback(
    (opts: ToastOptions) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const tone: ToastTone = opts.tone ?? "info";
      const durationMs = opts.durationMs ?? (tone === "error" ? 7000 : 5000);

      flip.capture();
      setItems((prev) => [...prev.slice(-3), { ...opts, id, tone }]);

      if (durationMs > 0) {
        const timer = setTimeout(() => {
          dismiss(id);
        }, durationMs);
        timersRef.current.set(id, timer);
      }
      return id;
    },
    [dismiss, flip]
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
        {items.map((item) => (
          <ToastCard
            key={item.id}
            item={item}
            registerFlip={flip.register(item.id)}
            onRequestDismiss={dismiss}
            onFinalizeDismiss={finalizeDismiss}
          />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext) ?? NOOP_CONTEXT;
}

import {
  SPRING_SNAPPY,
  buildTransformSpringKeyframes,
  type SpringConfig,
  type TransformState,
} from "./springs";

export interface AnimationHandle {
  finished: Promise<void>;
  cancel: () => void;
}

export interface AnimateElementOptions {
  duration: number;
  delay?: number;
  easing?: string;
  fill?: FillMode;
  channel?: string;
  reducedMotion?: boolean;
  onFinish?: () => void;
}

export interface AnimateSpringOptions {
  spring?: SpringConfig;
  channel?: string;
  fill?: FillMode;
  reducedMotion?: boolean;
  onFinish?: () => void;
}

const activeChannels = new WeakMap<HTMLElement, Map<string, () => void>>();

/**
 * Checks whether the Web Animations API is available in the current runtime.
 */
export function supportsWaapi(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof Element !== "undefined" &&
    typeof Element.prototype.animate === "function"
  );
}

/**
 * SSR-safe reduced-motion media query check.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Cancels active animations on an element (optionally scoped to a named channel).
 */
export function cancelElementAnimations(
  el: HTMLElement | null | undefined,
  channel?: string
): void {
  if (!el) return;
  const map = activeChannels.get(el);
  if (!map) return;

  if (channel) {
    const cancelFn = map.get(channel);
    if (cancelFn) {
      cancelFn();
      map.delete(channel);
    }
    return;
  }

  for (const cancelFn of map.values()) {
    cancelFn();
  }
  map.clear();
}

/**
 * Plays a channel-scoped WAAPI animation, automatically cancelling superseded runs on the same channel.
 */
export function animateElement(
  el: HTMLElement | null | undefined,
  keyframes: Keyframe[],
  options: AnimateElementOptions
): AnimationHandle {
  const channel = options.channel ?? "default";
  if (el) {
    cancelElementAnimations(el, channel);
  }

  const shouldSkip =
    !el ||
    keyframes.length === 0 ||
    options.reducedMotion ||
    prefersReducedMotion() ||
    !supportsWaapi();

  if (shouldSkip) {
    options.onFinish?.();
    return {
      finished: Promise.resolve(),
      cancel: () => {},
    };
  }

  let cancelled = false;
  let animation: Animation | null = null;

  try {
    animation = el.animate(keyframes, {
      duration: Math.max(0, options.duration),
      delay: Math.max(0, options.delay ?? 0),
      easing: options.easing ?? "linear",
      fill: options.fill ?? "none",
    });
  } catch {
    options.onFinish?.();
    return {
      finished: Promise.resolve(),
      cancel: () => {},
    };
  }

  const cleanupFromMap = () => {
    const map = activeChannels.get(el);
    if (map?.get(channel) === cancel) {
      map.delete(channel);
    }
  };

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    cleanupFromMap();
    try {
      animation?.cancel();
    } catch {
      // Ignore already-settled or torn-down nodes
    }
  };

  let map = activeChannels.get(el);
  if (!map) {
    map = new Map<string, () => void>();
    activeChannels.set(el, map);
  }
  map.set(channel, cancel);

  const rawFinished = animation?.finished;
  const finished: Promise<void> =
    rawFinished && typeof rawFinished.then === "function"
      ? rawFinished
          .then(() => {
            cleanupFromMap();
            if (!cancelled) {
              options.onFinish?.();
            }
          })
          .catch(() => {
            cleanupFromMap();
          })
      : Promise.resolve().then(() => {
          cleanupFromMap();
          if (!cancelled) {
            options.onFinish?.();
          }
        });

  return { finished, cancel };
}

/**
 * Plays a physics-solved spring transition across transform and optional opacity properties.
 */
export function animateSpring(
  el: HTMLElement | null | undefined,
  from: TransformState,
  to: TransformState,
  options: AnimateSpringOptions = {}
): AnimationHandle {
  const { keyframes, duration } = buildTransformSpringKeyframes(
    from,
    to,
    options.spring ?? SPRING_SNAPPY
  );

  return animateElement(el, keyframes, {
    duration,
    easing: "linear",
    fill: options.fill ?? "none",
    channel: options.channel ?? "spring",
    reducedMotion: options.reducedMotion,
    onFinish: options.onFinish,
  });
}

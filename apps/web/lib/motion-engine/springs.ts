export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass: number;
  precision?: number;
  maxDurationMs?: number;
}

export interface SpringTrajectory {
  samples: readonly number[];
  durationMs: number;
  sampleRateHz: number;
}

export interface TransformState {
  x?: number;
  y?: number;
  scaleX?: number;
  scaleY?: number;
  opacity?: number;
}

/**
 * Crisp developer-tool motion presets (Linear/Vercel feel: fast settle, minimal overshoot).
 */
export const SPRING_SNAPPY: SpringConfig = {
  stiffness: 580,
  damping: 42,
  mass: 0.9,
};

export const SPRING_GENTLE: SpringConfig = {
  stiffness: 420,
  damping: 36,
  mass: 1,
};

export const SPRING_MICRO: SpringConfig = {
  stiffness: 780,
  damping: 46,
  mass: 0.75,
};

/**
 * Playful spring with subtle overshoot for landing/celebration accents.
 */
export const SPRING_PLAYFUL: SpringConfig = {
  stiffness: 360,
  damping: 24,
  mass: 0.9,
};

/**
 * Smooth damped spring for pointer-tracked 3D tilt on decorative cards.
 */
export const SPRING_TILT: SpringConfig = {
  stiffness: 260,
  damping: 28,
  mass: 0.8,
};

/**
 * Crisp blur-masked crossfade transition for state swaps.
 */
export const BLUR_SWAP_TRANSITION = {
  duration: 0.18,
  ease: [0.23, 1, 0.32, 1] as const,
};

export const EASE_OUT_EXPO = "cubic-bezier(0.16, 1, 0.3, 1)";

export const DURATIONS = {
  micro: 140,
  popover: 160,
  modal: 190,
  page: 170,
  backdrop: 150,
  exit: 140,
} as const;

const springCache = new Map<string, SpringTrajectory>();

function cacheKey(config: SpringConfig, sampleRateHz: number): string {
  return `${config.stiffness}:${config.damping}:${config.mass}:${config.precision ?? 0.003}:${config.maxDurationMs ?? 1000}:${sampleRateHz}`;
}

/**
 * Integrates a damped harmonic oscillator from 0 to 1 using 4th-order Runge-Kutta (RK4).
 * Results are memoized per spring configuration so repeated animations have zero solver cost.
 */
export function solveSpring(
  config: SpringConfig,
  sampleRateHz = 60
): SpringTrajectory {
  const key = cacheKey(config, sampleRateHz);
  const cached = springCache.get(key);
  if (cached) return cached;

  const {
    stiffness: k,
    damping: c,
    mass: m,
    precision = 0.003,
    maxDurationMs = 1000,
  } = config;

  const restSpeed = precision * 20;
  const dt = 1 / sampleRateHz;
  const maxSteps = Math.max(2, Math.ceil((maxDurationMs / 1000) * sampleRateHz));

  const accel = (pos: number, vel: number): number =>
    (-k * (pos - 1) - c * vel) / m;

  let x = 0;
  let v = 0;
  const samples: number[] = [0];

  for (let step = 0; step < maxSteps; step++) {
    const k1x = v;
    const k1v = accel(x, v);

    const k2x = v + 0.5 * dt * k1v;
    const k2v = accel(x + 0.5 * dt * k1x, v + 0.5 * dt * k1v);

    const k3x = v + 0.5 * dt * k2v;
    const k3v = accel(x + 0.5 * dt * k2x, v + 0.5 * dt * k2v);

    const k4x = v + dt * k3v;
    const k4v = accel(x + dt * k3x, v + dt * k3v);

    x += (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
    v += (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);

    if (Math.abs(1 - x) < precision && Math.abs(v) < restSpeed) {
      samples.push(1);
      break;
    }

    samples.push(x);
  }

  if (samples[samples.length - 1] !== 1) {
    samples.push(1);
  }

  const durationMs =
    samples.length > 1 ? Math.round(((samples.length - 1) / sampleRateHz) * 1000) : 0;

  const trajectory: SpringTrajectory = {
    samples,
    durationMs,
    sampleRateHz,
  };
  springCache.set(key, trajectory);
  return trajectory;
}

function lerp(start: number, end: number, progress: number): number {
  return start + (end - start) * progress;
}

function clamp01(val: number): number {
  if (val < 0) return 0;
  if (val > 1) return 1;
  return val;
}

/**
 * Maps a solved spring trajectory into GPU-composited WAAPI keyframes (translate3d + scale + optional opacity).
 */
export function buildTransformSpringKeyframes(
  from: TransformState,
  to: TransformState,
  spring: SpringConfig = SPRING_SNAPPY
): { keyframes: Keyframe[]; duration: number } {
  const trajectory = solveSpring(spring);

  const fromX = from.x ?? 0;
  const toX = to.x ?? 0;
  const fromY = from.y ?? 0;
  const toY = to.y ?? 0;
  const fromSx = from.scaleX ?? 1;
  const toSx = to.scaleX ?? 1;
  const fromSy = from.scaleY ?? 1;
  const toSy = to.scaleY ?? 1;

  const hasOpacity = from.opacity !== undefined || to.opacity !== undefined;
  const fromOpacity = from.opacity ?? 1;
  const toOpacity = to.opacity ?? 1;

  const keyframes: Keyframe[] = trajectory.samples.map((p) => {
    const x = lerp(fromX, toX, p);
    const y = lerp(fromY, toY, p);
    const sx = lerp(fromSx, toSx, p);
    const sy = lerp(fromSy, toSy, p);

    const frame: Keyframe = {
      transform: `translate3d(${x.toFixed(3)}px, ${y.toFixed(3)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
    };

    if (hasOpacity) {
      frame.opacity = clamp01(lerp(fromOpacity, toOpacity, p));
    }

    return frame;
  });

  return {
    keyframes,
    duration: Math.max(16, trajectory.durationMs),
  };
}

"use client";

import { useCallback, useLayoutEffect, useRef } from "react";
import { animateSpring, cancelElementAnimations } from "./driver";
import { SPRING_SNAPPY, type SpringConfig } from "./springs";
import { useMotionEngine } from "./MotionEngineProvider";

export interface FlipRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FlipDelta {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
}

export interface FlipPlayOptions {
  spring?: SpringConfig;
  scale?: boolean;
  reducedMotion?: boolean;
  thresholdPx?: number;
}

/**
 * Computes the inverse transform delta needed to map an element from its Last rect back to First.
 */
export function computeFlipDelta(
  first: FlipRect,
  last: FlipRect,
  options: { scale?: boolean; thresholdPx?: number } = {}
): FlipDelta | null {
  const scale = options.scale ?? false;
  const thresholdPx = options.thresholdPx ?? 0.5;

  if (
    first.width <= 0 ||
    first.height <= 0 ||
    last.width <= 0 ||
    last.height <= 0
  ) {
    return null;
  }

  // Center-anchored delta aligns cleanly with CSS default `transform-origin: center`.
  const dx = scale
    ? first.left + first.width / 2 - (last.left + last.width / 2)
    : first.left - last.left;
  const dy = scale
    ? first.top + first.height / 2 - (last.top + last.height / 2)
    : first.top - last.top;

  const sx = scale ? first.width / last.width : 1;
  const sy = scale ? first.height / last.height : 1;

  const hasTranslation =
    Math.abs(dx) >= thresholdPx || Math.abs(dy) >= thresholdPx;
  const hasScale =
    scale && (Math.abs(1 - sx) >= 0.01 || Math.abs(1 - sy) >= 0.01);

  if (!hasTranslation && !hasScale) {
    return null;
  }

  return { dx, dy, sx, sy };
}

function snapshotRect(el: HTMLElement): FlipRect {
  const rect = el.getBoundingClientRect();
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

/**
 * Imperative FLIP (First, Last, Invert, Play) coordinator for lists and shared elements.
 */
export class FlipController {
  private elements = new Map<string, HTMLElement>();
  private snapshots = new Map<string, FlipRect>();

  register(id: string, el: HTMLElement | null): void {
    if (el) {
      this.elements.set(id, el);
    } else {
      this.elements.delete(id);
      this.snapshots.delete(id);
    }
  }

  capture(): void {
    this.snapshots.clear();
    for (const [id, el] of this.elements.entries()) {
      if (!el.isConnected) continue;
      this.snapshots.set(id, snapshotRect(el));
    }
  }

  play(options: FlipPlayOptions = {}): void {
    const spring = options.spring ?? SPRING_SNAPPY;

    for (const [id, el] of this.elements.entries()) {
      if (!el.isConnected) continue;
      const first = this.snapshots.get(id);
      const last = snapshotRect(el);
      this.snapshots.set(id, last);

      if (!first) continue;

      const delta = computeFlipDelta(first, last, {
        scale: options.scale ?? false,
        thresholdPx: options.thresholdPx,
      });

      if (!delta) continue;

      cancelElementAnimations(el, "flip");
      animateSpring(
        el,
        {
          x: delta.dx,
          y: delta.dy,
          scaleX: delta.sx,
          scaleY: delta.sy,
        },
        { x: 0, y: 0, scaleX: 1, scaleY: 1 },
        {
          spring,
          channel: "flip",
          reducedMotion: options.reducedMotion,
        }
      );
    }
  }

  playSingle(
    first: FlipRect,
    el: HTMLElement | null,
    options: FlipPlayOptions = {}
  ): void {
    if (!el || !el.isConnected) return;
    const last = snapshotRect(el);
    const delta = computeFlipDelta(first, last, {
      scale: options.scale ?? true,
      thresholdPx: options.thresholdPx,
    });
    if (!delta) return;

    cancelElementAnimations(el, "flip");
    animateSpring(
      el,
      {
        x: delta.dx,
        y: delta.dy,
        scaleX: delta.sx,
        scaleY: delta.sy,
      },
      { x: 0, y: 0, scaleX: 1, scaleY: 1 },
      {
        spring: options.spring ?? SPRING_SNAPPY,
        channel: "flip",
        reducedMotion: options.reducedMotion,
      }
    );
  }
}

export interface UseFlipListResult {
  register: (id: string) => (el: HTMLElement | null) => void;
  capture: () => void;
}

/**
 * React hook for smooth FLIP list reflow (e.g., toasts, sortable/filterable grids).
 * Call `capture()` immediately before the state mutation that changes layout.
 */
export function useFlipList(
  deps: ReadonlyArray<unknown>,
  options: { spring?: SpringConfig; scale?: boolean } = {}
): UseFlipListResult {
  const { reducedMotion } = useMotionEngine();
  const controllerRef = useRef<FlipController | null>(null);

  const getController = useCallback((): FlipController => {
    if (!controllerRef.current) {
      controllerRef.current = new FlipController();
    }
    return controllerRef.current;
  }, []);

  const register = useCallback(
    (id: string) => (el: HTMLElement | null) => {
      getController().register(id, el);
    },
    [getController]
  );

  const capture = useCallback(() => {
    getController().capture();
  }, [getController]);

  const spring = options.spring ?? SPRING_SNAPPY;
  const scale = options.scale ?? false;

  useLayoutEffect(() => {
    getController().play({ spring, scale, reducedMotion });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { register, capture };
}

export interface UseFlipSharedResult {
  registerItem: (key: string) => (el: HTMLElement | null) => void;
  indicatorRef: (el: HTMLElement | null) => void;
}

/**
 * React hook for shared-element FLIP indicators (sliding tab underlines/pills).
 */
export function useFlipShared(
  activeKey: string,
  options: { spring?: SpringConfig } = {}
): UseFlipSharedResult {
  const { reducedMotion } = useMotionEngine();
  const itemsRef = useRef<Map<string, HTMLElement>>(new Map());
  const indicatorElRef = useRef<HTMLElement | null>(null);
  const controllerRef = useRef<FlipController | null>(null);
  const prevKeyRef = useRef<string>(activeKey);
  const prevRectRef = useRef<FlipRect | null>(null);

  const getController = useCallback((): FlipController => {
    if (!controllerRef.current) {
      controllerRef.current = new FlipController();
    }
    return controllerRef.current;
  }, []);

  const registerItem = useCallback(
    (key: string) => (el: HTMLElement | null) => {
      if (el) {
        itemsRef.current.set(key, el);
      } else {
        itemsRef.current.delete(key);
      }
    },
    []
  );

  const indicatorRef = useCallback((el: HTMLElement | null) => {
    indicatorElRef.current = el;
  }, []);

  const spring = options.spring ?? SPRING_SNAPPY;

  useLayoutEffect(() => {
    const prevItem = itemsRef.current.get(prevKeyRef.current);
    const firstRect =
      prevItem && prevItem.isConnected
        ? snapshotRect(prevItem)
        : prevRectRef.current;

    const currentItem = itemsRef.current.get(activeKey);
    const nextRect = currentItem ? snapshotRect(currentItem) : null;

    if (
      prevKeyRef.current !== activeKey &&
      firstRect &&
      indicatorElRef.current
    ) {
      getController().playSingle(firstRect, indicatorElRef.current, {
        spring,
        scale: true,
        reducedMotion,
      });
    }

    prevKeyRef.current = activeKey;
    prevRectRef.current = nextRect;
  }, [activeKey, getController, reducedMotion, spring]);

  return { registerItem, indicatorRef };
}

export {
  BLUR_SWAP_TRANSITION,
  DURATIONS,
  EASE_OUT_EXPO,
  SPRING_GENTLE,
  SPRING_MICRO,
  SPRING_PLAYFUL,
  SPRING_SNAPPY,
  SPRING_TILT,
  buildTransformSpringKeyframes,
  solveSpring,
  type SpringConfig,
  type SpringTrajectory,
  type TransformState,
} from "./springs";

export {
  animateElement,
  animateSpring,
  cancelElementAnimations,
  prefersReducedMotion,
  supportsWaapi,
  type AnimateElementOptions,
  type AnimateSpringOptions,
  type AnimationHandle,
} from "./driver";

export {
  FlipController,
  computeFlipDelta,
  useFlipList,
  useFlipShared,
  type FlipDelta,
  type FlipPlayOptions,
  type FlipRect,
  type UseFlipListResult,
  type UseFlipSharedResult,
} from "./flip";

export { MotionEngineProvider, useMotionEngine } from "./MotionEngineProvider";

export {
  ModalSurface,
  PopoverSurface,
  usePresence,
  type ModalSurfaceProps,
  type PopoverSurfaceProps,
  type UsePresenceResult,
} from "./Presence";

export {
  CollapseReveal,
  SlideBanner,
  StepTransition,
  TabPanel,
  type CollapseRevealProps,
  type SlideBannerProps,
  type StepTransitionProps,
  type TabPanelProps,
} from "./Transitions";

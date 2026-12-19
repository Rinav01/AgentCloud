/**
 * Scroll choreography for the page-wide 3D mark.
 *
 * Sections opt in with `data-scene-pose="<name>"`. Each frame the scene finds the two tagged
 * sections around the middle of the viewport and blends between their poses, so the mark
 * glides from section to section and simply reverses when scrolling back up.
 *
 * x / y are fractions of the visible half-width / half-height (−1 … 1), scale is relative to the
 * viewport height, spread pulls the three layers apart, yaw is cumulative radians (so the mark
 * keeps turning the same way down the page), opacity keeps body text legible.
 */
export interface ScenePose {
  x: number;
  y: number;
  scale: number;
  spread: number;
  yaw: number;
  opacity: number;
}

export const SCENE_POSES: Record<string, ScenePose> = {
  // Behind the headline, assembled, as the hero mark.
  hero: { x: -0.25, y: 0, scale: 0.62, spread: 0, yaw: 0, opacity: 0.55 },
  // Exploded behind the sticky step panel; the layers peek out above and below it.
  how: { x: 0.55, y: 0, scale: 0.8, spread: 0.9, yaw: Math.PI * 0.5, opacity: 0.22 },
  // Large and faint behind the bento cards, showing through the gutters.
  bento: { x: -0.05, y: 0.05, scale: 1.05, spread: 0.45, yaw: Math.PI, opacity: 0.16 },
  // Small and clear in the empty column under "Under the hood".
  specs: { x: -0.6, y: -0.3, scale: 0.5, spread: 0.25, yaw: Math.PI * 1.5, opacity: 0.5 },
  // Reassembled after one full turn, above the call-to-action buttons.
  launch: { x: 0.62, y: 0.3, scale: 0.45, spread: 0, yaw: Math.PI * 2, opacity: 0.5 },
};

export const DEFAULT_POSE = SCENE_POSES.hero;

const KEYS: (keyof ScenePose)[] = ["x", "y", "scale", "spread", "yaw", "opacity"];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smoothstep = (t: number) => t * t * (3 - 2 * t);

export function lerpPose(a: ScenePose, b: ScenePose, t: number, out: ScenePose): ScenePose {
  for (const k of KEYS) out[k] = a[k] + (b[k] - a[k]) * t;
  return out;
}

/**
 * Target pose for the current scroll position. `anchors` are the viewport-relative vertical
 * centres of the tagged sections, in document order.
 */
export function poseAt(
  poses: ScenePose[],
  anchors: number[],
  viewportCenter: number,
  out: ScenePose
): ScenePose {
  if (poses.length === 0) return lerpPose(DEFAULT_POSE, DEFAULT_POSE, 0, out);
  if (viewportCenter <= anchors[0]) return lerpPose(poses[0], poses[0], 0, out);
  for (let i = 0; i < anchors.length - 1; i++) {
    if (viewportCenter < anchors[i + 1]) {
      const t = (viewportCenter - anchors[i]) / (anchors[i + 1] - anchors[i]);
      // Rest at each section for a while, then travel: a plateau at both ends of the span.
      return lerpPose(poses[i], poses[i + 1], smoothstep(clamp01((t - 0.15) / 0.7)), out);
    }
  }
  const last = poses[poses.length - 1];
  return lerpPose(last, last, 0, out);
}

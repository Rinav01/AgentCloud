export type StageVariant = "hero" | "specs";

export interface StagePreset {
  yaw: number;
  pitch: number;
  roll: number;
  layerGap: number;
  hoverGapBoost: number;
  scrollGapRange: [number, number];
  scale: number;
  cameraZ: number;
  cameraY: number;
  idleBob: number;
  idleYawSweep: number;
  idlePitchSweep: number;
  idleRollSweep: number;
  idleGapBreath: number;
  pointerTilt: number;
  scrollYawSweep: number;
  maxLayerFan: number;
  railOpacity: number;
  sceneryOpacity: number;
}

export interface StageInputs {
  hover: number;
  scrollProgress: number;
  pointerX: number;
  pointerY: number;
  elapsed: number;
  dragYaw?: number;
  dragPitch?: number;
  dragActive?: number;
}

export interface StageRuntimeState {
  yaw: number;
  pitch: number;
  roll: number;
  layerGap: number;
  expansion: number;
  bobY: number;
  railOpacity: number;
  sparkSpeed: number;
  layerWave: [number, number, number];
  layerFan: number;
}

export const STAGE_PRESETS: Record<StageVariant, StagePreset> = {
  hero: {
    yaw: Math.PI / 4,
    pitch: 0.78,
    roll: 0,
    layerGap: 0.28,
    hoverGapBoost: 0.14,
    scrollGapRange: [-0.02, 0.14],
    scale: 1.0,
    cameraZ: 5.15,
    cameraY: 0.35,
    idleBob: 0.075,
    idleYawSweep: 0.56,
    idlePitchSweep: 0.14,
    idleRollSweep: 0.06,
    idleGapBreath: 0.045,
    pointerTilt: 0.48,
    scrollYawSweep: 0.45,
    maxLayerFan: 0.055,
    railOpacity: 0.24,
    sceneryOpacity: 1.0,
  },
  specs: {
    yaw: 0,
    pitch: 0.22,
    roll: 0,
    layerGap: 0.18,
    hoverGapBoost: 0.42,
    scrollGapRange: [-0.08, 0.25],
    scale: 1.04,
    cameraZ: 4.85,
    cameraY: 0.22,
    idleBob: 0.055,
    idleYawSweep: 0.52,
    idlePitchSweep: 0.14,
    idleRollSweep: 0.05,
    idleGapBreath: 0.06,
    pointerTilt: 0.48,
    scrollYawSweep: 0.55,
    maxLayerFan: 0.065,
    railOpacity: 0.52,
    sceneryOpacity: 0.88,
  },
};

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function finiteOr(v: number | undefined, fallback = 0): number {
  return v !== undefined && Number.isFinite(v) ? v : fallback;
}

export function evaluateStageState(
  variant: StageVariant,
  inputs: StageInputs
): StageRuntimeState {
  const preset = STAGE_PRESETS[variant];
  const hover = clamp(inputs.hover, 0, 1);
  const scroll = clamp(inputs.scrollProgress, 0, 1);
  const px = clamp(inputs.pointerX, -1, 1);
  const py = clamp(inputs.pointerY, -1, 1);
  const elapsed = Number.isFinite(inputs.elapsed) ? inputs.elapsed : 0;
  const dragYaw = finiteOr(inputs.dragYaw, 0);
  const dragPitch = clamp(finiteOr(inputs.dragPitch, 0), -0.55, 0.65);
  const dragActive = clamp(finiteOr(inputs.dragActive, 0), 0, 1);

  const scrollDelta =
    preset.scrollGapRange[0] +
    (preset.scrollGapRange[1] - preset.scrollGapRange[0]) * scroll;

  const layerGap = Math.max(
    0.16,
    preset.layerGap +
      hover * preset.hoverGapBoost +
      scrollDelta +
      Math.sin(elapsed * 0.85) * preset.idleGapBreath +
      dragActive * 0.06
  );

  const expansion = clamp(
    hover * 0.65 +
      dragActive * 0.5 +
      Math.sin(elapsed * 0.85) * 0.12 +
      scroll * 0.25,
    0,
    1.15
  );

  const yaw =
    preset.yaw +
    Math.sin(elapsed * 0.42) * preset.idleYawSweep +
    (scroll - 0.5) * preset.scrollYawSweep +
    px * preset.pointerTilt +
    dragYaw;

  const pitch = clamp(
    preset.pitch +
      Math.sin(elapsed * 0.31) * preset.idlePitchSweep -
      py * preset.pointerTilt * 0.65 +
      dragPitch,
    -0.25,
    1.15
  );

  const roll =
    preset.roll +
    Math.sin(elapsed * 0.27) * preset.idleRollSweep -
    px * 0.08;

  const bobY = Math.sin(elapsed * 1.15) * preset.idleBob;

  const waveAmp = 0.024;
  const layerWave: [number, number, number] = [
    Math.sin(elapsed * 1.3) * waveAmp,
    Math.sin(elapsed * 1.3 + 0.65) * waveAmp,
    Math.sin(elapsed * 1.3 + 1.3) * waveAmp,
  ];

  const fanDrive = Math.min(1, hover * 0.7 + dragActive * 0.8 + 0.25);
  const layerFan = clamp(
    Math.sin(elapsed * 0.6) * preset.maxLayerFan * fanDrive,
    -preset.maxLayerFan,
    preset.maxLayerFan
  );

  return {
    yaw,
    pitch,
    roll,
    layerGap,
    expansion,
    bobY,
    railOpacity: clamp(
      preset.railOpacity + hover * 0.18 + dragActive * 0.12,
      0,
      1
    ),
    sparkSpeed: 1 + hover * 0.5 + dragActive * 0.4,
    layerWave,
    layerFan,
  };
}

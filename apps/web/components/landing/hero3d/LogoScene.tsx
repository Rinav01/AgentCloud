"use client";

import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { buildLogoStack, buildStageScenery, type LogoStackRig } from "./logoGeometry";
import { buildEnclaveCore, type EnclaveCoreRig } from "./enclaveGeometry";
import { buildStudioEnvironment } from "./studioEnvironment";
import { evaluateStageState, STAGE_PRESETS, type StageVariant } from "./poses";

export interface LogoSceneProps {
  active: boolean;
  variant?: StageVariant;
  onReady?: () => void;
  onContextLost?: () => void;
}

export default function LogoScene({
  active,
  variant = "hero",
  onReady,
  onContextLost,
}: LogoSceneProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(active);
  const onReadyRef = useRef(onReady);
  const onContextLostRef = useRef(onContextLost);

  const startLoopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    activeRef.current = active;
    onReadyRef.current = onReady;
    onContextLostRef.current = onContextLost;
    if (active) {
      startLoopRef.current?.();
    }
  }, [active, onReady, onContextLost]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const studioEnv = buildStudioEnvironment(renderer);
    scene.environment = studioEnv.texture;

    const preset = STAGE_PRESETS[variant];
    const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 30);
    camera.position.set(0, preset.cameraY, preset.cameraZ);
    camera.lookAt(0, 0, 0);

    // Restrained dark-mode lighting rig
    const hemi = new THREE.HemisphereLight(0x94a3b8, 0x09090b, 0.28);
    scene.add(hemi);

    const keyRim = new THREE.DirectionalLight(0xe2e8f0, 0.95);
    keyRim.position.set(4, 7, 5);
    scene.add(keyRim);

    const indigoUnder = new THREE.PointLight(0x6366f1, 1.8, 8);
    indigoUnder.position.set(0, -1.5, 0.5);
    scene.add(indigoUnder);

    const emeraldRim = new THREE.PointLight(0x34d399, 1.0, 7);
    emeraldRim.position.set(2.0, 2.2, 1.6);
    scene.add(emeraldRim);

    const stack: LogoStackRig | null =
      variant === "hero" ? buildLogoStack() : null;
    const enclave: EnclaveCoreRig | null =
      variant === "specs" ? buildEnclaveCore() : null;
    const activeRoot = stack ? stack.root : enclave!.root;

    const scenery = buildStageScenery();
    scenery.setOpacity(preset.sceneryOpacity);
    if (variant === "specs") {
      scenery.group.position.y = -0.12;
    }
    scene.add(scenery.group);
    scene.add(activeRoot);

    // Interaction & damped drag-to-orbit inertia state
    let targetHover = 0;
    let currentHover = 0;
    let targetPointerX = 0;
    let targetPointerY = 0;
    let currentPointerX = 0;
    let currentPointerY = 0;

    let isDragging = false;
    let lastClientX = 0;
    let lastClientY = 0;
    let targetDragYaw = 0;
    let currentDragYaw = 0;
    let targetDragPitch = 0;
    let currentDragPitch = 0;
    let velYaw = 0;
    let velPitch = 0;
    let targetDragActive = 0;
    let currentDragActive = 0;

    let currentGap = preset.layerGap;
    let currentExpansion = 0.18;
    let currentYaw = preset.yaw;
    let currentPitch = preset.pitch;
    let currentRoll = preset.roll;

    const clampDragPitch = (v: number) => Math.max(-0.55, Math.min(0.65, v));

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      isDragging = true;
      targetDragActive = 1;
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      velYaw = 0;
      velPitch = 0;
      container.setPointerCapture?.(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        targetPointerX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        targetPointerY = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      }

      if (isDragging) {
        const dx = e.clientX - lastClientX;
        const dy = e.clientY - lastClientY;
        lastClientX = e.clientX;
        lastClientY = e.clientY;

        const dYaw = dx * 0.0085;
        const dPitch = dy * 0.006;
        targetDragYaw += dYaw;
        targetDragPitch = clampDragPitch(targetDragPitch + dPitch);
        velYaw = dYaw * 42;
        velPitch = dPitch * 36;
      }
    };

    const finishDrag = (e: PointerEvent) => {
      if (!isDragging) return;
      isDragging = false;
      targetDragActive = 0;
      try {
        if (container.hasPointerCapture?.(e.pointerId)) {
          container.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore if pointer capture already released
      }
    };

    const onPointerEnter = () => {
      targetHover = 1;
    };

    const onPointerLeave = () => {
      targetHover = 0;
      if (!isDragging) {
        targetPointerX = 0;
        targetPointerY = 0;
      }
    };

    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointermove", onPointerMove, { passive: true });
    container.addEventListener("pointerup", finishDrag);
    container.addEventListener("pointercancel", finishDrag);
    container.addEventListener("pointerenter", onPointerEnter, { passive: true });
    container.addEventListener("pointerleave", onPointerLeave, { passive: true });

    const ro = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    ro.observe(container);

    let rafId: number | null = null;
    let lastTime = performance.now();
    let elapsed = 0;
    let readyFired = false;
    let contextLost = false;

    const computeLocalScrollProgress = (): number => {
      const vh = Math.max(1, window.innerHeight || 1);
      if (variant === "hero") {
        // Start centered at 0.5 when scrollY === 0 so hero faces straight at the user
        const raw = 0.5 + (window.scrollY / vh) * 0.85;
        return Math.max(0, Math.min(1, raw));
      }
      const rect = container.getBoundingClientRect();
      const raw = (vh * 0.5 - (rect.top + rect.height * 0.5)) / vh + 0.5;
      return Math.max(0, Math.min(1, raw));
    };

    const renderFrame = (now: number) => {
      rafId = null;
      if (contextLost || !activeRef.current || document.hidden) return;

      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const dt = Math.min(Math.max(rawDt, 0), 0.05);
      elapsed += dt;

      if (!isDragging) {
        targetDragYaw += velYaw * dt;
        targetDragPitch = clampDragPitch(targetDragPitch + velPitch * dt);
        const velDamp = Math.exp(-dt * 3.5);
        velYaw *= velDamp;
        velPitch *= velDamp;
        targetDragPitch *= Math.exp(-dt * 0.45);
      }

      const lerpAlpha = 1 - Math.exp(-dt * 8);
      const dragLerp = 1 - Math.exp(-dt * 12);
      currentHover += (targetHover - currentHover) * lerpAlpha;
      currentPointerX += (targetPointerX - currentPointerX) * lerpAlpha;
      currentPointerY += (targetPointerY - currentPointerY) * lerpAlpha;
      currentDragActive += (targetDragActive - currentDragActive) * lerpAlpha;
      currentDragYaw += (targetDragYaw - currentDragYaw) * dragLerp;
      currentDragPitch += (targetDragPitch - currentDragPitch) * dragLerp;

      const state = evaluateStageState(variant, {
        hover: currentHover,
        scrollProgress: computeLocalScrollProgress(),
        pointerX: currentPointerX,
        pointerY: currentPointerY,
        elapsed,
        dragYaw: currentDragYaw,
        dragPitch: currentDragPitch,
        dragActive: currentDragActive,
      });

      currentGap += (state.layerGap - currentGap) * lerpAlpha;
      currentExpansion += (state.expansion - currentExpansion) * lerpAlpha;
      currentYaw += (state.yaw - currentYaw) * lerpAlpha;
      currentPitch += (state.pitch - currentPitch) * lerpAlpha;
      currentRoll += (state.roll - currentRoll) * lerpAlpha;

      activeRoot.scale.setScalar(preset.scale);
      activeRoot.position.y = state.bobY;
      activeRoot.rotation.set(currentPitch, currentYaw, currentRoll, "XYZ");

      if (stack) {
        stack.setLayerGap(currentGap, state.layerWave, state.layerFan);
        stack.setRailOpacity(state.railOpacity);
        stack.updateSparks(elapsed, currentGap, state.sparkSpeed);
      } else if (enclave) {
        enclave.update(elapsed, currentExpansion, state.sparkSpeed);
      }

      scenery.setOpacity(preset.sceneryOpacity);
      scenery.update(elapsed, currentDragYaw + currentPointerX * 0.5);

      camera.position.set(
        currentPointerX * 0.32,
        preset.cameraY - currentPointerY * 0.18,
        preset.cameraZ
      );
      camera.lookAt(0, 0, 0);

      renderer.render(scene, camera);

      if (!readyFired) {
        readyFired = true;
        onReadyRef.current?.();
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    const startLoop = () => {
      if (contextLost || !activeRef.current || document.hidden) return;
      if (rafId !== null) return;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(renderFrame);
    };

    startLoopRef.current = startLoop;

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      } else {
        startLoop();
      }
    };

    const onWebGLContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      onContextLostRef.current?.();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    renderer.domElement.addEventListener("webglcontextlost", onWebGLContextLost);

    startLoop();

    return () => {
      startLoopRef.current = null;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      document.removeEventListener("visibilitychange", onVisibilityChange);
      renderer.domElement.removeEventListener("webglcontextlost", onWebGLContextLost);
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerup", finishDrag);
      container.removeEventListener("pointercancel", finishDrag);
      container.removeEventListener("pointerenter", onPointerEnter);
      container.removeEventListener("pointerleave", onPointerLeave);
      ro.disconnect();

      stack?.dispose();
      enclave?.dispose();
      scenery.dispose();
      studioEnv.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [variant]);

  return (
    <div
      ref={mountRef}
      className="relative h-full w-full cursor-grab touch-pan-y active:cursor-grabbing"
    />
  );
}

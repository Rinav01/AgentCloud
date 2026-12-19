"use client";

import React, { useEffect, useRef } from "react";
import {
  AmbientLight,
  BoxGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PerspectiveCamera,
  PointLight,
  Scene,
  Shape,
  ShapeGeometry,
  Timer,
  WebGLRenderer,
  type Path,
} from "three";
import { DEFAULT_POSE, SCENE_POSES, poseAt, type ScenePose } from "./poses";

/*
 * The AgentCloud mark as real geometry, in plain three.js (named imports keep the chunk small).
 * It sits in a fixed full-viewport layer and moves between per-section poses (see ./poses.ts).
 *
 * The SVG logo is an isometric drawing of three stacked square slabs. Here each slab is a
 * rounded square, rotated 45° about Y and viewed from ~35° above, which projects to the same
 * rhombus as the SVG (half-width 44, half-height 25 in logo units → sin(elevation) ≈ 0.568).
 * World units: 1 = 44 logo units = the rhombus half-width.
 */

const ELEVATION = Math.asin(25 / 44); // ≈ 34.6°
const SIDE = Math.SQRT2; // square side whose half-diagonal is 1
const THICKNESS = 0.14;
const LAYER_GAP = 0.62;
const ENTRANCE = 0.6; // seconds per layer drop
const STAGGER = 0.14;

const LAYERS = [
  { color: 0x6ee7b7, emissive: 0x34d399 }, // front (top), emerald
  { color: 0x93c5fd, emissive: 0x60a5fa }, // mid, blue
  { color: 0x818cf8, emissive: 0x6366f1 }, // back (bottom), indigo
];

/** The `</>` glyph in logo coordinates, laid screen-aligned on the top face like the SVG. */
const GLYPH_POLYLINES: [number, number][][] = [
  [
    [43, 27],
    [35, 35],
    [43, 43],
  ],
  [
    [60, 24],
    [50, 46],
  ],
  [
    [67, 27],
    [75, 35],
    [67, 43],
  ],
];

const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(Math.max(t, 0), 1), 3);

function roundedSquare(side: number, radius: number) {
  const h = side / 2;
  const s = new Shape();
  s.moveTo(-h + radius, -h);
  s.lineTo(h - radius, -h);
  s.quadraticCurveTo(h, -h, h, -h + radius);
  s.lineTo(h, h - radius);
  s.quadraticCurveTo(h, h, h - radius, h);
  s.lineTo(-h + radius, h);
  s.quadraticCurveTo(-h, h, -h, h - radius);
  s.lineTo(-h, -h + radius);
  s.quadraticCurveTo(-h, -h, -h + radius, -h);
  return s;
}

function toPlane([x, y]: [number, number]): [number, number] {
  return [(x - 55) / 44, (y - 35) / 44 / Math.sin(ELEVATION)];
}

function buildGlyph(material: MeshBasicMaterial) {
  const group = new Group();
  const stroke = 3.4 / 44;
  const joint = new CylinderGeometry(stroke / 2, stroke / 2, 0.012, 16);
  for (const line of GLYPH_POLYLINES) {
    const pts = line.map(toPlane);
    for (const [x, z] of pts) {
      const m = new Mesh(joint, material);
      m.position.set(x, 0, z);
      group.add(m);
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      const seg = new Mesh(new BoxGeometry(Math.hypot(x2 - x1, z2 - z1), 0.012, stroke), material);
      seg.position.set((x1 + x2) / 2, 0, (z1 + z2) / 2);
      seg.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
      group.add(seg);
    }
  }
  return group;
}

export interface LogoSceneProps {
  /** Render frames only while true (the hero is on screen). */
  active: boolean;
  onReady?: () => void;
  onContextLost?: () => void;
}

export default function LogoScene({ active, onReady, onContextLost }: LogoSceneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const loopRef = useRef<{ start: () => void; stop: () => void } | null>(null);
  const propsRef = useRef({ onReady, onContextLost });
  useEffect(() => {
    propsRef.current = { onReady, onContextLost };
  }, [onReady, onContextLost]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.pointerEvents = "none";
    host.appendChild(renderer.domElement);

    const scene = new Scene();
    const camera = new PerspectiveCamera(30, 1, 0.1, 50);
    const distance = 7.2;
    camera.position.set(0, distance * Math.sin(ELEVATION), distance * Math.cos(ELEVATION));
    camera.lookAt(0, 0, 0);

    scene.add(new AmbientLight(0xffffff, 0.55));
    const key = new DirectionalLight(0xffffff, 2.2);
    key.position.set(3, 6, 4);
    const rimLight = new DirectionalLight(0x93c5fd, 1.4);
    rimLight.position.set(-4, 2, -3);
    const under = new PointLight(0x818cf8, 6, 8);
    under.position.set(0, -2.5, 2);
    scene.add(key, rimLight, under);

    // Geometry shared by the three slabs.
    const slabGeo = new ExtrudeGeometry(roundedSquare(SIDE, 0.12), {
      depth: THICKNESS,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.035,
      bevelSegments: 4,
      curveSegments: 8,
    });
    slabGeo.rotateX(-Math.PI / 2);
    slabGeo.translate(0, -THICKNESS / 2, 0);
    slabGeo.computeVertexNormals();

    const root = new Group();
    scene.add(root);
    const layerGroups: Group[] = [];
    const slabMats: MeshPhysicalMaterial[] = [];
    // Rim and glyph on the top slab fade in with it: [material, max opacity].
    const overlays: [MeshBasicMaterial, number][] = [];
    const disposables: { dispose: () => void }[] = [slabGeo];

    LAYERS.forEach((l, i) => {
      const g = new Group();
      const mat = new MeshPhysicalMaterial({
        color: l.color,
        emissive: l.emissive,
        emissiveIntensity: 0.22,
        roughness: 0.32,
        metalness: 0.08,
        clearcoat: 1,
        clearcoatRoughness: 0.2,
        transparent: true,
        opacity: 0,
      });
      const slab = new Mesh(slabGeo, mat);
      slab.rotation.y = Math.PI / 4;
      g.add(slab);
      slabMats.push(mat);
      disposables.push(mat);

      if (i === 0) {
        const outer = roundedSquare(SIDE + 0.2, 0.18);
        outer.holes.push(roundedSquare(SIDE + 0.15, 0.16) as unknown as Path);
        const rimGeo = new ShapeGeometry(outer, 12);
        rimGeo.rotateX(-Math.PI / 2);
        const rimMat = new MeshBasicMaterial({ color: 0xa7f3d0, transparent: true, opacity: 0, side: DoubleSide });
        const rim = new Mesh(rimGeo, rimMat);
        rim.position.y = THICKNESS / 2 + 0.05;
        rim.rotation.y = Math.PI / 4;
        g.add(rim);

        const glyphMat = new MeshBasicMaterial({ color: 0x09090b, transparent: true, opacity: 0 });
        const glyph = buildGlyph(glyphMat);
        glyph.position.y = THICKNESS / 2 + 0.042;
        g.add(glyph);
        disposables.push(rimGeo, rimMat, glyphMat);
        overlays.push([rimMat, 0.55], [glyphMat, 0.85]);
      }
      layerGroups.push(g);
      root.add(g);
    });

    // Size the canvas to its box.
    const resize = () => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    // The canvas never takes pointer events (CTAs stay clickable); follow the cursor via window.
    const pointer = { x: 0, y: 0 };
    const onMove = (e: PointerEvent) => {
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener("pointermove", onMove, { passive: true });

    const onLost = (e: Event) => {
      e.preventDefault();
      propsRef.current.onContextLost?.();
    };
    renderer.domElement.addEventListener("webglcontextlost", onLost);

    const timer = new Timer();
    let elapsed = 0;
    let readied = false;

    // Page choreography: blend between the poses of the tagged sections around mid-viewport.
    const halfH = camera.position.length() * Math.tan(MathUtils.degToRad(camera.fov / 2));
    const current: ScenePose = { ...DEFAULT_POSE };
    const target: ScenePose = { ...DEFAULT_POSE };
    let sections: HTMLElement[] = [];
    let sectionPoses: ScenePose[] = [];
    const findSections = () => {
      sections = Array.from(document.querySelectorAll<HTMLElement>("[data-scene-pose]"));
      sectionPoses = sections.map((el) => SCENE_POSES[el.dataset.scenePose ?? ""] ?? DEFAULT_POSE);
    };
    findSections();
    let firstPose = true;

    const frame = (time: number) => {
      timer.update(time);
      const delta = Math.min(timer.getDelta(), 0.1);
      elapsed += delta;
      const t = elapsed;

      // Where on the page are we? (reads only; the writes below don't affect layout)
      if (sections.length === 0 || !sections[0].isConnected) findSections();
      const anchors = sections.map((el) => {
        const r = el.getBoundingClientRect();
        return r.top + r.height / 2;
      });
      poseAt(sectionPoses, anchors, window.innerHeight / 2, target);
      if (firstPose) {
        Object.assign(current, target);
        firstPose = false;
      }
      // Ease toward the target so fast or jumpy scrolling still glides.
      for (const k of Object.keys(current) as (keyof ScenePose)[]) {
        current[k] = MathUtils.damp(current[k], target[k], 4, delta);
      }

      // Narrow screens: keep the mark smaller, nearer the centre and fainter behind text.
      const aspect = camera.aspect;
      const narrow = Math.min(1, aspect / 1.1);
      const halfW = halfH * aspect;

      // Idle: slow float, breathing scale (3.4 s, like the 2D mark) and a gentle yaw sway.
      root.scale.setScalar(current.scale * narrow * (1 + 0.03 * Math.sin((t * 2 * Math.PI) / 3.4)));
      root.position.x = current.x * halfW * (aspect < 1 ? 0.3 : 1);
      root.position.y = (current.y * halfH) / Math.cos(ELEVATION) + 0.06 * Math.sin(t * 0.8);
      renderer.domElement.style.opacity = String(current.opacity * (aspect < 1 ? 0.45 : 1));

      // Section yaw + gentle sway + cursor tilt, damped.
      const targetYaw = current.yaw + 0.22 * Math.sin(t * 0.25) + pointer.x * 0.14;
      root.rotation.y = MathUtils.damp(root.rotation.y, targetYaw, 3, delta);
      root.rotation.x = MathUtils.damp(root.rotation.x, pointer.y * 0.1, 3, delta);

      const spread = current.spread;

      layerGroups.forEach((g, i) => {
        // Bottom layer lands first, so the stack builds upward.
        const order = LAYERS.length - 1 - i;
        const p = easeOut((t - order * STAGGER) / ENTRANCE);
        g.position.y = (1 - i) * (LAYER_GAP + spread) + (1 - p) * 1.2;
        slabMats[i].opacity = 0.94 * p;
        if (i === 0) overlays.forEach(([m, max]) => (m.opacity = max * p));
      });

      renderer.render(scene, camera);
      if (!readied) {
        readied = true;
        propsRef.current.onReady?.();
      }
    };

    loopRef.current = {
      start: () => {
        timer.reset();
        renderer.setAnimationLoop(frame);
      },
      stop: () => renderer.setAnimationLoop(null),
    };

    return () => {
      renderer.setAnimationLoop(null);
      loopRef.current = null;
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("webglcontextlost", onLost);
      scene.traverse((o) => {
        if (o instanceof Mesh && o.geometry !== slabGeo) o.geometry.dispose();
      });
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  // Pause the render loop while the hero is off screen.
  useEffect(() => {
    if (active) loopRef.current?.start();
    else loopRef.current?.stop();
  }, [active]);

  return <div ref={hostRef} className="h-full w-full" />;
}

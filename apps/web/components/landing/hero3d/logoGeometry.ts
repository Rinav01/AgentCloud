import * as THREE from "three";

export const SLAB_SIZE = 1.56;
export const CORNER_RADIUS = 0.14;
export const THICKNESS = 0.032;
export const BEVEL_THICKNESS = 0.008;
export const BEVEL_SIZE = 0.01;
export const BEVEL_SEGMENTS = 3;
export const TOP_CAP_Y = THICKNESS / 2 + BEVEL_THICKNESS;

interface LayerSpec {
  name: string;
  bodyColor: number;
  emissiveColor: number;
  emissiveIntensity: number;
  rimColor: number;
}

const LAYER_SPECS: LayerSpec[] = [
  {
    name: "repo-edge",
    bodyColor: 0x111224,
    emissiveColor: 0x312e81,
    emissiveIntensity: 0.22,
    rimColor: 0x6366f1,
  },
  {
    name: "sandbox-build",
    bodyColor: 0x0e1726,
    emissiveColor: 0x1e3a8a,
    emissiveIntensity: 0.24,
    rimColor: 0x60a5fa,
  },
  {
    name: "live-verified",
    bodyColor: 0x0c1c18,
    emissiveColor: 0x065f46,
    emissiveIntensity: 0.26,
    rimColor: 0x34d399,
  },
];

function createRoundedSquareShape(size: number, radius: number): THREE.Shape {
  const half = size / 2;
  const r = Math.min(radius, half);
  const shape = new THREE.Shape();

  shape.moveTo(-half + r, -half);
  shape.lineTo(half - r, -half);
  shape.quadraticCurveTo(half, -half, half, -half + r);
  shape.lineTo(half, half - r);
  shape.quadraticCurveTo(half, half, half - r, half);
  shape.lineTo(-half + r, half);
  shape.quadraticCurveTo(-half, half, -half, half - r);
  shape.lineTo(-half, -half + r);
  shape.quadraticCurveTo(-half, -half, -half + r, -half);

  return shape;
}

function createRoundedSquarePerimeterPoints(
  size: number,
  radius: number,
  y: number,
  divisionsPerCurve = 12
): THREE.Vector3[] {
  const shape = createRoundedSquareShape(size, radius);
  const pts2d = shape.getPoints(divisionsPerCurve);
  // Drop duplicate closing point for closed CatmullRomCurve3 / LineLoop
  const unique = pts2d.length > 1 ? pts2d.slice(0, -1) : pts2d;
  // Match ExtrudeGeometry after rotateX(-Math.PI / 2): (x, y_2d) -> (x, y, -y_2d)
  return unique.map((p) => new THREE.Vector3(p.x, y, -p.y));
}

function buildCodeGlyphMeshes(
  geometries: Set<THREE.BufferGeometry>,
  materials: Set<THREE.Material>
): THREE.Group {
  const glyphGroup = new THREE.Group();
  glyphGroup.name = "code-glyph";
  // Counter-rotate -45 deg around Y so when the square plate is posed as a
  // front-facing diamond (yaw = +pi/4 in XYZ order), </> sits upright & horizontal.
  glyphGroup.rotation.y = -Math.PI / 4;

  // Subtle recessed dark diamond pad underneath the emblem
  const padGeo = new THREE.PlaneGeometry(0.62, 0.36);
  padGeo.rotateX(-Math.PI / 2);
  const padMat = new THREE.MeshBasicMaterial({
    color: 0x07110e,
    transparent: true,
    opacity: 0.65,
    depthWrite: false,
  });
  geometries.add(padGeo);
  materials.add(padMat);
  const pad = new THREE.Mesh(padGeo, padMat);
  pad.position.y = TOP_CAP_Y + 0.0012;
  glyphGroup.add(pad);

  const strokeMat = new THREE.MeshBasicMaterial({
    color: 0xa7f3d0,
    toneMapped: false,
    transparent: true,
    opacity: 0.95,
  });
  materials.add(strokeMat);

  const extrudeStroke = (shape: THREE.Shape) => {
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.006,
      bevelEnabled: false,
      curveSegments: 4,
    });
    geo.rotateX(-Math.PI / 2);
    geometries.add(geo);
    const mesh = new THREE.Mesh(geo, strokeMat);
    mesh.position.y = TOP_CAP_Y + 0.002;
    glyphGroup.add(mesh);
  };

  // Thin crisp strokes in local 2D coordinates scaled around 0.36
  const s = 0.36;
  const w = 0.055 * s;

  // Left chevron "<"
  const left = new THREE.Shape();
  left.moveTo(-0.32 * s, 0.24 * s);
  left.lineTo(-0.62 * s, 0);
  left.lineTo(-0.32 * s, -0.24 * s);
  left.lineTo(-0.32 * s + w, -0.24 * s - w * 0.4);
  left.lineTo(-0.62 * s + w * 1.45, 0);
  left.lineTo(-0.32 * s + w, 0.24 * s + w * 0.4);
  left.closePath();
  extrudeStroke(left);

  // Center slash "/"
  const slash = new THREE.Shape();
  slash.moveTo(-0.11 * s, -0.28 * s);
  slash.lineTo(0.08 * s, 0.28 * s);
  slash.lineTo(0.08 * s + w, 0.28 * s);
  slash.lineTo(-0.11 * s + w, -0.28 * s);
  slash.closePath();
  extrudeStroke(slash);

  // Right chevron ">"
  const right = new THREE.Shape();
  right.moveTo(0.32 * s, 0.24 * s);
  right.lineTo(0.62 * s, 0);
  right.lineTo(0.32 * s, -0.24 * s);
  right.lineTo(0.32 * s - w, -0.24 * s - w * 0.4);
  right.lineTo(0.62 * s - w * 1.45, 0);
  right.lineTo(0.32 * s - w, 0.24 * s + w * 0.4);
  right.closePath();
  extrudeStroke(right);

  return glyphGroup;
}

export interface LogoStackRig {
  root: THREE.Group;
  layerGroups: THREE.Group[];
  slabs: THREE.Mesh[];
  slabMats: THREE.MeshPhysicalMaterial[];
  rimMeshes: THREE.Mesh[];
  rails: THREE.Mesh[];
  railMat: THREE.MeshBasicMaterial;
  sparks: THREE.InstancedMesh;
  sparkSeeds: Array<{ railIndex: number; offset: number; speed: number }>;
  setLayerGap: (
    gap: number,
    layerWave?: [number, number, number],
    layerFan?: number
  ) => void;
  setRailOpacity: (opacity: number) => void;
  updateSparks: (elapsed: number, layerGap: number, speedMultiplier: number) => void;
  dispose: () => void;
}

export function buildLogoStack(): LogoStackRig {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  const root = new THREE.Group();
  root.name = "agentcloud-logo-stack";

  // Shared rounded-square slab geometry
  const slabShape = createRoundedSquareShape(SLAB_SIZE, CORNER_RADIUS);
  const slabGeo = new THREE.ExtrudeGeometry(slabShape, {
    depth: THICKNESS,
    bevelEnabled: true,
    bevelThickness: BEVEL_THICKNESS,
    bevelSize: BEVEL_SIZE,
    bevelSegments: BEVEL_SEGMENTS,
    curveSegments: 16,
  });
  slabGeo.rotateX(-Math.PI / 2);
  slabGeo.center();
  geometries.add(slabGeo);

  // Shared inset hairline geometry on top face
  const insetPts = createRoundedSquarePerimeterPoints(
    SLAB_SIZE * 0.84,
    CORNER_RADIUS * 0.84,
    TOP_CAP_Y + 0.001,
    10
  );
  const insetGeo = new THREE.BufferGeometry().setFromPoints(insetPts);
  geometries.add(insetGeo);

  // Shared top glowing rim curve & bottom hairline
  const rimPts = createRoundedSquarePerimeterPoints(
    SLAB_SIZE + BEVEL_SIZE * 1.4,
    CORNER_RADIUS + BEVEL_SIZE * 0.7,
    0.02,
    12
  );
  const rimCurve = new THREE.CatmullRomCurve3(rimPts, true, "centripetal", 0.2);
  const rimTubeGeo = new THREE.TubeGeometry(rimCurve, 96, 0.0095, 8, true);
  geometries.add(rimTubeGeo);

  const bottomLoopPts = createRoundedSquarePerimeterPoints(
    SLAB_SIZE + BEVEL_SIZE * 1.2,
    CORNER_RADIUS + BEVEL_SIZE * 0.6,
    -0.02,
    12
  );
  const bottomLoopGeo = new THREE.BufferGeometry().setFromPoints(bottomLoopPts);
  geometries.add(bottomLoopGeo);

  const layerGroups: THREE.Group[] = [];
  const slabs: THREE.Mesh[] = [];
  const slabMats: THREE.MeshPhysicalMaterial[] = [];
  const rimMeshes: THREE.Mesh[] = [];

  LAYER_SPECS.forEach((spec, idx) => {
    const group = new THREE.Group();
    group.name = `layer-${spec.name}`;

    const slabMat = new THREE.MeshPhysicalMaterial({
      color: spec.bodyColor,
      emissive: spec.emissiveColor,
      emissiveIntensity: spec.emissiveIntensity,
      metalness: 0.34,
      roughness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.07,
      reflectivity: 0.95,
      envMapIntensity: 1.15,
      transparent: true,
      opacity: 0.91,
    });
    materials.add(slabMat);

    const slab = new THREE.Mesh(slabGeo, slabMat);
    group.add(slab);

    const rimMat = new THREE.MeshBasicMaterial({
      color: spec.rimColor,
      toneMapped: false,
      transparent: true,
      opacity: 0.95,
    });
    materials.add(rimMat);

    const rimMesh = new THREE.Mesh(rimTubeGeo, rimMat);
    group.add(rimMesh);

    const bottomMat = new THREE.LineBasicMaterial({
      color: spec.rimColor,
      transparent: true,
      opacity: 0.35,
    });
    materials.add(bottomMat);
    group.add(new THREE.LineLoop(bottomLoopGeo, bottomMat));

    const insetMat = new THREE.LineBasicMaterial({
      color: 0x24262f,
      transparent: true,
      opacity: 0.5,
    });
    materials.add(insetMat);
    group.add(new THREE.LineLoop(insetGeo, insetMat));

    if (idx === LAYER_SPECS.length - 1) {
      group.add(buildCodeGlyphMeshes(geometries, materials));
    }

    root.add(group);
    layerGroups.push(group);
    slabs.push(slab);
    slabMats.push(slabMat);
    rimMeshes.push(rimMesh);
  });

  // 4 corner vertical axis guide rails
  const railCoords: [number, number][] = [
    [-0.54, -0.54],
    [0.54, -0.54],
    [0.54, 0.54],
    [-0.54, 0.54],
  ];
  const railGeo = new THREE.CylinderGeometry(0.0028, 0.0028, 1, 6);
  geometries.add(railGeo);

  const railMat = new THREE.MeshBasicMaterial({
    color: 0x6366f1,
    transparent: true,
    opacity: 0.24,
    toneMapped: false,
  });
  materials.add(railMat);

  const rails: THREE.Mesh[] = railCoords.map(([x, z]) => {
    const rail = new THREE.Mesh(railGeo, railMat);
    rail.position.set(x, 0, z);
    root.add(rail);
    return rail;
  });

  // 12 instanced signal sparks climbing the corner rails
  const sparkGeo = new THREE.OctahedronGeometry(0.017, 0);
  geometries.add(sparkGeo);

  const sparkMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    toneMapped: false,
    transparent: true,
    opacity: 0.9,
  });
  materials.add(sparkMat);

  const sparkCount = 12;
  const sparks = new THREE.InstancedMesh(sparkGeo, sparkMat, sparkCount);
  sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  const palette = [
    new THREE.Color(0x6366f1),
    new THREE.Color(0x60a5fa),
    new THREE.Color(0x34d399),
  ];
  const sparkSeeds: Array<{ railIndex: number; offset: number; speed: number }> = [];

  for (let i = 0; i < sparkCount; i++) {
    sparks.setColorAt(i, palette[i % palette.length]);
    sparkSeeds.push({
      railIndex: i % railCoords.length,
      offset: (i / sparkCount) % 1,
      speed: 0.24 + (i % 3) * 0.05,
    });
  }
  if (sparks.instanceColor) {
    sparks.instanceColor.needsUpdate = true;
  }
  root.add(sparks);

  const setLayerGap = (
    gap: number,
    layerWave?: [number, number, number],
    layerFan?: number
  ) => {
    const y0 = -gap + (layerWave?.[0] ?? 0);
    const y1 = 0 + (layerWave?.[1] ?? 0);
    const y2 = gap + (layerWave?.[2] ?? 0);

    layerGroups[0].position.y = y0;
    layerGroups[1].position.y = y1;
    layerGroups[2].position.y = y2;

    const fan = layerFan ?? 0;
    layerGroups[0].rotation.y = -fan;
    layerGroups[1].rotation.y = 0;
    layerGroups[2].rotation.y = fan;

    const span = Math.max(0.05, y2 - y0);
    const midY = (y0 + y2) * 0.5;
    for (const rail of rails) {
      rail.position.y = midY;
      rail.scale.y = span;
    }
  };

  const setRailOpacity = (opacity: number) => {
    railMat.opacity = opacity;
  };

  const dummy = new THREE.Object3D();
  const updateSparks = (elapsed: number, layerGap: number, speedMultiplier: number) => {
    const span = Math.max(0.1, layerGap * 2);
    for (let i = 0; i < sparkCount; i++) {
      const seed = sparkSeeds[i];
      const [rx, rz] = railCoords[seed.railIndex];
      const t = (elapsed * seed.speed * speedMultiplier + seed.offset) % 1;
      const y = -layerGap + t * span;
      const pulse = Math.sin(t * Math.PI);
      dummy.position.set(rx, y, rz);
      dummy.rotation.set(elapsed * 1.4, elapsed * 1.1, 0);
      dummy.scale.setScalar(0.45 + 0.75 * pulse);
      dummy.updateMatrix();
      sparks.setMatrixAt(i, dummy.matrix);
    }
    sparks.instanceMatrix.needsUpdate = true;
  };

  setLayerGap(0.28);

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    geometries.clear();
    materials.clear();
  };

  return {
    root,
    layerGroups,
    slabs,
    slabMats,
    rimMeshes,
    rails,
    railMat,
    sparks,
    sparkSeeds,
    setLayerGap,
    setRailOpacity,
    updateSparks,
    dispose,
  };
}

export interface StageSceneryRig {
  group: THREE.Group;
  outerRing: THREE.Mesh;
  innerRing: THREE.Mesh;
  groundGlow: THREE.Mesh;
  dustPoints: THREE.Points;
  dustSeeds: Array<{ angle: number; radius: number; baseY: number; speed: number; phase: number }>;
  setOpacity: (opacity: number) => void;
  update: (elapsed: number, yawBias?: number) => void;
  dispose: () => void;
}

function createGroundGlowTexture(): THREE.Texture {
  const size = 128;
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const grad = ctx.createRadialGradient(
        size / 2,
        size / 2,
        0,
        size / 2,
        size / 2,
        size / 2
      );
      grad.addColorStop(0, "rgba(99, 102, 241, 0.22)");
      grad.addColorStop(0.45, "rgba(99, 102, 241, 0.08)");
      grad.addColorStop(1, "rgba(99, 102, 241, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      const tex = new THREE.CanvasTexture(canvas);
      tex.needsUpdate = true;
      return tex;
    }
  }

  // Fallback 2x2 DataTexture (used in headless/JSDOM environments without 2D canvas)
  const data = new Uint8Array([
    99, 102, 241, 40, 99, 102, 241, 0,
    99, 102, 241, 0, 99, 102, 241, 0,
  ]);
  const fallback = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat);
  fallback.needsUpdate = true;
  return fallback;
}

export function buildStageScenery(): StageSceneryRig {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  const group = new THREE.Group();
  group.name = "architectural-scenery";

  const floorY = -1.12;

  // 1. Radial-faded 3D isometric floor grid (-3.2..+3.2 step 0.4)
  const extent = 3.2;
  const step = 0.4;
  const positions: number[] = [];
  const colors: number[] = [];
  const centerColor = new THREE.Color(0x272a36);
  const edgeColor = new THREE.Color(0x09090b);
  const tmpColor = new THREE.Color();

  const pushSegment = (x1: number, z1: number, x2: number, z2: number) => {
    positions.push(x1, floorY, z1, x2, floorY, z2);
    const d1 = Math.min(1, Math.hypot(x1, z1) / extent);
    const d2 = Math.min(1, Math.hypot(x2, z2) / extent);
    tmpColor.copy(centerColor).lerp(edgeColor, d1 * d1);
    colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    tmpColor.copy(centerColor).lerp(edgeColor, d2 * d2);
    colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
  };

  const count = Math.round((extent * 2) / step);
  for (let i = 0; i <= count; i++) {
    const coord = -extent + i * step;
    for (let j = 0; j < count; j++) {
      const a = -extent + j * step;
      const b = a + step;
      pushSegment(coord, a, coord, b);
      pushSegment(a, coord, b, coord);
    }
  }

  const gridGeo = new THREE.BufferGeometry();
  gridGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  gridGeo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometries.add(gridGeo);

  const gridMat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  materials.add(gridMat);
  group.add(new THREE.LineSegments(gridGeo, gridMat));

  // 2. Counter-rotating orbital telemetry rings + 12 outer ticks
  const innerRingGeo = new THREE.RingGeometry(1.48, 1.5, 96);
  innerRingGeo.rotateX(-Math.PI / 2);
  geometries.add(innerRingGeo);
  const innerRingMat = new THREE.MeshBasicMaterial({
    color: 0x6366f1,
    transparent: true,
    opacity: 0.26,
    toneMapped: false,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  materials.add(innerRingMat);
  const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
  innerRing.position.y = floorY + 0.005;
  group.add(innerRing);

  const outerRingGeo = new THREE.RingGeometry(1.92, 1.932, 96);
  outerRingGeo.rotateX(-Math.PI / 2);
  geometries.add(outerRingGeo);
  const outerRingMat = new THREE.MeshBasicMaterial({
    color: 0x3f3f46,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  materials.add(outerRingMat);
  const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
  outerRing.position.y = floorY + 0.004;

  // 12 radial tick marks attached to outerRing
  const tickPositions: number[] = [];
  for (let i = 0; i < 12; i++) {
    const theta = (i / 12) * Math.PI * 2;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    tickPositions.push(c * 1.932, 0.001, s * 1.932, c * 2.02, 0.001, s * 2.02);
  }
  const tickGeo = new THREE.BufferGeometry();
  tickGeo.setAttribute("position", new THREE.Float32BufferAttribute(tickPositions, 3));
  geometries.add(tickGeo);
  outerRing.add(new THREE.LineSegments(tickGeo, outerRingMat));
  group.add(outerRing);

  // 3. Soft ground reflection pool
  const glowTex = createGroundGlowTexture();
  textures.add(glowTex);
  const glowGeo = new THREE.PlaneGeometry(3.8, 3.8);
  glowGeo.rotateX(-Math.PI / 2);
  geometries.add(glowGeo);
  const glowMat = new THREE.MeshBasicMaterial({
    map: glowTex,
    transparent: true,
    opacity: 1,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  materials.add(glowMat);
  const groundGlow = new THREE.Mesh(glowGeo, glowMat);
  groundGlow.position.y = floorY + 0.01;
  group.add(groundGlow);

  // 4. 24 sparse atmospheric depth points
  const dustCount = 24;
  const dustPos = new Float32Array(dustCount * 3);
  const dustSeeds: StageSceneryRig["dustSeeds"] = [];
  for (let i = 0; i < dustCount; i++) {
    const angle = (i / dustCount) * Math.PI * 2 + (i % 3) * 0.25;
    const radius = 1.35 + ((i * 37) % 100) / 100 * 1.25;
    const baseY = -0.85 + ((i * 53) % 100) / 100 * 1.9;
    dustSeeds.push({
      angle,
      radius,
      baseY,
      speed: 0.12 + (i % 4) * 0.03,
      phase: i * 0.7,
    });
    dustPos[i * 3] = Math.cos(angle) * radius;
    dustPos[i * 3 + 1] = baseY;
    dustPos[i * 3 + 2] = Math.sin(angle) * radius;
  }

  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
  geometries.add(dustGeo);

  const dustMat = new THREE.PointsMaterial({
    color: 0x818cf8,
    size: 0.028,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  materials.add(dustMat);
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  group.add(dustPoints);

  const setOpacity = (opacity: number) => {
    const clamped = Math.max(0, Math.min(1, opacity));
    gridMat.opacity = 0.45 * clamped;
    innerRingMat.opacity = 0.26 * clamped;
    outerRingMat.opacity = 0.28 * clamped;
    glowMat.opacity = clamped;
    dustMat.opacity = 0.24 * clamped;
  };

  const update = (elapsed: number, yawBias?: number) => {
    const bias = yawBias ?? 0;
    innerRing.rotation.y = elapsed * 0.11 + bias * 0.25;
    outerRing.rotation.y = -elapsed * 0.065 - bias * 0.15;
    const attr = dustGeo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < dustCount; i++) {
      const s = dustSeeds[i];
      const a = s.angle + elapsed * s.speed * 0.25;
      attr.setXYZ(
        i,
        Math.cos(a) * s.radius,
        s.baseY + Math.sin(elapsed * 0.6 + s.phase) * 0.06,
        Math.sin(a) * s.radius
      );
    }
    attr.needsUpdate = true;
  };

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    for (const tex of textures) tex.dispose();
    geometries.clear();
    materials.clear();
    textures.clear();
  };

  return {
    group,
    outerRing,
    innerRing,
    groundGlow,
    dustPoints,
    dustSeeds,
    setOpacity,
    update,
    dispose,
  };
}

import * as THREE from "three";

export interface EnclaveCoreRig {
  root: THREE.Group;
  brackets: THREE.Group[];
  outerGimbal: THREE.Group;
  innerGimbal: THREE.Group;
  coreGroup: THREE.Group;
  sparks: THREE.InstancedMesh;
  update: (elapsed: number, expansion: number, speedMultiplier: number) => void;
  dispose: () => void;
}

/**
 * Builds the "Under the hood" 3D asset: an Isolated Sandbox Enclave Core.
 * - Outer Containment Cage (#6366f1 indigo): 8 expanding corner L-brackets
 * - Middle Runtime Gimbals (#60a5fa blue): counter-rotating smoked-glass rings
 * - Inner Verified Compute Core (#34d399 emerald): faceted smoked-glass core + pulsing kernel
 */
export function buildEnclaveCore(): EnclaveCoreRig {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  const root = new THREE.Group();
  root.name = "sandbox-enclave-core";

  // ── 1. Outer Containment Cage (Indigo #6366f1) ─────────────────────────────
  const bracketBodyMat = new THREE.MeshPhysicalMaterial({
    color: 0x111224,
    emissive: 0x312e81,
    emissiveIntensity: 0.22,
    metalness: 0.35,
    roughness: 0.18,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.15,
    transparent: true,
    opacity: 0.92,
  });
  materials.add(bracketBodyMat);

  const bracketRimMat = new THREE.MeshBasicMaterial({
    color: 0x6366f1,
    toneMapped: false,
    transparent: true,
    opacity: 0.95,
  });
  materials.add(bracketRimMat);

  const armLen = 0.34;
  const armThick = 0.044;
  const rimThick = 0.011;

  const strutXGeo = new THREE.BoxGeometry(armLen, armThick, armThick);
  const strutYGeo = new THREE.BoxGeometry(armThick, armLen, armThick);
  const strutZGeo = new THREE.BoxGeometry(armThick, armThick, armLen);
  const rimXGeo = new THREE.BoxGeometry(armLen + 0.008, rimThick, rimThick);
  const rimYGeo = new THREE.BoxGeometry(rimThick, armLen + 0.008, rimThick);
  const rimZGeo = new THREE.BoxGeometry(rimThick, rimThick, armLen + 0.008);
  geometries.add(strutXGeo);
  geometries.add(strutYGeo);
  geometries.add(strutZGeo);
  geometries.add(rimXGeo);
  geometries.add(rimYGeo);
  geometries.add(rimZGeo);

  const baseHalf = 0.78;
  const signs: [number, number, number][] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        signs.push([sx, sy, sz]);
      }
    }
  }

  const brackets: THREE.Group[] = signs.map(([sx, sy, sz]) => {
    const b = new THREE.Group();
    b.position.set(sx * baseHalf, sy * baseHalf, sz * baseHalf);

    const sxMesh = new THREE.Mesh(strutXGeo, bracketBodyMat);
    sxMesh.position.set(-sx * (armLen * 0.5 - armThick * 0.5), 0, 0);
    b.add(sxMesh);

    const syMesh = new THREE.Mesh(strutYGeo, bracketBodyMat);
    syMesh.position.set(0, -sy * (armLen * 0.5 - armThick * 0.5), 0);
    b.add(syMesh);

    const szMesh = new THREE.Mesh(strutZGeo, bracketBodyMat);
    szMesh.position.set(0, 0, -sz * (armLen * 0.5 - armThick * 0.5));
    b.add(szMesh);

    // Outer luminous edge strips
    const rxMesh = new THREE.Mesh(rimXGeo, bracketRimMat);
    rxMesh.position.set(
      -sx * (armLen * 0.5 - armThick * 0.5),
      sy * (armThick * 0.5 + 0.003),
      sz * (armThick * 0.5 + 0.003)
    );
    b.add(rxMesh);

    const ryMesh = new THREE.Mesh(rimYGeo, bracketRimMat);
    ryMesh.position.set(
      sx * (armThick * 0.5 + 0.003),
      -sy * (armLen * 0.5 - armThick * 0.5),
      sz * (armThick * 0.5 + 0.003)
    );
    b.add(ryMesh);

    const rzMesh = new THREE.Mesh(rimZGeo, bracketRimMat);
    rzMesh.position.set(
      sx * (armThick * 0.5 + 0.003),
      sy * (armThick * 0.5 + 0.003),
      -sz * (armLen * 0.5 - armThick * 0.5)
    );
    b.add(rzMesh);

    root.add(b);
    return b;
  });

  // ── 2. Middle Counter-Rotating Runtime Gimbals (Blue #60a5fa) ──────────────
  const gimbalBodyMat = new THREE.MeshPhysicalMaterial({
    color: 0x0e1726,
    emissive: 0x1e3a8a,
    emissiveIntensity: 0.24,
    metalness: 0.36,
    roughness: 0.16,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    envMapIntensity: 1.15,
    transparent: true,
    opacity: 0.91,
  });
  materials.add(gimbalBodyMat);

  const gimbalRimMat = new THREE.MeshBasicMaterial({
    color: 0x60a5fa,
    toneMapped: false,
    transparent: true,
    opacity: 0.95,
  });
  materials.add(gimbalRimMat);

  const outerGimbal = new THREE.Group();
  outerGimbal.name = "runtime-outer-gimbal";
  const outerTorusGeo = new THREE.TorusGeometry(0.62, 0.022, 12, 72);
  const outerRimGeo = new THREE.TorusGeometry(0.642, 0.0055, 8, 72);
  const tickNodeGeo = new THREE.OctahedronGeometry(0.024, 0);
  geometries.add(outerTorusGeo);
  geometries.add(outerRimGeo);
  geometries.add(tickNodeGeo);

  outerGimbal.add(new THREE.Mesh(outerTorusGeo, gimbalBodyMat));
  outerGimbal.add(new THREE.Mesh(outerRimGeo, gimbalRimMat));
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2;
    const node = new THREE.Mesh(tickNodeGeo, gimbalRimMat);
    node.position.set(Math.cos(angle) * 0.62, Math.sin(angle) * 0.62, 0);
    outerGimbal.add(node);
  }
  root.add(outerGimbal);

  const innerGimbal = new THREE.Group();
  innerGimbal.name = "runtime-inner-gimbal";
  innerGimbal.rotation.set(Math.PI / 3, 0, Math.PI / 6);
  const innerTorusGeo = new THREE.TorusGeometry(0.46, 0.016, 10, 64);
  const innerRimGeo = new THREE.TorusGeometry(0.478, 0.005, 8, 64);
  const beadGeo = new THREE.OctahedronGeometry(0.022, 0);
  geometries.add(innerTorusGeo);
  geometries.add(innerRimGeo);
  geometries.add(beadGeo);

  innerGimbal.add(new THREE.Mesh(innerTorusGeo, gimbalBodyMat));
  innerGimbal.add(new THREE.Mesh(innerRimGeo, gimbalRimMat));
  for (const s of [-1, 1]) {
    const bead = new THREE.Mesh(beadGeo, gimbalRimMat);
    bead.position.set(s * 0.46, 0, 0);
    innerGimbal.add(bead);
  }
  root.add(innerGimbal);

  // ── 3. Inner Verified Compute Core (Emerald #34d399) ───────────────────────
  const coreGroup = new THREE.Group();
  coreGroup.name = "verified-compute-core";

  const coreGeo = new THREE.OctahedronGeometry(0.29, 0);
  const coreEdgesGeo = new THREE.EdgesGeometry(coreGeo);
  const kernelGeo = new THREE.IcosahedronGeometry(0.11, 0);
  const orbitNodeGeo = new THREE.OctahedronGeometry(0.024, 0);
  geometries.add(coreGeo);
  geometries.add(coreEdgesGeo);
  geometries.add(kernelGeo);
  geometries.add(orbitNodeGeo);

  const coreBodyMat = new THREE.MeshPhysicalMaterial({
    color: 0x0c1c18,
    emissive: 0x065f46,
    emissiveIntensity: 0.32,
    metalness: 0.25,
    roughness: 0.14,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.2,
    transparent: true,
    opacity: 0.9,
  });
  const coreEdgeMat = new THREE.LineBasicMaterial({
    color: 0x34d399,
    toneMapped: false,
    transparent: true,
    opacity: 0.95,
  });
  const kernelMat = new THREE.MeshBasicMaterial({
    color: 0xa7f3d0,
    toneMapped: false,
    transparent: true,
    opacity: 0.9,
  });
  materials.add(coreBodyMat);
  materials.add(coreEdgeMat);
  materials.add(kernelMat);

  coreGroup.add(new THREE.Mesh(coreGeo, coreBodyMat));
  coreGroup.add(new THREE.LineSegments(coreEdgesGeo, coreEdgeMat));
  const kernelMesh = new THREE.Mesh(kernelGeo, kernelMat);
  coreGroup.add(kernelMesh);

  const orbitPalette = [0x34d399, 0x60a5fa, 0x6366f1];
  const orbitNodes = orbitPalette.map((hex) => {
    const mat = new THREE.MeshBasicMaterial({
      color: hex,
      toneMapped: false,
      transparent: true,
      opacity: 0.95,
    });
    materials.add(mat);
    const mesh = new THREE.Mesh(orbitNodeGeo, mat);
    coreGroup.add(mesh);
    return mesh;
  });

  root.add(coreGroup);

  // ── 4. 12 Instanced Data-Bus Sparks along ±X, ±Y, ±Z axes ──────────────────
  const sparkGeo = new THREE.OctahedronGeometry(0.015, 0);
  const sparkMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    toneMapped: false,
    transparent: true,
    opacity: 0.9,
  });
  geometries.add(sparkGeo);
  materials.add(sparkMat);

  const sparkCount = 12;
  const sparks = new THREE.InstancedMesh(sparkGeo, sparkMat, sparkCount);
  sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  const sparkColors = [
    new THREE.Color(0x6366f1),
    new THREE.Color(0x60a5fa),
    new THREE.Color(0x34d399),
  ];
  const sparkAxes: [number, number, number][] = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  const sparkSeeds = Array.from({ length: sparkCount }, (_, i) => ({
    axis: sparkAxes[i % sparkAxes.length],
    offset: (i / sparkCount) % 1,
    speed: 0.34 + (i % 3) * 0.08,
  }));

  for (let i = 0; i < sparkCount; i++) {
    sparks.setColorAt(i, sparkColors[i % sparkColors.length]);
  }
  if (sparks.instanceColor) {
    sparks.instanceColor.needsUpdate = true;
  }
  root.add(sparks);

  const dummy = new THREE.Object3D();

  const update = (elapsed: number, expansion: number, speedMultiplier: number) => {
    const exp = Math.max(0, Math.min(1.2, expansion));
    const offset = exp * 0.24;

    for (let i = 0; i < brackets.length; i++) {
      const [sx, sy, sz] = signs[i];
      brackets[i].position.set(
        sx * (baseHalf + offset),
        sy * (baseHalf + offset),
        sz * (baseHalf + offset)
      );
    }

    outerGimbal.rotation.y = elapsed * 0.38;
    outerGimbal.rotation.x = Math.sin(elapsed * 0.32) * 0.28;

    innerGimbal.rotation.z = -elapsed * 0.52;
    innerGimbal.rotation.y = Math.PI / 4 + Math.cos(elapsed * 0.28) * 0.22;

    coreGroup.rotation.y = elapsed * 0.55;
    coreGroup.rotation.x = Math.sin(elapsed * 0.45) * 0.2;

    const pulse = 0.88 + Math.sin(elapsed * 2.6) * 0.16;
    kernelMesh.scale.setScalar(pulse);

    for (let i = 0; i < orbitNodes.length; i++) {
      const a = elapsed * 1.15 + (i * Math.PI * 2) / orbitNodes.length;
      orbitNodes[i].position.set(
        Math.cos(a) * 0.37,
        Math.sin(a * 0.8) * 0.14,
        Math.sin(a) * 0.37
      );
    }

    const maxR = baseHalf + offset;
    const minR = 0.28;
    for (let i = 0; i < sparkCount; i++) {
      const seed = sparkSeeds[i];
      const t = (elapsed * seed.speed * speedMultiplier + seed.offset) % 1;
      const r = minR + t * (maxR - minR);
      dummy.position.set(
        seed.axis[0] * r,
        seed.axis[1] * r,
        seed.axis[2] * r
      );
      dummy.rotation.set(elapsed * 1.6, elapsed * 1.2, 0);
      dummy.scale.setScalar(0.45 + 0.75 * Math.sin(t * Math.PI));
      dummy.updateMatrix();
      sparks.setMatrixAt(i, dummy.matrix);
    }
    sparks.instanceMatrix.needsUpdate = true;
  };

  update(0, 0.18, 1);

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
    brackets,
    outerGimbal,
    innerGimbal,
    coreGroup,
    sparks,
    update,
    dispose,
  };
}

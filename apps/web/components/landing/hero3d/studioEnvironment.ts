import * as THREE from "three";

/**
 * Builds a dark obsidian studio PMREM environment map for WebGL reflections.
 * Uses a dark matte enclosure with narrow grazing-angle rim strips so smoked-glass
 * bevels gleam without washing out the dark plate bodies.
 */
export function buildStudioEnvironment(
  renderer: THREE.WebGLRenderer
): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // Dark matte obsidian room shell
  const roomGeo = new THREE.BoxGeometry(14, 14, 14);
  const roomMat = new THREE.MeshBasicMaterial({
    color: 0x07080c,
    side: THREE.BackSide,
  });
  geometries.push(roomGeo);
  materials.push(roomMat);
  envScene.add(new THREE.Mesh(roomGeo, roomMat));

  const addRimStrip = (
    width: number,
    height: number,
    position: [number, number, number],
    hex: number,
    intensity: number
  ) => {
    const geo = new THREE.PlaneGeometry(width, height);
    const color = new THREE.Color(hex).multiplyScalar(intensity);
    const mat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
    });
    geometries.push(geo);
    materials.push(mat);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
  };

  // Top-back hairline silver strip
  addRimStrip(4.2, 0.24, [0, 4.5, -2.5], 0xcbd5e1, 1.15);
  // Left indigo rim bar
  addRimStrip(3.2, 0.45, [-4.8, 0.4, 1.2], 0x6366f1, 1.5);
  // Right-top emerald rim bar
  addRimStrip(3.0, 0.4, [4.6, 2.2, 1.4], 0x34d399, 1.3);
  // Subtle cool blue rear-right fill
  addRimStrip(2.6, 0.3, [2.4, -1.8, -3.6], 0x60a5fa, 0.9);

  const rt = pmrem.fromScene(envScene, 0.04);

  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
  pmrem.dispose();

  return rt;
}

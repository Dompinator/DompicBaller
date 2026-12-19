import * as THREE from 'three';
import type { FeltTheme, TableGeometry } from '../types';
import { createFeltTexture, createWoodTexture } from './textures';

export interface TableBuildResult {
  group: THREE.Group;
  feltMaterial: THREE.MeshStandardMaterial;
  cushionMaterial: THREE.MeshStandardMaterial;
  setTheme: (theme: FeltTheme) => void;
  dispose: () => void;
}

/**
 * Builds the composite 2.5D/3D tournament billiard table directly from TABLE_GEOMETRY
 * so every cushion rail, pocket jaw bevel, and pocket hole matches physics 1:1.
 */
export function buildPoolTable(
  table: TableGeometry,
  initialTheme: FeltTheme,
  maxAnisotropy: number,
): TableBuildResult {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // Materials
  let currentFeltTex = track(createFeltTexture(initialTheme, table, maxAnisotropy));
  const feltMaterial = track(
    new THREE.MeshStandardMaterial({
      map: currentFeltTex,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.25,
    }),
  );

  const cushionMaterial = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(initialTheme.cushionHex),
      roughness: 0.86,
      metalness: 0.03,
      envMapIntensity: 0.25,
    }),
  );

  const woodTex = track(createWoodTexture(maxAnisotropy));
  const railWoodMaterial = track(
    new THREE.MeshStandardMaterial({
      map: woodTex,
      roughness: 0.34,
      metalness: 0.06,
      envMapIntensity: 0.6,
    }),
  );

  const apronWoodMaterial = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#27160f'),
      roughness: 0.48,
      metalness: 0.05,
      envMapIntensity: 0.35,
    }),
  );

  const brassMaterial = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#c8a253'),
      metalness: 0.88,
      roughness: 0.26,
      envMapIntensity: 1.0,
    }),
  );

  const pocketVoidMaterial = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#07080a'),
      roughness: 0.98,
      metalness: 0.0,
    }),
  );

  const pocketLeatherMaterial = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1a1412'),
      roughness: 0.72,
      metalness: 0.05,
    }),
  );

  const diamondMaterial = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ede7d5'),
      roughness: 0.3,
      metalness: 0.1,
    }),
  );

  const L = table.halfLength;
  const W = table.halfWidth;
  const railH = table.railHeight;
  const railThickness = 0.165;
  const subCushionDepth = 0.065;

  // 1. Studio floor plane beneath the table for visual grounding
  const floorGeo = track(new THREE.PlaneGeometry(14, 10));
  const floorMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#12171b'),
      roughness: 0.92,
      metalness: 0.04,
      envMapIntensity: 0.18,
    }),
  );
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.y = -0.82;
  floorMesh.receiveShadow = true;
  group.add(floorMesh);

  // 2. Dark under-table slate chassis & recessed pocket floor (sits slightly below felt)
  const chassisW = (L + railThickness) * 2;
  const chassisD = (W + railThickness) * 2;
  const chassisGeo = track(new THREE.BoxGeometry(chassisW - 0.04, 0.22, chassisD - 0.04));
  const chassisMesh = new THREE.Mesh(chassisGeo, apronWoodMaterial);
  chassisMesh.position.y = -0.14;
  chassisMesh.castShadow = true;
  chassisMesh.receiveShadow = true;
  group.add(chassisMesh);

  // 4 sturdy tapered legs grounded on the studio floor
  const legGeo = track(new THREE.CylinderGeometry(0.08, 0.055, 0.62, 16));
  const legFootGeo = track(new THREE.CylinderGeometry(0.065, 0.068, 0.035, 16));
  const legPositions: Array<[number, number]> = [
    [-L * 0.72, -W * 0.66],
    [L * 0.72, -W * 0.66],
    [-L * 0.72, W * 0.66],
    [L * 0.72, W * 0.66],
  ];
  for (const [lx, lz] of legPositions) {
    const leg = new THREE.Mesh(legGeo, apronWoodMaterial);
    leg.position.set(lx, -0.52, lz);
    leg.castShadow = true;
    group.add(leg);

    const foot = new THREE.Mesh(legFootGeo, brassMaterial);
    foot.position.set(lx, -0.805, lz);
    group.add(foot);
  }

  // 3. Recessed green felt playing surface (sits cleanly at y = 0)
  // Extend slightly underneath cushions so pocket cutouts remain covered by felt rim/wells
  const bedGeo = track(new THREE.BoxGeometry(L * 2 + 0.24, 0.04, W * 2 + 0.24));
  const bedMesh = new THREE.Mesh(bedGeo, pocketVoidMaterial);
  bedMesh.position.y = -0.025;
  group.add(bedMesh);

  const feltGeo = track(new THREE.PlaneGeometry(L * 2, W * 2));
  const feltMesh = new THREE.Mesh(feltGeo, feltMaterial);
  feltMesh.rotation.x = -Math.PI / 2;
  feltMesh.position.y = 0;
  feltMesh.receiveShadow = true;
  group.add(feltMesh);

  // Narrow felt skirt strips right under pocket mouth entrances so the table reads seamlessly
  const skirtThickness = 0.05;
  const skirtGeoH = track(new THREE.PlaneGeometry(L * 2, skirtThickness));
  const skirtTop = new THREE.Mesh(skirtGeoH, cushionMaterial);
  skirtTop.rotation.x = -Math.PI / 2;
  skirtTop.position.set(0, -0.002, -W - skirtThickness * 0.5);
  group.add(skirtTop);

  const skirtBot = new THREE.Mesh(skirtGeoH, cushionMaterial);
  skirtBot.rotation.x = -Math.PI / 2;
  skirtBot.position.set(0, -0.002, W + skirtThickness * 0.5);
  group.add(skirtBot);

  const skirtGeoV = track(new THREE.PlaneGeometry(skirtThickness, W * 2));
  const skirtLeft = new THREE.Mesh(skirtGeoV, cushionMaterial);
  skirtLeft.rotation.x = -Math.PI / 2;
  skirtLeft.position.set(-L - skirtThickness * 0.5, -0.002, 0);
  group.add(skirtLeft);

  const skirtRight = new THREE.Mesh(skirtGeoV, cushionMaterial);
  skirtRight.rotation.x = -Math.PI / 2;
  skirtRight.position.set(L + skirtThickness * 0.5, -0.002, 0);
  group.add(skirtRight);

  // 4. Physical cushion rails & angled pocket jaws built directly from TABLE_GEOMETRY.segments
  const buildRailBody = (segId: string, ax: number, az: number, bx: number, bz: number, isJaw: boolean) => {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    const midX = (ax + bx) * 0.5;
    const midZ = (az + bz) * 0.5;
    const angle = Math.atan2(dz, dx);

    const depth = isJaw ? 0.022 : subCushionDepth;
    const geo = track(new THREE.BoxGeometry(len, railH, depth));
    const mesh = new THREE.Mesh(geo, cushionMaterial);

    // Offset outward away from table center
    const outX = segId.includes('left_rail')
      ? -1
      : segId.includes('right_rail')
        ? 1
        : 0;
    const outZ = segId.startsWith('top')
      ? -1
      : segId.startsWith('bottom')
        ? 1
        : 0;

    if (!isJaw) {
      mesh.position.set(midX + outX * depth * 0.5, railH * 0.5, midZ + outZ * depth * 0.5);
    } else {
      // For angled jaws, push slightly outward from playing bed center
      let nx = -dz / len;
      let nz = dx / len;
      if (nx * midX + nz * midZ < 0) {
        nx = -nx;
        nz = -nz;
      }
      mesh.position.set(midX + nx * depth * 0.45, railH * 0.5, midZ + nz * depth * 0.45);
    }
    mesh.rotation.y = -angle;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  for (const seg of table.segments) {
    buildRailBody(seg.id, seg.a.x, seg.a.z, seg.b.x, seg.b.z, seg.kind === 'jaw');
  }

  // 5. Wide mitered walnut wooden top rails surrounding the cushions
  const woodH = railH + 0.018;
  const woodOuterOffset = subCushionDepth + 0.05;
  const longRailSpan = L - table.cornerCut - table.sideMouthHalf + 0.03;
  const shortRailSpan = W * 2 - table.cornerCut * 2 + 0.06;

  // 4 long top/bottom wooden rail bars
  const longRailGeo = track(new THREE.BoxGeometry(longRailSpan, woodH, railThickness - subCushionDepth + 0.01));
  const longBarDepth = railThickness - subCushionDepth + 0.01;
  const longRailPlacements: Array<[number, number]> = [
    [-(L - table.cornerCut + table.sideMouthHalf) * 0.5, -W - woodOuterOffset],
    [(L - table.cornerCut + table.sideMouthHalf) * 0.5, -W - woodOuterOffset],
    [-(L - table.cornerCut + table.sideMouthHalf) * 0.5, W + woodOuterOffset],
    [(L - table.cornerCut + table.sideMouthHalf) * 0.5, W + woodOuterOffset],
  ];
  for (const [rx, rz] of longRailPlacements) {
    const m = new THREE.Mesh(longRailGeo, railWoodMaterial);
    m.position.set(rx, woodH * 0.5, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  // 2 short left/right wooden rail bars
  const shortRailGeo = track(new THREE.BoxGeometry(longBarDepth, woodH, shortRailSpan));
  const shortRailPlacements: Array<[number, number]> = [
    [-L - woodOuterOffset, 0],
    [L + woodOuterOffset, 0],
  ];
  for (const [rx, rz] of shortRailPlacements) {
    const m = new THREE.Mesh(shortRailGeo, railWoodMaterial);
    m.position.set(rx, woodH * 0.5, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  // 6. Outer decorative brass trim strips along the cabinet sides
  const trimH = 0.012;
  const trimLongGeo = track(new THREE.BoxGeometry(chassisW + 0.01, trimH, 0.012));
  const trimShortGeo = track(new THREE.BoxGeometry(0.012, trimH, chassisD + 0.01));
  const trimTop = new THREE.Mesh(trimLongGeo, brassMaterial);
  trimTop.position.set(0, -0.025, -W - railThickness);
  group.add(trimTop);
  const trimBot = new THREE.Mesh(trimLongGeo, brassMaterial);
  trimBot.position.set(0, -0.025, W + railThickness);
  group.add(trimBot);
  const trimL = new THREE.Mesh(trimShortGeo, brassMaterial);
  trimL.position.set(-L - railThickness, -0.025, 0);
  group.add(trimL);
  const trimR = new THREE.Mesh(trimShortGeo, brassMaterial);
  trimR.position.set(L + railThickness, -0.025, 0);
  group.add(trimR);

  // 7. Inlaid ivory diamond sights along wooden rails (authentic 3 per rail section)
  const diamondGeo = track(new THREE.OctahedronGeometry(0.0085, 0));
  diamondGeo.scale(1, 0.35, 1);

  for (const sideZ of [-1, 1]) {
    const zPos = sideZ * (W + woodOuterOffset);
    // Left half diamonds (positions 1, 2, 3 of 4 divisions)
    for (let i = 1; i <= 3; i++) {
      const xPos = -L + (i / 4) * L;
      const d = new THREE.Mesh(diamondGeo, diamondMaterial);
      d.position.set(xPos, woodH + 0.001, zPos);
      d.rotation.y = Math.PI / 4;
      group.add(d);
    }
    // Right half diamonds
    for (let i = 1; i <= 3; i++) {
      const xPos = (i / 4) * L;
      const d = new THREE.Mesh(diamondGeo, diamondMaterial);
      d.position.set(xPos, woodH + 0.001, zPos);
      d.rotation.y = Math.PI / 4;
      group.add(d);
    }
  }
  for (const sideX of [-1, 1]) {
    const xPos = sideX * (L + woodOuterOffset);
    for (let i = 1; i <= 3; i++) {
      const zPos = -W + (i / 2) * W;
      const d = new THREE.Mesh(diamondGeo, diamondMaterial);
      d.position.set(xPos, woodH + 0.001, zPos);
      d.rotation.y = Math.PI / 4;
      group.add(d);
    }
  }

  // 8. Six sunken pockets with dark interior wells, leather rims, and brushed brass castings
  for (const p of table.pockets) {
    const rVis = p.visualRadius;

    // Dark recessed circular drop hole
    const holeGeo = track(new THREE.CylinderGeometry(rVis, rVis * 0.9, 0.14, 28));
    const holeMesh = new THREE.Mesh(holeGeo, pocketVoidMaterial);
    holeMesh.position.set(p.center.x, -0.064, p.center.z);
    group.add(holeMesh);

    // Subtle leather liner ring framing the pocket opening
    const linerGeo = track(new THREE.TorusGeometry(rVis + 0.008, 0.012, 12, 28));
    const linerMesh = new THREE.Mesh(linerGeo, pocketLeatherMaterial);
    linerMesh.rotation.x = Math.PI / 2;
    linerMesh.position.set(p.center.x, woodH - 0.004, p.center.z);
    group.add(linerMesh);

    // Brushed brass corner or side casting plate
    if (p.kind === 'corner') {
      const sx = Math.sign(p.center.x);
      const sz = Math.sign(p.center.z);
      const capGeo = track(new THREE.CylinderGeometry(rVis + 0.056, rVis + 0.06, woodH + 0.006, 20, 1, false, 0, Math.PI * 1.15));
      const cap = new THREE.Mesh(capGeo, brassMaterial);
      cap.position.set(p.center.x + sx * 0.012, woodH * 0.5 + 0.002, p.center.z + sz * 0.012);
      // Orient outer arc toward table corner
      const cornerAngle = Math.atan2(sz, sx);
      cap.rotation.y = -cornerAngle - Math.PI * 0.08;
      group.add(cap);
    } else {
      const sz = Math.sign(p.center.z);
      const sideCapGeo = track(new THREE.BoxGeometry(rVis * 2.55, woodH + 0.008, 0.072));
      const sideCap = new THREE.Mesh(sideCapGeo, brassMaterial);
      sideCap.position.set(0, woodH * 0.5 + 0.002, sz * (W + railThickness - 0.018));
      group.add(sideCap);
    }
  }

  return {
    group,
    feltMaterial,
    cushionMaterial,
    setTheme(theme: FeltTheme) {
      const nextTex = createFeltTexture(theme, table, maxAnisotropy);
      feltMaterial.map = nextTex;
      feltMaterial.needsUpdate = true;
      currentFeltTex.dispose();
      currentFeltTex = nextTex;
      cushionMaterial.color.set(theme.cushionHex);
    },
    dispose() {
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}

/**
 * Builds a sleek composite 3D billiard cue stick (oriented along -X so tip sits at local x = 0).
 */
export function buildCueStick(): { group: THREE.Group; dispose: () => void } {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // Orient segments horizontally along -X (tip at x=0, butt extending toward -X)
  const makePart = (rFront: number, rBack: number, len: number, centerX: number, mat: THREE.Material) => {
    const geo = track(new THREE.CylinderGeometry(rFront, rBack, len, 18));
    geo.rotateZ(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.x = centerX;
    mesh.castShadow = true;
    return mesh;
  };

  const tipMat = track(new THREE.MeshStandardMaterial({ color: '#2b5f8a', roughness: 0.9, metalness: 0 }));
  const ferruleMat = track(new THREE.MeshStandardMaterial({ color: '#f2efe6', roughness: 0.35, metalness: 0 }));
  const shaftMat = track(new THREE.MeshStandardMaterial({ color: '#e5cca0', roughness: 0.38, metalness: 0.02 }));
  const jointMat = track(new THREE.MeshStandardMaterial({ color: '#d4b36a', roughness: 0.22, metalness: 0.9 }));
  const buttMat = track(new THREE.MeshStandardMaterial({ color: '#2c1810', roughness: 0.32, metalness: 0.06 }));
  const wrapMat = track(new THREE.MeshStandardMaterial({ color: '#14171a', roughness: 0.85, metalness: 0 }));

  // Total cue length ~1.46m (authentic pool cue scale)
  group.add(makePart(0.0062, 0.0065, 0.012, -0.006, tipMat));
  group.add(makePart(0.0065, 0.0068, 0.024, -0.024, ferruleMat));
  group.add(makePart(0.0068, 0.0108, 0.68, -0.376, shaftMat));
  group.add(makePart(0.0109, 0.0114, 0.028, -0.73, jointMat));
  group.add(makePart(0.0114, 0.0132, 0.22, -0.854, buttMat));
  group.add(makePart(0.0133, 0.015, 0.28, -1.104, wrapMat));
  group.add(makePart(0.015, 0.016, 0.16, -1.324, buttMat));
  group.add(makePart(0.0158, 0.0158, 0.014, -1.411, jointMat));

  return {
    group,
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

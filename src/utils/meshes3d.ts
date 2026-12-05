import * as THREE from 'three';
import { BusColor, COLOR_PALETTES, Passenger, Slot, Vehicle } from '../types/game';
import {
  ActiveOverpass3D,
  ActiveRoadGeometry3D,
  ActiveTunnel3D,
  getFeederPosition3D,
  getOverpassLiftAtFrac,
  getRingPosition3D,
  getRoadGeometryForShape3D,
  LAUNCH_PAD_Z,
  LAUNCH_PADS_3D,
  ROAD_PLANE_H,
  ROAD_PLANE_W,
  ROAD_Z_BOTTOM,
  ROAD_Z_TOP,
  sampleSplineAtDistance3D,
  SampledSpline3D,
  worldToRoadUV,
} from './geometry3d';
import { getRoadShapeById, RoadShapeId } from './roadShapes';
import {
  createFlameSpriteSheetTexture,
  createRocketBadgeTexture,
  createSmokeSpriteSheetTexture,
  ensureRocketFleetSprites,
  setGridSpriteFrame,
} from './rocketSprites';

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _euler = new THREE.Euler();
const _color = new THREE.Color();

function createRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const shape = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  const rad = Math.min(r, hw, hh);
  shape.moveTo(-hw + rad, -hh);
  shape.lineTo(hw - rad, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + rad);
  shape.lineTo(hw, hh - rad);
  shape.quadraticCurveTo(hw, hh, hw - rad, hh);
  shape.lineTo(-hw + rad, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - rad);
  shape.lineTo(-hw, -hh + rad);
  shape.quadraticCurveTo(-hw, -hh, -hw + rad, -hh);
  return shape;
}

const ROAD_TEX_W = 1600;
const ROAD_TEX_H = 1280;
let cachedStaticRoadCanvas: HTMLCanvasElement | null = null;
let staticRoadPendingListeners: Array<() => void> = [];
let staticRoadLoading = false;

function ensureStaticRoadCanvas(onReady: () => void): HTMLCanvasElement | null {
  if (cachedStaticRoadCanvas) return cachedStaticRoadCanvas;
  staticRoadPendingListeners.push(onReady);
  if (staticRoadLoading) return null;
  staticRoadLoading = true;

  const img = new Image();
  img.onload = () => {
    const off = document.createElement('canvas');
    const w = img.naturalWidth || ROAD_TEX_W;
    const h = img.naturalHeight || ROAD_TEX_H;
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d')!;
    ctx.drawImage(img, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;

    for (let y = 0; y < h; y++) {
      const nearBottom = y >= h - 12;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const r = d[i];
        const g = d[i + 1];
        const b = d[i + 2];
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;

        if (nearBottom && r > g + 16 && b > g + 16) {
          d[i + 3] = 0;
          continue;
        }

        if (maxC <= 22) {
          d[i + 3] = 0;
        } else if (maxC < 48) {
          d[i + 3] = Math.round(((maxC - 22) / 26) * 255);
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
    cachedStaticRoadCanvas = off;
    const cbs = staticRoadPendingListeners;
    staticRoadPendingListeners = [];
    cbs.forEach((cb) => cb());
  };
  img.src = '/assets/aistudio/image_45302b30.png';
  return null;
}

function buildSplinePath2D(
  spline: SampledSpline3D,
  w: number,
  h: number,
  closed: boolean,
  trimStartDist = 0
): Path2D {
  const path = new Path2D();
  let started = false;
  for (let i = 0; i < spline.points.length; i++) {
    if (trimStartDist > 0 && spline.cumLengths[i] < trimStartDist) continue;
    const [u, v] = worldToRoadUV(spline.points[i].x, spline.points[i].z);
    const px = u * w;
    const py = v * h;
    if (!started) {
      path.moveTo(px, py);
      started = true;
    } else {
      path.lineTo(px, py);
    }
  }
  if (closed && started) path.closePath();
  return path;
}

function buildRingGroundPaths2D(
  geom: ActiveRoadGeometry3D,
  w: number,
  h: number
): Path2D[] {
  const spline = geom.ringSpline;
  const total = spline.totalLength || 1;
  const isOverpass = (frac: number) =>
    geom.overpasses.some((op) => frac > op.startFrac + 0.015 && frac < op.endFrac - 0.015);

  if (geom.overpasses.length === 0) {
    return [buildSplinePath2D(spline, w, h, true)];
  }

  const paths: Path2D[] = [];
  let cur: Path2D | null = null;
  let started = false;
  for (let i = 0; i < spline.points.length; i++) {
    const frac = spline.cumLengths[i] / total;
    if (isOverpass(frac)) {
      if (cur && started) {
        paths.push(cur);
      }
      cur = null;
      started = false;
      continue;
    }
    const [u, v] = worldToRoadUV(spline.points[i].x, spline.points[i].z);
    const px = u * w;
    const py = v * h;
    if (!cur) {
      cur = new Path2D();
      cur.moveTo(px, py);
      started = true;
    } else {
      cur.lineTo(px, py);
    }
  }
  if (cur && started) paths.push(cur);
  return paths;
}

function drawProceduralRoadCanvas(canvas: HTMLCanvasElement, roadShapeId: RoadShapeId): void {
  const w = ROAD_TEX_W;
  const h = ROAD_TEX_H;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const geom = getRoadGeometryForShape3D(roadShapeId);
  const groundRingPaths = buildRingGroundPaths2D(geom, w, h);
  const leftPath = buildSplinePath2D(geom.leftFeederSpline, w, h, false);
  const rightPath = buildSplinePath2D(geom.rightFeederSpline, w, h, false);
  const allPaths = [leftPath, rightPath, ...groundRingPaths];

  ctx.lineCap = geom.overpasses.length > 0 ? 'butt' : 'round';
  ctx.lineJoin = 'round';

  // 1. Extruded 3D bottom shadow rim (matching image_45302b30.png)
  ctx.save();
  ctx.translate(0, 24);
  ctx.strokeStyle = '#978B78';
  ctx.lineWidth = 224;
  allPaths.forEach((p) => ctx.stroke(p));
  ctx.restore();

  ctx.save();
  ctx.translate(0, 13);
  ctx.strokeStyle = '#BDAD99';
  ctx.lineWidth = 224;
  allPaths.forEach((p) => ctx.stroke(p));
  ctx.restore();

  // 2. Cream-beige raised curb top surface
  ctx.strokeStyle = '#F5E5CC';
  ctx.lineWidth = 222;
  allPaths.forEach((p) => ctx.stroke(p));

  // 3. Subtle dark inner curb bevel
  ctx.strokeStyle = '#313746';
  ctx.lineWidth = 174;
  allPaths.forEach((p) => ctx.stroke(p));

  // 4. Slate-blue road asphalt matching image_45302b30.png (#494e61)
  ctx.strokeStyle = '#494E61';
  ctx.lineWidth = 160;
  allPaths.forEach((p) => ctx.stroke(p));

  // 5. Crisp dashed lane centerlines
  const leftDash = buildSplinePath2D(geom.leftFeederSpline, w, h, false, 0.72);
  const rightDash = buildSplinePath2D(geom.rightFeederSpline, w, h, false, 0.72);
  ctx.save();
  ctx.strokeStyle = '#8F99B0';
  ctx.lineWidth = 10;
  ctx.setLineDash([28, 34]);
  groundRingPaths.forEach((p) => ctx.stroke(p));
  ctx.stroke(leftDash);
  ctx.stroke(rightDash);
  ctx.restore();

  // 6. Dark cast shadow underneath any elevated overpass bridges across the underpass
  for (const op of geom.overpasses) {
    const midFrac = (op.startFrac + op.endFrac) * 0.5;
    const bridgeSample = sampleSplineAtDistance3D(
      geom.ringSpline,
      midFrac * geom.ringSpline.totalLength,
      false
    );
    const [cu, cv] = worldToRoadUV(op.crossingXZ.x, op.crossingXZ.z);
    const angle = Math.atan2(bridgeSample.forwardDir.z, bridgeSample.forwardDir.x);
    ctx.save();
    ctx.translate(cu * w, cv * h);
    ctx.rotate(angle);
    const grad = ctx.createLinearGradient(0, -145, 0, 145);
    grad.addColorStop(0, 'rgba(15, 23, 42, 0)');
    grad.addColorStop(0.24, 'rgba(15, 23, 42, 0.52)');
    grad.addColorStop(0.5, 'rgba(15, 23, 42, 0.62)');
    grad.addColorStop(0.76, 'rgba(15, 23, 42, 0.52)');
    grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(-190, -145, 380, 290);
    ctx.restore();
  }
}

export function updateRoadTexture(tex: THREE.CanvasTexture, roadShapeId: RoadShapeId): void {
  const canvas = tex.image as HTMLCanvasElement;
  const spec = getRoadShapeById(roadShapeId);

  if (spec.useStaticPng) {
    const ready = ensureStaticRoadCanvas(() => {
      if ((tex.userData as { roadShapeId?: RoadShapeId }).roadShapeId === roadShapeId) {
        updateRoadTexture(tex, roadShapeId);
      }
    });
    (tex.userData as { roadShapeId?: RoadShapeId }).roadShapeId = roadShapeId;
    if (ready) {
      if (canvas.width !== ROAD_TEX_W || canvas.height !== ROAD_TEX_H) {
        canvas.width = ROAD_TEX_W;
        canvas.height = ROAD_TEX_H;
      }
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, ROAD_TEX_W, ROAD_TEX_H);
      ctx.drawImage(ready, 0, 0, ROAD_TEX_W, ROAD_TEX_H);
      tex.needsUpdate = true;
    } else {
      drawProceduralRoadCanvas(canvas, roadShapeId);
      tex.needsUpdate = true;
    }
    return;
  }

  (tex.userData as { roadShapeId?: RoadShapeId }).roadShapeId = roadShapeId;
  drawProceduralRoadCanvas(canvas, roadShapeId);
  tex.needsUpdate = true;
}

let cachedStoneTexture: THREE.CanvasTexture | null = null;
function getStoneMasonryTexture(): THREE.CanvasTexture {
  if (cachedStoneTexture) return cachedStoneTexture;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#7E8BA0';
  ctx.fillRect(0, 0, 256, 256);

  const rows = 8;
  const rowH = 256 / rows;
  const tones = ['#738096', '#8693A8', '#6B778D', '#8F9BB0'];
  for (let r = 0; r < rows; r++) {
    const cols = 4;
    const colW = 256 / cols;
    const offset = (r % 2) * (colW * 0.5);
    for (let col = -1; col <= cols; col++) {
      ctx.fillStyle = tones[(r * 3 + col + 4) % tones.length];
      ctx.fillRect(col * colW + offset + 3, r * rowH + 3, colW - 6, rowH - 6);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1.5);
  cachedStoneTexture = tex;
  return tex;
}

function createLoftedSectionGeometry(
  frames: Array<{ cx: number; cy: number; cz: number; nx: number; nz: number }>,
  profile: Array<[number, number]>,
  closedProfile = false
): THREE.BufferGeometry {
  const segCount = frames.length;
  const profCount = profile.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < segCount; i++) {
    const f = frames[i];
    const u = i / Math.max(1, segCount - 1);
    for (let j = 0; j < profCount; j++) {
      const [lat, dy] = profile[j];
      positions.push(f.cx + f.nx * lat, f.cy + dy, f.cz + f.nz * lat);
      uvs.push(u * 2, j / Math.max(1, profCount - 1));
    }
  }

  const jLimit = closedProfile ? profCount : profCount - 1;
  for (let i = 0; i < segCount - 1; i++) {
    for (let j = 0; j < jLimit; j++) {
      const jNext = (j + 1) % profCount;
      const a = i * profCount + j;
      const b = (i + 1) * profCount + j;
      const c = (i + 1) * profCount + jNext;
      const d = i * profCount + jNext;
      indices.push(a, b, c, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function addCurvedTunnel3D(
  geom: ActiveRoadGeometry3D,
  tun: ActiveTunnel3D,
  group: THREE.Group
): void {
  const steps = 22;
  const frames: Array<{
    cx: number;
    cy: number;
    cz: number;
    nx: number;
    nz: number;
    fx: number;
    fz: number;
  }> = [];

  for (let i = 0; i <= steps; i++) {
    const frac = tun.startFrac + (tun.endFrac - tun.startFrac) * (i / steps);
    const s = sampleSplineAtDistance3D(
      geom.ringSpline,
      frac * geom.ringSpline.totalLength,
      false
    );
    frames.push({
      cx: s.point.x,
      cy: 0.14,
      cz: s.point.z,
      nx: s.normal.x,
      nz: s.normal.z,
      fx: s.forwardDir.x,
      fz: s.forwardDir.z,
    });
  }

  const archSteps = 14;
  const innerR = 0.72;
  const innerH = 0.90;
  const outerR = 0.96;
  const outerH = 1.14;

  // 1. Stone Outer Masonry Arch Shell
  const outerProfile: Array<[number, number]> = [];
  for (let k = 0; k <= archSteps; k++) {
    const theta = (k / archSteps) * Math.PI;
    outerProfile.push([Math.cos(theta) * outerR, Math.sin(theta) * outerH]);
  }
  const outerGeo = createLoftedSectionGeometry(frames, outerProfile);
  const outerMat = new THREE.MeshStandardMaterial({
    map: getStoneMasonryTexture(),
    color: tun.style === 'snowbrick' ? 0xcbd5e1 : 0xb0bac9,
    roughness: 0.82,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const outerMesh = new THREE.Mesh(outerGeo, outerMat);
  outerMesh.castShadow = true;
  outerMesh.receiveShadow = true;
  group.add(outerMesh);

  // 2. Dark Interior Vault Liner (gives real depth looking inside both mouths!)
  const innerProfile: Array<[number, number]> = [];
  for (let k = archSteps; k >= 0; k--) {
    const theta = (k / archSteps) * Math.PI;
    innerProfile.push([Math.cos(theta) * innerR, Math.sin(theta) * innerH]);
  }
  const innerGeo = createLoftedSectionGeometry(frames, innerProfile);
  const innerMat = new THREE.MeshStandardMaterial({
    color: 0x0b1220,
    roughness: 0.95,
    side: THREE.DoubleSide,
  });
  group.add(new THREE.Mesh(innerGeo, innerMat));

  // 3. Winter Snow Blanket Cap across top crown of the tunnel
  const snowProfile: Array<[number, number]> = [];
  const snowSteps = 10;
  for (let k = 0; k <= snowSteps; k++) {
    const theta = 0.22 * Math.PI + (k / snowSteps) * (0.56 * Math.PI);
    snowProfile.push([Math.cos(theta) * (outerR + 0.045), Math.sin(theta) * (outerH + 0.055)]);
  }
  const snowGeo = createLoftedSectionGeometry(frames, snowProfile);
  const snowMat = new THREE.MeshStandardMaterial({
    color: 0xf4f9ff,
    roughness: 0.72,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const snowMesh = new THREE.Mesh(snowGeo, snowMat);
  snowMesh.castShadow = true;
  snowMesh.receiveShadow = true;
  group.add(snowMesh);

  // 4. Entrance & Exit Cream-Stone Framed Portals with Glowing Amber Lanterns
  const portalMat = new THREE.MeshStandardMaterial({ color: 0xf3e4cb, roughness: 0.6 });
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.75 });
  const lanternMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.95,
    roughness: 0.25,
  });

  const archShape = new THREE.Shape();
  archShape.absarc(0, 0, outerR + 0.06, 0, Math.PI, false);
  archShape.lineTo(-innerR, 0);
  archShape.absarc(0, 0, innerR, Math.PI, 0, true);
  archShape.closePath();
  const portalGeo = new THREE.ExtrudeGeometry(archShape, {
    depth: 0.20,
    bevelEnabled: true,
    bevelSize: 0.025,
    bevelThickness: 0.025,
  });

  const endFrames = [frames[0], frames[frames.length - 1]];
  endFrames.forEach((ef, idx) => {
    const portalGroup = new THREE.Group();
    portalGroup.position.set(ef.cx, ef.cy, ef.cz);
    const yaw = Math.atan2(ef.fx, ef.fz);
    portalGroup.rotation.y = yaw;

    const archFrame = new THREE.Mesh(portalGeo, portalMat);
    archFrame.position.z = -0.10;
    archFrame.scale.y = outerH / outerR;
    archFrame.castShadow = true;
    archFrame.receiveShadow = true;
    portalGroup.add(archFrame);

    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.44, 0.28), pillarMat);
      pillar.position.set(side * (innerR + 0.14), 0.22, 0);
      pillar.castShadow = true;
      portalGroup.add(pillar);

      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), lanternMat);
      lantern.position.set(side * (innerR + 0.14), 0.50, idx === 0 ? -0.12 : 0.12);
      portalGroup.add(lantern);
    }

    group.add(portalGroup);
  });
}

function addOverpassBridge3D(
  geom: ActiveRoadGeometry3D,
  op: ActiveOverpass3D,
  group: THREE.Group
): void {
  const steps = 36;
  const frames: Array<{
    cx: number;
    cy: number;
    cz: number;
    nx: number;
    nz: number;
    fx: number;
    fz: number;
    lift: number;
  }> = [];

  for (let i = 0; i <= steps; i++) {
    const frac = op.startFrac + (op.endFrac - op.startFrac) * (i / steps);
    const s = sampleSplineAtDistance3D(
      geom.ringSpline,
      frac * geom.ringSpline.totalLength,
      false
    );
    const lift = getOverpassLiftAtFrac(op, frac);
    frames.push({
      cx: s.point.x,
      cy: 0.14 + lift,
      cz: s.point.z,
      nx: s.normal.x,
      nz: s.normal.z,
      fx: s.forwardDir.x,
      fz: s.forwardDir.z,
      lift,
    });
  }

  // Exact match to ground canvas road proportions (curb ±0.93, bevel ±0.73, asphalt ±0.67)
  // 1. Stone Bridge Girder / Underside Deck Box
  const girderProfile: Array<[number, number]> = [
    [-0.93, 0.01],
    [-0.93, -0.18],
    [0.93, -0.18],
    [0.93, 0.01],
  ];
  const girderGeo = createLoftedSectionGeometry(frames, girderProfile, true);
  const girderMat = new THREE.MeshStandardMaterial({
    color: 0xb0a18f,
    roughness: 0.72,
    metalness: 0.04,
  });
  const girderMesh = new THREE.Mesh(girderGeo, girderMat);
  girderMesh.castShadow = true;
  girderMesh.receiveShadow = true;
  group.add(girderMesh);

  // 2. Cream Raised Curbs on Left & Right Edges
  const curbMat = new THREE.MeshStandardMaterial({ color: 0xf5e5cc, roughness: 0.56 });
  for (const side of [-1, 1]) {
    const inner = side * 0.72;
    const outer = side * 0.93;
    const pA = Math.min(inner, outer);
    const pB = Math.max(inner, outer);
    const curbProfile: Array<[number, number]> = [
      [pA, 0.0],
      [pA, 0.06],
      [pB, 0.06],
      [pB, 0.0],
    ];
    const curbMesh = new THREE.Mesh(
      createLoftedSectionGeometry(frames, curbProfile, true),
      curbMat
    );
    curbMesh.castShadow = true;
    curbMesh.receiveShadow = true;
    group.add(curbMesh);
  }

  // 3. Slate-Blue Bridge Roadway Asphalt
  const asphaltProfile: Array<[number, number]> = [
    [-0.72, 0.025],
    [0.72, 0.025],
  ];
  const asphaltGeo = createLoftedSectionGeometry(frames, asphaltProfile, false);
  const asphaltMat = new THREE.MeshStandardMaterial({
    color: 0x494e61,
    roughness: 0.85,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const asphaltMesh = new THREE.Mesh(asphaltGeo, asphaltMat);
  asphaltMesh.receiveShadow = true;
  group.add(asphaltMesh);

  // 4. Bridge Dashed Centerline Strips & Safety Guardrails along Elevated Span
  const dashMat = new THREE.MeshBasicMaterial({ color: 0x8f99b0 });
  const dashGeo = new THREE.BoxGeometry(0.085, 0.014, 0.24);
  const railMat = new THREE.MeshStandardMaterial({ color: 0xf5e5cc, roughness: 0.45 });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.55 });
  const postGeo = new THREE.CylinderGeometry(0.032, 0.036, 0.24, 8);

  const elevatedFrames = frames.filter((f) => f.lift > op.peakLift * 0.42);
  for (let i = 1; i < frames.length - 1; i += 2) {
    const f = frames[i];
    const yaw = Math.atan2(f.fx, f.fz);
    const dash = new THREE.Mesh(dashGeo, dashMat);
    dash.position.set(f.cx, f.cy + 0.034, f.cz);
    dash.rotation.y = yaw;
    group.add(dash);

    if (f.lift > op.peakLift * 0.42 && i % 4 === 1) {
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(f.cx + f.nx * (side * 0.84), f.cy + 0.16, f.cz + f.nz * (side * 0.84));
        post.castShadow = true;
        group.add(post);
      }
    }
  }

  if (elevatedFrames.length >= 2) {
    for (const side of [-1, 1]) {
      const lat = side * 0.84;
      const railProfile: Array<[number, number]> = [
        [lat - 0.03, 0.24],
        [lat - 0.03, 0.29],
        [lat + 0.03, 0.29],
        [lat + 0.03, 0.24],
      ];
      const railMesh = new THREE.Mesh(
        createLoftedSectionGeometry(elevatedFrames, railProfile, true),
        railMat
      );
      railMesh.castShadow = true;
      group.add(railMesh);
    }
  }

  // 5. Sturdy Bridge Piers flanking the ground underpass (outside underpass curbs ±1.22!)
  const midFrac = (op.startFrac + op.endFrac) * 0.5;
  const bridgeMid = sampleSplineAtDistance3D(
    geom.ringSpline,
    midFrac * geom.ringSpline.totalLength,
    false
  );
  const pierMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 });
  const plinthMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.78 });
  const pierH = Math.max(0.4, op.peakLift - 0.04);
  const pierGeo = new THREE.CylinderGeometry(0.13, 0.16, pierH, 12);
  const plinthGeo = new THREE.BoxGeometry(0.42, 0.14, 0.42);

  for (const dirSign of [-1, 1]) {
    const px = op.crossingXZ.x + bridgeMid.forwardDir.x * (dirSign * 1.24);
    const pz = op.crossingXZ.z + bridgeMid.forwardDir.z * (dirSign * 1.24);
    for (const side of [-0.66, 0.66]) {
      const sx = px + bridgeMid.normal.x * side;
      const sz = pz + bridgeMid.normal.z * side;
      const pier = new THREE.Mesh(pierGeo, pierMat);
      pier.position.set(sx, 0.14 + pierH * 0.5, sz);
      pier.castShadow = true;
      pier.receiveShadow = true;
      group.add(pier);

      const plinth = new THREE.Mesh(plinthGeo, plinthMat);
      plinth.position.set(sx, 0.18, sz);
      group.add(plinth);
    }
  }
}

export function disposeGroupChildren(group: THREE.Group): void {
  const mats = new Set<THREE.Material>();
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => mats.add(m));
        } else if (obj.material) {
          mats.add(obj.material);
        }
      }
    });
  }
  mats.forEach((m) => m.dispose());
}

export function updateRoadStructures(
  group: THREE.Group,
  roadShapeId: RoadShapeId
): void {
  disposeGroupChildren(group);
  const geom = getRoadGeometryForShape3D(roadShapeId);
  for (const op of geom.overpasses) {
    addOverpassBridge3D(geom, op, group);
  }
  for (const tun of geom.tunnels) {
    addCurvedTunnel3D(geom, tun, group);
  }
}

function createRoadImageTexture(maxAnisotropy = 4): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = ROAD_TEX_W;
  canvas.height = ROAD_TEX_H;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  updateRoadTexture(tex, 'triangle');
  return tex;
}

function createBadgeSignTexture(
  text: string,
  bg: string,
  fg: string,
  circlePlus = false
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  if (circlePlus) {
    ctx.clearRect(0, 0, 128, 128);
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(64, 64, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 7;
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.fillRect(36, 56, 56, 16);
    ctx.fillRect(56, 36, 16, 56);
  } else {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = fg;
    ctx.font = 'bold 54px "Fredoka", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 64, 66);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}



export interface LaunchPadHandle {
  index: number;
  group: THREE.Group;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshStandardMaterial;
  beaconMat: THREE.MeshStandardMaterial;
  clampArm: THREE.Group;
  holoSprite: THREE.Mesh;
  holoTextures: Map<BusColor, THREE.CanvasTexture>;
}

export interface EnvironmentHandles {
  roadTex: THREE.CanvasTexture;
  roadStructuresGroup: THREE.Group;
  slotLockMeshes: Map<number, THREE.Mesh>;
  slotHitboxes: THREE.Mesh[];
  launchPads: LaunchPadHandle[];
}

function createLaunchPadDeckTexture(padNum: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  // Outer octagonal hazard ring
  ctx.save();
  ctx.translate(128, 128);
  ctx.beginPath();
  ctx.arc(0, 0, 118, 0, Math.PI * 2);
  ctx.fillStyle = '#334155';
  ctx.fill();

  // Yellow-black caution stripes ring
  ctx.lineWidth = 22;
  ctx.strokeStyle = '#FACC15';
  ctx.beginPath();
  ctx.arc(0, 0, 102, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#0F172A';
  ctx.setLineDash([18, 18]);
  ctx.beginPath();
  ctx.arc(0, 0, 102, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Inner launch ring & blast target crosshairs
  ctx.fillStyle = '#1E293B';
  ctx.beginPath();
  ctx.arc(0, 0, 82, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#0B1120';
  ctx.beginPath();
  ctx.arc(0, 0, 44, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#38BDF8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 62, 0, Math.PI * 2);
  ctx.stroke();

  // "PAD 1" / "PAD 2" / "PAD 3" badge at bottom edge
  ctx.fillStyle = '#FEF08A';
  ctx.font = 'bold 24px "Fredoka", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`PAD ${padNum}`, 0, 74);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildEnvironment3D(
  scene: THREE.Scene,
  slots: Slot[],
  maxAnisotropy = 4
): EnvironmentHandles {
  ensureRocketFleetSprites();

  const envGroup = new THREE.Group();
  const slotLockMeshes = new Map<number, THREE.Mesh>();
  const slotHitboxes: THREE.Mesh[] = [];
  const launchPads: LaunchPadHandle[] = [];

  // Pre-build cached rocket sprite textures for all 5 colors (used on gantry holo boards!)
  const sharedHoloTextures = new Map<BusColor, THREE.CanvasTexture>();
  (['green', 'cyan', 'white', 'orange', 'yellow'] as BusColor[]).forEach((col) => {
    sharedHoloTextures.set(col, createRocketBadgeTexture(col));
  });

  // 1. Transparent Shadow-Catcher Ground over the 9:16 background image
  const shadowCatcher = new THREE.Mesh(
    new THREE.PlaneGeometry(20, 18),
    new THREE.ShadowMaterial({ opacity: 0.24 })
  );
  shadowCatcher.rotation.x = -Math.PI / 2;
  shadowCatcher.position.set(0, 0.04, 7.6);
  shadowCatcher.receiveShadow = true;
  envGroup.add(shadowCatcher);

  // 2. Spaceport Launch Apron & 3 Dedicated 3D Rocket Launch Pads below the 7 boarding cradles
  const launchZoneGroup = new THREE.Group();
  launchZoneGroup.position.set(0, 0.05, LAUNCH_PAD_Z);

  const apronAsphalt = new THREE.Mesh(
    new THREE.ExtrudeGeometry(createRoundedRectShape(10.6, 1.92, 0.28), {
      depth: 0.05,
      bevelEnabled: false,
    }),
    new THREE.MeshStandardMaterial({
      color: 0x3b465c,
      roughness: 0.85,
      metalness: 0.05,
    })
  );
  apronAsphalt.rotation.x = Math.PI / 2;
  apronAsphalt.position.set(0, 0.02, -0.18);
  apronAsphalt.receiveShadow = true;
  launchZoneGroup.add(apronAsphalt);

  const apronRim = new THREE.Mesh(
    new THREE.ExtrudeGeometry(createRoundedRectShape(10.86, 2.14, 0.34), {
      depth: 0.04,
      bevelEnabled: false,
    }),
    new THREE.MeshStandardMaterial({ color: 0xe2d5be, roughness: 0.65 })
  );
  apronRim.rotation.x = Math.PI / 2;
  apronRim.position.set(0, 0.005, -0.18);
  apronRim.receiveShadow = true;
  launchZoneGroup.add(apronRim);

  // Subtle yellow guide dashes on the taxiway apron
  const dashMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.72,
  });
  const dashGeo = new THREE.PlaneGeometry(0.42, 0.065);
  for (let dx = -4.2; dx <= 4.2; dx += 0.84) {
    const dMesh = new THREE.Mesh(dashGeo, dashMat);
    dMesh.rotation.x = -Math.PI / 2;
    dMesh.position.set(dx, 0.032, -0.82);
    launchZoneGroup.add(dMesh);
  }

  // Build 3 Detailed 3D Launch Pads (Left, Center, Right)
  const steelDarkMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55, metalness: 0.25 });
  const trussRedMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.45 });
  const trussWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });

  for (const padSpec of LAUNCH_PADS_3D) {
    const padGroup = new THREE.Group();
    padGroup.position.set(padSpec.x, 0.03, 0);

    // Concrete octagon base plinth
    const padPlinth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.96, 1.06, 0.14, 8),
      steelDarkMat
    );
    padPlinth.position.y = 0.06;
    padPlinth.rotation.y = Math.PI / 8;
    padPlinth.castShadow = true;
    padPlinth.receiveShadow = true;
    padGroup.add(padPlinth);

    // Top painted deck plate ("PAD 1 / 2 / 3" + yellow/black hazard ring)
    const deckTex = createLaunchPadDeckTexture(padSpec.index + 1);
    const deckDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.92, 24),
      new THREE.MeshBasicMaterial({ map: deckTex, transparent: true })
    );
    deckDisc.rotation.x = -Math.PI / 2;
    deckDisc.position.y = 0.135;
    padGroup.add(deckDisc);

    // Glowing Status Ring around blast pit
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.65,
      roughness: 0.3,
    });
    const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.035, 10, 28), ringMat);
    ringMesh.rotation.x = Math.PI / 2;
    ringMesh.position.y = 0.14;
    padGroup.add(ringMesh);

    // Red-White Striped Launch Gantry Tower on left side of pad
    const towerX = -0.82;
    const towerZ = -0.34;
    const towerBase = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.28), steelDarkMat);
    towerBase.position.set(towerX, 0.14, towerZ);
    towerBase.castShadow = true;
    padGroup.add(towerBase);

    for (let seg = 0; seg < 4; seg++) {
      const segMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.28, 0.16),
        seg % 2 === 0 ? trussRedMat : trussWhiteMat
      );
      segMesh.position.set(towerX, 0.34 + seg * 0.28, towerZ);
      segMesh.castShadow = true;
      padGroup.add(segMesh);
    }

    // Beacon strobe on top of gantry tower
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0x4ade80,
      emissive: 0x22c55e,
      emissiveIntensity: 0.85,
      roughness: 0.2,
    });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), beaconMat);
    beacon.position.set(towerX, 1.40, towerZ);
    padGroup.add(beacon);

    // Movable Umbilical Clamp Arm
    const clampArm = new THREE.Group();
    clampArm.position.set(towerX + 0.04, 0.92, towerZ);
    const armBeam = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.08, 0.09), trussWhiteMat);
    armBeam.position.set(0.33, 0, 0);
    armBeam.castShadow = true;
    clampArm.add(armBeam);
    const clampJaw = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.24), steelDarkMat);
    clampJaw.position.set(0.66, 0, 0);
    clampArm.add(clampJaw);
    // Start swung open slightly
    clampArm.rotation.y = 0.85;
    padGroup.add(clampArm);

    // Holographic Rocket Sprite Indicator floating beside gantry when pad is active
    const holoSprite = new THREE.Mesh(
      new THREE.PlaneGeometry(0.46, 0.60),
      new THREE.MeshBasicMaterial({
        map: sharedHoloTextures.get('cyan'),
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    holoSprite.position.set(towerX, 1.76, towerZ + 0.05);
    holoSprite.rotation.x = -Math.PI * 0.18;
    holoSprite.visible = false;
    padGroup.add(holoSprite);

    launchZoneGroup.add(padGroup);
    launchPads.push({
      index: padSpec.index,
      group: padGroup,
      ringMesh,
      ringMat,
      beaconMat,
      clampArm,
      holoSprite,
      holoTextures: sharedHoloTextures,
    });
  }

  envGroup.add(launchZoneGroup);

  // 3. Upper Road Plane (dynamically swapped per level across 10 road shapes + tunnels/underpasses)
  const roadTex = createRoadImageTexture(maxAnisotropy);
  const roadPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(ROAD_PLANE_W, ROAD_PLANE_H),
    new THREE.MeshStandardMaterial({
      map: roadTex,
      transparent: true,
      alphaTest: 0.08,
      roughness: 0.88,
      metalness: 0.02,
    })
  );
  roadPlane.rotation.x = -Math.PI / 2;
  roadPlane.position.set(0, 0.14, (ROAD_Z_TOP + ROAD_Z_BOTTOM) / 2);
  roadPlane.receiveShadow = true;
  envGroup.add(roadPlane);

  // 4. 7 Angled Rocket Boarding Cradles
  const bayMat = new THREE.MeshStandardMaterial({ color: 0x2b3242, roughness: 0.78 });
  const bayRimMat = new THREE.MeshStandardMaterial({ color: 0x4b5671, roughness: 0.6 });
  const vipRimMat = new THREE.MeshStandardMaterial({
    color: 0xffd60a,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.25,
    roughness: 0.35,
  });

  const vipTagTex = createBadgeSignTexture('VIP', '#F59E0B', '#FFFFFF', false);
  const vipPlusTex = createBadgeSignTexture('+', '#FACC15', '#78350F', true);
  const greenPlusTex = createBadgeSignTexture('+', '#22C55E', '#FFFFFF', true);

  for (const slot of slots) {
    const slotGroup = new THREE.Group();
    slotGroup.position.set(slot.x, 0.08, slot.z);
    slotGroup.rotation.y = -slot.angle - Math.PI / 2;

    const rim = new THREE.Mesh(
      new THREE.ExtrudeGeometry(createRoundedRectShape(1.12, 1.66, 0.18), {
        depth: 0.07,
        bevelEnabled: false,
      }),
      slot.isVip ? vipRimMat : bayRimMat
    );
    rim.rotation.x = Math.PI / 2;
    rim.receiveShadow = true;
    slotGroup.add(rim);

    const bayPad = new THREE.Mesh(
      new THREE.ExtrudeGeometry(createRoundedRectShape(0.98, 1.52, 0.14), {
        depth: 0.085,
        bevelEnabled: false,
      }),
      bayMat
    );
    bayPad.rotation.x = Math.PI / 2;
    bayPad.position.y = 0.005;
    bayPad.receiveShadow = true;
    slotGroup.add(bayPad);

    if (slot.isVip) {
      const vipTab = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.08, 0.94),
        new THREE.MeshStandardMaterial({ map: vipTagTex, roughness: 0.4 })
      );
      vipTab.position.set(-0.67, 0.03, 0);
      slotGroup.add(vipTab);
    }

    if (slot.locked) {
      const lockBadge = new THREE.Mesh(
        new THREE.PlaneGeometry(0.56, 0.56),
        new THREE.MeshBasicMaterial({
          map: slot.isVip ? vipPlusTex : greenPlusTex,
          transparent: true,
        })
      );
      lockBadge.rotation.x = -Math.PI / 2;
      lockBadge.position.set(0, 0.095, 0);
      slotGroup.add(lockBadge);
      slotLockMeshes.set(slot.index, lockBadge);
    }

    const hitbox = new THREE.Mesh(
      new THREE.BoxGeometry(1.16, 0.42, 1.7),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitbox.position.y = 0.1;
    hitbox.userData = { slotIndex: slot.index };
    slotGroup.add(hitbox);
    slotHitboxes.push(hitbox);

    envGroup.add(slotGroup);
  }

  const roadStructuresGroup = new THREE.Group();
  envGroup.add(roadStructuresGroup);

  scene.add(envGroup);
  return {
    roadTex,
    roadStructuresGroup,
    slotLockMeshes,
    slotHitboxes,
    launchPads,
  };
}

export interface VehicleMeshHandle {
  group: THREE.Group;
  sledGroup: THREE.Group;
  rocketPivot: THREE.Group;
  rocketBodyGroup: THREE.Group;
  arrowMesh: THREE.Mesh;
  seatHeads: THREE.Mesh[];
  flameGroup: THREE.Group;
  flameTex: THREE.CanvasTexture;
  hitbox: THREE.Mesh;
}

export function createVehicleGroup3D(v: Vehicle): VehicleMeshHandle {
  const pal = COLOR_PALETTES[v.color];
  const group = new THREE.Group();

  const w = v.width;
  const d = v.depth;

  const bodyMat = new THREE.MeshStandardMaterial({
    color: pal.body,
    roughness: 0.28,
    metalness: 0.12,
  });
  const bodyDarkMat = new THREE.MeshStandardMaterial({
    color: pal.bodyDark,
    roughness: 0.36,
    metalness: 0.16,
  });
  const noseMat = new THREE.MeshStandardMaterial({
    color: pal.roof,
    roughness: 0.24,
    metalness: 0.1,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0f2547,
    emissive: 0x1e40af,
    emissiveIntensity: 0.35,
    roughness: 0.12,
    metalness: 0.35,
  });
  const sledMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.58,
    metalness: 0.25,
  });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
  const nozzleMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.42,
    metalness: 0.65,
  });

  // 1. Mobile Wheeled Transporter Sled (stays flat on ground until rocket stands upright!)
  const sledGroup = new THREE.Group();
  const sledW = w * 0.78;
  const sledD = d * 0.74;
  const sledDeck = new THREE.Mesh(
    new THREE.ExtrudeGeometry(createRoundedRectShape(sledW, sledD, 0.08), {
      depth: 0.06,
      bevelEnabled: false,
    }),
    sledMat
  );
  sledDeck.rotation.x = Math.PI / 2;
  sledDeck.position.y = 0.16;
  sledDeck.castShadow = true;
  sledDeck.receiveShadow = true;
  sledGroup.add(sledDeck);

  // Two curved cradle saddles supporting the horizontal rocket
  for (const sx of [-sledW * 0.26, sledW * 0.24]) {
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, sledD * 0.82), sledMat);
    saddle.position.set(sx, 0.2, 0);
    sledGroup.add(saddle);
  }

  // 4 Transporter Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.065, 10);
  const wheelPositions = [
    [sledW * 0.32, 0.09, sledD * 0.5],
    [sledW * 0.32, 0.09, -sledD * 0.5],
    [-sledW * 0.32, 0.09, sledD * 0.5],
    [-sledW * 0.32, 0.09, -sledD * 0.5],
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const wh = new THREE.Mesh(wheelGeo, wheelMat);
    wh.rotation.x = Math.PI / 2;
    wh.position.set(wx, wy, wz);
    sledGroup.add(wh);
  }
  group.add(sledGroup);

  // 2. Sculpted 3D Cartoon Toy Rocket inside rocketPivot (rotates smoothly Z: 0 -> +PI/2 on Launch Pad!)
  const rocketPivot = new THREE.Group();
  rocketPivot.position.set(0, 0.33, 0);
  const rocketBodyGroup = new THREE.Group();
  rocketPivot.add(rocketBodyGroup);

  const rRad = d * 0.45;
  const rLen = w * 0.96;
  const halfL = rLen * 0.5;

  // Lathe profile along +Y, then rotated -PI/2 around Z so nose cone points +X!
  const lathePts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, -halfL * 0.98),
    new THREE.Vector2(rRad * 0.62, -halfL * 0.94),
    new THREE.Vector2(rRad * 0.96, -halfL * 0.52),
    new THREE.Vector2(rRad * 1.04, 0),
    new THREE.Vector2(rRad * 0.96, halfL * 0.36),
    new THREE.Vector2(rRad * 0.72, halfL * 0.68),
    new THREE.Vector2(rRad * 0.34, halfL * 0.9),
    new THREE.Vector2(0.001, halfL * 1.02),
  ];
  const hullGeo = new THREE.LatheGeometry(lathePts, 18);
  hullGeo.rotateZ(-Math.PI / 2);
  const hullMesh = new THREE.Mesh(hullGeo, bodyMat);
  hullMesh.castShadow = true;
  hullMesh.receiveShadow = true;
  rocketBodyGroup.add(hullMesh);

  // Nose Cone Collar Stripe Ring
  const stripeGeo = new THREE.TorusGeometry(rRad * 0.87, 0.024, 8, 20);
  stripeGeo.rotateY(Math.PI / 2);
  const stripeMesh = new THREE.Mesh(stripeGeo, bodyDarkMat);
  stripeMesh.position.set(halfL * 0.47, 0, 0);
  rocketBodyGroup.add(stripeMesh);

  // Glossy Nose Dome Tip
  const noseTipPts: THREE.Vector2[] = [
    new THREE.Vector2(rRad * 0.85, halfL * 0.49),
    new THREE.Vector2(rRad * 0.69, halfL * 0.71),
    new THREE.Vector2(rRad * 0.33, halfL * 0.92),
    new THREE.Vector2(0.001, halfL * 1.03),
  ];
  const noseGeo = new THREE.LatheGeometry(noseTipPts, 16);
  noseGeo.rotateZ(-Math.PI / 2);
  const noseMesh = new THREE.Mesh(noseGeo, noseMat);
  noseMesh.castShadow = true;
  rocketBodyGroup.add(noseMesh);

  // 3 Swept Tail Fins (Left, Right, and Dorsal Top) matching rocket_fleet_sprites!
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(-rLen * 0.24, rRad * 0.98);
  finShape.lineTo(-rLen * 0.34, rRad * 0.82);
  finShape.lineTo(-rLen * 0.24, 0);
  finShape.closePath();

  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelSize: 0.012,
    bevelThickness: 0.012,
  });
  finGeo.translate(0, 0, -0.018);

  const finRotAngles = [0, (Math.PI * 2) / 3, (-Math.PI * 2) / 3];
  for (const ang of finRotAngles) {
    const finHolder = new THREE.Group();
    finHolder.position.set(-halfL * 0.46, 0, 0);
    finHolder.rotation.x = ang;
    const finMesh = new THREE.Mesh(finGeo, bodyDarkMat);
    finMesh.position.y = rRad * 0.65;
    finMesh.castShadow = true;
    finHolder.add(finMesh);
    rocketBodyGroup.add(finHolder);
  }

  // Flared Engine Nozzle Bell at Aft (-X)
  const nozzleGeo = new THREE.CylinderGeometry(rRad * 0.38, rRad * 0.62, rLen * 0.14, 14);
  nozzleGeo.rotateZ(-Math.PI / 2);
  const nozzleMesh = new THREE.Mesh(nozzleGeo, nozzleMat);
  nozzleMesh.position.set(-halfL * 0.98, 0, 0);
  nozzleMesh.castShadow = true;
  rocketBodyGroup.add(nozzleMesh);

  // Glowing Dark Blue Porthole Windows on Both Flanks & Dorsal Canopy
  const portCount = v.size === 'car' ? 1 : v.size === 'van' ? 2 : 3;
  const portRimGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.035, 12);
  const portGlassGeo = new THREE.SphereGeometry(0.052, 10, 8);
  for (let i = 0; i < portCount; i++) {
    const px = -halfL * 0.16 + (portCount === 1 ? 0.08 : (i / (portCount - 1)) * halfL * 0.56);
    for (const side of [-1, 1]) {
      const pHolder = new THREE.Group();
      pHolder.position.set(px, rRad * 0.25, side * rRad * 0.92);
      pHolder.rotation.x = (side * Math.PI) / 2;
      const pRim = new THREE.Mesh(portRimGeo, bodyDarkMat);
      const pGlass = new THREE.Mesh(portGlassGeo, glassMat);
      pGlass.position.y = 0.01;
      pHolder.add(pRim, pGlass);
      rocketBodyGroup.add(pHolder);
    }
  }

  // 3. Crisp Directional Arrow on Top (points +X toward launch exit)
  const arrowShape = new THREE.Shape();
  const al = Math.min(0.28, rLen * 0.27);
  const aw = 0.055;
  const hw = 0.135;
  arrowShape.moveTo(-al, -aw);
  arrowShape.lineTo(al * 0.25, -aw);
  arrowShape.lineTo(al * 0.25, -hw);
  arrowShape.lineTo(al, 0);
  arrowShape.lineTo(al * 0.25, hw);
  arrowShape.lineTo(al * 0.25, aw);
  arrowShape.lineTo(-al, aw);
  arrowShape.closePath();

  const arrowGeo = new THREE.ExtrudeGeometry(arrowShape, {
    depth: 0.025,
    bevelEnabled: false,
  });
  const arrowMesh = new THREE.Mesh(
    arrowGeo,
    new THREE.MeshBasicMaterial({
      color: pal.arrow,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );
  arrowMesh.rotation.x = Math.PI / 2;
  arrowMesh.position.set(halfL * 0.04, rRad * 1.06, 0);
  rocketBodyGroup.add(arrowMesh);

  // 4. Seated Passenger Heads peeking along the Rocket Cabin Roof once boarded!
  const seatHeads: THREE.Mesh[] = [];
  const cols = v.size === 'car' ? 2 : v.size === 'van' ? 3 : 4;
  const seatMat = new THREE.MeshStandardMaterial({ color: pal.passengerShirt, roughness: 0.35 });
  const seatGeo = new THREE.SphereGeometry(0.068, 8, 6);
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < 2; r++) {
      const sx = -halfL * 0.28 + ((c + 0.5) / cols) * (halfL * 0.68);
      const sz = (r === 0 ? -1 : 1) * (rRad * 0.34);
      const head = new THREE.Mesh(seatGeo, seatMat);
      head.position.set(sx, rRad * 0.96, sz);
      head.visible = false;
      rocketBodyGroup.add(head);
      seatHeads.push(head);
    }
  }

  // 5. Animated 8-Frame Thruster Flame Plume attached to Engine Nozzle (-X)
  const flameTex = createFlameSpriteSheetTexture();
  const flameGroup = new THREE.Group();
  const flameLen = rLen * 1.15;
  const flameW = d * 1.18;
  flameGroup.position.set(-halfL * 1.02 - flameLen * 0.45, 0, 0);
  flameGroup.visible = false;

  const flameMat = new THREE.MeshBasicMaterial({
    map: flameTex,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const flameGeo = new THREE.PlaneGeometry(flameW, flameLen);
  const flameA = new THREE.Mesh(flameGeo, flameMat);
  flameA.rotation.z = -Math.PI / 2;
  const flameB = new THREE.Mesh(flameGeo, flameMat);
  flameB.rotation.z = -Math.PI / 2;
  flameB.rotation.x = Math.PI / 2;
  flameGroup.add(flameA, flameB);
  rocketBodyGroup.add(flameGroup);

  group.add(rocketPivot);

  // 6. Invisible Raycast Hitbox
  const hitbox = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.14, 0.78, d + 0.14),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitbox.position.y = 0.34;
  hitbox.userData = { vehicleId: v.id };
  group.add(hitbox);

  group.position.set(v.x, 0.05, v.z);
  group.rotation.y = -v.angle;

  return {
    group,
    sledGroup,
    rocketPivot,
    rocketBodyGroup,
    arrowMesh,
    seatHeads,
    flameGroup,
    flameTex,
    hitbox,
  };
}

export interface SmokePuff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  tex: THREE.CanvasTexture;
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
}

// Animated 8-frame Smoke/Steam Sprite Sheet Pool for Launch Pads & Sky Trail!
export class LaunchSmokePool3D {
  private pool: SmokePuff[] = [];
  private cursor = 0;

  constructor(scene: THREE.Scene, count = 36) {
    const baseTex = createSmokeSpriteSheetTexture();
    for (let i = 0; i < count; i++) {
      const tex = baseTex.clone();
      tex.needsUpdate = true;
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      scene.add(sprite);
      this.pool.push({
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 1,
        maxAge: 1,
        startScale: 0.4,
        endScale: 1.4,
        tex,
        sprite,
        mat,
      });
    }
  }

  public spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    startScale = 0.55,
    endScale = 1.65,
    maxAge = 0.78
  ) {
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.pool.length;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.maxAge = maxAge;
    p.startScale = startScale;
    p.endScale = endScale;
    p.sprite.visible = true;
    p.sprite.position.set(x, y, z);
    p.sprite.scale.setScalar(startScale);
    p.mat.opacity = 0.92;
    // Sync freshly loaded image if clone happened before onload completed
    const base = createSmokeSpriteSheetTexture();
    if (p.tex.image !== base.image) {
      p.tex.image = base.image;
      p.tex.needsUpdate = true;
    }
    setGridSpriteFrame(p.tex, 0, 4, 2);
  }

  public update(dt: number) {
    const base = createSmokeSpriteSheetTexture();
    for (const p of this.pool) {
      if (!p.sprite.visible) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.sprite.visible = false;
        continue;
      }
      const t = p.age / p.maxAge;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 0.96;
      p.vz *= 0.96;
      p.sprite.position.set(p.x, p.y, p.z);
      const sc = p.startScale + (p.endScale - p.startScale) * Math.sqrt(t);
      p.sprite.scale.setScalar(sc);
      p.mat.opacity = Math.max(0, (1 - t * t) * 0.88);

      if (p.tex.image !== base.image) {
        p.tex.image = base.image;
        p.tex.needsUpdate = true;
      }
      const frame = Math.min(7, Math.floor(t * 8));
      setGridSpriteFrame(p.tex, frame, 4, 2);
    }
  }

  public clear() {
    for (const p of this.pool) {
      p.sprite.visible = false;
      p.age = p.maxAge;
    }
  }

  public dispose() {
    for (const p of this.pool) {
      p.mat.dispose();
      p.tex.dispose();
    }
  }
}

// High-performance InstancedMesh Articulated 3D Walking Crowd (Bigger, Chunkier & Smooth!)
export class PassengerCrowd3D {
  private maxCount: number;
  private heads: THREE.InstancedMesh;
  private torsos: THREE.InstancedMesh;
  private leftArms: THREE.InstancedMesh;
  private rightArms: THREE.InstancedMesh;
  private leftLegs: THREE.InstancedMesh;
  private rightLegs: THREE.InstancedMesh;
  private shadows: THREE.InstancedMesh;
  private meshes: THREE.InstancedMesh[];

  constructor(scene: THREE.Scene, maxCount = 540) {
    this.maxCount = maxCount;

    const charMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.02,
    });

    // Exact chubby glossy toy silhouette: big round head on plump neckless torso + stubby limbs
    const headGeo = new THREE.SphereGeometry(0.202, 14, 12);
    const torsoGeo = new THREE.CapsuleGeometry(0.155, 0.11, 6, 12);

    const armGeo = new THREE.CapsuleGeometry(0.056, 0.11, 4, 8);
    armGeo.translate(0, -0.065, 0);

    const legGeo = new THREE.CapsuleGeometry(0.062, 0.11, 4, 8);
    legGeo.translate(0, -0.065, 0);

    const shadowGeo = new THREE.CircleGeometry(0.22, 12);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });

    this.heads = new THREE.InstancedMesh(headGeo, charMat, maxCount);
    this.torsos = new THREE.InstancedMesh(torsoGeo, charMat, maxCount);
    this.leftArms = new THREE.InstancedMesh(armGeo, charMat, maxCount);
    this.rightArms = new THREE.InstancedMesh(armGeo, charMat, maxCount);
    this.leftLegs = new THREE.InstancedMesh(legGeo, charMat, maxCount);
    this.rightLegs = new THREE.InstancedMesh(legGeo, charMat, maxCount);
    this.shadows = new THREE.InstancedMesh(shadowGeo, shadowMat, maxCount);

    this.meshes = [
      this.heads,
      this.torsos,
      this.leftArms,
      this.rightArms,
      this.leftLegs,
      this.rightLegs,
      this.shadows,
    ];

    for (const m of this.meshes) {
      m.frustumCulled = false;
      m.count = 0;
      if (m !== this.shadows) {
        m.castShadow = true;
      }
      scene.add(m);
    }
  }

  public update(passengers: Passenger[], ringPhase: number, time: number) {
    let idx = 0;

    for (const p of passengers) {
      if (p.state === 'boarded' || idx >= this.maxCount) continue;

      let px = 0;
      let pz = 0;
      let py = 0.145;
      let facingAngle = 0;
      let legSwing = 0;
      let armSwing = 0;
      let walkBob = 0;
      let scaleFactor = 1;

      if (p.state === 'hopping') {
        const t = Math.max(0, Math.min(1, p.hopProgress));
        px = p.hopStart.x + (p.hopEnd.x - p.hopStart.x) * t;
        pz = p.hopStart.z + (p.hopEnd.z - p.hopStart.z) * t;
        py = 0.145 + Math.sin(t * Math.PI) * 1.75;
        facingAngle = Math.atan2(p.hopEnd.x - p.hopStart.x, p.hopEnd.z - p.hopStart.z);
        armSwing = -0.85;
        legSwing = 0.45;
        scaleFactor = 1 + Math.sin(t * Math.PI) * 0.16;
      } else if (p.state === 'ring') {
        const pos = getRingPosition3D(p.ringRow + ringPhase, p.ringCol);
        if (pos.hidden) continue;
        py = pos.y;
        if (p.hopProgress < 1) {
          const t = Math.max(0, Math.min(1, p.hopProgress));
          const s = t * t * (3 - 2 * t);
          px = p.hopStart.x + (pos.x - p.hopStart.x) * s;
          pz = p.hopStart.z + (pos.z - p.hopStart.z) * s;
          facingAngle = Math.atan2(pos.x - p.hopStart.x, pos.z - p.hopStart.z);
        } else {
          px = pos.x;
          pz = pos.z;
          facingAngle = pos.facingAngle;
        }
        legSwing = Math.sin(p.stridePhase) * 0.78;
        armSwing = Math.sin(p.stridePhase) * 0.68;
        walkBob = Math.abs(Math.sin(p.stridePhase)) * 0.04;
      } else {
        // Feeder queue walking down highway behind the loop outer curb
        const pos = getFeederPosition3D(p.lane, p.visualFeederPos, p.feederIndex);
        px = pos.x;
        pz = pos.z;
        facingAngle = pos.facingAngle;

        if (pz < -11.8) continue;

        if (p.isWalking) {
          legSwing = Math.sin(p.stridePhase) * 0.78;
          armSwing = Math.sin(p.stridePhase) * 0.68;
          walkBob = Math.abs(Math.sin(p.stridePhase)) * 0.04;
        } else {
          walkBob = Math.sin(time * 2.6 + p.bobOffset) * 0.01;
          legSwing = 0;
          armSwing = 0.06;
        }
      }

      const pal = COLOR_PALETTES[p.color];
      _color.set(pal.passengerShirt);

      const cosF = Math.cos(facingAngle);
      const sinF = Math.sin(facingAngle);
      const baseY = py + walkBob;

      // 1. Contact shadow
      _pos.set(px, p.state === 'hopping' ? 0.18 : py + 0.025, pz);
      _quat.identity();
      const sScale = p.state === 'hopping' ? Math.max(0.45, 1 - (py - 0.145) * 0.25) : 1;
      _scale.setScalar(sScale);
      _mat.compose(_pos, _quat, _scale);
      this.shadows.setMatrixAt(idx, _mat);

      // 2. Torso
      _pos.set(px, baseY + 0.27 * scaleFactor, pz);
      _euler.set(0, facingAngle, 0);
      _quat.setFromEuler(_euler);
      _scale.setScalar(scaleFactor);
      _mat.compose(_pos, _quat, _scale);
      this.torsos.setMatrixAt(idx, _mat);
      this.torsos.setColorAt(idx, _color);

      // 3. Big Glossy Round Head
      _pos.set(px, baseY + 0.50 * scaleFactor, pz);
      _mat.compose(_pos, _quat, _scale);
      this.heads.setMatrixAt(idx, _mat);
      this.heads.setColorAt(idx, _color);

      // 4. Left & Right Arms
      const armOffset = 0.18 * scaleFactor;
      const shoulderY = baseY + 0.35 * scaleFactor;

      _pos.set(px + cosF * armOffset, shoulderY, pz - sinF * armOffset);
      _euler.set(-armSwing, facingAngle, -0.14, 'YXZ');
      _quat.setFromEuler(_euler);
      _mat.compose(_pos, _quat, _scale);
      this.leftArms.setMatrixAt(idx, _mat);
      this.leftArms.setColorAt(idx, _color);

      _pos.set(px - cosF * armOffset, shoulderY, pz + sinF * armOffset);
      _euler.set(armSwing, facingAngle, 0.14, 'YXZ');
      _quat.setFromEuler(_euler);
      _mat.compose(_pos, _quat, _scale);
      this.rightArms.setMatrixAt(idx, _mat);
      this.rightArms.setColorAt(idx, _color);

      // 5. Left & Right Legs
      const legOffset = 0.075 * scaleFactor;
      const hipY = baseY + 0.155 * scaleFactor;

      _pos.set(px + cosF * legOffset, hipY, pz - sinF * legOffset);
      _euler.set(legSwing, facingAngle, 0, 'YXZ');
      _quat.setFromEuler(_euler);
      _mat.compose(_pos, _quat, _scale);
      this.leftLegs.setMatrixAt(idx, _mat);
      this.leftLegs.setColorAt(idx, _color);

      _pos.set(px - cosF * legOffset, hipY, pz + sinF * legOffset);
      _euler.set(-legSwing, facingAngle, 0, 'YXZ');
      _quat.setFromEuler(_euler);
      _mat.compose(_pos, _quat, _scale);
      this.rightLegs.setMatrixAt(idx, _mat);
      this.rightLegs.setColorAt(idx, _color);

      idx++;
    }

    for (const m of this.meshes) {
      m.count = idx;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  public dispose() {
    for (const m of this.meshes) {
      m.geometry.dispose();
    }
  }
}

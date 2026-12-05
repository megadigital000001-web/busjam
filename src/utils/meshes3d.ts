import * as THREE from 'three';
import { BusColor, COLOR_PALETTES, Passenger, RocketDesignId, Slot, Vehicle } from '../types/game';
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
  plinthMesh: THREE.Mesh;
  deckDisc: THREE.Mesh;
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
  launchZoneApronGroup: THREE.Group;
  slotLockMeshes: Map<number, THREE.Mesh>;
  slotHitboxes: THREE.Mesh[];
  launchPads: LaunchPadHandle[];
}

export function createLaunchPadDeckTexture(padNum: number): THREE.CanvasTexture {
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

  // 2. Spaceport Launch Apron & 3 Dedicated 3D Rocket Launch Pads
  const launchZoneGroup = new THREE.Group();
  launchZoneGroup.position.set(0, 0.05, 0);

  const launchZoneApronGroup = new THREE.Group();
  launchZoneApronGroup.position.set(0, 0, LAUNCH_PAD_Z);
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
  launchZoneApronGroup.add(apronAsphalt);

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
  launchZoneApronGroup.add(apronRim);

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
    launchZoneApronGroup.add(dMesh);
  }
  launchZoneGroup.add(launchZoneApronGroup);

  // Build 3 Detailed 3D Launch Pads (Left, Center, Right)
  const steelDarkMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55, metalness: 0.25 });
  const trussRedMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.45 });
  const trussWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });

  for (const padSpec of LAUNCH_PADS_3D) {
    const padGroup = new THREE.Group();
    padGroup.position.set(padSpec.x, 0.03, padSpec.z);

    // Concrete octagon base plinth (visible in Classic Frost; hidden on dedicated spaceport decks)
    const padPlinth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.84, 0.94, 0.11, 8),
      steelDarkMat
    );
    padPlinth.position.y = 0.05;
    padPlinth.rotation.y = Math.PI / 8;
    padPlinth.castShadow = true;
    padPlinth.receiveShadow = true;
    padGroup.add(padPlinth);

    // Top painted deck plate ("PAD 1 / 2 / 3" + yellow/black hazard ring for Classic Frost)
    const deckTex = createLaunchPadDeckTexture(padSpec.index + 1);
    const deckDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.80, 24),
      new THREE.MeshBasicMaterial({ map: deckTex, transparent: true })
    );
    deckDisc.rotation.x = -Math.PI / 2;
    deckDisc.position.y = 0.11;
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

    // Red-White Striped Launch Gantry Tower tucked on the upper-left rim of each pad bay
    const towerX = -0.68;
    const towerZ = -0.30;
    const towerBase = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.24), steelDarkMat);
    towerBase.position.set(towerX, 0.09, towerZ);
    towerBase.castShadow = true;
    padGroup.add(towerBase);

    for (let seg = 0; seg < 4; seg++) {
      const segMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 0.26, 0.15),
        seg % 2 === 0 ? trussRedMat : trussWhiteMat
      );
      segMesh.position.set(towerX, 0.29 + seg * 0.26, towerZ);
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
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.072, 10, 8), beaconMat);
    beacon.position.set(towerX, 1.30, towerZ);
    padGroup.add(beacon);

    // Movable Umbilical Clamp Arm
    const clampArm = new THREE.Group();
    clampArm.position.set(towerX + 0.04, 0.86, towerZ);
    const armBeam = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.075, 0.085), trussWhiteMat);
    armBeam.position.set(0.27, 0, 0);
    armBeam.castShadow = true;
    clampArm.add(armBeam);
    const clampJaw = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.11, 0.22), steelDarkMat);
    clampJaw.position.set(0.54, 0, 0);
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
    holoSprite.position.set(towerX, 1.68, towerZ + 0.05);
    holoSprite.rotation.x = -Math.PI * 0.18;
    holoSprite.visible = false;
    padGroup.add(holoSprite);

    launchZoneGroup.add(padGroup);
    launchPads.push({
      index: padSpec.index,
      group: padGroup,
      plinthMesh: padPlinth,
      deckDisc,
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
    launchZoneApronGroup,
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

interface RocketAccentColors {
  body: string;
  accent: string;
  trim: string;
  glass: string;
  glassEmissive: string;
}

const ROCKET_ACCENTS: Record<BusColor, RocketAccentColors> = {
  green: {
    body: '#8CE626',
    accent: '#0B9E47',
    trim: '#067A35',
    glass: '#47E3FF',
    glassEmissive: '#0284C7',
  },
  cyan: {
    body: '#22D6FF',
    accent: '#0062FF',
    trim: '#0046C7',
    glass: '#5EEBFF',
    glassEmissive: '#0EA5E9',
  },
  white: {
    body: '#F8FAFC',
    accent: '#3B527A',
    trim: '#94A3B8',
    glass: '#47D7FF',
    glassEmissive: '#0284C7',
  },
  orange: {
    body: '#FF8A1F',
    accent: '#DB3814',
    trim: '#B2270A',
    glass: '#47E3FF',
    glassEmissive: '#0284C7',
  },
  yellow: {
    body: '#FFE026',
    accent: '#D98200',
    trim: '#B36500',
    glass: '#47E3FF',
    glassEmissive: '#0284C7',
  },
};

export function createVehicleGroup3D(
  v: Vehicle,
  design: RocketDesignId = 'candy'
): VehicleMeshHandle {
  const pal = COLOR_PALETTES[v.color];
  const rPal = ROCKET_ACCENTS[v.color];
  const group = new THREE.Group();

  const w = v.width;
  const d = v.depth;

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: rPal.body,
    roughness: 0.2,
    metalness: 0.05,
    clearcoat: 0.9,
    clearcoatRoughness: 0.12,
  });
  const accentMat = new THREE.MeshPhysicalMaterial({
    color: rPal.accent,
    roughness: 0.22,
    metalness: 0.08,
    clearcoat: 0.92,
    clearcoatRoughness: 0.12,
  });
  const trimMat = new THREE.MeshPhysicalMaterial({
    color: rPal.trim,
    roughness: 0.26,
    metalness: 0.1,
    clearcoat: 0.8,
    clearcoatRoughness: 0.16,
  });
  const goldMat = new THREE.MeshPhysicalMaterial({
    color: 0xfacc15,
    roughness: 0.22,
    metalness: 0.42,
    clearcoat: 0.85,
  });
  const earPinkMat = new THREE.MeshPhysicalMaterial({
    color: 0xfda4af,
    roughness: 0.28,
    clearcoat: 0.7,
  });
  const glowOrbMat = new THREE.MeshStandardMaterial({
    color: 0xa7f3d0,
    emissive: 0x34d399,
    emissiveIntensity: 0.95,
    roughness: 0.15,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: rPal.glass,
    emissive: rPal.glassEmissive,
    emissiveIntensity: 0.48,
    roughness: 0.08,
    metalness: 0.1,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
  });
  const crystalDomeMat = new THREE.MeshPhysicalMaterial({
    color: 0xbae6fd,
    emissive: 0x0284c7,
    emissiveIntensity: 0.22,
    roughness: 0.05,
    metalness: 0.05,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.78,
  });
  const shineMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.72,
  });
  const sledMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.58,
    metalness: 0.25,
  });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
  const nozzleMat = new THREE.MeshStandardMaterial({
    color: 0x3f4756,
    roughness: 0.34,
    metalness: 0.72,
  });
  const nozzleCoreMat = new THREE.MeshBasicMaterial({ color: 0x0b1220 });

  // 1. Mobile Wheeled Transporter Sled (stays flat on ground until rocket stands upright!)
  const sledGroup = new THREE.Group();
  const sledW = w * 0.68;
  const sledD = d * 0.66;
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
  const wheelGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.06, 10);
  const wheelPositions = [
    [sledW * 0.32, 0.085, sledD * 0.5],
    [sledW * 0.32, 0.085, -sledD * 0.5],
    [-sledW * 0.32, 0.085, sledD * 0.5],
    [-sledW * 0.32, 0.085, -sledD * 0.5],
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const wh = new THREE.Mesh(wheelGeo, wheelMat);
    wh.rotation.x = Math.PI / 2;
    wh.position.set(wx, wy, wz);
    sledGroup.add(wh);
  }
  group.add(sledGroup);

  // 2. Sculpted 3D Rocket inside rocketPivot (rotates Z: 0 -> +PI/2 on Launch Pad!)
  const rocketPivot = new THREE.Group();
  rocketPivot.position.set(0, 0.34, 0);
  const rocketBodyGroup = new THREE.Group();
  rocketPivot.add(rocketBodyGroup);

  const rRad = d * 0.415;
  const rLen = w * 0.99;
  const halfL = rLen * 0.5;
  const finMat = v.color === 'white' ? trimMat : accentMat;

  let arrowY = rRad * 1.09;
  let arrowX = halfL * 0.06;
  let nozzleTipX = -halfL * 0.96;

  if (design === 'bubble') {
    // --- DESIGN 2: CHIBI BUBBLE EGG-POD (full elongated sleek span) ---
    const podPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, -halfL * 0.86),
      new THREE.Vector2(rRad * 0.72, -halfL * 0.82),
      new THREE.Vector2(rRad * 1.04, -halfL * 0.44),
      new THREE.Vector2(rRad * 1.10, -halfL * 0.02),
      new THREE.Vector2(rRad * 0.96, halfL * 0.30),
      new THREE.Vector2(0.001, halfL * 0.34),
    ];
    const podGeo = new THREE.LatheGeometry(podPts, 24);
    podGeo.rotateZ(-Math.PI / 2);
    const podMesh = new THREE.Mesh(podGeo, bodyMat);
    podMesh.castShadow = true;
    podMesh.receiveShadow = true;
    rocketBodyGroup.add(podMesh);

    const collarGeo = new THREE.TorusGeometry(rRad * 0.95, 0.048, 12, 24);
    collarGeo.rotateY(Math.PI / 2);
    const collarMesh = new THREE.Mesh(collarGeo, accentMat);
    collarMesh.position.set(halfL * 0.28, 0, 0);
    collarMesh.castShadow = true;
    rocketBodyGroup.add(collarMesh);

    const pilotCore = new THREE.Mesh(new THREE.SphereGeometry(rRad * 0.46, 14, 12), trimMat);
    pilotCore.position.set(halfL * 0.36, 0, 0);
    rocketBodyGroup.add(pilotCore);

    // Translucent Crystal Bubble Canopy Dome extending to Nose Tip (+halfL * 1.00)
    const domeGeo = new THREE.SphereGeometry(rRad * 0.88, 22, 16);
    const domeMesh = new THREE.Mesh(domeGeo, crystalDomeMat);
    domeMesh.position.set(halfL * 0.50, 0, 0);
    domeMesh.scale.set(1.38, 0.92, 0.92);
    rocketBodyGroup.add(domeMesh);

    const domeShine = new THREE.Mesh(new THREE.SphereGeometry(rRad * 0.28, 10, 8), shineMat);
    domeShine.position.set(halfL * 0.68, rRad * 0.50, rRad * 0.26);
    domeShine.scale.set(1.5, 0.52, 0.85);
    rocketBodyGroup.add(domeShine);

    const wingGeo = new THREE.SphereGeometry(rRad * 0.40, 12, 10);
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(wingGeo, finMat);
      wing.position.set(-halfL * 0.16, -rRad * 0.06, side * rRad * 1.06);
      wing.scale.set(1.45, 0.44, 0.72);
      wing.rotation.y = side * 0.35;
      wing.castShadow = true;
      rocketBodyGroup.add(wing);
    }

    const legGeo = new THREE.CylinderGeometry(rRad * 0.22, rRad * 0.27, rLen * 0.34, 12);
    legGeo.rotateZ(-Math.PI / 2);
    const footGeo = new THREE.CylinderGeometry(rRad * 0.22, rRad * 0.29, rLen * 0.08, 12);
    footGeo.rotateZ(-Math.PI / 2);

    for (const ang of [0, (Math.PI * 2) / 3, (-Math.PI * 2) / 3]) {
      const h = new THREE.Group();
      h.rotation.x = ang;
      const leg = new THREE.Mesh(legGeo, finMat);
      leg.position.set(-halfL * 0.72, rRad * 0.70, 0);
      leg.castShadow = true;
      const foot = new THREE.Mesh(footGeo, goldMat);
      foot.position.set(-halfL * 0.92, rRad * 0.70, 0);
      h.add(leg, foot);
      rocketBodyGroup.add(h);
    }

    const centerNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.38, rRad * 0.48, rLen * 0.14, 14),
      nozzleMat
    );
    centerNozzle.rotation.z = -Math.PI / 2;
    centerNozzle.position.set(-halfL * 0.90, 0, 0);
    rocketBodyGroup.add(centerNozzle);

    arrowX = -halfL * 0.04;
    arrowY = rRad * 1.16;
    nozzleTipX = -halfL * 0.98;
  } else if (design === 'retro') {
    // --- DESIGN 3: RETRO 1950s STARLINER ---
    const retroPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, -halfL * 0.78),
      new THREE.Vector2(rRad * 0.46, -halfL * 0.74),
      new THREE.Vector2(rRad * 0.84, -halfL * 0.34),
      new THREE.Vector2(rRad * 0.94, halfL * 0.06),
      new THREE.Vector2(rRad * 0.82, halfL * 0.46),
      new THREE.Vector2(rRad * 0.46, halfL * 0.74),
      new THREE.Vector2(0.001, halfL * 0.92),
    ];
    const retroGeo = new THREE.LatheGeometry(retroPts, 22);
    retroGeo.rotateZ(-Math.PI / 2);
    const retroHull = new THREE.Mesh(retroGeo, bodyMat);
    retroHull.castShadow = true;
    retroHull.receiveShadow = true;
    rocketBodyGroup.add(retroHull);

    // Candy-Striped Two-Tone Nose Cone Band + Golden Ball Antenna
    const noseCapPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, halfL * 0.56),
      new THREE.Vector2(rRad * 0.74, halfL * 0.58),
      new THREE.Vector2(rRad * 0.46, halfL * 0.76),
      new THREE.Vector2(0.001, halfL * 0.94),
    ];
    const noseCapGeo = new THREE.LatheGeometry(noseCapPts, 20);
    noseCapGeo.rotateZ(-Math.PI / 2);
    rocketBodyGroup.add(new THREE.Mesh(noseCapGeo, accentMat));

    const candyRing = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 0.62, 0.028, 8, 22),
      goldMat
    );
    candyRing.rotation.y = Math.PI / 2;
    candyRing.position.set(halfL * 0.62, 0, 0);
    rocketBodyGroup.add(candyRing);

    const antNeedle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.018, rLen * 0.14, 8),
      trimMat
    );
    antNeedle.rotation.z = -Math.PI / 2;
    antNeedle.position.set(halfL * 0.98, 0, 0);
    const antOrb = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), goldMat);
    antOrb.position.set(halfL * 1.06, 0, 0);
    rocketBodyGroup.add(antNeedle, antOrb);

    // Double Aligned Porthole Windows on Both Upper Flanks
    const pRimGeo = new THREE.TorusGeometry(0.088, 0.022, 8, 18);
    const pGlassGeo = new THREE.SphereGeometry(0.072, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
    for (const px of [-halfL * 0.08, halfL * 0.25]) {
      for (const side of [-1, 1]) {
        const ph = new THREE.Group();
        ph.position.set(px, rRad * 0.38, side * rRad * 0.76);
        ph.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          new THREE.Vector3(0, 0.48, side * 0.88).normalize()
        );
        const rim = new THREE.Mesh(pRimGeo, finMat);
        rim.rotation.x = Math.PI / 2;
        const gl = new THREE.Mesh(pGlassGeo, glassMat);
        gl.scale.y = 0.45;
        ph.add(rim, gl);
        rocketBodyGroup.add(ph);
      }
    }

    // 3 Tall Arched Retro Tripod Legs ending in Glowing Mint Orbs
    const legShape = new THREE.Shape();
    legShape.moveTo(0, 0);
    legShape.bezierCurveTo(-rLen * 0.08, rRad * 0.56, -rLen * 0.28, rRad * 0.80, -rLen * 0.46, rRad * 0.64);
    legShape.bezierCurveTo(-rLen * 0.34, rRad * 0.52, -rLen * 0.24, rRad * 0.24, -rLen * 0.22, -0.02);
    legShape.closePath();
    const legGeo = new THREE.ExtrudeGeometry(legShape, {
      depth: 0.036,
      bevelEnabled: true,
      bevelSize: 0.018,
      bevelThickness: 0.018,
      bevelSegments: 2,
    });
    legGeo.translate(0, 0, -0.018);
    const orbGeo = new THREE.SphereGeometry(0.048, 10, 8);

    for (const ang of [0, (Math.PI * 2) / 3, (-Math.PI * 2) / 3]) {
      const h = new THREE.Group();
      h.position.set(-halfL * 0.46, 0, 0);
      h.rotation.x = ang;
      const finM = new THREE.Mesh(legGeo, finMat);
      finM.position.y = rRad * 0.48;
      finM.castShadow = true;
      const orbM = new THREE.Mesh(orbGeo, glowOrbMat);
      orbM.position.set(-rLen * 0.46, rRad * 1.12, 0);
      h.add(finM, orbM);
      rocketBodyGroup.add(h);
    }

    const rNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.36, rRad * 0.48, rLen * 0.14, 16),
      accentMat
    );
    rNozzle.rotation.z = -Math.PI / 2;
    rNozzle.position.set(-halfL * 0.84, 0, 0);
    rocketBodyGroup.add(rNozzle);

    arrowX = halfL * 0.05;
    arrowY = rRad * 0.98;
    nozzleTipX = -halfL * 0.92;
  } else if (design === 'shuttle') {
    // --- DESIGN 4: MINI STAR-SHUTTLE ---
    const shutPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, -halfL * 0.78),
      new THREE.Vector2(rRad * 0.62, -halfL * 0.76),
      new THREE.Vector2(rRad * 0.92, -halfL * 0.34),
      new THREE.Vector2(rRad * 0.96, halfL * 0.24),
      new THREE.Vector2(rRad * 0.74, halfL * 0.68),
      new THREE.Vector2(rRad * 0.38, halfL * 0.92),
      new THREE.Vector2(0.001, halfL * 1.02),
    ];
    const shutGeo = new THREE.LatheGeometry(shutPts, 22);
    shutGeo.rotateZ(-Math.PI / 2);
    const shutHull = new THREE.Mesh(shutGeo, bodyMat);
    shutHull.castShadow = true;
    shutHull.receiveShadow = true;
    rocketBodyGroup.add(shutHull);

    // Nose Cap Tip
    const nosePts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, halfL * 0.64),
      new THREE.Vector2(rRad * 0.74, halfL * 0.66),
      new THREE.Vector2(rRad * 0.40, halfL * 0.92),
      new THREE.Vector2(0.001, halfL * 1.04),
    ];
    const noseGeo = new THREE.LatheGeometry(nosePts, 20);
    noseGeo.rotateZ(-Math.PI / 2);
    rocketBodyGroup.add(new THREE.Mesh(noseGeo, accentMat));

    // Curved Glossy Cockpit Visor Windshield wrapping upper cabin
    const visorGeo = new THREE.CylinderGeometry(
      rRad * 0.85,
      rRad * 0.95,
      rLen * 0.20,
      18,
      1,
      false,
      -Math.PI * 0.38,
      Math.PI * 0.76
    );
    visorGeo.rotateZ(-Math.PI / 2);
    const visorMesh = new THREE.Mesh(visorGeo, glassMat);
    visorMesh.position.set(halfL * 0.38, rRad * 0.14, 0);
    rocketBodyGroup.add(visorMesh);

    // Wide Swept Rounded Delta Wings on ±Z
    const deltaShape = new THREE.Shape();
    deltaShape.moveTo(halfL * 0.32, 0);
    deltaShape.bezierCurveTo(halfL * 0.05, rRad * 0.45, -halfL * 0.45, rRad * 1.06, -halfL * 0.74, rRad * 0.98);
    deltaShape.lineTo(-halfL * 0.78, 0);
    deltaShape.closePath();

    const deltaGeo = new THREE.ExtrudeGeometry(deltaShape, {
      depth: 0.048,
      bevelEnabled: true,
      bevelSize: 0.02,
      bevelThickness: 0.02,
      bevelSegments: 2,
    });
    deltaGeo.translate(0, 0, -0.024);

    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(deltaGeo, accentMat);
      wing.rotation.x = (side * Math.PI) / 2;
      wing.position.set(0, -rRad * 0.12, side * rRad * 0.48);
      wing.castShadow = true;
      rocketBodyGroup.add(wing);

      // Twin Cylindrical Strap-On Side Booster Pods
      const podX = -halfL * 0.24;
      const podZ = side * rRad * 0.94;
      const podCyl = new THREE.Mesh(
        new THREE.CylinderGeometry(rRad * 0.24, rRad * 0.24, rLen * 0.56, 12),
        finMat
      );
      podCyl.rotation.z = -Math.PI / 2;
      podCyl.position.set(podX, 0.02, podZ);
      podCyl.castShadow = true;
      const podCone = new THREE.Mesh(
        new THREE.ConeGeometry(rRad * 0.24, rLen * 0.16, 12),
        accentMat
      );
      podCone.rotation.z = -Math.PI / 2;
      podCone.position.set(podX + rLen * 0.36, 0.02, podZ);
      const podBell = new THREE.Mesh(
        new THREE.CylinderGeometry(rRad * 0.18, rRad * 0.25, rLen * 0.08, 10),
        goldMat
      );
      podBell.rotation.z = -Math.PI / 2;
      podBell.position.set(podX - rLen * 0.31, 0.02, podZ);
      rocketBodyGroup.add(podCyl, podCone, podBell);
    }

    // Cute Dorsal Vertical Tail Fin (+Y Aft)
    const tailShape = new THREE.Shape();
    tailShape.moveTo(0, 0);
    tailShape.bezierCurveTo(-rLen * 0.12, rRad * 0.54, -rLen * 0.26, rRad * 0.72, -rLen * 0.36, rRad * 0.60);
    tailShape.lineTo(-rLen * 0.30, 0);
    tailShape.closePath();
    const tailGeo = new THREE.ExtrudeGeometry(tailShape, {
      depth: 0.04,
      bevelEnabled: true,
      bevelSize: 0.016,
      bevelThickness: 0.016,
    });
    tailGeo.translate(0, 0, -0.02);
    const tailFin = new THREE.Mesh(tailGeo, accentMat);
    tailFin.position.set(-halfL * 0.44, rRad * 0.58, 0);
    tailFin.castShadow = true;
    rocketBodyGroup.add(tailFin);

    const sNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.38, rRad * 0.50, rLen * 0.12, 16),
      nozzleMat
    );
    sNozzle.rotation.z = -Math.PI / 2;
    sNozzle.position.set(-halfL * 0.84, 0, 0);
    rocketBodyGroup.add(sNozzle);

    arrowX = halfL * 0.02;
    arrowY = rRad * 1.04;
    nozzleTipX = -halfL * 0.90;
  } else if (design === 'kitty') {
    // --- DESIGN 5: KITTY ASTRO-POD (elongated to full sleek proportions) ---
    const kitPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, -halfL * 0.82),
      new THREE.Vector2(rRad * 0.68, -halfL * 0.78),
      new THREE.Vector2(rRad * 1.00, -halfL * 0.36),
      new THREE.Vector2(rRad * 1.04, halfL * 0.26),
      new THREE.Vector2(rRad * 0.92, halfL * 0.60),
      new THREE.Vector2(0.001, halfL * 0.70),
    ];
    const kitGeo = new THREE.LatheGeometry(kitPts, 24);
    kitGeo.rotateZ(-Math.PI / 2);
    const kitHull = new THREE.Mesh(kitGeo, bodyMat);
    kitHull.castShadow = true;
    kitHull.receiveShadow = true;
    rocketBodyGroup.add(kitHull);

    const hoodPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, halfL * 0.50),
      new THREE.Vector2(rRad * 0.96, halfL * 0.52),
      new THREE.Vector2(rRad * 0.84, halfL * 0.80),
      new THREE.Vector2(rRad * 0.48, halfL * 0.98),
      new THREE.Vector2(0.001, halfL * 1.04),
    ];
    const hoodGeo = new THREE.LatheGeometry(hoodPts, 24);
    hoodGeo.rotateZ(-Math.PI / 2);
    rocketBodyGroup.add(new THREE.Mesh(hoodGeo, accentMat));

    const earShape = new THREE.Shape();
    earShape.moveTo(-0.08, 0);
    earShape.quadraticCurveTo(0, 0.22, 0.08, 0);
    earShape.closePath();
    const earGeo = new THREE.ExtrudeGeometry(earShape, {
      depth: 0.04,
      bevelEnabled: true,
      bevelSize: 0.02,
      bevelThickness: 0.02,
      bevelSegments: 2,
    });
    earGeo.translate(0, 0, -0.02);

    const innerEarShape = new THREE.Shape();
    innerEarShape.moveTo(-0.044, 0.02);
    innerEarShape.quadraticCurveTo(0, 0.145, 0.044, 0.02);
    innerEarShape.closePath();
    const innerEarGeo = new THREE.ExtrudeGeometry(innerEarShape, {
      depth: 0.056,
      bevelEnabled: false,
    });
    innerEarGeo.translate(0, 0, -0.028);

    for (const side of [-1, 1]) {
      const earHolder = new THREE.Group();
      earHolder.position.set(halfL * 0.72, rRad * 0.56, side * rRad * 0.54);
      earHolder.rotation.y = Math.PI / 2;
      earHolder.rotation.z = -side * 0.44;
      earHolder.rotation.x = 0.24;
      const outerEar = new THREE.Mesh(earGeo, accentMat);
      outerEar.castShadow = true;
      const innerEar = new THREE.Mesh(innerEarGeo, earPinkMat);
      earHolder.add(outerEar, innerEar);
      rocketBodyGroup.add(earHolder);
    }

    for (const side of [-1, 1]) {
      const visorHolder = new THREE.Group();
      visorHolder.position.set(halfL * 0.14, rRad * 0.44, side * rRad * 0.84);
      visorHolder.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0.46, side * 0.888).normalize()
      );
      const pillRim = new THREE.Mesh(
        new THREE.TorusGeometry(0.145, 0.028, 10, 22),
        goldMat
      );
      pillRim.rotation.x = Math.PI / 2;
      pillRim.scale.set(1.25, 0.86, 1);
      const pillGlass = new THREE.Mesh(
        new THREE.SphereGeometry(0.125, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
        glassMat
      );
      pillGlass.scale.set(1.25, 0.42, 0.86);
      const pillShine = new THREE.Mesh(new THREE.SphereGeometry(0.044, 8, 6), shineMat);
      pillShine.position.set(0.04, 0.045, side * 0.02);
      pillShine.scale.set(1.4, 0.45, 0.8);
      visorHolder.add(pillRim, pillGlass, pillShine);
      rocketBodyGroup.add(visorHolder);
    }

    const podFinGeo = new THREE.SphereGeometry(rRad * 0.36, 12, 10);
    for (const side of [-1, 1]) {
      const pf = new THREE.Mesh(podFinGeo, finMat);
      pf.position.set(-halfL * 0.48, -rRad * 0.06, side * rRad * 0.94);
      pf.scale.set(1.4, 0.46, 0.68);
      pf.rotation.y = side * 0.35;
      pf.castShadow = true;
      rocketBodyGroup.add(pf);
    }

    const kCollar = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 0.56, 0.042, 10, 20),
      goldMat
    );
    kCollar.rotation.y = Math.PI / 2;
    kCollar.position.set(-halfL * 0.80, 0, 0);
    const kNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.46, rRad * 0.64, rLen * 0.16, 18),
      nozzleMat
    );
    kNozzle.rotation.z = -Math.PI / 2;
    kNozzle.position.set(-halfL * 0.90, 0, 0);
    const kLip = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 0.62, 0.032, 10, 20),
      goldMat
    );
    kLip.rotation.y = Math.PI / 2;
    kLip.position.set(-halfL * 0.98, 0, 0);
    rocketBodyGroup.add(kCollar, kNozzle, kLip);

    arrowX = halfL * 0.04;
    arrowY = rRad * 1.12;
    nozzleTipX = -halfL * 1.00;
  } else if (design === 'crown') {
    // --- DESIGN 6: ROYAL CROWN CRUISER ---
    const crPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, -halfL * 0.84),
      new THREE.Vector2(rRad * 0.54, -halfL * 0.80),
      new THREE.Vector2(rRad * 0.94, -halfL * 0.34),
      new THREE.Vector2(rRad * 0.98, halfL * 0.42),
      new THREE.Vector2(rRad * 0.82, halfL * 0.72),
      new THREE.Vector2(rRad * 0.52, halfL * 0.94),
      new THREE.Vector2(0.001, halfL * 1.04),
    ];
    const crGeo = new THREE.LatheGeometry(crPts, 24);
    crGeo.rotateZ(-Math.PI / 2);
    const crHull = new THREE.Mesh(crGeo, bodyMat);
    crHull.castShadow = true;
    crHull.receiveShadow = true;
    rocketBodyGroup.add(crHull);

    // Shiny Golden Crown Collar wrapping forward shoulder with 6 Crown Spikes & Gold Orbs
    const crownBand = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 0.90, 0.048, 10, 24),
      goldMat
    );
    crownBand.rotation.y = Math.PI / 2;
    crownBand.position.set(halfL * 0.48, 0, 0);
    rocketBodyGroup.add(crownBand);

    const spikeGeo = new THREE.ConeGeometry(rRad * 0.22, rLen * 0.14, 6);
    spikeGeo.rotateZ(-Math.PI / 2);
    const crownBallGeo = new THREE.SphereGeometry(0.036, 8, 6);
    for (let k = 0; k < 6; k++) {
      const ka = (k / 6) * Math.PI * 2;
      const sh = new THREE.Group();
      sh.rotation.x = ka;
      const spike = new THREE.Mesh(spikeGeo, goldMat);
      spike.position.set(halfL * 0.56, rRad * 0.92, 0);
      spike.rotation.z = -0.18;
      const ball = new THREE.Mesh(crownBallGeo, goldMat);
      ball.position.set(halfL * 0.64, rRad * 0.94, 0);
      sh.add(spike, ball);
      rocketBodyGroup.add(sh);
    }

    // Jewel-like Royal Hexagonal Gem Cockpit Windows on Both Upper Flanks
    const gemRimGeo = new THREE.CylinderGeometry(0.145, 0.145, 0.045, 6);
    const gemCoreGeo = new THREE.OctahedronGeometry(0.105, 0);
    for (const side of [-1, 1]) {
      const gh = new THREE.Group();
      gh.position.set(halfL * 0.04, rRad * 0.42, side * rRad * 0.84);
      gh.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0.46, side * 0.888).normalize()
      );
      const gRim = new THREE.Mesh(gemRimGeo, goldMat);
      const gCore = new THREE.Mesh(gemCoreGeo, glassMat);
      gCore.scale.set(1.05, 0.5, 1.05);
      gh.add(gRim, gCore);
      rocketBodyGroup.add(gh);
    }

    // Swept Curved Wings + Gold-Banded Thruster Bell
    const cFinShape = new THREE.Shape();
    cFinShape.moveTo(0, 0);
    cFinShape.bezierCurveTo(-rLen * 0.06, rRad * 0.48, -rLen * 0.24, rRad * 0.72, -rLen * 0.40, rRad * 0.54);
    cFinShape.bezierCurveTo(-rLen * 0.26, rRad * 0.36, -rLen * 0.22, rRad * 0.14, -rLen * 0.24, -0.02);
    cFinShape.closePath();
    const cFinGeo = new THREE.ExtrudeGeometry(cFinShape, {
      depth: 0.042,
      bevelEnabled: true,
      bevelSize: 0.02,
      bevelThickness: 0.02,
    });
    cFinGeo.translate(0, 0, -0.021);
    for (const ang of [0, (Math.PI * 2) / 3, (-Math.PI * 2) / 3]) {
      const fh = new THREE.Group();
      fh.position.set(-halfL * 0.48, 0, 0);
      fh.rotation.x = ang;
      const fm = new THREE.Mesh(cFinGeo, finMat);
      fm.position.y = rRad * 0.54;
      fm.castShadow = true;
      fh.add(fm);
      rocketBodyGroup.add(fh);
    }

    const crNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.42, rRad * 0.58, rLen * 0.16, 18),
      goldMat
    );
    crNozzle.rotation.z = -Math.PI / 2;
    crNozzle.position.set(-halfL * 0.90, 0, 0);
    const crBand = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 0.52, 0.036, 8, 20),
      accentMat
    );
    crBand.rotation.y = Math.PI / 2;
    crBand.position.set(-halfL * 0.80, 0, 0);
    rocketBodyGroup.add(crNozzle, crBand);

    arrowX = halfL * 0.04;
    arrowY = rRad * 1.06;
    nozzleTipX = -halfL * 0.99;
  } else if (design === 'twinjet') {
    // --- DESIGN 7: TWIN-POD ASTRO-JET ---
    const tjPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, -halfL * 0.82),
      new THREE.Vector2(rRad * 0.48, -halfL * 0.78),
      new THREE.Vector2(rRad * 0.88, -halfL * 0.28),
      new THREE.Vector2(rRad * 0.92, halfL * 0.24),
      new THREE.Vector2(rRad * 0.66, halfL * 0.74),
      new THREE.Vector2(0.001, halfL * 1.04),
    ];
    const tjGeo = new THREE.LatheGeometry(tjPts, 22);
    tjGeo.rotateZ(-Math.PI / 2);
    const tjHull = new THREE.Mesh(tjGeo, bodyMat);
    tjHull.castShadow = true;
    tjHull.receiveShadow = true;
    rocketBodyGroup.add(tjHull);

    const tjNosePts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, halfL * 0.68),
      new THREE.Vector2(rRad * 0.66, halfL * 0.70),
      new THREE.Vector2(0.001, halfL * 1.05),
    ];
    const tjNoseGeo = new THREE.LatheGeometry(tjNosePts, 18);
    tjNoseGeo.rotateZ(-Math.PI / 2);
    rocketBodyGroup.add(new THREE.Mesh(tjNoseGeo, accentMat));

    // Sleek Elongated Oval Cockpit Canopy along Upper Dorsal Flanks
    for (const side of [-1, 1]) {
      const ch = new THREE.Group();
      ch.position.set(halfL * 0.22, rRad * 0.46, side * rRad * 0.66);
      ch.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0.56, side * 0.828).normalize()
      );
      const ovalRim = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.024, 8, 20), trimMat);
      ovalRim.rotation.x = Math.PI / 2;
      ovalRim.scale.set(1.65, 0.72, 1);
      const ovalGlass = new THREE.Mesh(
        new THREE.SphereGeometry(0.118, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
        glassMat
      );
      ovalGlass.scale.set(1.65, 0.38, 0.72);
      ch.add(ovalRim, ovalGlass);
      rocketBodyGroup.add(ch);
    }

    // Arched Wing Struts Holding Twin Outrigger Wing-Tip Jet Pods on ±Z
    const strutShape = new THREE.Shape();
    strutShape.moveTo(-halfL * 0.16, 0);
    strutShape.quadraticCurveTo(-halfL * 0.42, rRad * 0.72, -halfL * 0.68, rRad * 0.72);
    strutShape.lineTo(-halfL * 0.74, rRad * 0.24);
    strutShape.lineTo(-halfL * 0.58, 0);
    strutShape.closePath();
    const strutGeo = new THREE.ExtrudeGeometry(strutShape, {
      depth: 0.04,
      bevelEnabled: true,
      bevelSize: 0.015,
      bevelThickness: 0.015,
    });
    strutGeo.translate(0, 0, -0.02);

    for (const side of [-1, 1]) {
      const strut = new THREE.Mesh(strutGeo, finMat);
      strut.rotation.x = (side * Math.PI) / 2;
      strut.position.set(0, -rRad * 0.08, side * rRad * 0.44);
      strut.castShadow = true;
      rocketBodyGroup.add(strut);

      const podZ = side * rRad * 1.12;
      const podX = -halfL * 0.44;
      const jetBody = new THREE.Mesh(
        new THREE.CylinderGeometry(rRad * 0.22, rRad * 0.22, rLen * 0.36, 12),
        bodyMat
      );
      jetBody.rotation.z = -Math.PI / 2;
      jetBody.position.set(podX, -rRad * 0.06, podZ);
      jetBody.castShadow = true;
      const jetTip = new THREE.Mesh(new THREE.ConeGeometry(rRad * 0.22, rLen * 0.14, 12), accentMat);
      jetTip.rotation.z = -Math.PI / 2;
      jetTip.position.set(podX + rLen * 0.25, -rRad * 0.06, podZ);
      const jetBell = new THREE.Mesh(
        new THREE.CylinderGeometry(rRad * 0.15, rRad * 0.22, rLen * 0.07, 10),
        nozzleMat
      );
      jetBell.rotation.z = -Math.PI / 2;
      jetBell.position.set(podX - rLen * 0.21, -rRad * 0.06, podZ);
      rocketBodyGroup.add(jetBody, jetTip, jetBell);
    }

    const tjNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.38, rRad * 0.56, rLen * 0.16, 16),
      accentMat
    );
    tjNozzle.rotation.z = -Math.PI / 2;
    tjNozzle.position.set(-halfL * 0.90, 0, 0);
    rocketBodyGroup.add(tjNozzle);

    arrowX = halfL * 0.04;
    arrowY = rRad * 1.00;
    nozzleTipX = -halfL * 0.99;
  } else if (design === 'shark') {
    // --- DESIGN 8: PLAYFUL SHARK-FIN ROCKET ---
    const shPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, -halfL * 0.80),
      new THREE.Vector2(rRad * 0.58, -halfL * 0.76),
      new THREE.Vector2(rRad * 0.96, -halfL * 0.32),
      new THREE.Vector2(rRad * 1.00, halfL * 0.22),
      new THREE.Vector2(rRad * 0.82, halfL * 0.56),
      new THREE.Vector2(0.001, halfL * 0.66),
    ];
    const shGeo = new THREE.LatheGeometry(shPts, 24);
    shGeo.rotateZ(-Math.PI / 2);
    const shHull = new THREE.Mesh(shGeo, bodyMat);
    shHull.castShadow = true;
    shHull.receiveShadow = true;
    rocketBodyGroup.add(shHull);

    // Swept Hooked Shark-Fin Nose Cone (+X) curving upward!
    const shNoseShape = new THREE.Shape();
    shNoseShape.moveTo(halfL * 0.44, -rRad * 0.78);
    shNoseShape.quadraticCurveTo(halfL * 0.84, -rRad * 0.48, halfL * 1.06, rRad * 0.38);
    shNoseShape.quadraticCurveTo(halfL * 0.72, rRad * 0.78, halfL * 0.44, rRad * 0.82);
    shNoseShape.closePath();
    const shNoseGeo = new THREE.ExtrudeGeometry(shNoseShape, {
      depth: rRad * 1.12,
      bevelEnabled: true,
      bevelSize: rRad * 0.26,
      bevelThickness: rRad * 0.26,
      bevelSegments: 3,
    });
    shNoseGeo.translate(0, 0, -rRad * 0.56);
    const shNoseMesh = new THREE.Mesh(shNoseGeo, accentMat);
    shNoseMesh.castShadow = true;
    rocketBodyGroup.add(shNoseMesh);

    // Contrast Ring under Shark Nose
    const shCollar = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 0.86, 0.036, 8, 22),
      goldMat
    );
    shCollar.rotation.y = Math.PI / 2;
    shCollar.position.set(halfL * 0.46, 0, 0);
    rocketBodyGroup.add(shCollar);

    // Big Cyclops Lens Portholes on Both Upper Flanks
    const cyRimGeo = new THREE.TorusGeometry(0.15, 0.03, 10, 22);
    const cyGlassGeo = new THREE.SphereGeometry(0.132, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
    for (const side of [-1, 1]) {
      const ch = new THREE.Group();
      ch.position.set(halfL * 0.06, rRad * 0.40, side * rRad * 0.84);
      ch.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0.45, side * 0.89).normalize()
      );
      const rim = new THREE.Mesh(cyRimGeo, trimMat);
      rim.rotation.x = Math.PI / 2;
      const glass = new THREE.Mesh(cyGlassGeo, glassMat);
      glass.scale.y = 0.52;
      ch.add(rim, glass);
      rocketBodyGroup.add(ch);
    }

    // Swept Fins + Striped Booster Skirt
    const sfShape = new THREE.Shape();
    sfShape.moveTo(0, 0);
    sfShape.bezierCurveTo(-rLen * 0.08, rRad * 0.50, -rLen * 0.26, rRad * 0.72, -rLen * 0.40, rRad * 0.52);
    sfShape.lineTo(-rLen * 0.24, -0.02);
    sfShape.closePath();
    const sfGeo = new THREE.ExtrudeGeometry(sfShape, {
      depth: 0.04,
      bevelEnabled: true,
      bevelSize: 0.018,
      bevelThickness: 0.018,
    });
    sfGeo.translate(0, 0, -0.02);
    for (const ang of [0, (Math.PI * 2) / 3, (-Math.PI * 2) / 3]) {
      const fh = new THREE.Group();
      fh.position.set(-halfL * 0.48, 0, 0);
      fh.rotation.x = ang;
      const fm = new THREE.Mesh(sfGeo, finMat);
      fm.position.y = rRad * 0.54;
      fh.add(fm);
      rocketBodyGroup.add(fh);
    }

    const skirtA = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.46, rRad * 0.56, rLen * 0.08, 16),
      goldMat
    );
    skirtA.rotation.z = -Math.PI / 2;
    skirtA.position.set(-halfL * 0.84, 0, 0);
    const skirtB = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.56, rRad * 0.64, rLen * 0.08, 16),
      trimMat
    );
    skirtB.rotation.z = -Math.PI / 2;
    skirtB.position.set(-halfL * 0.92, 0, 0);
    rocketBodyGroup.add(skirtA, skirtB);

    arrowX = halfL * 0.02;
    arrowY = rRad * 1.07;
    nozzleTipX = -halfL * 0.97;
  } else if (design === 'saucer') {
    // --- DESIGN 9: CUTE UFO SAUCER HYBRID ---
    const ufoPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, -halfL * 0.84),
      new THREE.Vector2(rRad * 0.68, -halfL * 0.80),
      new THREE.Vector2(rRad * 0.96, -halfL * 0.32),
      new THREE.Vector2(rRad * 0.92, halfL * 0.34),
      new THREE.Vector2(0.001, halfL * 0.40),
    ];
    const ufoGeo = new THREE.LatheGeometry(ufoPts, 22);
    ufoGeo.rotateZ(-Math.PI / 2);
    const ufoHull = new THREE.Mesh(ufoGeo, bodyMat);
    ufoHull.castShadow = true;
    rocketBodyGroup.add(ufoHull);

    // Wide Orbiting UFO Saucer Disc Ring around Forward Waist!
    const discGeo = new THREE.CylinderGeometry(rRad * 1.24, rRad * 1.24, rLen * 0.11, 24);
    discGeo.rotateZ(-Math.PI / 2);
    const discMesh = new THREE.Mesh(discGeo, finMat);
    discMesh.position.set(halfL * 0.24, 0, 0);
    discMesh.castShadow = true;
    rocketBodyGroup.add(discMesh);

    const glowRim = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 1.24, 0.036, 10, 26),
      glowOrbMat
    );
    glowRim.rotation.y = Math.PI / 2;
    glowRim.position.set(halfL * 0.24, 0, 0);
    rocketBodyGroup.add(glowRim);

    const studdedBand = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 0.94, 0.044, 10, 22),
      goldMat
    );
    studdedBand.rotation.y = Math.PI / 2;
    studdedBand.position.set(halfL * 0.38, 0, 0);
    rocketBodyGroup.add(studdedBand);

    // Translucent Crystal Dome Top extending to +halfL * 0.98
    const domeMesh = new THREE.Mesh(
      new THREE.SphereGeometry(rRad * 0.82, 20, 14),
      crystalDomeMat
    );
    domeMesh.position.set(halfL * 0.56, 0, 0);
    domeMesh.scale.set(1.22, 0.92, 0.92);
    rocketBodyGroup.add(domeMesh);

    // 3 Chunky Flared Tripod Booster Legs Underneath
    const tripGeo = new THREE.CylinderGeometry(rRad * 0.22, rRad * 0.30, rLen * 0.36, 12);
    tripGeo.rotateZ(-Math.PI / 2);
    for (const ang of [0, (Math.PI * 2) / 3, (-Math.PI * 2) / 3]) {
      const th = new THREE.Group();
      th.rotation.x = ang;
      const leg = new THREE.Mesh(tripGeo, bodyMat);
      leg.position.set(-halfL * 0.72, rRad * 0.74, 0);
      leg.rotation.z = 0.22;
      leg.castShadow = true;
      const cap = new THREE.Mesh(new THREE.SphereGeometry(rRad * 0.24, 10, 8), goldMat);
      cap.position.set(-halfL * 0.90, rRad * 0.80, 0);
      th.add(leg, cap);
      rocketBodyGroup.add(th);
    }

    const uNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.36, rRad * 0.48, rLen * 0.14, 14),
      nozzleMat
    );
    uNozzle.rotation.z = -Math.PI / 2;
    uNozzle.position.set(-halfL * 0.90, 0, 0);
    rocketBodyGroup.add(uNozzle);

    arrowX = halfL * 0.24;
    arrowY = rRad * 1.32;
    nozzleTipX = -halfL * 0.98;
  } else if (design === 'starwand') {
    // --- DESIGN 10: MAGICAL STAR-CREST ROCKET ---
    const swPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, -halfL * 0.82),
      new THREE.Vector2(rRad * 0.52, -halfL * 0.78),
      new THREE.Vector2(rRad * 0.94, -halfL * 0.30),
      new THREE.Vector2(rRad * 0.96, halfL * 0.28),
      new THREE.Vector2(rRad * 0.78, halfL * 0.62),
      new THREE.Vector2(0.001, halfL * 0.72),
    ];
    const swGeo = new THREE.LatheGeometry(swPts, 24);
    swGeo.rotateZ(-Math.PI / 2);
    const swHull = new THREE.Mesh(swGeo, bodyMat);
    swHull.castShadow = true;
    swHull.receiveShadow = true;
    rocketBodyGroup.add(swHull);

    // Faceted Crystalline Jewel Nose Cone (+X)
    const gemNose = new THREE.Mesh(
      new THREE.ConeGeometry(rRad * 0.78, rLen * 0.26, 6),
      glassMat
    );
    gemNose.rotation.z = -Math.PI / 2;
    gemNose.position.set(halfL * 0.82, 0, 0);
    gemNose.castShadow = true;
    const gemCollar = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 0.78, 0.036, 8, 22),
      goldMat
    );
    gemCollar.rotation.y = Math.PI / 2;
    gemCollar.position.set(halfL * 0.62, 0, 0);
    rocketBodyGroup.add(gemNose, gemCollar);

    // Golden-Rimmed Diamond Cockpit Windows on Upper Flanks
    const diaRimGeo = new THREE.CylinderGeometry(0.145, 0.145, 0.04, 4);
    const diaCoreGeo = new THREE.OctahedronGeometry(0.115, 0);
    for (const side of [-1, 1]) {
      const dh = new THREE.Group();
      dh.position.set(halfL * 0.08, rRad * 0.42, side * rRad * 0.82);
      dh.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0.46, side * 0.888).normalize()
      );
      const dRim = new THREE.Mesh(diaRimGeo, goldMat);
      dRim.scale.set(1.35, 1, 0.85);
      const dGlass = new THREE.Mesh(diaCoreGeo, glassMat);
      dGlass.scale.set(1.35, 0.46, 0.85);
      dh.add(dRim, dGlass);
      rocketBodyGroup.add(dh);
    }

    // Crescent Wing Fins Tipped with Golden Star Badges
    const starShape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const rad = i % 2 === 0 ? 0.095 : 0.044;
      if (i === 0) starShape.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else starShape.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    starShape.closePath();
    const starGeo = new THREE.ExtrudeGeometry(starShape, {
      depth: 0.036,
      bevelEnabled: false,
    });
    starGeo.translate(0, 0, -0.018);

    const wShape = new THREE.Shape();
    wShape.moveTo(0, 0);
    wShape.bezierCurveTo(-rLen * 0.08, rRad * 0.48, -rLen * 0.24, rRad * 0.70, -rLen * 0.42, rRad * 0.56);
    wShape.lineTo(-rLen * 0.25, -0.02);
    wShape.closePath();
    const wGeo = new THREE.ExtrudeGeometry(wShape, {
      depth: 0.04,
      bevelEnabled: true,
      bevelSize: 0.018,
      bevelThickness: 0.018,
    });
    wGeo.translate(0, 0, -0.02);

    for (const ang of [0, (Math.PI * 2) / 3, (-Math.PI * 2) / 3]) {
      const fh = new THREE.Group();
      fh.position.set(-halfL * 0.48, 0, 0);
      fh.rotation.x = ang;
      const fm = new THREE.Mesh(wGeo, finMat);
      fm.position.y = rRad * 0.52;
      const st = new THREE.Mesh(starGeo, goldMat);
      st.position.set(-rLen * 0.42, rRad * 1.06, 0);
      fh.add(fm, st);
      rocketBodyGroup.add(fh);
    }

    // Twin Golden Booster Rings + Thruster Bell
    for (const rx of [-halfL * 0.74, -halfL * 0.85]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(rRad * 0.56, 0.032, 8, 20), goldMat);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(rx, 0, 0);
      rocketBodyGroup.add(ring);
    }
    const swNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.42, rRad * 0.54, rLen * 0.14, 16),
      nozzleMat
    );
    swNozzle.rotation.z = -Math.PI / 2;
    swNozzle.position.set(-halfL * 0.92, 0, 0);
    rocketBodyGroup.add(swNozzle);

    arrowX = halfL * 0.06;
    arrowY = rRad * 1.04;
    nozzleTipX = -halfL * 0.99;
  } else if (design === 'orbiter') {
    // --- SPACESHIP 1: ASTRO ORBITER (Winged Space Shuttle) ---
    const orbPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, -halfL * 0.82),
      new THREE.Vector2(rRad * 0.62, -halfL * 0.78),
      new THREE.Vector2(rRad * 0.88, -halfL * 0.30),
      new THREE.Vector2(rRad * 0.90, halfL * 0.28),
      new THREE.Vector2(rRad * 0.68, halfL * 0.72),
      new THREE.Vector2(rRad * 0.36, halfL * 0.94),
      new THREE.Vector2(0.001, halfL * 1.04),
    ];
    const orbGeo = new THREE.LatheGeometry(orbPts, 24);
    orbGeo.rotateZ(-Math.PI / 2);
    const orbHull = new THREE.Mesh(orbGeo, bodyMat);
    orbHull.scale.set(1, 0.84, 1.08);
    orbHull.castShadow = true;
    orbHull.receiveShadow = true;
    rocketBodyGroup.add(orbHull);

    // Thermal-shield nose cap & dark underbelly tile strip
    const orbNosePts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, halfL * 0.70),
      new THREE.Vector2(rRad * 0.68, halfL * 0.72),
      new THREE.Vector2(rRad * 0.36, halfL * 0.94),
      new THREE.Vector2(0.001, halfL * 1.05),
    ];
    const orbNoseGeo = new THREE.LatheGeometry(orbNosePts, 20);
    orbNoseGeo.rotateZ(-Math.PI / 2);
    const orbNose = new THREE.Mesh(orbNoseGeo, accentMat);
    orbNose.scale.set(1, 0.84, 1.08);
    rocketBodyGroup.add(orbNose);

    // Wraparound Curved Shuttle Cockpit Windshield
    const orbVisorGeo = new THREE.CylinderGeometry(
      rRad * 0.80,
      rRad * 0.89,
      rLen * 0.16,
      18,
      1,
      false,
      -Math.PI * 0.40,
      Math.PI * 0.80
    );
    orbVisorGeo.rotateZ(-Math.PI / 2);
    const orbVisor = new THREE.Mesh(orbVisorGeo, glassMat);
    orbVisor.position.set(halfL * 0.44, rRad * 0.16, 0);
    orbVisor.scale.set(1, 0.86, 1.06);
    rocketBodyGroup.add(orbVisor);

    // Dorsal Cargo-Bay Spine Pod + Vertical Tail Stabilizer
    const bayMesh = new THREE.Mesh(
      new THREE.BoxGeometry(rLen * 0.44, rRad * 0.34, rRad * 0.76),
      trimMat
    );
    bayMesh.position.set(-halfL * 0.14, rRad * 0.66, 0);
    bayMesh.castShadow = true;
    rocketBodyGroup.add(bayMesh);

    const vTailShape = new THREE.Shape();
    vTailShape.moveTo(0, 0);
    vTailShape.lineTo(-rLen * 0.18, rRad * 0.94);
    vTailShape.lineTo(-rLen * 0.34, rRad * 0.88);
    vTailShape.lineTo(-rLen * 0.28, 0);
    vTailShape.closePath();
    const vTailGeo = new THREE.ExtrudeGeometry(vTailShape, {
      depth: 0.044,
      bevelEnabled: true,
      bevelSize: 0.016,
      bevelThickness: 0.016,
    });
    vTailGeo.translate(0, 0, -0.022);
    const vTail = new THREE.Mesh(vTailGeo, accentMat);
    vTail.position.set(-halfL * 0.48, rRad * 0.60, 0);
    vTail.castShadow = true;
    rocketBodyGroup.add(vTail);

    // Broad Swept Double-Delta Wings (±Z) with contrast leading edges
    const orbWingShape = new THREE.Shape();
    orbWingShape.moveTo(halfL * 0.36, 0);
    orbWingShape.bezierCurveTo(halfL * 0.12, rRad * 0.32, -halfL * 0.26, rRad * 1.18, -halfL * 0.76, rRad * 1.14);
    orbWingShape.lineTo(-halfL * 0.80, 0);
    orbWingShape.closePath();
    const orbWingGeo = new THREE.ExtrudeGeometry(orbWingShape, {
      depth: 0.055,
      bevelEnabled: true,
      bevelSize: 0.02,
      bevelThickness: 0.02,
    });
    orbWingGeo.translate(0, 0, -0.0275);
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(orbWingGeo, bodyMat);
      wing.rotation.x = (side * Math.PI) / 2;
      wing.position.set(0, -rRad * 0.18, side * rRad * 0.44);
      wing.castShadow = true;
      rocketBodyGroup.add(wing);

      const oms = new THREE.Mesh(
        new THREE.CylinderGeometry(rRad * 0.18, rRad * 0.22, rLen * 0.22, 10),
        accentMat
      );
      oms.rotation.z = -Math.PI / 2;
      oms.position.set(-halfL * 0.68, rRad * 0.34, side * rRad * 0.54);
      rocketBodyGroup.add(oms);
    }

    // Clustered Triple Shuttle Main Engine Nozzles
    const sBellGeo = new THREE.CylinderGeometry(rRad * 0.20, rRad * 0.30, rLen * 0.15, 12);
    sBellGeo.rotateZ(-Math.PI / 2);
    const bellOffsets: Array<[number, number]> = [
      [rRad * 0.24, 0],
      [-rRad * 0.16, -rRad * 0.26],
      [-rRad * 0.16, rRad * 0.26],
    ];
    for (const [by, bz] of bellOffsets) {
      const bell = new THREE.Mesh(sBellGeo, nozzleMat);
      bell.position.set(-halfL * 0.89, by, bz);
      bell.castShadow = true;
      rocketBodyGroup.add(bell);
    }

    arrowX = -halfL * 0.12;
    arrowY = rRad * 0.88;
    nozzleTipX = -halfL * 0.98;
  } else if (design === 'starwing') {
    // --- SPACESHIP 2: STARWING JET (Swept Space Fighter) ---
    const swPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, -halfL * 0.84),
      new THREE.Vector2(rRad * 0.56, -halfL * 0.78),
      new THREE.Vector2(rRad * 0.86, -halfL * 0.24),
      new THREE.Vector2(rRad * 0.84, halfL * 0.28),
      new THREE.Vector2(rRad * 0.52, halfL * 0.74),
      new THREE.Vector2(0.001, halfL * 1.05),
    ];
    const swGeo = new THREE.LatheGeometry(swPts, 22);
    swGeo.rotateZ(-Math.PI / 2);
    const swHull = new THREE.Mesh(swGeo, bodyMat);
    swHull.scale.set(1, 0.78, 1.06);
    swHull.castShadow = true;
    swHull.receiveShadow = true;
    rocketBodyGroup.add(swHull);

    // Pointed Accent Nose Cone
    const swNose = new THREE.Mesh(
      new THREE.ConeGeometry(rRad * 0.46, rLen * 0.22, 16),
      accentMat
    );
    swNose.rotation.z = -Math.PI / 2;
    swNose.position.set(halfL * 0.86, 0, 0);
    rocketBodyGroup.add(swNose);

    // Raised Teardrop Glossy Bubble Canopy Cockpit
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(rRad * 0.56, 18, 14), glassMat);
    canopy.position.set(halfL * 0.18, rRad * 0.46, 0);
    canopy.scale.set(1.65, 0.72, 0.74);
    canopy.castShadow = true;
    rocketBodyGroup.add(canopy);

    const canopyShine = new THREE.Mesh(new THREE.SphereGeometry(rRad * 0.18, 8, 6), shineMat);
    canopyShine.position.set(halfL * 0.34, rRad * 0.76, rRad * 0.16);
    canopyShine.scale.set(1.8, 0.42, 0.7);
    rocketBodyGroup.add(canopyShine);

    // Swept Starfighter Gull Wings + Twin Turbo-Jet Wing Nacelles + Angled V-Tails
    const fighterWingShape = new THREE.Shape();
    fighterWingShape.moveTo(halfL * 0.26, 0);
    fighterWingShape.lineTo(-halfL * 0.18, rRad * 1.18);
    fighterWingShape.lineTo(-halfL * 0.58, rRad * 1.12);
    fighterWingShape.lineTo(-halfL * 0.66, 0);
    fighterWingShape.closePath();
    const fwGeo = new THREE.ExtrudeGeometry(fighterWingShape, {
      depth: 0.048,
      bevelEnabled: true,
      bevelSize: 0.018,
      bevelThickness: 0.018,
    });
    fwGeo.translate(0, 0, -0.024);

    const vTailShape = new THREE.Shape();
    vTailShape.moveTo(0, 0);
    vTailShape.lineTo(-rLen * 0.20, rRad * 0.74);
    vTailShape.lineTo(-rLen * 0.32, rRad * 0.66);
    vTailShape.lineTo(-rLen * 0.22, 0);
    vTailShape.closePath();
    const vtGeo = new THREE.ExtrudeGeometry(vTailShape, {
      depth: 0.036,
      bevelEnabled: true,
      bevelSize: 0.014,
      bevelThickness: 0.014,
    });
    vtGeo.translate(0, 0, -0.018);

    for (const side of [-1, 1]) {
      const fWing = new THREE.Mesh(fwGeo, finMat);
      fWing.rotation.x = (side * Math.PI) / 2;
      fWing.position.set(0, -rRad * 0.06, side * rRad * 0.42);
      fWing.castShadow = true;
      rocketBodyGroup.add(fWing);

      // Wing-root Twin Turbine Nacelle Pods
      const podZ = side * rRad * 0.88;
      const nacBody = new THREE.Mesh(
        new THREE.CylinderGeometry(rRad * 0.28, rRad * 0.25, rLen * 0.44, 14),
        bodyMat
      );
      nacBody.rotation.z = -Math.PI / 2;
      nacBody.position.set(-halfL * 0.24, -rRad * 0.10, podZ);
      nacBody.castShadow = true;
      const intakeRing = new THREE.Mesh(
        new THREE.TorusGeometry(rRad * 0.26, 0.032, 8, 16),
        nozzleMat
      );
      intakeRing.rotation.y = Math.PI / 2;
      intakeRing.position.set(halfL * 0.20, -rRad * 0.10, podZ);
      const exhaustBell = new THREE.Mesh(
        new THREE.CylinderGeometry(rRad * 0.20, rRad * 0.26, rLen * 0.10, 12),
        nozzleMat
      );
      exhaustBell.rotation.z = -Math.PI / 2;
      exhaustBell.position.set(-halfL * 0.72, -rRad * 0.10, podZ);
      rocketBodyGroup.add(nacBody, intakeRing, exhaustBell);

      // Angled V-tail fin
      const vt = new THREE.Mesh(vtGeo, accentMat);
      vt.position.set(-halfL * 0.50, rRad * 0.36, side * rRad * 0.36);
      vt.rotation.x = side * 0.44;
      vt.castShadow = true;
      rocketBodyGroup.add(vt);
    }

    const coreNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.34, rRad * 0.46, rLen * 0.14, 14),
      nozzleMat
    );
    coreNozzle.rotation.z = -Math.PI / 2;
    coreNozzle.position.set(-halfL * 0.90, 0, 0);
    rocketBodyGroup.add(coreNozzle);

    arrowX = -halfL * 0.24;
    arrowY = rRad * 0.92;
    nozzleTipX = -halfL * 0.98;
  } else if (design === 'voyager') {
    // --- SPACESHIP 3: WARP CRUISER (Saucer-Bridge Starship) ---
    // Wide beveled forward Saucer Primary Hull
    const saucerMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 1.12, rRad * 1.12, rRad * 0.34, 26),
      bodyMat
    );
    saucerMesh.position.set(halfL * 0.38, rRad * 0.10, 0);
    saucerMesh.scale.set(1.06, 1, 1.06);
    saucerMesh.castShadow = true;
    saucerMesh.receiveShadow = true;
    rocketBodyGroup.add(saucerMesh);

    const saucerRim = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 1.14, 0.044, 10, 26),
      accentMat
    );
    saucerRim.rotation.x = Math.PI / 2;
    saucerRim.position.set(halfL * 0.38, rRad * 0.10, 0);
    rocketBodyGroup.add(saucerRim);

    const bridgeDome = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.40, rRad * 0.58, rRad * 0.26, 18),
      glassMat
    );
    bridgeDome.position.set(halfL * 0.38, rRad * 0.36, 0);
    rocketBodyGroup.add(bridgeDome);

    // Secondary Cylindrical Engineering Hull + Swept Dorsal Neck
    const engHull = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.38, rRad * 0.46, rLen * 0.54, 16),
      bodyMat
    );
    engHull.rotation.z = -Math.PI / 2;
    engHull.position.set(-halfL * 0.36, -rRad * 0.16, 0);
    engHull.castShadow = true;
    rocketBodyGroup.add(engHull);

    const deflectorDish = new THREE.Mesh(
      new THREE.SphereGeometry(rRad * 0.38, 14, 10),
      accentMat
    );
    deflectorDish.position.set(halfL * 0.18, -rRad * 0.16, 0);
    rocketBodyGroup.add(deflectorDish);

    const neckStrut = new THREE.Mesh(
      new THREE.BoxGeometry(rLen * 0.24, rRad * 0.42, rRad * 0.30),
      accentMat
    );
    neckStrut.position.set(-halfL * 0.02, rRad * 0.02, 0);
    neckStrut.rotation.z = 0.28;
    rocketBodyGroup.add(neckStrut);

    // Twin Parallel Warp Nacelles mounted on Swept Aft Pylons (±Z)
    for (const side of [-1, 1]) {
      const pylon = new THREE.Mesh(
        new THREE.BoxGeometry(rLen * 0.16, rRad * 0.72, 0.07),
        accentMat
      );
      pylon.position.set(-halfL * 0.44, rRad * 0.18, side * rRad * 0.62);
      pylon.rotation.x = side * 0.72;
      pylon.castShadow = true;
      rocketBodyGroup.add(pylon);

      const nacZ = side * rRad * 0.94;
      const nacY = rRad * 0.46;
      const nacelle = new THREE.Mesh(
        new THREE.CylinderGeometry(rRad * 0.22, rRad * 0.22, rLen * 0.56, 14),
        bodyMat
      );
      nacelle.rotation.z = -Math.PI / 2;
      nacelle.position.set(-halfL * 0.40, nacY, nacZ);
      nacelle.castShadow = true;
      const bussard = new THREE.Mesh(
        new THREE.SphereGeometry(rRad * 0.23, 12, 10),
        accentMat
      );
      bussard.position.set(-halfL * 0.40 + rLen * 0.28, nacY, nacZ);
      const warpGlow = new THREE.Mesh(
        new THREE.BoxGeometry(rLen * 0.40, rRad * 0.10, rRad * 0.46),
        glassMat
      );
      warpGlow.position.set(-halfL * 0.40, nacY, nacZ);
      const nacEnd = new THREE.Mesh(
        new THREE.SphereGeometry(rRad * 0.21, 10, 8),
        trimMat
      );
      nacEnd.position.set(-halfL * 0.40 - rLen * 0.28, nacY, nacZ);
      rocketBodyGroup.add(nacelle, bussard, warpGlow, nacEnd);
    }

    const vNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.34, rRad * 0.44, rLen * 0.12, 14),
      nozzleMat
    );
    vNozzle.rotation.z = -Math.PI / 2;
    vNozzle.position.set(-halfL * 0.90, -rRad * 0.16, 0);
    rocketBodyGroup.add(vNozzle);

    arrowX = halfL * 0.38;
    arrowY = rRad * 0.56;
    nozzleTipX = -halfL * 0.97;
  } else if (design === 'moonlander') {
    // --- SPACESHIP 4: LUNAR HOPPER (Gold-Foil Lunar Excursion Shuttle) ---
    // Upper Octagonal Ascent Module (+X)
    const ascentHull = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.72, rRad * 0.92, rLen * 0.44, 8),
      bodyMat
    );
    ascentHull.rotation.z = -Math.PI / 2;
    ascentHull.position.set(halfL * 0.36, 0, 0);
    ascentHull.castShadow = true;
    ascentHull.receiveShadow = true;
    rocketBodyGroup.add(ascentHull);

    // Top Docking Collar Hatch (+X nose)
    const hatchCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.48, rRad * 0.64, rLen * 0.14, 12),
      nozzleMat
    );
    hatchCollar.rotation.z = -Math.PI / 2;
    hatchCollar.position.set(halfL * 0.86, 0, 0);
    const hatchCap = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 0.44, 0.036, 8, 16),
      goldMat
    );
    hatchCap.rotation.y = Math.PI / 2;
    hatchCap.position.set(halfL * 0.94, 0, 0);
    rocketBodyGroup.add(hatchCollar, hatchCap);

    // Panoramic Cockpit Windows on Upper Flanks & Front
    for (const side of [-1, 1]) {
      const winHolder = new THREE.Group();
      winHolder.position.set(halfL * 0.40, rRad * 0.38, side * rRad * 0.68);
      winHolder.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0.50, side * 0.866).normalize()
      );
      const wFrame = new THREE.Mesh(
        new THREE.BoxGeometry(rLen * 0.24, 0.055, rRad * 0.52),
        goldMat
      );
      const wPane = new THREE.Mesh(
        new THREE.BoxGeometry(rLen * 0.20, 0.075, rRad * 0.42),
        glassMat
      );
      winHolder.add(wFrame, wPane);
      rocketBodyGroup.add(winHolder);
    }

    // Faceted Shiny Gold Thermal-Foil Lower Descent Stage (-X)
    const descentFoil = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.96, rRad * 0.84, rLen * 0.38, 8),
      goldMat
    );
    descentFoil.rotation.z = -Math.PI / 2;
    descentFoil.position.set(-halfL * 0.42, 0, 0);
    descentFoil.castShadow = true;
    descentFoil.receiveShadow = true;
    rocketBodyGroup.add(descentFoil);

    // Side RCS Quad Attitude Thruster Pods
    for (const side of [-1, 1]) {
      const rcs = new THREE.Mesh(
        new THREE.BoxGeometry(rLen * 0.14, rRad * 0.26, rRad * 0.24),
        nozzleMat
      );
      rcs.position.set(halfL * 0.32, 0, side * rRad * 0.98);
      rocketBodyGroup.add(rcs);
    }

    // Quad Splayed Lunar Landing Legs & Round Footpads
    const strutGeo = new THREE.CylinderGeometry(0.032, 0.038, rLen * 0.34, 8);
    strutGeo.rotateZ(-Math.PI / 2);
    const padGeo = new THREE.CylinderGeometry(rRad * 0.22, rRad * 0.25, 0.045, 12);
    padGeo.rotateZ(-Math.PI / 2);

    for (const ang of [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75]) {
      const lh = new THREE.Group();
      lh.rotation.x = ang;
      const strut = new THREE.Mesh(strutGeo, nozzleMat);
      strut.position.set(-halfL * 0.68, rRad * 0.94, 0);
      strut.rotation.z = 0.42;
      strut.castShadow = true;
      const foot = new THREE.Mesh(padGeo, goldMat);
      foot.position.set(-halfL * 0.92, rRad * 1.12, 0);
      lh.add(strut, foot);
      rocketBodyGroup.add(lh);
    }

    const lNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.38, rRad * 0.56, rLen * 0.16, 14),
      nozzleMat
    );
    lNozzle.rotation.z = -Math.PI / 2;
    lNozzle.position.set(-halfL * 0.88, 0, 0);
    rocketBodyGroup.add(lNozzle);

    arrowX = halfL * 0.36;
    arrowY = rRad * 0.96;
    nozzleTipX = -halfL * 0.97;
  } else if (design === 'mothership') {
    // --- SPACESHIP 5: HYPER CARRIER (Twin-Hull Catamaran + Warp Ring) ---
    // Central Command Bridge Pod
    const bridgeCore = new THREE.Mesh(
      new THREE.BoxGeometry(rLen * 0.50, rRad * 0.72, rRad * 0.82),
      bodyMat
    );
    bridgeCore.position.set(-halfL * 0.04, 0, 0);
    bridgeCore.castShadow = true;
    rocketBodyGroup.add(bridgeCore);

    const bridgeVisor = new THREE.Mesh(
      new THREE.BoxGeometry(rLen * 0.24, rRad * 0.42, rRad * 0.66),
      glassMat
    );
    bridgeVisor.position.set(halfL * 0.22, rRad * 0.24, 0);
    bridgeVisor.rotation.z = -0.35;
    rocketBodyGroup.add(bridgeVisor);

    // Twin Forward-Jutting Parallel Catamaran Hulls on ±Z + Outer Winglets
    for (const side of [-1, 1]) {
      const boomZ = side * rRad * 0.78;
      const boom = new THREE.Mesh(
        new THREE.BoxGeometry(rLen * 0.82, rRad * 0.64, rRad * 0.56),
        bodyMat
      );
      boom.position.set(halfL * 0.08, -rRad * 0.04, boomZ);
      boom.castShadow = true;
      boom.receiveShadow = true;
      rocketBodyGroup.add(boom);

      const prow = new THREE.Mesh(
        new THREE.ConeGeometry(rRad * 0.34, rLen * 0.22, 4),
        accentMat
      );
      prow.rotation.z = -Math.PI / 2;
      prow.rotation.x = Math.PI / 4;
      prow.position.set(halfL * 0.88, -rRad * 0.04, boomZ);
      rocketBodyGroup.add(prow);

      // Swept Outer Star-Winglet on each hull
      const wlet = new THREE.Mesh(
        new THREE.BoxGeometry(rLen * 0.34, 0.07, rRad * 0.44),
        finMat
      );
      wlet.position.set(-halfL * 0.22, -rRad * 0.08, side * rRad * 1.12);
      wlet.rotation.y = side * -0.45;
      wlet.castShadow = true;
      rocketBodyGroup.add(wlet);

      // Aft Boom Thruster Pod
      const subBell = new THREE.Mesh(
        new THREE.CylinderGeometry(rRad * 0.18, rRad * 0.24, rLen * 0.12, 12),
        nozzleMat
      );
      subBell.rotation.z = -Math.PI / 2;
      subBell.position.set(-halfL * 0.72, -rRad * 0.04, boomZ);
      rocketBodyGroup.add(subBell);
    }

    // Glowing Vertical Hyperdrive Ring at the Stern!
    const warpOuterRing = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 0.74, 0.056, 12, 26),
      accentMat
    );
    warpOuterRing.rotation.y = Math.PI / 2;
    warpOuterRing.position.set(-halfL * 0.68, rRad * 0.26, 0);
    warpOuterRing.castShadow = true;

    const warpInnerRing = new THREE.Mesh(
      new THREE.TorusGeometry(rRad * 0.62, 0.044, 10, 26),
      glowOrbMat
    );
    warpInnerRing.rotation.y = Math.PI / 2;
    warpInnerRing.position.set(-halfL * 0.68, rRad * 0.26, 0);
    rocketBodyGroup.add(warpOuterRing, warpInnerRing);

    const mNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(rRad * 0.34, rRad * 0.46, rLen * 0.14, 14),
      nozzleMat
    );
    mNozzle.rotation.z = -Math.PI / 2;
    mNozzle.position.set(-halfL * 0.86, 0, 0);
    rocketBodyGroup.add(mNozzle);

    arrowX = -halfL * 0.04;
    arrowY = rRad * 0.46;
    nozzleTipX = -halfL * 0.94;
  } else {
    // --- DESIGN 1 (DEFAULT): CANDY TORPEDO (Reference Style) ---
    const lathePts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, -halfL * 0.82),
      new THREE.Vector2(rRad * 0.54, -halfL * 0.78),
      new THREE.Vector2(rRad * 0.74, -halfL * 0.56),
      new THREE.Vector2(rRad * 0.96, -halfL * 0.26),
      new THREE.Vector2(rRad * 1.04, halfL * 0.04),
      new THREE.Vector2(rRad * 0.98, halfL * 0.36),
      new THREE.Vector2(rRad * 0.88, halfL * 0.46),
      new THREE.Vector2(0.001, halfL * 0.54),
    ];
    const hullGeo = new THREE.LatheGeometry(lathePts, 24);
    hullGeo.rotateZ(-Math.PI / 2);
    const hullMesh = new THREE.Mesh(hullGeo, bodyMat);
    hullMesh.castShadow = true;
    hullMesh.receiveShadow = true;
    rocketBodyGroup.add(hullMesh);

    const noseTipPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, halfL * 0.40),
      new THREE.Vector2(rRad * 0.92, halfL * 0.42),
      new THREE.Vector2(rRad * 0.90, halfL * 0.52),
      new THREE.Vector2(rRad * 0.76, halfL * 0.72),
      new THREE.Vector2(rRad * 0.44, halfL * 0.92),
      new THREE.Vector2(0.001, halfL * 1.05),
    ];
    const noseGeo = new THREE.LatheGeometry(noseTipPts, 24);
    noseGeo.rotateZ(-Math.PI / 2);
    const noseMesh = new THREE.Mesh(noseGeo, accentMat);
    noseMesh.castShadow = true;
    rocketBodyGroup.add(noseMesh);

    const seamGeo = new THREE.TorusGeometry(rRad * 0.905, 0.022, 8, 24);
    seamGeo.rotateY(Math.PI / 2);
    const seamMesh = new THREE.Mesh(seamGeo, trimMat);
    seamMesh.position.set(halfL * 0.42, 0, 0);
    rocketBodyGroup.add(seamMesh);

    const collarGeo = new THREE.TorusGeometry(rRad * 0.63, 0.064, 12, 22);
    collarGeo.rotateY(Math.PI / 2);
    const collarMesh = new THREE.Mesh(collarGeo, accentMat);
    collarMesh.position.set(-halfL * 0.74, 0, 0);
    collarMesh.castShadow = true;
    rocketBodyGroup.add(collarMesh);

    const nozzleGeo = new THREE.CylinderGeometry(rRad * 0.44, rRad * 0.56, rLen * 0.13, 18);
    nozzleGeo.rotateZ(-Math.PI / 2);
    const nozzleMesh = new THREE.Mesh(nozzleGeo, nozzleMat);
    nozzleMesh.position.set(-halfL * 0.90, 0, 0);
    nozzleMesh.castShadow = true;
    rocketBodyGroup.add(nozzleMesh);

    const coreDisc = new THREE.Mesh(new THREE.CircleGeometry(rRad * 0.46, 16), nozzleCoreMat);
    coreDisc.rotation.y = -Math.PI / 2;
    coreDisc.position.set(-halfL * 0.968, 0, 0);
    rocketBodyGroup.add(coreDisc);

    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.bezierCurveTo(
      -rLen * 0.05,
      rRad * 0.48,
      -rLen * 0.22,
      rRad * 0.72,
      -rLen * 0.40,
      rRad * 0.52
    );
    finShape.bezierCurveTo(
      -rLen * 0.28,
      rRad * 0.40,
      -rLen * 0.23,
      rRad * 0.18,
      -rLen * 0.25,
      -0.02
    );
    finShape.closePath();

    const finGeo = new THREE.ExtrudeGeometry(finShape, {
      depth: 0.044,
      bevelEnabled: true,
      bevelSize: 0.024,
      bevelThickness: 0.024,
      bevelSegments: 3,
    });
    finGeo.translate(0, 0, -0.022);

    for (const ang of [0, (Math.PI * 2) / 3, (-Math.PI * 2) / 3]) {
      const finHolder = new THREE.Group();
      finHolder.position.set(-halfL * 0.48, 0, 0);
      finHolder.rotation.x = ang;
      const finMesh = new THREE.Mesh(finGeo, finMat);
      finMesh.position.y = rRad * 0.58;
      finMesh.castShadow = true;
      finHolder.add(finMesh);
      rocketBodyGroup.add(finHolder);
    }

    const portScale = v.size === 'car' ? 1.0 : v.size === 'van' ? 1.1 : 1.22;
    const portOuterR = 0.145 * portScale;
    const portRimGeo = new THREE.TorusGeometry(portOuterR, 0.032 * portScale, 10, 22);
    const rivetGeo = new THREE.SphereGeometry(0.017 * portScale, 8, 6);
    const portGlassGeo = new THREE.SphereGeometry(portOuterR * 0.84, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
    const portShineGeo = new THREE.SphereGeometry(portOuterR * 0.34, 8, 6);

    for (const side of [-1, 1]) {
      const pHolder = new THREE.Group();
      pHolder.position.set(halfL * 0.06, rRad * 0.42, side * rRad * 0.85);
      pHolder.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0.46, side * 0.888).normalize()
      );

      const pRim = new THREE.Mesh(portRimGeo, finMat);
      pRim.rotation.x = Math.PI / 2;
      pHolder.add(pRim);

      const pGlass = new THREE.Mesh(portGlassGeo, glassMat);
      pGlass.scale.y = 0.48;
      pHolder.add(pGlass);

      const pShine = new THREE.Mesh(portShineGeo, shineMat);
      pShine.position.set(portOuterR * 0.25, portOuterR * 0.36, side * portOuterR * 0.18);
      pShine.scale.set(1.25, 0.5, 0.9);
      pHolder.add(pShine);

      for (let rIdx = 0; rIdx < 6; rIdx++) {
        const ra = (rIdx / 6) * Math.PI * 2;
        const rivet = new THREE.Mesh(rivetGeo, trimMat);
        rivet.position.set(
          Math.cos(ra) * portOuterR,
          0.028 * portScale,
          Math.sin(ra) * portOuterR
        );
        pHolder.add(rivet);
      }

      rocketBodyGroup.add(pHolder);
    }
  }

  // 3. Crisp Directional Arrow on Dorsal Ridge (points +X toward launch exit)
  const arrowShape = new THREE.Shape();
  const al = Math.min(0.26, rLen * 0.25);
  const aw = 0.05;
  const hw = 0.125;
  arrowShape.moveTo(-al, -aw);
  arrowShape.lineTo(al * 0.25, -aw);
  arrowShape.lineTo(al * 0.25, -hw);
  arrowShape.lineTo(al, 0);
  arrowShape.lineTo(al * 0.25, hw);
  arrowShape.lineTo(al * 0.25, aw);
  arrowShape.lineTo(-al, aw);
  arrowShape.closePath();

  const arrowGeo = new THREE.ExtrudeGeometry(arrowShape, {
    depth: 0.024,
    bevelEnabled: false,
  });
  const arrowMesh = new THREE.Mesh(
    arrowGeo,
    new THREE.MeshBasicMaterial({
      color: v.color === 'white' ? '#1E293B' : pal.arrow,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );
  arrowMesh.rotation.x = Math.PI / 2;
  arrowMesh.position.set(arrowX, arrowY, 0);
  rocketBodyGroup.add(arrowMesh);

  // 4. Seated Passenger Heads peeking along the Rocket Cabin Roof once boarded!
  const seatHeads: THREE.Mesh[] = [];
  const cols = v.size === 'car' ? 2 : v.size === 'van' ? 3 : 4;
  const seatMat = new THREE.MeshStandardMaterial({ color: pal.passengerShirt, roughness: 0.35 });
  const seatGeo = new THREE.SphereGeometry(0.068, 8, 6);
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < 2; r++) {
      const sx = -halfL * 0.28 + ((c + 0.5) / cols) * (halfL * 0.66);
      const sz = (r === 0 ? -1 : 1) * (rRad * 0.32);
      const head = new THREE.Mesh(seatGeo, seatMat);
      head.position.set(sx, rRad * 0.98, sz);
      head.visible = false;
      rocketBodyGroup.add(head);
      seatHeads.push(head);
    }
  }

  // 5. Animated 8-Frame Stylized Cyan Plasma Thruster Flame Plume attached to Engine Nozzle (-X)
  const flameTex = createFlameSpriteSheetTexture();
  const flameGroup = new THREE.Group();
  const flameLen = rLen * 1.15;
  const flameW = d * 1.2;
  flameGroup.position.set(nozzleTipX - flameLen * 0.44, 0, 0);
  flameGroup.visible = false;

  const flameMat = new THREE.MeshBasicMaterial({
    map: flameTex,
    transparent: true,
    alphaTest: 0.02,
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

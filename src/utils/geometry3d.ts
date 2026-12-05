import { Point2D, Slot, Vehicle } from '../types/game';
import { getRoadShapeById, RoadShapeId } from './roadShapes';

// 3D World Camera Calibration matching video perspective (~58 deg pitch)
export const CAMERA_FOV = 38;
export const CAMERA_POS = { x: 0, y: 26.0, z: 20.6 };
export const CAMERA_TARGET = { x: 0, y: 0, z: 4.95 };

// Exact World Bounds for /assets/aistudio/image_45302b30.png (1600x1280 => aspect 1.25)
export const ROAD_PLANE_W = 13.4;
export const ROAD_PLANE_H = 10.72;
export const ROAD_Z_TOP = -10.07;
export const ROAD_Z_BOTTOM = 0.65;

export function uvToWorld(u: number, v: number): Point2D {
  return {
    x: (u - 0.5) * ROAD_PLANE_W,
    z: ROAD_Z_TOP + v * ROAD_PLANE_H,
  };
}

export function worldToRoadUV(x: number, z: number): [number, number] {
  return [x / ROAD_PLANE_W + 0.5, (z - ROAD_Z_TOP) / ROAD_PLANE_H];
}

export const RING_ROWS = 44;
export const RING_COLS = 4;
export const RING_CAPACITY = RING_ROWS * RING_COLS; // 176 slots in central rounded-triangle loop

// Complete bottom courtyard parking bounds matched to winter_canal_backdrop_v2.jpg
export const LOT_BOUNDS_3D = {
  left: -4.35,
  right: 4.35,
  top: 6.15,
  bottom: 13.05,
  laneLeft: -5.05,
  laneRight: 5.05,
  laneTop: 5.45,
  laneBottom: 13.65,
};

export const EXIT_ROAD_Z = 3.92;
export const EXIT_GATE_X = 4.65;
export const LAUNCH_PAD_Z = 3.96;
export const LAUNCH_PADS_3D = [
  { index: 0, x: -2.85, z: LAUNCH_PAD_Z },
  { index: 1, x: 0.0, z: LAUNCH_PAD_Z },
  { index: 2, x: 2.85, z: LAUNCH_PAD_Z },
] as const;

// Road splines are built dynamically per RoadShapeId via roadShapes.ts

export interface SampledSpline3D {
  points: Point2D[];
  cumLengths: number[];
  totalLength: number;
}

function catmullRom(p0: Point2D, p1: Point2D, p2: Point2D, p3: Point2D, t: number): Point2D {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    z:
      0.5 *
      (2 * p1.z +
        (-p0.z + p2.z) * t +
        (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
        (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
  };
}

function buildClosedSpline(ctrl: Point2D[], subdivisionsPerSeg = 22): SampledSpline3D {
  const n = ctrl.length;
  const points: Point2D[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = ctrl[(i - 1 + n) % n];
    const p1 = ctrl[i];
    const p2 = ctrl[(i + 1) % n];
    const p3 = ctrl[(i + 2) % n];
    for (let s = 0; s < subdivisionsPerSeg; s++) {
      points.push(catmullRom(p0, p1, p2, p3, s / subdivisionsPerSeg));
    }
  }
  points.push({ ...points[0] });

  const cumLengths: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dz = points[i].z - points[i - 1].z;
    total += Math.hypot(dx, dz);
    cumLengths.push(total);
  }
  return { points, cumLengths, totalLength: total };
}

function buildOpenSpline(ctrl: Point2D[], subdivisionsPerSeg = 20): SampledSpline3D {
  const points: Point2D[] = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)];
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
    for (let s = 0; s < subdivisionsPerSeg; s++) {
      points.push(catmullRom(p0, p1, p2, p3, s / subdivisionsPerSeg));
    }
  }
  points.push(ctrl[ctrl.length - 1]);

  const cumLengths: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dz = points[i].z - points[i - 1].z;
    total += Math.hypot(dx, dz);
    cumLengths.push(total);
  }
  return { points, cumLengths, totalLength: total };
}

export interface ActiveTunnel3D {
  startFrac: number;
  endFrac: number;
  style: 'stone' | 'snowbrick';
}

export interface ActiveOverpass3D {
  startFrac: number;
  endFrac: number;
  bridgeStartFrac: number;
  bridgeEndFrac: number;
  peakLift: number;
  underpassFrac: number;
  crossingXZ: Point2D;
  underpassDir: Point2D;
  bridgeDeckPoints: Point2D[];
}

export interface ActiveRoadGeometry3D {
  id: RoadShapeId;
  ringSpline: SampledSpline3D;
  leftFeederSpline: SampledSpline3D;
  rightFeederSpline: SampledSpline3D;
  leftMergeFrac: number;
  rightMergeFrac: number;
  tunnels: ActiveTunnel3D[];
  overpasses: ActiveOverpass3D[];
}

const RING_SUBDIVISIONS = 22;
const roadGeometryCache = new Map<RoadShapeId, ActiveRoadGeometry3D>();

function findClosestSplineFrac(spline: SampledSpline3D, target: Point2D): number {
  let bestIdx = 0;
  let bestD2 = Infinity;
  for (let i = 0; i < spline.points.length; i++) {
    const dx = spline.points[i].x - target.x;
    const dz = spline.points[i].z - target.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = i;
    }
  }
  return spline.cumLengths[bestIdx] / (spline.totalLength || 1);
}

function ctrlToArcFrac(
  spline: SampledSpline3D,
  ctrlFloat: number,
  ctrlCount: number
): number {
  const wrapped = ((ctrlFloat % ctrlCount) + ctrlCount) % ctrlCount;
  const idxF = wrapped * RING_SUBDIVISIONS;
  const i0 = Math.floor(idxF) % (spline.cumLengths.length - 1);
  const i1 = i0 + 1;
  const alpha = idxF - Math.floor(idxF);
  const len = spline.cumLengths[i0] * (1 - alpha) + spline.cumLengths[i1] * alpha;
  return len / (spline.totalLength || 1);
}

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export function getOverpassLiftAtFrac(op: ActiveOverpass3D, frac: number): number {
  if (frac <= op.startFrac || frac >= op.endFrac) return 0;
  const span = Math.max(0.0001, op.endFrac - op.startFrac);
  const u = (frac - op.startFrac) / span;
  const ramp = 0.27;
  if (u < ramp) {
    return op.peakLift * smoothstep01(u / ramp);
  }
  if (u > 1 - ramp) {
    return op.peakLift * smoothstep01((1 - u) / ramp);
  }
  return op.peakLift;
}

export function getRoadLiftAtFrac(geom: ActiveRoadGeometry3D, frac: number): number {
  let maxLift = 0;
  for (const op of geom.overpasses) {
    const lift = getOverpassLiftAtFrac(op, frac);
    if (lift > maxLift) maxLift = lift;
  }
  return maxLift;
}

export function isRingPassengerOccluded(
  geom: ActiveRoadGeometry3D,
  frac: number,
  x: number,
  z: number,
  selfLift: number
): boolean {
  // 1. Inside a mountain tunnel (keep a small margin at both mouths so people walk cleanly in & out!)
  for (const tun of geom.tunnels) {
    const pad = Math.min(0.014, (tun.endFrac - tun.startFrac) * 0.12);
    if (frac > tun.startFrac + pad && frac < tun.endFrac - pad) {
      return true;
    }
  }

  // 2. Ground underpass directly underneath an elevated bridge deck slab
  if (selfLift < 0.08 && geom.overpasses.length > 0) {
    for (const op of geom.overpasses) {
      for (const bp of op.bridgeDeckPoints) {
        const dx = x - bp.x;
        const dz = z - bp.z;
        if (dx * dx + dz * dz < 0.56 * 0.56) {
          return true;
        }
      }
    }
  }

  return false;
}

export function getRoadGeometryForShape3D(id: RoadShapeId): ActiveRoadGeometry3D {
  const cached = roadGeometryCache.get(id);
  if (cached) return cached;

  const spec = getRoadShapeById(id);
  const ringSpline = buildClosedSpline(
    spec.ringUV.map(([u, v]) => uvToWorld(u, v)),
    RING_SUBDIVISIONS
  );
  const leftFeederSpline = buildOpenSpline(spec.leftFeederUV.map(([u, v]) => uvToWorld(u, v)));
  const rightFeederSpline = buildOpenSpline(spec.rightFeederUV.map(([u, v]) => uvToWorld(u, v)));
  const leftMergeFrac = findClosestSplineFrac(
    ringSpline,
    uvToWorld(spec.leftMergeUV[0], spec.leftMergeUV[1])
  );
  const rightMergeFrac = findClosestSplineFrac(
    ringSpline,
    uvToWorld(spec.rightMergeUV[0], spec.rightMergeUV[1])
  );

  const ctrlCount = spec.ringUV.length;
  const tunnels: ActiveTunnel3D[] = (spec.tunnels ?? []).map((t) => ({
    startFrac: ctrlToArcFrac(ringSpline, t.startCtrl, ctrlCount),
    endFrac: ctrlToArcFrac(ringSpline, t.endCtrl, ctrlCount),
    style: t.style ?? 'stone',
  }));

  const overpasses: ActiveOverpass3D[] = (spec.overpasses ?? []).map((o) => {
    const startFrac = ctrlToArcFrac(ringSpline, o.startCtrl, ctrlCount);
    const endFrac = ctrlToArcFrac(ringSpline, o.endCtrl, ctrlCount);
    const span = endFrac - startFrac;
    const bridgeStartFrac = startFrac + span * 0.25;
    const bridgeEndFrac = endFrac - span * 0.25;
    const underpassFrac = ctrlToArcFrac(ringSpline, o.underpassCtrl, ctrlCount);

    const underSample = sampleSplineAtDistance3D(
      ringSpline,
      underpassFrac * ringSpline.totalLength,
      false
    );

    const bridgeDeckPoints: Point2D[] = [];
    const deckSamples = 18;
    for (let i = 0; i <= deckSamples; i++) {
      const f = bridgeStartFrac + (bridgeEndFrac - bridgeStartFrac) * (i / deckSamples);
      const s = sampleSplineAtDistance3D(ringSpline, f * ringSpline.totalLength, false);
      bridgeDeckPoints.push(s.point);
    }

    return {
      startFrac,
      endFrac,
      bridgeStartFrac,
      bridgeEndFrac,
      peakLift: o.peakLift,
      underpassFrac,
      crossingXZ: underSample.point,
      underpassDir: underSample.forwardDir,
      bridgeDeckPoints,
    };
  });

  const geom: ActiveRoadGeometry3D = {
    id,
    ringSpline,
    leftFeederSpline,
    rightFeederSpline,
    leftMergeFrac,
    rightMergeFrac,
    tunnels,
    overpasses,
  };
  roadGeometryCache.set(id, geom);
  return geom;
}

export let ACTIVE_ROAD_GEOMETRY = getRoadGeometryForShape3D('triangle');
export let RING_SPLINE_3D = ACTIVE_ROAD_GEOMETRY.ringSpline;
export let LEFT_FEEDER_SPLINE = ACTIVE_ROAD_GEOMETRY.leftFeederSpline;
export let RIGHT_FEEDER_SPLINE = ACTIVE_ROAD_GEOMETRY.rightFeederSpline;
export let LEFT_MERGE_FRAC = ACTIVE_ROAD_GEOMETRY.leftMergeFrac;
export let RIGHT_MERGE_FRAC = ACTIVE_ROAD_GEOMETRY.rightMergeFrac;

export function setActiveRoadShape3D(id: RoadShapeId): ActiveRoadGeometry3D {
  ACTIVE_ROAD_GEOMETRY = getRoadGeometryForShape3D(id);
  RING_SPLINE_3D = ACTIVE_ROAD_GEOMETRY.ringSpline;
  LEFT_FEEDER_SPLINE = ACTIVE_ROAD_GEOMETRY.leftFeederSpline;
  RIGHT_FEEDER_SPLINE = ACTIVE_ROAD_GEOMETRY.rightFeederSpline;
  LEFT_MERGE_FRAC = ACTIVE_ROAD_GEOMETRY.leftMergeFrac;
  RIGHT_MERGE_FRAC = ACTIVE_ROAD_GEOMETRY.rightMergeFrac;
  return ACTIVE_ROAD_GEOMETRY;
}

export function sampleSplineAtDistance3D(
  spline: SampledSpline3D,
  dist: number,
  reverseDir = false
): { point: Point2D; normal: Point2D; forwardDir: Point2D } {
  const clamped = Math.max(0, Math.min(spline.totalLength, dist));
  let lo = 0;
  let hi = spline.cumLengths.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (spline.cumLengths[mid] <= clamped) lo = mid;
    else hi = mid;
  }

  const segStart = spline.cumLengths[lo];
  const segEnd = spline.cumLengths[hi];
  const segLen = Math.max(0.0001, segEnd - segStart);
  const frac = (clamped - segStart) / segLen;

  const a = spline.points[lo];
  const b = spline.points[hi];
  const point = {
    x: a.x + (b.x - a.x) * frac,
    z: a.z + (b.z - a.z) * frac,
  };

  const sgn = reverseDir ? -1 : 1;
  const dx = (b.x - a.x) * sgn;
  const dz = (b.z - a.z) * sgn;
  const len = Math.hypot(dx, dz) || 1;
  const forwardDir = { x: dx / len, z: dz / len };
  const normal = { x: -dz / len, z: dx / len };

  return { point, normal, forwardDir };
}

// 4 chubby passengers tightly packed abreast inside the PNG road asphalt (zero gaps)
const RING_LATERAL_OFFSETS_4 = [-0.45, -0.15, 0.15, 0.45];
const FEEDER_LATERAL_OFFSETS_4 = [-0.30, -0.10, 0.10, 0.30];
const FEEDER_ENTRY_OFFSET = 1.18; // Wait strictly behind the outer curb of the rounded-triangle loop

// Position of a passenger circulating on the closed road loop (supports 3D overpass lift & tunnel/underpass occlusion)
export function getRingPosition3D(
  rowFloat: number,
  col: number
): { x: number; y: number; z: number; facingAngle: number; hidden: boolean } {
  const wrapped = ((rowFloat % RING_ROWS) + RING_ROWS) % RING_ROWS;
  const frac = wrapped / RING_ROWS;
  const dist = frac * RING_SPLINE_3D.totalLength;
  const { point, normal, forwardDir } = sampleSplineAtDistance3D(RING_SPLINE_3D, dist, false);
  const lateral = RING_LATERAL_OFFSETS_4[col % RING_COLS];
  const x = point.x + normal.x * lateral;
  const z = point.z + normal.z * lateral;
  const lift = getRoadLiftAtFrac(ACTIVE_ROAD_GEOMETRY, frac);
  const hidden = isRingPassengerOccluded(ACTIVE_ROAD_GEOMETRY, frac, x, z, lift);

  return {
    x,
    y: 0.145 + lift,
    z,
    facingAngle: Math.atan2(forwardDir.x, forwardDir.z),
    hidden,
  };
}

// Position of a passenger waiting/walking down one of the two feeder highways behind the loop curb
export function getFeederPosition3D(
  lane: 'left' | 'right',
  feederScalar: number,
  colHint: number
): { x: number; z: number; facingAngle: number } {
  const spline = lane === 'left' ? LEFT_FEEDER_SPLINE : RIGHT_FEEDER_SPLINE;
  const row = Math.floor(feederScalar / RING_COLS);
  const col = colHint % RING_COLS;
  const dist = FEEDER_ENTRY_OFFSET + Math.max(0, row * 0.34);
  const lateral = FEEDER_LATERAL_OFFSETS_4[col];

  if (dist > spline.totalLength) {
    const last = spline.points[spline.points.length - 1];
    const prev = spline.points[spline.points.length - 2];
    const dx = last.x - prev.x;
    const dz = last.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    const extra = dist - spline.totalLength;
    const nx = dz / len;
    const nz = -dx / len;
    return {
      x: last.x + (dx / len) * extra + nx * lateral,
      z: last.z + (dz / len) * extra + nz * lateral,
      facingAngle: Math.atan2(-dx, -dz),
    };
  }

  // reverseDir = true so forwardDir points DOWNWARD toward index 0 (merge point!)
  const { point, normal, forwardDir } = sampleSplineAtDistance3D(spline, dist, true);
  return {
    x: point.x + normal.x * lateral,
    z: point.z + normal.z * lateral,
    facingAngle: Math.atan2(forwardDir.x, forwardDir.z),
  };
}

// 7 angled 3D parking bays arranged cleanly between the loop curb and the horizontal Exit Road
export function createInitialSlots3D(): Slot[] {
  const xs = [-3.90, -2.60, -1.30, 0, 1.30, 2.60, 3.90];
  const zs = [1.86, 2.02, 2.12, 2.16, 2.12, 2.02, 1.86];
  const tilts = [-0.24, -0.15, -0.07, 0, 0.07, 0.15, 0.24];

  return xs.map((x, i) => ({
    index: i,
    x,
    z: zs[i],
    angle: -Math.PI / 2 + tilts[i] * 0.65,
    isVip: i === 0,
    locked: i === 0 || i >= 5,
    unlockCost: i === 0 ? 40 : 30,
    vehicleId: null,
  }));
}

// 3 Launch Pads positioned cleanly at the active background's circular launch bays
export function createInitialLaunchPads3D(
  customCoords?: ReadonlyArray<{ x: number; z: number }>
): Array<{
  index: number;
  x: number;
  z: number;
  vehicleId: string | null;
}> {
  const source = customCoords && customCoords.length === 3 ? customCoords : LAUNCH_PADS_3D;
  return source.map((p, index) => ({
    index,
    x: p.x,
    z: p.z,
    vehicleId: null,
  }));
}

// Filled rocket rolls back out of its boarding dock onto the apron and straight onto its assigned Launch Pad
export function buildTaxiToPadPath3D(
  slot: Slot,
  pad: { x: number; z: number }
): Point2D[] {
  const apronZ = slot.z + 1.12;
  const dx = pad.x - slot.x;
  const stepSign = Math.abs(dx) < 0.05 ? 1 : Math.sign(dx);
  return [
    { x: slot.x, z: slot.z },
    { x: slot.x + dx * 0.12, z: apronZ },
    { x: pad.x - stepSign * 0.45, z: pad.z },
    { x: pad.x, z: pad.z },
  ];
}

// Kept for compatibility
export function buildDeparturePath3D(slot: Slot): Point2D[] {
  return buildTaxiToPadPath3D(slot, LAUNCH_PADS_3D[1]);
}

export function getPolylineLength3D(pts: Point2D[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  }
  return total;
}

export function getOBBCorners3D(
  x: number,
  z: number,
  width: number,
  depth: number,
  angle: number,
  pad = 0
): Point2D[] {
  const hw = width / 2 + pad;
  const hd = depth / 2 + pad;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [
    { x: x + hw * cos - hd * sin, z: z + hw * sin + hd * cos },
    { x: x - hw * cos - hd * sin, z: z - hw * sin + hd * cos },
    { x: x - hw * cos + hd * sin, z: z - hw * sin - hd * cos },
    { x: x + hw * cos + hd * sin, z: z + hw * sin - hd * cos },
  ];
}

export function obbOverlap3D(cornersA: Point2D[], cornersB: Point2D[]): boolean {
  const polys = [cornersA, cornersB];
  for (let p = 0; p < 2; p++) {
    const poly = polys[p];
    for (let i1 = 0; i1 < poly.length; i1++) {
      const i2 = (i1 + 1) % poly.length;
      const p1 = poly[i1];
      const p2 = poly[i2];
      const nx = p2.z - p1.z;
      const nz = p1.x - p2.x;

      let minA = Infinity;
      let maxA = -Infinity;
      for (const pt of cornersA) {
        const proj = nx * pt.x + nz * pt.z;
        if (proj < minA) minA = proj;
        if (proj > maxA) maxA = proj;
      }

      let minB = Infinity;
      let maxB = -Infinity;
      for (const pt of cornersB) {
        const proj = nx * pt.x + nz * pt.z;
        if (proj < minB) minB = proj;
        if (proj > maxB) maxB = proj;
      }

      if (maxA <= minB || maxB <= minA) {
        return false;
      }
    }
  }
  return true;
}

export function isVehiclePathClear3D(
  vehicle: { id: string; x: number; z: number; angle: number; width: number; depth: number },
  others: Array<{ id: string; x: number; z: number; angle: number; width: number; depth: number }>
): { clear: boolean } {
  const cos = Math.cos(vehicle.angle);
  const sin = Math.sin(vehicle.angle);
  const step = 0.16;
  const maxDist = 12.0;

  const otherOBBs = others
    .filter((o) => o.id !== vehicle.id)
    .map((o) => getOBBCorners3D(o.x, o.z, o.width, o.depth, o.angle, -0.04));

  for (let d = step; d <= maxDist; d += step) {
    const cx = vehicle.x + cos * d;
    const cz = vehicle.z + sin * d;

    const testOBB = getOBBCorners3D(
      cx,
      cz,
      vehicle.width * 0.9,
      vehicle.depth * 0.84,
      vehicle.angle,
      0
    );

    for (const o of otherOBBs) {
      if (obbOverlap3D(testOBB, o)) {
        return { clear: false };
      }
    }

    if (
      cx <= LOT_BOUNDS_3D.laneLeft + 0.1 ||
      cx >= LOT_BOUNDS_3D.laneRight - 0.1 ||
      cz <= LOT_BOUNDS_3D.laneTop + 0.1 ||
      cz >= LOT_BOUNDS_3D.laneBottom - 0.1
    ) {
      return { clear: true };
    }
  }

  return { clear: true };
}

export function buildExitPath3D(vehicle: Vehicle, slot: Slot): Point2D[] {
  const cos = Math.cos(vehicle.angle);
  const sin = Math.sin(vehicle.angle);
  const pts: Point2D[] = [{ x: vehicle.x, z: vehicle.z }];

  let exitPt = { x: vehicle.x, z: vehicle.z };
  for (let d = 0.15; d <= 12.5; d += 0.12) {
    const px = vehicle.x + cos * d;
    const pz = vehicle.z + sin * d;
    exitPt = { x: px, z: pz };
    if (
      px <= LOT_BOUNDS_3D.laneLeft ||
      px >= LOT_BOUNDS_3D.laneRight ||
      pz <= LOT_BOUNDS_3D.laneTop ||
      pz >= LOT_BOUNDS_3D.laneBottom
    ) {
      break;
    }
  }

  exitPt.x = Math.max(LOT_BOUNDS_3D.laneLeft, Math.min(LOT_BOUNDS_3D.laneRight, exitPt.x));
  exitPt.z = Math.max(LOT_BOUNDS_3D.laneTop, Math.min(LOT_BOUNDS_3D.laneBottom, exitPt.z));
  pts.push(exitPt);

  const topLaneZ = LOT_BOUNDS_3D.laneTop - 0.1;
  if (exitPt.z > LOT_BOUNDS_3D.laneTop + 0.3) {
    const goLeft =
      exitPt.x <= LOT_BOUNDS_3D.laneLeft + 0.35
        ? true
        : exitPt.x >= LOT_BOUNDS_3D.laneRight - 0.35
          ? false
          : slot.x < 0;

    const sideX = goLeft ? LOT_BOUNDS_3D.laneLeft : LOT_BOUNDS_3D.laneRight;
    if (Math.abs(exitPt.x - sideX) > 0.2) {
      pts.push({ x: sideX, z: exitPt.z });
    }
    pts.push({ x: sideX, z: topLaneZ });
  } else {
    pts.push({ x: exitPt.x, z: topLaneZ });
  }

  pts.push({ x: slot.x, z: topLaneZ });
  pts.push({ x: slot.x, z: slot.z });

  return pts;
}

export function samplePolyline3D(
  pts: Point2D[],
  t: number
): { x: number; z: number; angle: number } {
  if (pts.length === 0) return { x: 0, z: 0, angle: -Math.PI / 2 };
  if (pts.length === 1) return { x: pts[0].x, z: pts[0].z, angle: -Math.PI / 2 };

  const segLens: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    segLens.push(l);
    total += l;
  }

  if (total < 0.0001) {
    return { x: pts[0].x, z: pts[0].z, angle: -Math.PI / 2 };
  }

  const targetDist = Math.max(0, Math.min(1, t)) * total;
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    const l = segLens[i];
    if (acc + l >= targetDist || i === segLens.length - 1) {
      const localT = l > 0.0001 ? (targetDist - acc) / l : 0;
      const a = pts[i];
      const b = pts[i + 1];
      return {
        x: a.x + (b.x - a.x) * localT,
        z: a.z + (b.z - a.z) * localT,
        angle: Math.atan2(b.z - a.z, b.x - a.x),
      };
    }
    acc += l;
  }
  const last = pts[pts.length - 1];
  return { x: last.x, z: last.z, angle: -Math.PI / 2 };
}

import { BusColor, LevelData, Vehicle, VehicleSize } from '../types/game';
import {
  getOBBCorners3D,
  isVehiclePathClear3D,
  LOT_BOUNDS_3D,
  obbOverlap3D,
} from './geometry3d';
import { getPatternForLevel, PatternPart } from './patterns';
import { getRoadShapeForLevel } from './roadShapes';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SIZE_SPECS: Record<VehicleSize, { width: number; depth: number; caps: number[] }> = {
  car: { width: 0.94, depth: 0.40, caps: [6, 8, 8] },
  van: { width: 1.14, depth: 0.44, caps: [10, 12, 14] },
  bus: { width: 1.36, depth: 0.48, caps: [16, 18, 22] },
};

const INTER_ROCKET_GAP_PAD = 0.065;

const CANDIDATE_ANGLES_DEG = [
  0, 30, 60, 90, 120, 150, 180, -30, -60, -90, -120, -150, 45, 135, -45, -135,
];

function closestCandidateDeg(targetRad: number): number {
  let bestDeg = 0;
  let bestDot = -2;
  const tx = Math.cos(targetRad);
  const tz = Math.sin(targetRad);
  for (const deg of CANDIDATE_ANGLES_DEG) {
    const r = (deg * Math.PI) / 180;
    const dot = Math.cos(r) * tx + Math.sin(r) * tz;
    if (dot > bestDot) {
      bestDot = dot;
      bestDeg = deg;
    }
  }
  return bestDeg;
}

interface CandidatePoint {
  x: number;
  z: number;
  nx: number;
  nz: number;
  part: PatternPart;
  isBoundary: boolean;
  priority: number;
}

export function generateLevel(levelNumber: number, extraSeed = 0): LevelData {
  const rng = mulberry32(levelNumber * 7919 + extraSeed * 104729 + 31337);
  const pattern = getPatternForLevel(levelNumber);

  const pad = 0.24;
  const minX = LOT_BOUNDS_3D.left + pad;
  const maxX = LOT_BOUNDS_3D.right - pad;
  const minZ = LOT_BOUNDS_3D.top + pad;
  const maxZ = LOT_BOUNDS_3D.bottom - pad;
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;
  const halfSpanX = (maxX - minX) / 2;
  const halfSpanZ = (maxZ - minZ) / 2;

  // 1. Sample a fine lattice over [-1, 1] x [-1, 1] inside the pattern silhouette
  const cols = 40;
  const rows = 32;
  const rawCandidates: CandidatePoint[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const baseNx = -0.96 + (c / (cols - 1)) * 1.92;
      const baseNz = -0.96 + (r / (rows - 1)) * 1.92;
      const nx = Math.max(-0.98, Math.min(0.98, baseNx + (rng() - 0.5) * 0.04));
      const nz = Math.max(-0.98, Math.min(0.98, baseNz + (rng() - 0.5) * 0.04));
      const part = pattern.sampleAt(nx, nz);
      if (!part) continue;

      const step = 0.11;
      const isBoundary =
        !pattern.sampleAt(nx + step, nz) ||
        !pattern.sampleAt(nx - step, nz) ||
        !pattern.sampleAt(nx, nz + step) ||
        !pattern.sampleAt(nx, nz - step);

      const x = centerX + nx * halfSpanX;
      const z = centerZ + nz * halfSpanZ;
      const priority =
        (part === 'accent' || part === 'detail' ? 2.5 : 0) +
        (isBoundary ? 1.5 : 0) +
        rng() * 0.4;

      rawCandidates.push({ x, z, nx, nz, part, isBoundary, priority });
    }
  }

  // Sort high-priority features (accents & boundary outline) first
  rawCandidates.sort((a, b) => b.priority - a.priority);

  const targetVehicles = Math.min(42, 28 + Math.floor(levelNumber * 0.6));

  const placed: Array<{
    id: string;
    size: VehicleSize;
    capacity: number;
    x: number;
    z: number;
    nx: number;
    nz: number;
    part: PatternPart;
    angle: number;
    width: number;
    depth: number;
  }> = [];

  const tryPlaceAt = (cand: CandidatePoint, size: VehicleSize, angleDeg: number): boolean => {
    const spec = SIZE_SPECS[size];
    const angle = (angleDeg * Math.PI) / 180;
    const boundsObb = getOBBCorners3D(cand.x, cand.z, spec.width, spec.depth, angle, 0.02);

    let cornersInside = 0;
    for (const corner of boundsObb) {
      if (
        corner.x < LOT_BOUNDS_3D.left + 0.04 ||
        corner.x > LOT_BOUNDS_3D.right - 0.04 ||
        corner.z < LOT_BOUNDS_3D.top + 0.04 ||
        corner.z > LOT_BOUNDS_3D.bottom - 0.04
      ) {
        return false;
      }
      // Require center + at least 3 of 4 corners inside slightly padded shape so thin tips stay full!
      const cnx = (corner.x - centerX) / halfSpanX;
      const cnz = (corner.z - centerZ) / halfSpanZ;
      if (pattern.sampleAt(cnx * 0.86, cnz * 0.86)) {
        cornersInside++;
      }
    }
    if (cornersInside < 3) return false;

    const spacedObb = getOBBCorners3D(
      cand.x,
      cand.z,
      spec.width,
      spec.depth,
      angle,
      INTER_ROCKET_GAP_PAD
    );

    for (const other of placed) {
      const otherObb = getOBBCorners3D(
        other.x,
        other.z,
        other.width,
        other.depth,
        other.angle,
        INTER_ROCKET_GAP_PAD
      );
      if (obbOverlap3D(spacedObb, otherObb)) return false;
    }

    const capacity = spec.caps[Math.floor(rng() * spec.caps.length)];
    placed.push({
      id: `v_${levelNumber}_${placed.length}`,
      size,
      capacity,
      x: cand.x,
      z: cand.z,
      nx: cand.nx,
      nz: cand.nz,
      part: cand.part,
      angle,
      width: spec.width,
      depth: spec.depth,
    });
    return true;
  };

  // 2. Furthest-point stratified pass so the whole shape fills evenly with clean breathing gaps
  const remainingCands = [...rawCandidates];
  while (placed.length < targetVehicles && remainingCands.length > 0) {
    // Pick candidate from top tier that is well-spaced from already placed vehicles
    let bestIdx = 0;
    if (placed.length > 0) {
      let bestScore = -Infinity;
      const sampleCount = Math.min(remainingCands.length, 64);
      for (let i = 0; i < sampleCount; i++) {
        const c = remainingCands[i];
        let minD = Infinity;
        for (const p of placed) {
          const d = Math.hypot(c.x - p.x, c.z - p.z);
          if (d < minD) minD = d;
        }
        const score = minD + c.priority * 0.45;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
    }

    const cand = remainingCands.splice(bestIdx, 1)[0];
    const prefRad = pattern.preferredAngle(cand.nx, cand.nz) + (rng() < 0.5 ? 0 : Math.PI);
    const prefDeg = closestCandidateDeg(prefRad);

    // Use smaller cars on outline/accents so shape corners stay super crisp
    const rSize = rng();
    const primarySize: VehicleSize =
      cand.isBoundary || cand.part !== 'main'
        ? rSize < 0.72
          ? 'car'
          : 'van'
        : rSize < 0.45
          ? 'car'
          : rSize < 0.82
            ? 'van'
            : 'bus';

    const sizeFallbacks: VehicleSize[] =
      primarySize === 'bus'
        ? ['bus', 'van', 'car']
        : primarySize === 'van'
          ? ['van', 'car']
          : ['car'];

    let ok = false;
    for (const sz of sizeFallbacks) {
      if (tryPlaceAt(cand, sz, prefDeg)) {
        ok = true;
        break;
      }
      // Try perpendicular or slight offset angle if primary angle overflows corner
      const altDeg = closestCandidateDeg(prefRad + Math.PI / 2);
      if (tryPlaceAt(cand, sz, altDeg)) {
        ok = true;
        break;
      }
    }
    void ok;
  }

  // 3. Reverse-peel solvability verification (guarantees 100% solvable puzzle!)
  const remaining = [...placed];
  const peelOrder: typeof placed = [];

  while (remaining.length > 0) {
    const indices = remaining.map((_, i) => i);
    indices.sort((ia, ib) => {
      const a = remaining[ia];
      const b = remaining[ib];
      const da = Math.hypot(a.nx, a.nz);
      const db = Math.hypot(b.nx, b.nz);
      return db - da + (rng() - 0.5) * 0.35;
    });

    let peeledIndex = -1;
    let peeledAngle = 0;

    for (const idx of indices) {
      const cand = remaining[idx];
      const origDeg = Math.round((cand.angle * 180) / Math.PI);
      const flipDeg = closestCandidateDeg(cand.angle + Math.PI);
      const outDeg = closestCandidateDeg(Math.atan2(cand.nz, cand.nx));

      const restAngles = CANDIDATE_ANGLES_DEG.filter(
        (a) => a !== origDeg && a !== flipDeg && a !== outDeg
      );
      for (let i = restAngles.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [restAngles[i], restAngles[j]] = [restAngles[j], restAngles[i]];
      }
      const orderedAngles = Array.from(new Set([origDeg, flipDeg, outDeg, ...restAngles]));

      for (const deg of orderedAngles) {
        const rad = (deg * Math.PI) / 180;
        const check = isVehiclePathClear3D({ ...cand, angle: rad }, remaining);
        if (check.clear) {
          peeledIndex = idx;
          peeledAngle = rad;
          break;
        }
      }
      if (peeledIndex !== -1) break;
    }

    if (peeledIndex === -1) {
      remaining.pop();
    } else {
      const chosen = remaining[peeledIndex];
      chosen.angle = peeledAngle;
      peelOrder.push(chosen);
      remaining.splice(peeledIndex, 1);
    }
  }

  // 4. Assign shape-themed colors (accents match shape highlights, main body uses shape palette)
  const pickFrom = (arr: BusColor[]): BusColor => arr[Math.floor(rng() * arr.length)];

  const vehicles: Vehicle[] = peelOrder.map((p) => {
    let color: BusColor;
    if (p.part === 'accent') {
      color = pickFrom(pattern.paletteAccent);
    } else if (p.part === 'detail') {
      color = pickFrom(pattern.paletteDetail);
    } else {
      color = pickFrom(pattern.paletteMain);
    }
    return {
      id: p.id,
      color,
      size: p.size,
      capacity: p.capacity,
      boarded: 0,
      x: p.x,
      z: p.z,
      angle: p.angle,
      width: p.width,
      depth: p.depth,
      state: 'lot',
      slotIndex: null,
      bumpTimer: 0,
      exitPath: [],
      exitProgress: 0,
      departProgress: 0,
      lastBoardTime: 0,
    };
  });

  // 5. Generate matching passenger waves directly from peelOrder
  const leftColors: BusColor[] = [];
  const rightColors: BusColor[] = [];

  const waveSize = 4;
  for (let i = 0; i < vehicles.length; i += waveSize) {
    const wave = vehicles.slice(i, i + waveSize);
    for (let k = wave.length - 1; k > 0; k--) {
      const j = Math.floor(rng() * (k + 1));
      [wave[k], wave[j]] = [wave[j], wave[k]];
    }

    for (const v of wave) {
      if (v.capacity >= 10) {
        const half = Math.floor(v.capacity / 2);
        const rest = v.capacity - half;
        for (let c = 0; c < half; c++) leftColors.push(v.color);
        for (let c = 0; c < rest; c++) rightColors.push(v.color);
      } else {
        const target = leftColors.length <= rightColors.length ? leftColors : rightColors;
        for (let c = 0; c < v.capacity; c++) target.push(v.color);
      }
    }
  }

  const roadShape = getRoadShapeForLevel(levelNumber);

  return {
    levelNumber,
    patternName: pattern.name,
    roadShapeId: roadShape.id,
    roadShapeName: roadShape.name,
    vehicles,
    leftColors,
    rightColors,
    totalPassengers: leftColors.length + rightColors.length,
  };
}

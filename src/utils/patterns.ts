import { BusColor } from '../types/game';

export type PatternPart = 'main' | 'accent' | 'detail';

export interface PatternSpec {
  id: string;
  name: string;
  paletteMain: BusColor[];
  paletteAccent: BusColor[];
  paletteDetail: BusColor[];
  sampleAt: (nx: number, nz: number) => PatternPart | null;
  /** Preferred angle (radians) at (nx, nz) to accentuate the silhouette contour */
  preferredAngle: (nx: number, nz: number) => number;
}

function distToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const c1 = vx * wx + vz * wz;
  if (c1 <= 0) return Math.hypot(px - ax, pz - az);
  const c2 = vx * vx + vz * vz;
  if (c2 <= c1) return Math.hypot(px - bx, pz - bz);
  const b = c1 / c2;
  return Math.hypot(px - (ax + b * vx), pz - (az + b * vz));
}

function pointInPolygon(px: number, pz: number, poly: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1];
    const xj = poly[j][0], zj = poly[j][1];
    const intersect =
      zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

// 1. HEART
const HEART_PATTERN: PatternSpec = {
  id: 'heart',
  name: 'Heart',
  paletteMain: ['orange', 'orange', 'yellow'],
  paletteAccent: ['yellow', 'orange'],
  paletteDetail: ['cyan'],
  sampleAt: (nx, nz) => {
    const x = nx * 1.16;
    const y = -nz * 1.16 + 0.14;
    const a = x * x + y * y - 1;
    const val = a * a * a - x * x * y * y * y;
    if (val <= 0.04) {
      return val > -0.22 ? 'accent' : 'main';
    }
    return null;
  },
  preferredAngle: (nx, nz) => Math.atan2(nz, nx) + Math.PI / 2,
};

// 2. CRESCENT MOON + STAR
const MOON_PATTERN: PatternSpec = {
  id: 'moon',
  name: 'Crescent Moon',
  paletteMain: ['yellow', 'yellow', 'orange'],
  paletteAccent: ['cyan', 'green'],
  paletteDetail: ['orange'],
  sampleAt: (nx, nz) => {
    // Companion star in the hollow
    if (Math.hypot(nx - 0.50, nz + 0.10) <= 0.28) return 'accent';
    const inOuter = (nx + 0.14) ** 2 + nz ** 2 <= 0.94 ** 2;
    const inCut = (nx - 0.42) ** 2 + (nz + 0.02) ** 2 <= 0.64 ** 2;
    if (inOuter && !inCut) return 'main';
    return null;
  },
  preferredAngle: (nx, nz) => Math.atan2(nz, nx + 0.14) + Math.PI / 2,
};

// 3. 5-POINT STAR
const STAR_PATTERN: PatternSpec = {
  id: 'star',
  name: 'Star',
  paletteMain: ['yellow', 'yellow', 'orange'],
  paletteAccent: ['orange', 'cyan'],
  paletteDetail: ['green'],
  sampleAt: (nx, nz) => {
    const r = Math.hypot(nx, nz);
    if (r > 0.98) return null;
    const theta = Math.atan2(nz, nx) + Math.PI / 2;
    const step = (2 * Math.PI) / 5;
    const sector = (((theta % step) + step) % step) / step;
    const tri = Math.abs(sector - 0.5) * 2;
    const maxR = 0.50 + 0.48 * Math.pow(tri, 1.15);
    if (r <= maxR) return r < 0.34 ? 'accent' : 'main';
    return null;
  },
  preferredAngle: (nx, nz) => Math.atan2(nz, nx),
};

// 4. PINE TREE
const TREE_PATTERN: PatternSpec = {
  id: 'tree',
  name: 'Pine Tree',
  paletteMain: ['green', 'green', 'cyan'],
  paletteAccent: ['yellow'],
  paletteDetail: ['orange', 'yellow'],
  sampleAt: (nx, nz) => {
    if (nz >= -0.96 && nz <= -0.66 && Math.abs(nx) <= 0.22) return 'accent';
    if (nz >= -0.70 && nz <= -0.18 && Math.abs(nx) <= 0.12 + (nz + 0.70) * 0.96) return 'main';
    if (nz >= -0.32 && nz <= 0.24 && Math.abs(nx) <= 0.22 + (nz + 0.32) * 1.06) return 'main';
    if (nz >= 0.08 && nz <= 0.62 && Math.abs(nx) <= 0.32 + (nz - 0.08) * 1.12) return 'main';
    if (nz >= 0.56 && nz <= 0.94 && Math.abs(nx) <= 0.24) return 'detail';
    return null;
  },
  preferredAngle: (_nx, nz) => (nz > 0.58 ? Math.PI / 2 : 0),
};

// 5. BUTTERFLY
const BUTTERFLY_PATTERN: PatternSpec = {
  id: 'butterfly',
  name: 'Butterfly',
  paletteMain: ['cyan', 'yellow', 'orange'],
  paletteAccent: ['orange', 'green'],
  paletteDetail: ['green', 'yellow'],
  sampleAt: (nx, nz) => {
    if (Math.abs(nx) <= 0.13 && Math.abs(nz) <= 0.72) return 'detail';
    const ax = Math.abs(nx);
    if (((ax - 0.50) / 0.45) ** 2 + ((nz + 0.30) / 0.43) ** 2 <= 1) {
      return Math.hypot(ax - 0.52, nz + 0.30) < 0.22 ? 'accent' : 'main';
    }
    if (((ax - 0.40) / 0.36) ** 2 + ((nz - 0.34) / 0.35) ** 2 <= 1) {
      return 'main';
    }
    return null;
  },
  preferredAngle: (nx, nz) => (Math.abs(nx) <= 0.13 ? Math.PI / 2 : nx >= 0 ? -0.45 : 0.45) + (nz > 0 ? 0.1 : 0),
};

// 6. ROYAL CROWN
const CROWN_PATTERN: PatternSpec = {
  id: 'crown',
  name: 'Crown',
  paletteMain: ['yellow', 'yellow', 'orange'],
  paletteAccent: ['cyan', 'green'],
  paletteDetail: ['orange'],
  sampleAt: (nx, nz) => {
    if (nz >= 0.24 && nz <= 0.76 && Math.abs(nx) <= 0.88) {
      return nz > 0.52 ? 'accent' : 'main';
    }
    const inLeft = nz >= -0.66 && nz <= 0.32 && nx >= -0.90 && nx <= -0.20 && Math.abs(nx + 0.62) <= 0.10 + (nz + 0.66) * 0.44;
    const inCenter = nz >= -0.82 && nz <= 0.32 && Math.abs(nx) <= 0.10 + (nz + 0.82) * 0.40;
    const inRight = nz >= -0.66 && nz <= 0.32 && nx >= 0.20 && nx <= 0.90 && Math.abs(nx - 0.62) <= 0.10 + (nz + 0.66) * 0.44;
    if (inLeft || inCenter || inRight) {
      return nz < -0.50 ? 'detail' : 'main';
    }
    return null;
  },
  preferredAngle: (_nx, nz) => (nz > 0.24 ? 0 : Math.PI / 2),
};

// 7. FISH
const FISH_PATTERN: PatternSpec = {
  id: 'fish',
  name: 'Fish',
  paletteMain: ['cyan', 'cyan', 'orange'],
  paletteAccent: ['yellow', 'orange'],
  paletteDetail: ['yellow'],
  sampleAt: (nx, nz) => {
    const inBody = ((nx + 0.18) / 0.66) ** 2 + (nz / 0.58) ** 2 <= 1;
    if (inBody) {
      if (Math.hypot(nx + 0.52, nz + 0.12) < 0.18) return 'detail';
      return Math.abs(nz) < 0.20 ? 'accent' : 'main';
    }
    if (nx >= 0.34 && nx <= 0.94 && Math.abs(nz) <= 0.18 + (nx - 0.34) * 0.98) {
      return 'accent';
    }
    return null;
  },
  preferredAngle: (nx, nz) => (nx > 0.34 ? Math.atan2(nz, nx - 0.3) : 0),
};

// 8. DIAMOND GEM
const DIAMOND_PATTERN: PatternSpec = {
  id: 'diamond',
  name: 'Diamond',
  paletteMain: ['cyan', 'cyan', 'green'],
  paletteAccent: ['white', 'yellow'],
  paletteDetail: ['yellow'],
  sampleAt: (nx, nz) => {
    const poly: Array<[number, number]> = [
      [-0.54, -0.78],
      [0.54, -0.78],
      [0.94, -0.20],
      [0.0, 0.90],
      [-0.94, -0.20],
    ];
    if (!pointInPolygon(nx, nz, poly)) return null;
    if (nz < -0.20 && Math.abs(nx) < 0.44) return 'accent';
    return 'main';
  },
  preferredAngle: (nx, nz) => (nz < -0.20 ? 0 : nx >= 0 ? -0.75 : 0.75),
};

// 9. ROCKET
const ROCKET_PATTERN: PatternSpec = {
  id: 'rocket',
  name: 'Rocket',
  paletteMain: ['white', 'cyan'],
  paletteAccent: ['orange', 'yellow'],
  paletteDetail: ['yellow', 'orange'],
  sampleAt: (nx, nz) => {
    const halfW = nz < -0.15 ? Math.max(0.14, 0.42 * ((nz + 0.96) / 0.81)) : 0.42;
    if (nz >= -0.94 && nz <= 0.44 && Math.abs(nx) <= halfW) {
      return nz < -0.45 ? 'accent' : 'main';
    }
    if (nz >= 0.00 && nz <= 0.58 && Math.abs(nx) >= 0.36 && Math.abs(nx) <= 0.38 + (nz - 0.00) * 0.98) {
      return 'accent';
    }
    if (nz > 0.44 && nz <= 0.94 && Math.abs(nx) <= 0.34 * (1 - (nz - 0.44) / 0.58)) {
      return 'detail';
    }
    return null;
  },
  preferredAngle: (nx, _nz) => (Math.abs(nx) > 0.38 ? (nx > 0 ? 0.55 : -0.55) : Math.PI / 2),
};

// 10. FLOWER
const FLOWER_PATTERN: PatternSpec = {
  id: 'flower',
  name: 'Flower',
  paletteMain: ['cyan', 'orange', 'green'],
  paletteAccent: ['yellow'],
  paletteDetail: ['yellow'],
  sampleAt: (nx, nz) => {
    if (Math.hypot(nx, nz) <= 0.30) return 'accent';
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const px = Math.cos(a) * 0.56;
      const pz = Math.sin(a) * 0.56;
      if (Math.hypot(nx - px, nz - pz) <= 0.36) return 'main';
    }
    return null;
  },
  preferredAngle: (nx, nz) => Math.atan2(nz, nx),
};

// 11. BANANA
const BANANA_PATTERN: PatternSpec = {
  id: 'banana',
  name: 'Banana',
  paletteMain: ['yellow', 'yellow', 'yellow', 'orange'],
  paletteAccent: ['green'],
  paletteDetail: ['yellow', 'orange'],
  sampleAt: (nx, nz) => {
    const spine: Array<[number, number, number]> = [
      [-0.84, -0.44, 0.22],
      [-0.64, -0.02, 0.32],
      [-0.36, 0.32, 0.38],
      [-0.02, 0.46, 0.40],
      [0.34, 0.38, 0.38],
      [0.64, 0.14, 0.33],
      [0.80, -0.22, 0.26],
      [0.82, -0.56, 0.20],
    ];
    for (let i = 0; i < spine.length - 1; i++) {
      const [ax, az, ar] = spine[i];
      const [bx, bz, br] = spine[i + 1];
      const d = distToSegment(nx, nz, ax, az, bx, bz);
      const r = (ar + br) * 0.5;
      if (d <= r) {
        if (i === spine.length - 2 && nz < -0.34) return 'accent';
        return d > r * 0.65 ? 'detail' : 'main';
      }
    }
    return null;
  },
  preferredAngle: (nx, _nz) => Math.atan2(0.85 * nx, 1),
};

// 12. APPLE (Default Level 12!)
const APPLE_PATTERN: PatternSpec = {
  id: 'apple',
  name: 'Apple',
  paletteMain: ['orange', 'orange', 'yellow', 'cyan'],
  paletteAccent: ['green'],
  paletteDetail: ['yellow', 'orange'],
  sampleAt: (nx, nz) => {
    const lx = nx - 0.28;
    const lz = nz + 0.72;
    const rotX = lx * 0.82 + lz * 0.57;
    const rotZ = -lx * 0.57 + lz * 0.82;
    if ((rotX / 0.36) ** 2 + (rotZ / 0.19) ** 2 <= 1) return 'accent';
    if (nz >= -0.78 && nz <= -0.36 && Math.abs(nx - 0.02) <= 0.11) return 'accent';

    const leftLobe = ((nx + 0.26) / 0.60) ** 2 + ((nz - 0.10) / 0.72) ** 2 <= 1;
    const rightLobe = ((nx - 0.26) / 0.60) ** 2 + ((nz - 0.10) / 0.72) ** 2 <= 1;
    const centerFill = (nx / 0.68) ** 2 + ((nz - 0.18) / 0.62) ** 2 <= 1;
    const inTopNotch = nz < -0.38 && Math.abs(nx) < 0.16;
    if (!inTopNotch && (leftLobe || rightLobe || centerFill)) {
      if (nx < -0.25 && nz < 0.05) return 'detail';
      return 'main';
    }
    return null;
  },
  preferredAngle: (nx, nz) => (nz < -0.50 ? -0.55 : Math.atan2(nz - 0.1, nx) + Math.PI / 2),
};

// 13. SMILEY FACE
const SMILEY_PATTERN: PatternSpec = {
  id: 'smiley',
  name: 'Smiley',
  paletteMain: ['yellow', 'yellow', 'orange'],
  paletteAccent: ['cyan', 'green'],
  paletteDetail: ['orange'],
  sampleAt: (nx, nz) => {
    const r = Math.hypot(nx, nz);
    if (r >= 0.60 && r <= 0.96) return 'main';
    if (Math.hypot(Math.abs(nx) - 0.30, nz + 0.26) <= 0.20) return 'accent';
    if (r >= 0.32 && r <= 0.56 && nz >= 0.06 && Math.abs(nx) <= 0.54) return 'accent';
    return null;
  },
  preferredAngle: (nx, nz) => Math.atan2(nz, nx) + Math.PI / 2,
};

// 14. LIGHTNING BOLT
const BOLT_PATTERN: PatternSpec = {
  id: 'bolt',
  name: 'Lightning',
  paletteMain: ['yellow', 'yellow', 'orange'],
  paletteAccent: ['cyan', 'orange'],
  paletteDetail: ['green'],
  sampleAt: (nx, nz) => {
    const poly: Array<[number, number]> = [
      [0.02, -0.94],
      [0.64, -0.94],
      [0.14, -0.12],
      [0.70, -0.12],
      [-0.14, 0.94],
      [-0.64, 0.94],
      [-0.16, 0.12],
      [-0.70, 0.12],
    ];
    if (pointInPolygon(nx, nz, poly)) {
      return Math.abs(nz) < 0.22 ? 'accent' : 'main';
    }
    return null;
  },
  preferredAngle: () => -0.95,
};

// 15. SNOWMAN
const SNOWMAN_PATTERN: PatternSpec = {
  id: 'snowman',
  name: 'Snowman',
  paletteMain: ['white', 'cyan'],
  paletteAccent: ['orange', 'yellow'],
  paletteDetail: ['green'],
  sampleAt: (nx, nz) => {
    if (Math.hypot(nx, nz - 0.42) <= 0.56) return 'main';
    if (Math.hypot(nx, nz + 0.14) <= 0.44) {
      return Math.abs(nz + 0.34) < 0.13 ? 'accent' : 'main';
    }
    if (Math.hypot(nx, nz + 0.64) <= 0.33) return 'main';
    return null;
  },
  preferredAngle: (nx, nz) => Math.atan2(nz, nx) + Math.PI / 2,
};

// 16. ANCHOR
const ANCHOR_PATTERN: PatternSpec = {
  id: 'anchor',
  name: 'Anchor',
  paletteMain: ['cyan', 'cyan', 'green'],
  paletteAccent: ['yellow', 'orange'],
  paletteDetail: ['orange'],
  sampleAt: (nx, nz) => {
    const topR = Math.hypot(nx, nz + 0.72);
    if (topR >= 0.06 && topR <= 0.28) return 'accent';
    if (Math.abs(nx) <= 0.20 && nz >= -0.56 && nz <= 0.80) return 'main';
    if (nz >= -0.48 && nz <= -0.22 && Math.abs(nx) <= 0.62) return 'main';
    const hookR = Math.hypot(nx, nz - 0.16);
    if (hookR >= 0.44 && hookR <= 0.84 && nz >= 0.06) return 'main';
    return null;
  },
  preferredAngle: (nx, nz) => (nz > 0.12 ? Math.atan2(nz - 0.18, nx) + Math.PI / 2 : Math.PI / 2),
};

// 17. INFINITY / DOUBLE RING
const INFINITY_PATTERN: PatternSpec = {
  id: 'infinity',
  name: 'Infinity',
  paletteMain: ['cyan', 'green', 'yellow'],
  paletteAccent: ['orange', 'yellow'],
  paletteDetail: ['green'],
  sampleAt: (nx, nz) => {
    const rL = Math.hypot(nx + 0.44, nz);
    const rR = Math.hypot(nx - 0.44, nz);
    const inL = rL >= 0.18 && rL <= 0.58;
    const inR = rR >= 0.18 && rR <= 0.58;
    if (inL || inR) {
      return Math.abs(nx) < 0.20 ? 'accent' : 'main';
    }
    return null;
  },
  preferredAngle: (nx, nz) => {
    const cx = nx < 0 ? -0.44 : 0.44;
    return Math.atan2(nz, nx - cx) + Math.PI / 2;
  },
};

// 18. HOURGLASS
const HOURGLASS_PATTERN: PatternSpec = {
  id: 'hourglass',
  name: 'Hourglass',
  paletteMain: ['orange', 'yellow', 'cyan'],
  paletteAccent: ['green'],
  paletteDetail: ['yellow'],
  sampleAt: (nx, nz) => {
    if (Math.abs(nz) >= 0.66 && Math.abs(nz) <= 0.92 && Math.abs(nx) <= 0.86) return 'accent';
    const maxW = Math.max(0.22, Math.abs(nz) * 0.98);
    if (Math.abs(nz) <= 0.82 && Math.abs(nx) <= maxW) return 'main';
    return null;
  },
  preferredAngle: (_nx, nz) => (Math.abs(nz) > 0.66 ? 0 : Math.PI / 2),
};

// 19. CAT HEAD
const CAT_PATTERN: PatternSpec = {
  id: 'cat',
  name: 'Cat',
  paletteMain: ['orange', 'yellow', 'orange'],
  paletteAccent: ['green', 'cyan'],
  paletteDetail: ['cyan'],
  sampleAt: (nx, nz) => {
    if ((nx / 0.80) ** 2 + ((nz - 0.16) / 0.68) ** 2 <= 1) {
      if (Math.hypot(Math.abs(nx) - 0.30, nz - 0.02) <= 0.16) return 'accent';
      return 'main';
    }
    const leftEar: Array<[number, number]> = [[-0.72, -0.02], [-0.64, -0.92], [-0.12, -0.40]];
    const rightEar: Array<[number, number]> = [[0.72, -0.02], [0.64, -0.92], [0.12, -0.40]];
    if (pointInPolygon(nx, nz, leftEar) || pointInPolygon(nx, nz, rightEar)) {
      return nz < -0.58 ? 'detail' : 'main';
    }
    return null;
  },
  preferredAngle: (nx, nz) => Math.atan2(nz - 0.16, nx) + Math.PI / 2,
};

// 20. TROPHY CUP
const TROPHY_PATTERN: PatternSpec = {
  id: 'trophy',
  name: 'Trophy',
  paletteMain: ['yellow', 'yellow', 'orange'],
  paletteAccent: ['cyan', 'green'],
  paletteDetail: ['orange'],
  sampleAt: (nx, nz) => {
    if (nz >= -0.86 && nz <= 0.16 && Math.abs(nx) <= 0.78 - (nz + 0.86) * 0.38) {
      return Math.abs(nx) < 0.24 && nz > -0.55 && nz < -0.15 ? 'accent' : 'main';
    }
    const handleR = Math.hypot(Math.abs(nx) - 0.62, nz + 0.44);
    if (handleR >= 0.12 && handleR <= 0.34 && Math.abs(nx) > 0.46) return 'accent';
    if (nz > 0.16 && nz <= 0.58 && Math.abs(nx) <= 0.22) return 'main';
    if (nz > 0.58 && nz <= 0.90 && Math.abs(nx) <= 0.62) return 'accent';
    return null;
  },
  preferredAngle: (_nx, nz) => (nz > 0.58 ? 0 : Math.PI / 2),
};

export const LEVEL_PATTERNS: PatternSpec[] = [
  HEART_PATTERN,     // Level 1
  MOON_PATTERN,      // Level 2
  STAR_PATTERN,      // Level 3
  TREE_PATTERN,      // Level 4
  BUTTERFLY_PATTERN, // Level 5
  CROWN_PATTERN,     // Level 6
  FISH_PATTERN,      // Level 7
  DIAMOND_PATTERN,   // Level 8
  ROCKET_PATTERN,    // Level 9
  FLOWER_PATTERN,    // Level 10
  BANANA_PATTERN,    // Level 11
  APPLE_PATTERN,     // Level 12 (Default start level!)
  SMILEY_PATTERN,    // Level 13
  BOLT_PATTERN,      // Level 14
  SNOWMAN_PATTERN,   // Level 15
  ANCHOR_PATTERN,    // Level 16
  INFINITY_PATTERN,  // Level 17
  HOURGLASS_PATTERN, // Level 18
  CAT_PATTERN,       // Level 19
  TROPHY_PATTERN,    // Level 20
];

export function getPatternForLevel(levelNumber: number): PatternSpec {
  const idx = ((levelNumber - 1) % LEVEL_PATTERNS.length + LEVEL_PATTERNS.length) % LEVEL_PATTERNS.length;
  return LEVEL_PATTERNS[idx];
}

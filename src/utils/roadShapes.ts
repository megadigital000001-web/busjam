export type RoadShapeId =
  | 'triangle'
  | 'heart'
  | 'figure8'
  | 'diamond'
  | 'oval'
  | 'clover'
  | 'peanut'
  | 'star'
  | 'flyover'
  | 'arch';

export interface RoadTunnelCtrlSpec {
  /** Fractional control-point index on ringUV where tunnel entrance portal sits */
  startCtrl: number;
  /** Fractional control-point index on ringUV where tunnel exit portal sits */
  endCtrl: number;
  style?: 'stone' | 'snowbrick';
}

export interface RoadOverpassCtrlSpec {
  /** Fractional control-point index on ringUV where bridge approach ramp starts */
  startCtrl: number;
  /** Fractional control-point index on ringUV where bridge descent ramp ends */
  endCtrl: number;
  /** Peak vertical lift above road plane in world units */
  peakLift: number;
  /** Control-point index of the ground underpass crossing center underneath */
  underpassCtrl: number;
}

export interface RoadShapeSpec {
  id: RoadShapeId;
  name: string;
  /** Clockwise closed loop in road plane UV [0..1] x [0..1], index 0 at bottom-center */
  ringUV: Array<[number, number]>;
  /** Left feeder arm from merge junction (index 0) upward off-screen */
  leftFeederUV: Array<[number, number]>;
  /** Right feeder arm from merge junction (index 0) upward off-screen */
  rightFeederUV: Array<[number, number]>;
  /** Merge point UV on the ring for left feeder */
  leftMergeUV: [number, number];
  /** Merge point UV on the ring for right feeder */
  rightMergeUV: [number, number];
  /** Uses the user's exact PNG (/assets/aistudio/image_45302b30.png) when true */
  useStaticPng?: boolean;
  /** Optional 3D tunnels along segments of the closed loop */
  tunnels?: RoadTunnelCtrlSpec[];
  /** Optional 3D elevated bridge overpasses crossing ground underpasses */
  overpasses?: RoadOverpassCtrlSpec[];
}

function makeFeeders(
  leftMerge: [number, number],
  rightMerge: [number, number]
): {
  leftFeederUV: Array<[number, number]>;
  rightFeederUV: Array<[number, number]>;
} {
  const [lu, lv] = leftMerge;
  const [ru, rv] = rightMerge;
  return {
    leftFeederUV: [
      [lu - 0.012, lv + 0.012],
      [Math.max(0.08, lu - 0.075), lv - 0.028],
      [0.085, Math.max(0.28, lv - 0.12)],
      [0.048, Math.max(0.18, lv - 0.24)],
      [0.035, 0.36],
      [0.032, 0.20],
      [0.036, 0.05],
      [0.040, -0.35],
    ],
    rightFeederUV: [
      [ru + 0.012, rv + 0.012],
      [Math.min(0.92, ru + 0.075), rv - 0.028],
      [0.915, Math.max(0.28, rv - 0.12)],
      [0.950, Math.max(0.18, rv - 0.24)],
      [0.958, 0.34],
      [0.961, 0.18],
      [0.956, 0.04],
      [0.952, -0.35],
    ],
  };
}

// 1. User's Exact Rounded-Triangle Loop (image_45302b30.png)
const TRIANGLE_ROAD: RoadShapeSpec = {
  id: 'triangle',
  name: 'Triangle Loop',
  useStaticPng: true,
  ringUV: [
    [0.500, 0.898],
    [0.355, 0.881],
    [0.252, 0.790],
    [0.247, 0.700],
    [0.320, 0.570],
    [0.500, 0.425],
    [0.677, 0.572],
    [0.750, 0.700],
    [0.748, 0.790],
    [0.644, 0.880],
  ],
  leftFeederUV: [
    [0.238, 0.715],
    [0.175, 0.692],
    [0.105, 0.630],
    [0.052, 0.530],
    [0.035, 0.400],
    [0.031, 0.240],
    [0.036, 0.060],
    [0.040, -0.350],
  ],
  rightFeederUV: [
    [0.762, 0.715],
    [0.825, 0.688],
    [0.895, 0.620],
    [0.945, 0.520],
    [0.957, 0.360],
    [0.961, 0.200],
    [0.955, 0.040],
    [0.952, -0.350],
  ],
  leftMergeUV: [0.247, 0.700],
  rightMergeUV: [0.750, 0.700],
};

// 2. Heart Twin-Tunnel Loop (Default Level 12 — Twin snow-capped tunnels on upper heart lobes)
const HEART_LEFT_MERGE: [number, number] = [0.245, 0.585];
const HEART_RIGHT_MERGE: [number, number] = [0.755, 0.585];
const HEART_ROAD: RoadShapeSpec = {
  id: 'heart',
  name: 'Heart Tunnels',
  ringUV: [
    [0.500, 0.890], // 0: bottom tip
    [0.360, 0.815], // 1
    [0.255, 0.695], // 2
    HEART_LEFT_MERGE, // 3
    [0.245, 0.435], // 4: left lobe outer
    [0.345, 0.315], // 5: left lobe peak
    [0.455, 0.365], // 6
    [0.500, 0.440], // 7: center top dip
    [0.545, 0.365], // 8
    [0.655, 0.315], // 9: right lobe peak
    [0.755, 0.435], // 10: right lobe outer
    HEART_RIGHT_MERGE, // 11
    [0.745, 0.695], // 12
    [0.640, 0.815], // 13
  ],
  ...makeFeeders(HEART_LEFT_MERGE, HEART_RIGHT_MERGE),
  leftMergeUV: HEART_LEFT_MERGE,
  rightMergeUV: HEART_RIGHT_MERGE,
  tunnels: [
    { startCtrl: 3.9, endCtrl: 5.8, style: 'stone' },
    { startCtrl: 8.2, endCtrl: 10.1, style: 'stone' },
  ],
};

// 3. Figure-8 Underpass Crossing (Ground underpass NE + Elevated 3D Overpass Bridge SE)
const FIG8_LEFT_MERGE: [number, number] = [0.220, 0.768];
const FIG8_RIGHT_MERGE: [number, number] = [0.780, 0.768];
const FIGURE8_ROAD: RoadShapeSpec = {
  id: 'figure8',
  name: 'Figure-8 Underpass',
  ringUV: [
    [0.500, 0.892], // 0: bottom boarding center
    [0.340, 0.872], // 1
    FIG8_LEFT_MERGE, // 2
    [0.305, 0.655], // 3: approaching underpass
    [0.500, 0.550], // 4: GROUND UNDERPASS CENTER
    [0.695, 0.445], // 5: exiting underpass
    [0.765, 0.335], // 6: top-right lobe
    [0.640, 0.245], // 7
    [0.500, 0.232], // 8: top center
    [0.360, 0.245], // 9
    [0.235, 0.335], // 10: top-left lobe
    [0.305, 0.445], // 11: bridge ascent
    [0.500, 0.550], // 12: ELEVATED OVERPASS CENTER
    [0.695, 0.655], // 13: bridge descent
    FIG8_RIGHT_MERGE, // 14
    [0.660, 0.872], // 15
  ],
  ...makeFeeders(FIG8_LEFT_MERGE, FIG8_RIGHT_MERGE),
  leftMergeUV: FIG8_LEFT_MERGE,
  rightMergeUV: FIG8_RIGHT_MERGE,
  overpasses: [
    {
      startCtrl: 10.55,
      endCtrl: 13.45,
      peakLift: 1.12,
      underpassCtrl: 4,
    },
  ],
};

// 4. Rounded Diamond Loop
const DIAMOND_LEFT_MERGE: [number, number] = [0.230, 0.635];
const DIAMOND_RIGHT_MERGE: [number, number] = [0.770, 0.635];
const DIAMOND_ROAD: RoadShapeSpec = {
  id: 'diamond',
  name: 'Diamond Loop',
  ringUV: [
    [0.500, 0.895],
    [0.380, 0.820],
    [0.275, 0.720],
    DIAMOND_LEFT_MERGE,
    [0.295, 0.525],
    [0.415, 0.390],
    [0.500, 0.315],
    [0.585, 0.390],
    [0.705, 0.525],
    DIAMOND_RIGHT_MERGE,
    [0.725, 0.720],
    [0.620, 0.820],
  ],
  ...makeFeeders(DIAMOND_LEFT_MERGE, DIAMOND_RIGHT_MERGE),
  leftMergeUV: DIAMOND_LEFT_MERGE,
  rightMergeUV: DIAMOND_RIGHT_MERGE,
};

// 5. Twin-Tunnel Stadium Oval Track
const OVAL_LEFT_MERGE: [number, number] = [0.215, 0.650];
const OVAL_RIGHT_MERGE: [number, number] = [0.785, 0.650];
const OVAL_ROAD: RoadShapeSpec = {
  id: 'oval',
  name: 'Tunnel Oval',
  ringUV: [
    [0.500, 0.892], // 0
    [0.340, 0.885], // 1
    [0.235, 0.805], // 2
    OVAL_LEFT_MERGE, // 3
    [0.225, 0.495], // 4
    [0.340, 0.395], // 5
    [0.500, 0.382], // 6
    [0.660, 0.395], // 7
    [0.775, 0.495], // 8
    OVAL_RIGHT_MERGE, // 9
    [0.765, 0.805], // 10
    [0.660, 0.885], // 11
  ],
  ...makeFeeders(OVAL_LEFT_MERGE, OVAL_RIGHT_MERGE),
  leftMergeUV: OVAL_LEFT_MERGE,
  rightMergeUV: OVAL_RIGHT_MERGE,
  tunnels: [
    { startCtrl: 3.7, endCtrl: 5.4, style: 'snowbrick' },
    { startCtrl: 6.6, endCtrl: 8.3, style: 'snowbrick' },
  ],
};

// 6. Twin-Underpass Clover Interchange (TWO symmetric Overpass Bridges + Underpasses!)
const CLOVER_LEFT_MERGE: [number, number] = [0.235, 0.775];
const CLOVER_RIGHT_MERGE: [number, number] = [0.765, 0.775];
const CLOVER_ROAD: RoadShapeSpec = {
  id: 'clover',
  name: 'Clover Underpass',
  ringUV: [
    [0.500, 0.888], // 0: bottom boarding center
    [0.350, 0.870], // 1
    CLOVER_LEFT_MERGE, // 2
    [0.265, 0.660], // 3
    [0.350, 0.565], // 4: UNDERPASS 1
    [0.435, 0.470], // 5
    [0.385, 0.340], // 6: top-left loop
    [0.255, 0.350], // 7
    [0.245, 0.470], // 8: climbing Overpass 1
    [0.350, 0.565], // 9: OVERPASS 1 CENTER
    [0.500, 0.655], // 10: center ground dip
    [0.650, 0.565], // 11: OVERPASS 2 CENTER
    [0.755, 0.470], // 12: descending Overpass 2
    [0.745, 0.350], // 13: top-right loop
    [0.615, 0.340], // 14
    [0.565, 0.470], // 15
    [0.650, 0.565], // 16: UNDERPASS 2
    [0.735, 0.660], // 17
    CLOVER_RIGHT_MERGE, // 18
    [0.650, 0.870], // 19
  ],
  ...makeFeeders(CLOVER_LEFT_MERGE, CLOVER_RIGHT_MERGE),
  leftMergeUV: CLOVER_LEFT_MERGE,
  rightMergeUV: CLOVER_RIGHT_MERGE,
  overpasses: [
    {
      startCtrl: 8.05,
      endCtrl: 9.95,
      peakLift: 1.08,
      underpassCtrl: 4,
    },
    {
      startCtrl: 10.05,
      endCtrl: 11.95,
      peakLift: 1.08,
      underpassCtrl: 16,
    },
  ],
};

// 7. Pinched Peanut Loop
const PEANUT_LEFT_MERGE: [number, number] = [0.225, 0.730];
const PEANUT_RIGHT_MERGE: [number, number] = [0.775, 0.730];
const PEANUT_ROAD: RoadShapeSpec = {
  id: 'peanut',
  name: 'Peanut Loop',
  ringUV: [
    [0.500, 0.878],
    [0.355, 0.890],
    [0.242, 0.835],
    PEANUT_LEFT_MERGE,
    [0.315, 0.610],
    [0.248, 0.450],
    [0.345, 0.345],
    [0.500, 0.355],
    [0.655, 0.345],
    [0.752, 0.450],
    [0.685, 0.610],
    PEANUT_RIGHT_MERGE,
    [0.758, 0.835],
    [0.645, 0.890],
  ],
  ...makeFeeders(PEANUT_LEFT_MERGE, PEANUT_RIGHT_MERGE),
  leftMergeUV: PEANUT_LEFT_MERGE,
  rightMergeUV: PEANUT_RIGHT_MERGE,
};

// 8. Rounded 5-Point Star Loop
const STAR_LEFT_MERGE: [number, number] = [0.218, 0.595];
const STAR_RIGHT_MERGE: [number, number] = [0.782, 0.595];
const STAR_ROAD: RoadShapeSpec = {
  id: 'star',
  name: 'Star Loop',
  ringUV: [
    [0.500, 0.840],
    [0.340, 0.892],
    [0.335, 0.725],
    STAR_LEFT_MERGE,
    [0.370, 0.515],
    [0.500, 0.330],
    [0.630, 0.515],
    STAR_RIGHT_MERGE,
    [0.665, 0.725],
    [0.660, 0.892],
  ],
  ...makeFeeders(STAR_LEFT_MERGE, STAR_RIGHT_MERGE),
  leftMergeUV: STAR_LEFT_MERGE,
  rightMergeUV: STAR_RIGHT_MERGE,
};

// 9. Grand Horizontal Flyover Viaduct Overpass + Central Vertical Underpass
const FLY_LEFT_MERGE: [number, number] = [0.230, 0.745];
const FLY_RIGHT_MERGE: [number, number] = [0.770, 0.745];
const FLYOVER_ROAD: RoadShapeSpec = {
  id: 'flyover',
  name: 'Flyover Underpass',
  ringUV: [
    [0.500, 0.890], // 0: bottom center
    [0.335, 0.860], // 1
    FLY_LEFT_MERGE, // 2
    [0.370, 0.695], // 3
    [0.500, 0.635], // 4: approaching vertical underpass
    [0.500, 0.525], // 5: VERTICAL UNDERPASS CENTER
    [0.500, 0.395], // 6: exiting underpass north
    [0.370, 0.285], // 7: top-left loop
    [0.240, 0.360], // 8
    [0.240, 0.525], // 9: bridge west abutment
    [0.370, 0.525], // 10
    [0.500, 0.525], // 11: HORIZONTAL OVERPASS BRIDGE CENTER
    [0.630, 0.525], // 12
    [0.760, 0.525], // 13: bridge east abutment
    FLY_RIGHT_MERGE, // 14
    [0.665, 0.860], // 15
  ],
  ...makeFeeders(FLY_LEFT_MERGE, FLY_RIGHT_MERGE),
  leftMergeUV: FLY_LEFT_MERGE,
  rightMergeUV: FLY_RIGHT_MERGE,
  overpasses: [
    {
      startCtrl: 8.95,
      endCtrl: 13.05,
      peakLift: 1.12,
      underpassCtrl: 5,
    },
  ],
};

// 10. Grand Mountain Summit Tunnel Arch
const ARCH_LEFT_MERGE: [number, number] = [0.232, 0.725];
const ARCH_RIGHT_MERGE: [number, number] = [0.768, 0.725];
const ARCH_ROAD: RoadShapeSpec = {
  id: 'arch',
  name: 'Tunnel Arch',
  ringUV: [
    [0.500, 0.894], // 0
    [0.350, 0.886], // 1
    [0.245, 0.822], // 2
    ARCH_LEFT_MERGE, // 3
    [0.295, 0.590], // 4
    [0.355, 0.425], // 5
    [0.500, 0.295], // 6: summit
    [0.645, 0.425], // 7
    [0.705, 0.590], // 8
    ARCH_RIGHT_MERGE, // 9
    [0.755, 0.822], // 10
    [0.650, 0.886], // 11
  ],
  ...makeFeeders(ARCH_LEFT_MERGE, ARCH_RIGHT_MERGE),
  leftMergeUV: ARCH_LEFT_MERGE,
  rightMergeUV: ARCH_RIGHT_MERGE,
  tunnels: [{ startCtrl: 4.35, endCtrl: 7.65, style: 'stone' }],
};

export const ROAD_SHAPES: RoadShapeSpec[] = [
  TRIANGLE_ROAD, // 1 & 11 (Exact user PNG)
  HEART_ROAD,    // 2 & 12 (Default Level 12 — Twin Tunnels)
  FIGURE8_ROAD,  // 3 & 13 (Underpass + Overpass Crossing)
  DIAMOND_ROAD,  // 4 & 14 (Open)
  OVAL_ROAD,     // 5 & 15 (Twin Tunnels)
  CLOVER_ROAD,   // 6 & 16 (Twin Underpasses)
  PEANUT_ROAD,   // 7 & 17 (Open)
  STAR_ROAD,     // 8 & 18 (Open)
  FLYOVER_ROAD,  // 9 & 19 (Grand Viaduct Flyover Underpass)
  ARCH_ROAD,     // 10 & 20 (Grand Summit Tunnel)
];

export function getRoadShapeById(id: RoadShapeId): RoadShapeSpec {
  return ROAD_SHAPES.find((r) => r.id === id) ?? TRIANGLE_ROAD;
}

export function getRoadShapeForLevel(levelNumber: number): RoadShapeSpec {
  const idx = ((levelNumber - 1) % ROAD_SHAPES.length + ROAD_SHAPES.length) % ROAD_SHAPES.length;
  return ROAD_SHAPES[idx];
}

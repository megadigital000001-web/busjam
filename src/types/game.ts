import type { RoadShapeId } from '../utils/roadShapes';

export type BusColor = 'green' | 'cyan' | 'white' | 'orange' | 'yellow';

export type VehicleSize = 'car' | 'van' | 'bus';

export type RocketDesignId =
  | 'candy'
  | 'bubble'
  | 'retro'
  | 'shuttle'
  | 'kitty'
  | 'crown'
  | 'twinjet'
  | 'shark'
  | 'saucer'
  | 'starwand'
  | 'orbiter'
  | 'starwing'
  | 'voyager'
  | 'moonlander'
  | 'mothership';

export type CraftCategory = 'rocket' | 'spaceship';

export interface RocketDesignSpec {
  id: RocketDesignId;
  category: CraftCategory;
  name: string;
  tagline: string;
  spriteIndex: number;
}

export const ROCKET_DESIGNS: RocketDesignSpec[] = [
  { id: 'candy', category: 'rocket', name: 'Candy', tagline: 'Riveted porthole & crescent fins', spriteIndex: 0 },
  { id: 'bubble', category: 'rocket', name: 'Bubble Pod', tagline: 'Crystal cockpit dome & triple jets', spriteIndex: 1 },
  { id: 'retro', category: 'rocket', name: 'Retro Star', tagline: 'Antenna tip & glowing tripod pods', spriteIndex: 2 },
  { id: 'shuttle', category: 'rocket', name: 'Shuttle', tagline: 'Delta wings & twin side boosters', spriteIndex: 3 },
  { id: 'kitty', category: 'rocket', name: 'Kitty Pod', tagline: 'Cat-ear fins & wide visor glass', spriteIndex: 4 },
  { id: 'crown', category: 'rocket', name: 'Royal Crown', tagline: 'Golden crown & jewel gem window', spriteIndex: 5 },
  { id: 'twinjet', category: 'rocket', name: 'Twin Jet', tagline: 'Outrigger wing jets & bubble canopy', spriteIndex: 6 },
  { id: 'shark', category: 'rocket', name: 'Shark Fin', tagline: 'Curved shark crest & striped tail', spriteIndex: 7 },
  { id: 'saucer', category: 'rocket', name: 'UFO Saucer', tagline: 'Neon saucer ring & tripod boosters', spriteIndex: 8 },
  { id: 'starwand', category: 'rocket', name: 'Star Crest', tagline: 'Star-tipped wings & crystal nose', spriteIndex: 9 },
  { id: 'orbiter', category: 'spaceship', name: 'Astro Orbiter', tagline: 'Delta-wing space shuttle & triple engines', spriteIndex: 10 },
  { id: 'starwing', category: 'spaceship', name: 'Starwing Jet', tagline: 'Swept fighter wings & twin turbines', spriteIndex: 11 },
  { id: 'voyager', category: 'spaceship', name: 'Warp Cruiser', tagline: 'Saucer bridge & twin warp nacelles', spriteIndex: 12 },
  { id: 'moonlander', category: 'spaceship', name: 'Lunar Hopper', tagline: 'Gold foil descent hull & landing skids', spriteIndex: 13 },
  { id: 'mothership', category: 'spaceship', name: 'Hyper Carrier', tagline: 'Twin catamaran prows & warp ring', spriteIndex: 14 },
];

export interface ColorPalette {
  id: BusColor;
  label: string;
  body: string;
  bodyDark: string;
  roof: string;
  roofBorder: string;
  arrow: string;
  passengerShirt: string;
  passengerShade: string;
  badgeBg: string;
  badgeText: string;
}

export const COLOR_PALETTES: Record<BusColor, ColorPalette> = {
  green: {
    id: 'green',
    label: 'Lime',
    body: '#7ED91E',
    bodyDark: '#55A808',
    roof: '#9AF038',
    roofBorder: '#64BC12',
    arrow: '#FFFFFF',
    passengerShirt: '#86EA22',
    passengerShade: '#5BB00C',
    badgeBg: '#5CC914',
    badgeText: '#FFFFFF',
  },
  cyan: {
    id: 'cyan',
    label: 'Cyan',
    body: '#09D3F5',
    bodyDark: '#009AC4',
    roof: '#47E7FF',
    roofBorder: '#04B4D8',
    arrow: '#FFFFFF',
    passengerShirt: '#18DDFB',
    passengerShade: '#03A6C7',
    badgeBg: '#08BBE3',
    badgeText: '#FFFFFF',
  },
  white: {
    id: 'white',
    label: 'White',
    body: '#F8FAFC',
    bodyDark: '#CBD5E1',
    roof: '#FFFFFF',
    roofBorder: '#E2E8F0',
    arrow: '#1E293B',
    passengerShirt: '#FFFFFF',
    passengerShade: '#CBD5E1',
    badgeBg: '#F1F5F9',
    badgeText: '#0F172A',
  },
  orange: {
    id: 'orange',
    label: 'Orange',
    body: '#FF7D1A',
    bodyDark: '#CC5100',
    roof: '#FF9E4A',
    roofBorder: '#E66509',
    arrow: '#FFFFFF',
    passengerShirt: '#FF8626',
    passengerShade: '#D15B08',
    badgeBg: '#F26B11',
    badgeText: '#FFFFFF',
  },
  yellow: {
    id: 'yellow',
    label: 'Yellow',
    body: '#FFD60A',
    bodyDark: '#D9A000',
    roof: '#FFE84D',
    roofBorder: '#E5B800',
    arrow: '#1E293B',
    passengerShirt: '#FFE01B',
    passengerShade: '#D19E00',
    badgeBg: '#F5C400',
    badgeText: '#1E293B',
  },
};

export interface Point2D {
  x: number;
  z: number;
}

export interface Vehicle {
  id: string;
  color: BusColor;
  size: VehicleSize;
  capacity: number;
  boarded: number;
  x: number;
  z: number;
  angle: number;
  width: number;
  depth: number;
  state:
    | 'lot'
    | 'exiting'
    | 'slot'
    | 'waiting_pad'
    | 'taxi_to_pad'
    | 'erecting'
    | 'igniting'
    | 'launching'
    | 'gone';
  slotIndex: number | null;
  padIndex?: number | null;
  padTimer?: number;
  uprightProgress?: number;
  launchY?: number;
  bumpTimer: number;
  exitPath: Point2D[];
  exitProgress: number;
  departProgress: number;
  lastBoardTime: number;
}

export interface LaunchPad {
  index: number;
  x: number;
  z: number;
  vehicleId: string | null;
}

export interface Slot {
  index: number;
  x: number;
  z: number;
  angle: number;
  isVip: boolean;
  locked: boolean;
  unlockCost: number;
  vehicleId: string | null;
}

export interface Passenger {
  id: string;
  color: BusColor;
  lane: 'left' | 'right';
  // Feeder queue position (when waiting on top feeder arm)
  feederIndex: number;
  visualFeederPos: number;
  // Ring circulation state (when circulating inside the oval loop)
  ringRow: number; // integer row index 0..RING_ROWS-1 (relative to circulating ring offset)
  ringCol: number; // 0..3 across the 4-abreast road
  state: 'feeder' | 'ring' | 'hopping' | 'boarded';
  hopStart: Point2D;
  hopEnd: Point2D;
  hopProgress: number;
  targetVehicleId: string | null;
  stridePhase: number;
  isWalking: boolean;
  bobOffset: number;
}

export interface ExhaustParticle {
  x: number;
  y: number;
  z: number;
  scale: number;
  alpha: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface SlotBadgeInfo {
  slotIndex: number;
  screenX: number;
  screenY: number;
  remaining: number;
  color: BusColor;
}

export interface LevelData {
  levelNumber: number;
  patternName?: string;
  roadShapeId?: RoadShapeId;
  roadShapeName?: string;
  vehicles: Vehicle[];
  leftColors: BusColor[];
  rightColors: BusColor[];
  totalPassengers: number;
}

export type GameStatus = 'PLAYING' | 'PAUSED' | 'WON' | 'LOST';

export type BoosterType = 'airlift' | 'shuffle' | 'sort';

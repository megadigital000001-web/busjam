import tropicalBgUrl from '../assets/images/bg_spaceport_tropical.jpg';
import auroraBgUrl from '../assets/images/bg_v2_aurora_spaceport_1796468945403.jpg';
import lunarBgUrl from '../assets/images/bg_spaceport_lunar.jpg';
import marsBgUrl from '../assets/images/bg_v4_mars_clean_1796469062024.jpg';
import skyportBgUrl from '../assets/images/bg_v2_skyport_straight_1796468975739.jpg';
import classicFrostBgUrl from '../assets/images/winter_canal_backdrop_v2.jpg';

export type BackgroundId =
  | 'tropical'
  | 'aurora'
  | 'lunar'
  | 'mars'
  | 'skyport'
  | 'classic';

export interface SlotPadCoord {
  x: number;
  z: number;
  angle: number;
}

export interface BackgroundSpec {
  id: BackgroundId;
  name: string;
  tagline: string;
  imageUrl: string;
  hasDedicatedLaunchDeck: boolean;
  slotPads: SlotPadCoord[];
  frameGradient: string;
  glowColor: string;
}

function makeStraightSlotRow(xs: number[], z: number): SlotPadCoord[] {
  return xs.map((x) => ({ x, z, angle: -Math.PI / 2 }));
}

export const NEW_BACKGROUNDS: BackgroundSpec[] = [
  {
    id: 'tropical',
    name: 'Tropical Coast',
    tagline: '7 coastal launch bays & huge sandy courtyard',
    imageUrl: tropicalBgUrl,
    hasDedicatedLaunchDeck: true,
    slotPads: makeStraightSlotRow([-3.90, -2.60, -1.30, 0, 1.30, 2.60, 3.90], 1.77),
    frameGradient: 'from-[#063B59] via-[#0B5D7A] to-[#083344]',
    glowColor: '#38BDF8',
  },
  {
    id: 'aurora',
    name: 'Aurora Fjord',
    tagline: 'Nordic sky terrace & wide basalt courtyard',
    imageUrl: auroraBgUrl,
    hasDedicatedLaunchDeck: true,
    slotPads: makeStraightSlotRow([-3.90, -2.60, -1.30, 0, 1.30, 2.60, 3.90], 1.60),
    frameGradient: 'from-[#041C2C] via-[#09324A] to-[#071E33]',
    glowColor: '#34D399',
  },
  {
    id: 'lunar',
    name: 'Moonbase Alpha',
    tagline: '7 titanium orbital bays & wide steel deck',
    imageUrl: lunarBgUrl,
    hasDedicatedLaunchDeck: true,
    slotPads: makeStraightSlotRow([-4.35, -2.90, -1.45, 0, 1.45, 2.90, 4.35], 1.80),
    frameGradient: 'from-[#090E24] via-[#17224D] to-[#0B1229]',
    glowColor: '#60A5FA',
  },
  {
    id: 'mars',
    name: 'Mars Canyon',
    tagline: '7 copper canyon bays & spacious red plaza',
    imageUrl: marsBgUrl,
    hasDedicatedLaunchDeck: true,
    slotPads: makeStraightSlotRow([-4.50, -3.00, -1.50, 0, 1.50, 3.00, 4.50], 2.06),
    frameGradient: 'from-[#3B150E] via-[#692718] to-[#2E110C]',
    glowColor: '#FB923C',
  },
  {
    id: 'skyport',
    name: 'Skyport Clouds',
    tagline: '7 sapphire cloud bays & grand marble plaza',
    imageUrl: skyportBgUrl,
    hasDedicatedLaunchDeck: true,
    slotPads: makeStraightSlotRow([-4.50, -3.00, -1.50, 0, 1.50, 3.00, 4.50], 1.38),
    frameGradient: 'from-[#163666] via-[#24578F] to-[#132B52]',
    glowColor: '#7DD3FC',
  },
];

const CLASSIC_XS = [-3.90, -2.60, -1.30, 0, 1.30, 2.60, 3.90];
const CLASSIC_ZS = [1.86, 2.02, 2.12, 2.16, 2.12, 2.02, 1.86];
const CLASSIC_TILTS = [-0.24, -0.15, -0.07, 0, 0.07, 0.15, 0.24];

export const ALL_BACKGROUNDS: BackgroundSpec[] = [
  ...NEW_BACKGROUNDS,
  {
    id: 'classic',
    name: 'Classic Frost',
    tagline: 'Original snow canal courtyard & 7 pads',
    imageUrl: classicFrostBgUrl,
    hasDedicatedLaunchDeck: false,
    slotPads: CLASSIC_XS.map((x, i) => ({
      x,
      z: CLASSIC_ZS[i],
      angle: -Math.PI / 2 + CLASSIC_TILTS[i] * 0.65,
    })),
    frameGradient: 'from-[#071E36] via-[#0E3358] to-[#081F38]',
    glowColor: '#38BDF8',
  },
];

export function getBackgroundById(id: BackgroundId): BackgroundSpec {
  return ALL_BACKGROUNDS.find((b) => b.id === id) ?? NEW_BACKGROUNDS[0];
}

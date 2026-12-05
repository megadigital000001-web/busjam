import tropicalBgUrl from '../assets/images/bg_tropical_spaceport_1796467457010.jpg';
import auroraBgUrl from '../assets/images/bg_aurora_spaceport_1796467457784.jpg';
import lunarBgUrl from '../assets/images/bg_lunar_spaceport_1796467459054.jpg';
import marsBgUrl from '../assets/images/bg_mars_spaceport_1796467460082.jpg';
import skyportBgUrl from '../assets/images/bg_skyport_clouds_1796467459482.jpg';
import classicFrostBgUrl from '../assets/images/winter_canal_backdrop_v2.jpg';

export type BackgroundId =
  | 'tropical'
  | 'aurora'
  | 'lunar'
  | 'mars'
  | 'skyport'
  | 'classic';

export interface LaunchPadCoord {
  x: number;
  z: number;
}

export interface BackgroundSpec {
  id: BackgroundId;
  name: string;
  tagline: string;
  imageUrl: string;
  hasDedicatedLaunchDeck: boolean;
  launchPads: [LaunchPadCoord, LaunchPadCoord, LaunchPadCoord];
  frameGradient: string;
  glowColor: string;
}

export const NEW_BACKGROUNDS: BackgroundSpec[] = [
  {
    id: 'tropical',
    name: 'Tropical Coast',
    tagline: 'Turquoise lagoon & 3 coastal launch bays',
    imageUrl: tropicalBgUrl,
    hasDedicatedLaunchDeck: true,
    launchPads: [
      { x: -3.65, z: 4.75 },
      { x: 0.0, z: 4.75 },
      { x: 3.65, z: 4.75 },
    ],
    frameGradient: 'from-[#063B59] via-[#0B5D7A] to-[#083344]',
    glowColor: '#38BDF8',
  },
  {
    id: 'aurora',
    name: 'Aurora Fjord',
    tagline: 'Northern lights & amber-lit slate launch deck',
    imageUrl: auroraBgUrl,
    hasDedicatedLaunchDeck: true,
    launchPads: [
      { x: -3.57, z: 5.07 },
      { x: 0.0, z: 5.07 },
      { x: 3.69, z: 5.07 },
    ],
    frameGradient: 'from-[#041C2C] via-[#09324A] to-[#071E33]',
    glowColor: '#34D399',
  },
  {
    id: 'lunar',
    name: 'Moonbase Alpha',
    tagline: 'Earthrise craters & titanium hazard launch bays',
    imageUrl: lunarBgUrl,
    hasDedicatedLaunchDeck: true,
    launchPads: [
      { x: -3.66, z: 4.59 },
      { x: 0.0, z: 4.59 },
      { x: 3.66, z: 4.59 },
    ],
    frameGradient: 'from-[#090E24] via-[#17224D] to-[#0B1229]',
    glowColor: '#60A5FA',
  },
  {
    id: 'mars',
    name: 'Mars Canyon',
    tagline: 'Red mesas, biodomes & copper pad terrace',
    imageUrl: marsBgUrl,
    hasDedicatedLaunchDeck: true,
    launchPads: [
      { x: -3.64, z: 3.97 },
      { x: 0.0, z: 3.97 },
      { x: 3.64, z: 3.97 },
    ],
    frameGradient: 'from-[#3B150E] via-[#692718] to-[#2E110C]',
    glowColor: '#FB923C',
  },
  {
    id: 'skyport',
    name: 'Skyport Clouds',
    tagline: 'Floating islands & marble sapphire bays',
    imageUrl: skyportBgUrl,
    hasDedicatedLaunchDeck: true,
    launchPads: [
      { x: -3.58, z: 4.97 },
      { x: 0.0, z: 4.97 },
      { x: 3.63, z: 4.97 },
    ],
    frameGradient: 'from-[#163666] via-[#24578F] to-[#132B52]',
    glowColor: '#7DD3FC',
  },
];

export const ALL_BACKGROUNDS: BackgroundSpec[] = [
  ...NEW_BACKGROUNDS,
  {
    id: 'classic',
    name: 'Classic Frost',
    tagline: 'Original snow canal courtyard',
    imageUrl: classicFrostBgUrl,
    hasDedicatedLaunchDeck: false,
    launchPads: [
      { x: -2.85, z: 3.96 },
      { x: 0.0, z: 3.96 },
      { x: 2.85, z: 3.96 },
    ],
    frameGradient: 'from-[#071E36] via-[#0E3358] to-[#081F38]',
    glowColor: '#38BDF8',
  },
];

export function getBackgroundById(id: BackgroundId): BackgroundSpec {
  return ALL_BACKGROUNDS.find((b) => b.id === id) ?? NEW_BACKGROUNDS[0];
}

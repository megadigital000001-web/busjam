import * as THREE from 'three';
import { COLOR_PALETTES, Passenger, Slot, Vehicle } from '../types/game';
import {
  EXIT_GATE_X,
  EXIT_ROAD_Z,
  getFeederPosition3D,
  getRingPosition3D,
  ROAD_PLANE_H,
  ROAD_PLANE_W,
  ROAD_Z_BOTTOM,
  ROAD_Z_TOP,
} from './geometry3d';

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

function createRoadImageTexture(maxAnisotropy = 4): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 1280;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;

  const img = new Image();
  img.onload = () => {
    const w = img.naturalWidth || 1600;
    const h = img.naturalHeight || 1280;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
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
    tex.needsUpdate = true;
  };
  img.src = '/assets/aistudio/image_45302b30.png';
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



export interface EnvironmentHandles {
  roadTex: THREE.CanvasTexture;
  slotLockMeshes: Map<number, THREE.Mesh>;
  slotHitboxes: THREE.Mesh[];
}

export function buildEnvironment3D(
  scene: THREE.Scene,
  slots: Slot[],
  maxAnisotropy = 4
): EnvironmentHandles {
  const envGroup = new THREE.Group();
  const slotLockMeshes = new Map<number, THREE.Mesh>();
  const slotHitboxes: THREE.Mesh[] = [];

  // 1. Transparent Shadow-Catcher Ground over the 9:16 background image (for real bus/bay shadows)
  const shadowCatcher = new THREE.Mesh(
    new THREE.PlaneGeometry(20, 18),
    new THREE.ShadowMaterial({ opacity: 0.22 })
  );
  shadowCatcher.rotation.x = -Math.PI / 2;
  shadowCatcher.position.set(0, 0.04, 7.6);
  shadowCatcher.receiveShadow = true;
  envGroup.add(shadowCatcher);

  // 2. Dedicated Horizontal Exit Road BELOW the 7 Parking Bays (z = EXIT_ROAD_Z) + Right-Side EXIT Gate
  const exitRoadGroup = new THREE.Group();
  exitRoadGroup.position.set(0, 0.05, EXIT_ROAD_Z);

  const roadAsphalt = new THREE.Mesh(
    new THREE.PlaneGeometry(16.0, 0.96),
    new THREE.MeshStandardMaterial({
      color: 0x455068,
      roughness: 0.85,
      metalness: 0.04,
    })
  );
  roadAsphalt.rotation.x = -Math.PI / 2;
  roadAsphalt.receiveShadow = true;
  exitRoadGroup.add(roadAsphalt);

  // Cream-white raised curbs matching the upper road style
  const curbMat = new THREE.MeshStandardMaterial({ color: 0xefe8d8, roughness: 0.65 });
  const topCurb = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.09, 0.11), curbMat);
  topCurb.position.set(0, 0.04, -0.52);
  topCurb.receiveShadow = true;
  exitRoadGroup.add(topCurb);

  const botCurb = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.09, 0.11), curbMat);
  botCurb.position.set(0, 0.04, 0.52);
  botCurb.receiveShadow = true;
  exitRoadGroup.add(botCurb);

  // White dashed lane center markers
  const dashGeo = new THREE.PlaneGeometry(0.42, 0.07);
  const dashMat = new THREE.MeshBasicMaterial({
    color: 0xdbe5f5,
    transparent: true,
    opacity: 0.78,
  });
  for (let dx = -5.6; dx <= 3.1; dx += 0.88) {
    const dMesh = new THREE.Mesh(dashGeo, dashMat);
    dMesh.rotation.x = -Math.PI / 2;
    dMesh.position.set(dx, 0.01, 0);
    exitRoadGroup.add(dMesh);
  }

  // Painted "EXIT ->" pavement sign leading into the right exit gate
  const exitPaveCanvas = document.createElement('canvas');
  exitPaveCanvas.width = 256;
  exitPaveCanvas.height = 96;
  const epCtx = exitPaveCanvas.getContext('2d')!;
  epCtx.clearRect(0, 0, 256, 96);
  epCtx.fillStyle = '#4ADE80';
  epCtx.font = 'bold 54px "Fredoka", sans-serif';
  epCtx.textAlign = 'center';
  epCtx.textBaseline = 'middle';
  epCtx.fillText('EXIT ➔', 128, 50);
  const exitPaveTex = new THREE.CanvasTexture(exitPaveCanvas);
  exitPaveTex.colorSpace = THREE.SRGBColorSpace;
  const exitPaveMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1.55, 0.58),
    new THREE.MeshBasicMaterial({ map: exitPaveTex, transparent: true, opacity: 0.92 })
  );
  exitPaveMesh.rotation.x = -Math.PI / 2;
  exitPaveMesh.position.set(EXIT_GATE_X - 0.95, 0.015, 0);
  exitRoadGroup.add(exitPaveMesh);

  // Overhead 3D EXIT Arch Gate at x = EXIT_GATE_X
  const postMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 });
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5 });
  for (const pz of [-0.52, 0.52]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.95, 12), postMat);
    post.position.set(EXIT_GATE_X, 0.48, pz);
    post.castShadow = true;
    exitRoadGroup.add(post);

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.18), baseMat);
    plinth.position.set(EXIT_GATE_X, 0.06, pz);
    exitRoadGroup.add(plinth);
  }

  const signCanvas = document.createElement('canvas');
  signCanvas.width = 256;
  signCanvas.height = 96;
  const sCtx = signCanvas.getContext('2d')!;
  sCtx.fillStyle = '#16A34A';
  sCtx.fillRect(0, 0, 256, 96);
  sCtx.strokeStyle = '#FEF08A';
  sCtx.lineWidth = 10;
  sCtx.strokeRect(5, 5, 246, 86);
  sCtx.fillStyle = '#FFFFFF';
  sCtx.font = 'bold 52px "Fredoka", sans-serif';
  sCtx.textAlign = 'center';
  sCtx.textBaseline = 'middle';
  sCtx.fillText('EXIT →', 128, 50);
  const signTex = new THREE.CanvasTexture(signCanvas);
  signTex.colorSpace = THREE.SRGBColorSpace;

  const archBeam = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.14, 1.18),
    new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.4 })
  );
  archBeam.position.set(EXIT_GATE_X, 0.92, 0);
  archBeam.castShadow = true;
  exitRoadGroup.add(archBeam);

  const signBoard = new THREE.Mesh(
    new THREE.PlaneGeometry(1.18, 0.44),
    new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide })
  );
  signBoard.position.set(EXIT_GATE_X, 1.12, 0.02);
  signBoard.rotation.x = -Math.PI * 0.26;
  exitRoadGroup.add(signBoard);

  envGroup.add(exitRoadGroup);

  // 3. Exact Road Image Plane (/assets/aistudio/image_45302b30.png) with black background keyed out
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

  // 6. 7 Angled Parking Bays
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

  scene.add(envGroup);
  return {
    roadTex,
    slotLockMeshes,
    slotHitboxes,
  };
}

export interface VehicleMeshHandle {
  group: THREE.Group;
  arrowMesh: THREE.Mesh;
  seatHeads: THREE.Mesh[];
  hitbox: THREE.Mesh;
}

export function createVehicleGroup3D(v: Vehicle): VehicleMeshHandle {
  const pal = COLOR_PALETTES[v.color];
  const group = new THREE.Group();

  const w = v.width;
  const d = v.depth;

  const bodyMat = new THREE.MeshStandardMaterial({
    color: pal.body,
    roughness: 0.34,
    metalness: 0.08,
  });
  const bodyDarkMat = new THREE.MeshStandardMaterial({
    color: pal.bodyDark,
    roughness: 0.48,
    metalness: 0.06,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: pal.roof,
    roughness: 0.3,
    metalness: 0.05,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x162033,
    roughness: 0.12,
    metalness: 0.25,
  });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xfde047,
    emissiveIntensity: 0.6,
  });

  // 1. Lower Chassis Slab
  const baseGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(w, d, 0.11), {
    depth: 0.18,
    bevelEnabled: true,
    bevelSize: 0.025,
    bevelThickness: 0.025,
  });
  const baseMesh = new THREE.Mesh(baseGeo, bodyDarkMat);
  baseMesh.rotation.x = Math.PI / 2;
  baseMesh.position.y = 0.28;
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  group.add(baseMesh);

  // 2. Main Body Cabin
  const cabinGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(w * 0.96, d * 0.94, 0.1), {
    depth: 0.22,
    bevelEnabled: true,
    bevelSize: 0.025,
    bevelThickness: 0.025,
  });
  const cabinMesh = new THREE.Mesh(cabinGeo, bodyMat);
  cabinMesh.rotation.x = Math.PI / 2;
  cabinMesh.position.y = 0.48;
  cabinMesh.castShadow = true;
  cabinMesh.receiveShadow = true;
  group.add(cabinMesh);

  // 3. Raised Roof Deck
  const roofW = w * 0.72;
  const roofD = d * 0.74;
  const roofGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(roofW, roofD, 0.07), {
    depth: 0.05,
    bevelEnabled: true,
    bevelSize: 0.015,
    bevelThickness: 0.015,
  });
  const roofMesh = new THREE.Mesh(roofGeo, roofMat);
  roofMesh.rotation.x = Math.PI / 2;
  roofMesh.position.set(-w * 0.04, 0.54, 0);
  group.add(roofMesh);

  // 4. 4 Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.115, 0.115, 0.075, 10);
  const wheelPositions = [
    [w * 0.28, 0.115, d * 0.47],
    [w * 0.28, 0.115, -d * 0.47],
    [-w * 0.28, 0.115, d * 0.47],
    [-w * 0.28, 0.115, -d * 0.47],
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const wh = new THREE.Mesh(wheelGeo, wheelMat);
    wh.rotation.x = Math.PI / 2;
    wh.position.set(wx, wy, wz);
    group.add(wh);
  }

  // 5. Front Curved Windshield & Rear Window
  const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.18, d * 0.76), glassMat);
  frontGlass.position.set(w * 0.37, 0.43, 0);
  frontGlass.rotation.z = -0.35;
  group.add(frontGlass);

  const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, d * 0.68), glassMat);
  rearGlass.position.set(-w * 0.44, 0.42, 0);
  group.add(rearGlass);

  // 6. Individual Side Window Panes along both flanks (matching the video!)
  const winCount = v.size === 'car' ? 2 : v.size === 'van' ? 3 : 4;
  const winW = (w * 0.56) / winCount - 0.04;
  const sideWinGeo = new THREE.BoxGeometry(winW, 0.11, d * 0.99);
  for (let i = 0; i < winCount; i++) {
    const wx = -w * 0.27 + ((i + 0.5) / winCount) * (w * 0.56);
    const winMesh = new THREE.Mesh(sideWinGeo, glassMat);
    winMesh.position.set(wx, 0.40, 0);
    group.add(winMesh);
  }

  // 7. Headlights on Front Bumper (+X)
  const hlGeo = new THREE.SphereGeometry(0.045, 8, 6);
  const hlL = new THREE.Mesh(hlGeo, headlightMat);
  hlL.position.set(w * 0.49, 0.22, -d * 0.3);
  const hlR = new THREE.Mesh(hlGeo, headlightMat);
  hlR.position.set(w * 0.49, 0.22, d * 0.3);
  group.add(hlL, hlR);

  // 8. Crisp Raised Directional Arrow on Roof (points +X)
  const arrowShape = new THREE.Shape();
  const al = Math.min(0.30, roofW * 0.37);
  const aw = 0.06;
  const hw = 0.15;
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
  arrowMesh.position.set(-w * 0.04, 0.57, 0);
  group.add(arrowMesh);

  // 9. Seated Passenger Heads on Roof (shown once parked in slot)
  const seatHeads: THREE.Mesh[] = [];
  const cols = v.size === 'car' ? 2 : v.size === 'van' ? 3 : 4;
  const seatMat = new THREE.MeshStandardMaterial({ color: pal.passengerShirt, roughness: 0.4 });
  const seatGeo = new THREE.SphereGeometry(0.075, 8, 6);
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < 2; r++) {
      const sx = -w * 0.04 + ((c + 0.5) / cols - 0.5) * (roofW * 0.78);
      const sz = (r === 0 ? -1 : 1) * (roofD * 0.24);
      const head = new THREE.Mesh(seatGeo, seatMat);
      head.position.set(sx, 0.58, sz);
      head.visible = false;
      group.add(head);
      seatHeads.push(head);
    }
  }

  // 10. Invisible Raycast Hitbox
  const hitbox = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.14, 0.75, d + 0.14),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitbox.position.y = 0.34;
  hitbox.userData = { vehicleId: v.id };
  group.add(hitbox);

  group.position.set(v.x, 0.05, v.z);
  group.rotation.y = -v.angle;

  return { group, arrowMesh, seatHeads, hitbox };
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
      _pos.set(px, p.state === 'hopping' ? 0.18 : 0.155, pz);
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

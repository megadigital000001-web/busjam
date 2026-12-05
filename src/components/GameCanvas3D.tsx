import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  BusColor,
  COLOR_PALETTES,
  ExhaustParticle,
  GameStatus,
  LaunchPad,
  LevelData,
  Passenger,
  RocketDesignId,
  Slot,
  SlotBadgeInfo,
  Vehicle,
} from '../types/game';
import {
  buildExitPath3D,
  buildTaxiToPadPath3D,
  CAMERA_FOV,
  CAMERA_POS,
  CAMERA_TARGET,
  createInitialLaunchPads3D,
  createInitialSlots3D,
  getFeederPosition3D,
  getPolylineLength3D,
  getRingPosition3D,
  isVehiclePathClear3D,
  LEFT_MERGE_FRAC,
  RIGHT_MERGE_FRAC,
  RING_COLS,
  RING_ROWS,
  samplePolyline3D,
  setActiveRoadShape3D,
} from '../utils/geometry3d';
import {
  buildEnvironment3D,
  createVehicleGroup3D,
  disposeGroupChildren,
  EnvironmentHandles,
  LaunchSmokePool3D,
  PassengerCrowd3D,
  updateRoadStructures,
  updateRoadTexture,
  VehicleMeshHandle,
} from '../utils/meshes3d';
import { setGridSpriteFrame } from '../utils/rocketSprites';
import { sound } from '../utils/sound';

export interface GameCanvasHandle {
  applyShuffle: () => boolean;
  applySortQueue: () => boolean;
  unlockSlot: (slotIndex: number) => void;
}

interface GameCanvas3DProps {
  levelData: LevelData;
  status: GameStatus;
  rocketDesign: RocketDesignId;
  hasDedicatedLaunchDeck: boolean;
  launchPadCoords: ReadonlyArray<{ x: number; z: number }>;
  airliftMode: boolean;
  onCancelAirlift: () => void;
  onAirliftUsed: () => void;
  onUnlockSlotRequest: (slotIndex: number, cost: number) => void;
  onProgressChange: (boarded: number, total: number) => void;
  onWin: () => void;
  onLose: () => void;
  onToast: (msg: string) => void;
}

const _projVec = new THREE.Vector3();
const _exPos = new THREE.Vector3();
const _exQuat = new THREE.Quaternion();
const _exScale = new THREE.Vector3();
const _exMat = new THREE.Matrix4();

export const GameCanvas3D = React.forwardRef<GameCanvasHandle, GameCanvas3DProps>(
  (
    {
      levelData,
      status,
      rocketDesign,
      hasDedicatedLaunchDeck,
      launchPadCoords,
      airliftMode,
      onCancelAirlift,
      onAirliftUsed,
      onUnlockSlotRequest,
      onProgressChange,
      onWin,
      onLose,
      onToast,
    },
    ref
  ) => {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [slotBadges, setSlotBadges] = useState<SlotBadgeInfo[]>([]);
    const [contextLost, setContextLost] = useState(false);

    const simRef = useRef<{
      vehicles: Vehicle[];
      slots: Slot[];
      launchPads: LaunchPad[];
      passengers: Passenger[];
      ringGrid: (Passenger | null)[][];
      ringPhase: number;
      exhaust: ExhaustParticle[];
      vehicleMeshes: Map<string, VehicleMeshHandle>;
      vehicleGroupRoot: THREE.Group | null;
      envHandles: EnvironmentHandles | null;
      crowd: PassengerCrowd3D | null;
      smokePool: LaunchSmokePool3D | null;
      exhaustInstanced: THREE.InstancedMesh | null;
      camera: THREE.PerspectiveCamera | null;
      busBoardCooldown: Map<string, number>;
      stuckTimer: number;
      finished: boolean;
      time: number;
      lastReportedBoarded: number;
      lastBadgeHash: string;
    }>({
      vehicles: [],
      slots: createInitialSlots3D(),
      launchPads: createInitialLaunchPads3D(launchPadCoords),
      passengers: [],
      ringGrid: Array.from({ length: RING_ROWS }, () => Array(RING_COLS).fill(null)),
      ringPhase: 0,
      exhaust: [],
      vehicleMeshes: new Map(),
      vehicleGroupRoot: null,
      envHandles: null,
      crowd: null,
      smokePool: null,
      exhaustInstanced: null,
      camera: null,
      busBoardCooldown: new Map(),
      stuckTimer: 0,
      finished: false,
      time: 0,
      lastReportedBoarded: -1,
      lastBadgeHash: '',
    });

    const propsRef = useRef({
      status,
      rocketDesign,
      hasDedicatedLaunchDeck,
      launchPadCoords,
      airliftMode,
      onCancelAirlift,
      onAirliftUsed,
      onUnlockSlotRequest,
      onProgressChange,
      onWin,
      onLose,
      onToast,
    });
    propsRef.current = {
      status,
      rocketDesign,
      hasDedicatedLaunchDeck,
      launchPadCoords,
      airliftMode,
      onCancelAirlift,
      onAirliftUsed,
      onUnlockSlotRequest,
      onProgressChange,
      onWin,
      onLose,
      onToast,
    };

    const applyLaunchPadLayout = (
      coords: ReadonlyArray<{ x: number; z: number }>,
      dedicatedDeck: boolean
    ) => {
      const sim = simRef.current;
      for (let i = 0; i < sim.launchPads.length; i++) {
        const c = coords[i];
        if (!c) continue;
        sim.launchPads[i].x = c.x;
        sim.launchPads[i].z = c.z;
      }

      if (sim.envHandles) {
        sim.envHandles.launchZoneApronGroup.visible = !dedicatedDeck;
        for (const padHandle of sim.envHandles.launchPads) {
          const c = coords[padHandle.index];
          if (c) {
            padHandle.group.position.set(c.x, 0.03, c.z);
          }
          padHandle.plinthMesh.visible = !dedicatedDeck;
          padHandle.deckDisc.visible = !dedicatedDeck;
          padHandle.ringMesh.position.y = dedicatedDeck ? 0.025 : 0.14;
          const ringScale = dedicatedDeck ? 1.22 : 1.0;
          padHandle.ringMesh.scale.set(ringScale, ringScale, 1);
        }
      }

      for (const v of sim.vehicles) {
        if (v.padIndex === null || v.padIndex === undefined) continue;
        const pad = sim.launchPads[v.padIndex];
        if (!pad) continue;
        if (v.state === 'erecting' || v.state === 'igniting' || v.state === 'launching') {
          v.x = pad.x;
          v.z = pad.z;
        } else if (v.state === 'taxi_to_pad' && v.exitPath.length >= 2) {
          const start = v.exitPath[0];
          const dx = pad.x - start.x;
          const stepSign = Math.abs(dx) < 0.05 ? 1 : Math.sign(dx);
          v.exitPath[v.exitPath.length - 2] = { x: pad.x - stepSign * 0.45, z: pad.z };
          v.exitPath[v.exitPath.length - 1] = { x: pad.x, z: pad.z };
        }
      }
    };

    const syncLevelToScene = (data: LevelData) => {
      const roadShapeId = data.roadShapeId ?? 'triangle';
      setActiveRoadShape3D(roadShapeId);

      const sim = simRef.current;
      for (const h of sim.vehicleMeshes.values()) {
        h.flameTex.dispose();
      }
      const root = sim.vehicleGroupRoot;
      if (root) {
        disposeGroupChildren(root);
      }
      sim.vehicleMeshes.clear();
      sim.smokePool?.clear();

      const vehicles: Vehicle[] = data.vehicles.map((v) => ({
        ...v,
        padIndex: null,
        padTimer: 0,
        uprightProgress: 0,
        launchY: 0.12,
      }));
      const slots = createInitialSlots3D();
      const launchPads = createInitialLaunchPads3D(propsRef.current.launchPadCoords);

      if (sim.envHandles) {
        updateRoadTexture(sim.envHandles.roadTex, roadShapeId);
        updateRoadStructures(sim.envHandles.roadStructuresGroup, roadShapeId);
        for (const slot of slots) {
          const lockMesh = sim.envHandles.slotLockMeshes.get(slot.index);
          if (lockMesh) lockMesh.visible = slot.locked;
        }
        for (const padHandle of sim.envHandles.launchPads) {
          padHandle.clampArm.rotation.y = 0.85;
          padHandle.holoSprite.visible = false;
          padHandle.ringMat.color.setHex(0x22d3ee);
          padHandle.ringMat.emissive.setHex(0x0ea5e9);
          padHandle.ringMat.emissiveIntensity = 0.65;
          padHandle.beaconMat.color.setHex(0x4ade80);
          padHandle.beaconMat.emissive.setHex(0x22c55e);
        }
      }

      if (root) {
        for (const v of vehicles) {
          const handle = createVehicleGroup3D(v, propsRef.current.rocketDesign);
          sim.vehicleMeshes.set(v.id, handle);
          root.add(handle.group);
        }
      }

      // All passengers start in the Left & Right feeders and stream smoothly into the circulating loop!
      const passengers: Passenger[] = [];
      data.leftColors.forEach((color, idx) => {
        passengers.push({
          id: `p_L_${idx}`,
          color,
          lane: 'left',
          feederIndex: idx,
          visualFeederPos: idx + 8,
          ringRow: -1,
          ringCol: 0,
          state: 'feeder',
          hopStart: { x: 0, z: 0 },
          hopEnd: { x: 0, z: 0 },
          hopProgress: 1,
          targetVehicleId: null,
          stridePhase: (idx * 0.85) % (Math.PI * 2),
          isWalking: true,
          bobOffset: (idx * 1.37) % (Math.PI * 2),
        });
      });

      data.rightColors.forEach((color, idx) => {
        passengers.push({
          id: `p_R_${idx}`,
          color,
          lane: 'right',
          feederIndex: idx,
          visualFeederPos: idx + 8,
          ringRow: -1,
          ringCol: 0,
          state: 'feeder',
          hopStart: { x: 0, z: 0 },
          hopEnd: { x: 0, z: 0 },
          hopProgress: 1,
          targetVehicleId: null,
          stridePhase: (idx * 1.15) % (Math.PI * 2),
          isWalking: true,
          bobOffset: (idx * 1.73) % (Math.PI * 2),
        });
      });

      sim.vehicles = vehicles;
      sim.slots = slots;
      sim.launchPads = launchPads;
      applyLaunchPadLayout(
        propsRef.current.launchPadCoords,
        propsRef.current.hasDedicatedLaunchDeck
      );
      sim.passengers = passengers;
      sim.ringGrid = Array.from({ length: RING_ROWS }, () => Array(RING_COLS).fill(null));
      sim.ringPhase = 0;
      sim.exhaust = [];
      sim.busBoardCooldown.clear();
      sim.stuckTimer = 0;
      sim.finished = false;
      sim.lastReportedBoarded = 0;
      sim.lastBadgeHash = '';
      setSlotBadges([]);
      onProgressChange(0, data.totalPassengers);
    };

    useEffect(() => {
      syncLevelToScene(levelData);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [levelData]);

    // Live-swap all 3D rocket meshes in-place when user picks a new Rocket Design!
    useEffect(() => {
      const sim = simRef.current;
      const root = sim.vehicleGroupRoot;
      if (!root || sim.vehicles.length === 0) return;

      for (const h of sim.vehicleMeshes.values()) {
        h.flameTex.dispose();
      }
      disposeGroupChildren(root);
      sim.vehicleMeshes.clear();

      for (const v of sim.vehicles) {
        const handle = createVehicleGroup3D(v, rocketDesign);
        handle.group.visible = v.state !== 'gone';
        handle.group.position.set(v.x, v.launchY ?? 0.05, v.z);
        handle.group.rotation.y = -v.angle;
        const pitch = ((v.uprightProgress ?? 0) * Math.PI) / 2;
        handle.rocketPivot.rotation.z = pitch;
        handle.rocketPivot.position.y = 0.35 + (v.uprightProgress ?? 0) * 0.44;
        handle.sledGroup.visible = v.state !== 'igniting' && v.state !== 'launching' && v.state !== 'gone';
        handle.arrowMesh.visible = v.state === 'lot' || v.state === 'exiting';
        handle.flameGroup.visible = v.state === 'igniting' || v.state === 'launching';
        handle.seatHeads.forEach((head, idx) => {
          head.visible = idx < v.boarded;
        });
        sim.vehicleMeshes.set(v.id, handle);
        root.add(handle.group);
      }
    }, [rocketDesign]);

    useEffect(() => {
      applyLaunchPadLayout(launchPadCoords, hasDedicatedLaunchDeck);
    }, [launchPadCoords, hasDedicatedLaunchDeck]);

    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = (() => {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      })();

      const renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.92;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      const width = container.clientWidth || 450;
      const height = container.clientHeight || 800;
      renderer.setSize(width, height);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.touchAction = 'none';
      container.appendChild(renderer.domElement);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

      const scene = new THREE.Scene();
      scene.background = null;
      scene.environmentIntensity = 0.28;

      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTexture;
      pmremGenerator.dispose();

      const camera = new THREE.PerspectiveCamera(CAMERA_FOV, width / height, 0.5, 100);
      camera.position.set(CAMERA_POS.x, CAMERA_POS.y, CAMERA_POS.z);
      camera.lookAt(CAMERA_TARGET.x, CAMERA_TARGET.y, CAMERA_TARGET.z);
      simRef.current.camera = camera;

      const hemi = new THREE.HemisphereLight(0xd8eeff, 0x7a9cc6, 0.65);
      scene.add(hemi);

      const sun = new THREE.DirectionalLight(0xfff4e0, 0.95);
      sun.position.set(8, 24, 11);
      sun.castShadow = !isSoftwareGl;
      sun.shadow.mapSize.width = 1024;
      sun.shadow.mapSize.height = 1024;
      sun.shadow.camera.near = 4;
      sun.shadow.camera.far = 48;
      const d = 14;
      sun.shadow.camera.left = -d;
      sun.shadow.camera.right = d;
      sun.shadow.camera.top = d;
      sun.shadow.camera.bottom = -d;
      sun.shadow.bias = -0.0006;
      sun.shadow.normalBias = 0.025;
      scene.add(sun);

      const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.22);
      rimLight.position.set(-10, 12, -14);
      scene.add(rimLight);

      const envHandles = buildEnvironment3D(
        scene,
        simRef.current.slots,
        renderer.capabilities.getMaxAnisotropy()
      );
      simRef.current.envHandles = envHandles;
      applyLaunchPadLayout(
        propsRef.current.launchPadCoords,
        propsRef.current.hasDedicatedLaunchDeck
      );

      const vehicleGroupRoot = new THREE.Group();
      scene.add(vehicleGroupRoot);
      simRef.current.vehicleGroupRoot = vehicleGroupRoot;

      const crowd = new PassengerCrowd3D(scene, 600);
      simRef.current.crowd = crowd;

      const smokePool = new LaunchSmokePool3D(scene, 36);
      simRef.current.smokePool = smokePool;

      const exhaustGeo = new THREE.SphereGeometry(0.14, 8, 6);
      const exhaustMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.78,
      });
      const exhaustInstanced = new THREE.InstancedMesh(exhaustGeo, exhaustMat, 96);
      exhaustInstanced.frustumCulled = false;
      exhaustInstanced.count = 0;
      scene.add(exhaustInstanced);
      simRef.current.exhaustInstanced = exhaustInstanced;

      syncLevelToScene(levelData);

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      const raycaster = new THREE.Raycaster();
      const pointerNDC = new THREE.Vector2();

      const getPointerNDC = (clientX: number, clientY: number) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      };

      const onPointerDown = (e: PointerEvent) => {
        const p = propsRef.current;
        const sim = simRef.current;
        if (p.status !== 'PLAYING' || sim.finished) return;

        getPointerNDC(e.clientX, e.clientY);
        raycaster.setFromCamera(pointerNDC, camera);

        // 1. Locked slot click
        if (sim.envHandles) {
          const slotHits = raycaster.intersectObjects(sim.envHandles.slotHitboxes, false);
          if (slotHits.length > 0) {
            const slotIndex = slotHits[0].object.userData.slotIndex as number;
            const slot = sim.slots[slotIndex];
            if (slot && slot.locked) {
              sound.playTapBus();
              p.onUnlockSlotRequest(slot.index, slot.unlockCost);
              return;
            }
          }
        }

        // 2. Lot vehicle click
        const lotVehicles = sim.vehicles.filter((v) => v.state === 'lot');
        const hitboxes: THREE.Object3D[] = [];
        for (const v of lotVehicles) {
          const handle = sim.vehicleMeshes.get(v.id);
          if (handle) hitboxes.push(handle.hitbox);
        }

        const hits = raycaster.intersectObjects(hitboxes, false);
        if (hits.length === 0) {
          if (p.airliftMode) p.onCancelAirlift();
          return;
        }

        const vid = hits[0].object.userData.vehicleId as string;
        const tapped = sim.vehicles.find((v) => v.id === vid);
        if (!tapped || tapped.state !== 'lot') return;

        const openSlots = sim.slots.filter((s) => !s.locked && s.vehicleId === null);
        const targetSlot = openSlots.find((s) => !s.isVip) || openSlots[0] || null;

        if (!targetSlot) {
          tapped.bumpTimer = 0.22;
          sound.playBlocked();
          p.onToast('Parking dock is full!');
          return;
        }

        if (p.airliftMode) {
          targetSlot.vehicleId = tapped.id;
          tapped.slotIndex = targetSlot.index;
          tapped.state = 'exiting';
          tapped.exitPath = [
            { x: tapped.x, z: tapped.z },
            { x: targetSlot.x, z: targetSlot.z + 1.5 },
            { x: targetSlot.x, z: targetSlot.z },
          ];
          tapped.exitProgress = 0;
          sound.playBooster();
          p.onAirliftUsed();
          return;
        }

        const clearance = isVehiclePathClear3D(tapped, lotVehicles);
        if (clearance.clear) {
          targetSlot.vehicleId = tapped.id;
          tapped.slotIndex = targetSlot.index;
          tapped.state = 'exiting';
          tapped.exitPath = buildExitPath3D(tapped, targetSlot);
          tapped.exitProgress = 0;
          sound.playTapBus();
        } else {
          tapped.bumpTimer = 0.22;
          sound.playBlocked();
        }
      };

      renderer.domElement.addEventListener('pointerdown', onPointerDown);

      const resizeObserver = new ResizeObserver(() => {
        const w = container.clientWidth;
        const h = container.clientHeight;
        if (w <= 0 || h <= 0) return;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      });
      resizeObserver.observe(container);

      let frameId = 0;
      let lastNow = performance.now();
      let disposed = false;

      function afterDraw(cb: () => void) {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      }

      function feedMergePoint(
        sim: typeof simRef.current,
        lane: 'left' | 'right',
        mergeFrac: number
      ) {
        // Determine which integer ring row is passing through the merge junction right now
        const targetRowF = ((mergeFrac * RING_ROWS - sim.ringPhase) % RING_ROWS + RING_ROWS) % RING_ROWS;
        const baseRow = Math.floor(targetRowF);
        const candidateRows = [baseRow, (baseRow + 1) % RING_ROWS];

        const waiting = sim.passengers
          .filter(
            (p) =>
              p.state === 'feeder' &&
              p.lane === lane &&
              p.visualFeederPos <= p.feederIndex + 2.5
          )
          .sort((a, b) => a.feederIndex - b.feederIndex);

        if (waiting.length === 0) return;

        let enteredAny = false;
        for (const rIdx of candidateRows) {
          for (let col = 0; col < RING_COLS; col++) {
            if (sim.ringGrid[rIdx][col] === null && waiting.length > 0) {
              const front = waiting.shift()!;
              const fPos = getFeederPosition3D(lane, front.visualFeederPos, front.feederIndex);
              front.hopStart = { x: fPos.x, z: fPos.z };
              front.hopProgress = 0;
              front.targetVehicleId = null;
              front.state = 'ring';
              front.ringRow = rIdx;
              front.ringCol = col;
              front.isWalking = true;
              sim.ringGrid[rIdx][col] = front;
              enteredAny = true;
            }
          }
        }

        if (enteredAny) {
          // Re-index remaining passengers in this feeder so they slide down smoothly
          const rest = sim.passengers
            .filter((p) => p.state === 'feeder' && p.lane === lane)
            .sort((a, b) => a.feederIndex - b.feederIndex);
          rest.forEach((p, idx) => {
            p.feederIndex = idx;
          });
        }
      }

      function assignRocketToLaunchPad(sim: typeof simRef.current, rocket: Vehicle): boolean {
        const freePads = sim.launchPads.filter((lp) => lp.vehicleId === null);
        if (freePads.length === 0) {
          rocket.state = 'waiting_pad';
          return false;
        }
        // Pick closest open launch pad
        freePads.sort((a, b) => Math.abs(a.x - rocket.x) - Math.abs(b.x - rocket.x));
        const pad = freePads[0];
        pad.vehicleId = rocket.id;
        rocket.padIndex = pad.index;
        rocket.state = 'taxi_to_pad';
        rocket.departProgress = 0;
        const originSlot: Slot =
          rocket.slotIndex !== null
            ? sim.slots[rocket.slotIndex]
            : {
                index: -1,
                x: rocket.x,
                z: rocket.z,
                angle: rocket.angle,
                isVip: false,
                locked: false,
                unlockCost: 0,
                vehicleId: null,
              };
        rocket.exitPath = buildTaxiToPadPath3D(originSlot, pad);
        return true;
      }

      function tick() {
        if (disposed) return;
        const now = performance.now();
        const dt = Math.min(0.05, (now - lastNow) / 1000);
        lastNow = now;

        const sim = simRef.current;
        const p = propsRef.current;

        if (p.status === 'PLAYING' && !sim.finished) {
          sim.time += dt;

          // Continuously circulate the closed passenger road loop clockwise
          sim.ringPhase = (sim.ringPhase + dt * 3.8) % RING_ROWS;

          // 1. Update rockets (lot -> boarding cradle -> taxi to launch pad -> stand upright -> ignite -> launch skyward & disappear!)
          for (const v of sim.vehicles) {
            const handle = sim.vehicleMeshes.get(v.id);
            if (!handle) continue;

            if (v.bumpTimer > 0) {
              v.bumpTimer = Math.max(0, v.bumpTimer - dt);
            }

            if (v.state === 'exiting') {
              v.exitProgress += dt * 1.95;
              if (Math.random() < 0.65) {
                sim.exhaust.push({
                  x: v.x - Math.cos(v.angle) * (v.width * 0.52),
                  y: 0.25,
                  z: v.z - Math.sin(v.angle) * (v.width * 0.52),
                  scale: 0.7 + Math.random() * 0.4,
                  alpha: 0.8,
                  vx: (Math.random() - 0.5) * 0.4,
                  vy: 0.35,
                  vz: (Math.random() - 0.5) * 0.4,
                });
              }

              if (v.exitProgress >= 1) {
                const slot = sim.slots[v.slotIndex!];
                v.x = slot.x;
                v.z = slot.z;
                v.angle = slot.angle;
                v.state = 'slot';
                handle.arrowMesh.visible = false;
              } else {
                const sample = samplePolyline3D(v.exitPath, v.exitProgress);
                v.x = sample.x;
                v.z = sample.z;
                v.angle = sample.angle;
              }
            } else if (v.state === 'waiting_pad') {
              assignRocketToLaunchPad(sim, v);
            } else if (v.state === 'taxi_to_pad') {
              const pathLen = Math.max(2.6, getPolylineLength3D(v.exitPath));
              v.departProgress += (dt * 6.4) / pathLen;
              if (Math.random() < 0.55) {
                sim.exhaust.push({
                  x: v.x - Math.cos(v.angle) * (v.width * 0.52),
                  y: 0.24,
                  z: v.z - Math.sin(v.angle) * (v.width * 0.52),
                  scale: 0.65 + Math.random() * 0.35,
                  alpha: 0.75,
                  vx: (Math.random() - 0.5) * 0.35,
                  vy: 0.32,
                  vz: (Math.random() - 0.5) * 0.35,
                });
              }

              if (v.departProgress >= 1) {
                const pad = sim.launchPads[v.padIndex ?? 1];
                v.x = pad.x;
                v.z = pad.z;
                v.state = 'erecting';
                v.uprightProgress = 0;
                v.padTimer = 0;
                sound.playRocketErect();
              } else {
                const sample = samplePolyline3D(v.exitPath, v.departProgress);
                v.x = sample.x;
                v.z = sample.z;
                v.angle = sample.angle;
              }
            } else if (v.state === 'erecting') {
              // Smoothly rotate rocket upright (0 -> PI/2) so nose cone aims straight UP to the sky!
              v.uprightProgress = Math.min(1, (v.uprightProgress ?? 0) + dt * 1.9);
              // Smoothly square rocket orientation to angle = 0 on the pad
              const diff = Math.atan2(Math.sin(0 - v.angle), Math.cos(0 - v.angle));
              v.angle += diff * Math.min(1, dt * 10);

              if (v.uprightProgress >= 1) {
                v.angle = 0;
                v.state = 'igniting';
                v.padTimer = 0;
                sound.playRocketLaunch();
              }
            } else if (v.state === 'igniting') {
              v.padTimer = (v.padTimer ?? 0) + dt;
              handle.flameGroup.visible = true;
              const fIdx = Math.floor(sim.time * 22) % 8;
              setGridSpriteFrame(handle.flameTex, fIdx, 4, 2);

              // Billowing launchpad steam/smoke plumes from our 8-frame smoke sprite sheet!
              if (sim.smokePool && Math.random() < 0.78) {
                const a = Math.random() * Math.PI * 2;
                const spd = 1.4 + Math.random() * 1.8;
                sim.smokePool.spawn(
                  v.x + Math.cos(a) * 0.2,
                  0.38,
                  v.z + Math.sin(a) * 0.2,
                  Math.cos(a) * spd,
                  0.45 + Math.random() * 0.5,
                  Math.sin(a) * spd * 0.7,
                  0.58,
                  1.75,
                  0.78
                );
              }

              if (v.padTimer >= 0.42) {
                v.state = 'launching';
                v.padTimer = 0;
                v.launchY = 0.12;
                handle.sledGroup.visible = false;
              }
            } else if (v.state === 'launching') {
              v.padTimer = (v.padTimer ?? 0) + dt;
              const t = Math.min(1, v.padTimer / 1.18);
              // Exponential liftoff straight UP (+Y) into space until disappearing!
              v.launchY = 0.12 + 28.0 * Math.pow(t, 2.05);

              handle.flameGroup.visible = true;
              const fIdx = Math.floor(sim.time * 24) % 8;
              setGridSpriteFrame(handle.flameTex, fIdx, 4, 2);
              handle.flameGroup.scale.set(
                1 + Math.sin(sim.time * 38) * 0.08,
                1.15 + t * 0.65 + Math.cos(sim.time * 30) * 0.1,
                1
              );

              // Trailing rocket vapor smoke cloud sprites along ascent
              if (sim.smokePool && t < 0.78 && Math.random() < 0.72) {
                sim.smokePool.spawn(
                  v.x + (Math.random() - 0.5) * 0.22,
                  Math.max(0.4, (v.launchY ?? 0.4) - 0.25),
                  v.z + (Math.random() - 0.5) * 0.22,
                  (Math.random() - 0.5) * 0.9,
                  -0.6 - Math.random() * 0.6,
                  (Math.random() - 0.5) * 0.7,
                  0.52,
                  1.6,
                  0.72
                );
              }

              if (t >= 1) {
                v.state = 'gone';
                handle.group.visible = false;
                handle.flameGroup.visible = false;
                if (v.padIndex !== null && v.padIndex !== undefined) {
                  const pad = sim.launchPads[v.padIndex];
                  if (pad && pad.vehicleId === v.id) {
                    pad.vehicleId = null;
                  }
                }
              }
            }

            if (v.state !== 'gone') {
              let drawX = v.x;
              let drawZ = v.z;
              let drawY =
                v.state === 'slot' ||
                v.state === 'waiting_pad' ||
                v.state === 'taxi_to_pad' ||
                v.state === 'erecting' ||
                v.state === 'igniting'
                  ? 0.08
                  : v.state === 'launching'
                    ? v.launchY ?? 0.12
                    : 0.05;

              if (v.bumpTimer > 0) {
                const bump = Math.sin((v.bumpTimer / 0.22) * Math.PI) * 0.22;
                drawX += Math.cos(v.angle) * bump;
                drawZ += Math.sin(v.angle) * bump;
              }
              if (v.state === 'igniting') {
                drawX += (Math.random() - 0.5) * 0.05;
                drawZ += (Math.random() - 0.5) * 0.05;
              }

              const sinceBoard = sim.time - v.lastBoardTime;
              let sc = 1;
              if (sinceBoard >= 0 && sinceBoard < 0.14 && v.state === 'slot') {
                sc = 1 + Math.sin((sinceBoard / 0.14) * Math.PI) * 0.08;
              }
              if (v.state === 'launching') {
                const lt = Math.min(1, (v.padTimer ?? 0) / 1.18);
                if (lt > 0.68) {
                  sc = Math.max(0.02, 1 - (lt - 0.68) / 0.32);
                }
              }

              // Tilt rocket upright smoothly on the Launch Pad (pitch: 0 -> PI/2)
              const up =
                v.state === 'erecting'
                  ? v.uprightProgress ?? 0
                  : v.state === 'igniting' || v.state === 'launching'
                    ? 1
                    : 0;
              const smoothUp = up * up * (3 - 2 * up);
              const pitch = smoothUp * (Math.PI / 2);
              handle.rocketPivot.rotation.z = pitch;
              handle.rocketPivot.position.y =
                0.33 + Math.sin(pitch) * (v.width * 0.42 + 0.16);

              if (v.state === 'launching') {
                handle.rocketBodyGroup.rotation.x += dt * 3.8;
              } else {
                handle.rocketBodyGroup.rotation.x = 0;
              }

              handle.group.position.set(drawX, drawY, drawZ);
              handle.group.rotation.y = -v.angle;
              handle.group.scale.setScalar(sc);

              if (
                v.state === 'slot' ||
                v.state === 'waiting_pad' ||
                v.state === 'taxi_to_pad' ||
                v.state === 'erecting' ||
                v.state === 'igniting' ||
                v.state === 'launching'
              ) {
                const totalHeads = handle.seatHeads.length;
                const filled = Math.round((v.boarded / v.capacity) * totalHeads);
                for (let i = 0; i < totalHeads; i++) {
                  handle.seatHeads[i].visible = i < filled;
                }
              }
            }
          }

          // 1b. Update 3 Launch Pads (clamp arms, status ring colors, gantry sprite holograms)
          if (sim.envHandles) {
            for (const padHandle of sim.envHandles.launchPads) {
              const padState = sim.launchPads[padHandle.index];
              const occupant = padState?.vehicleId
                ? sim.vehicles.find((rv) => rv.id === padState.vehicleId)
                : undefined;

              if (!occupant) {
                padHandle.clampArm.rotation.y += (0.85 - padHandle.clampArm.rotation.y) * Math.min(1, dt * 6);
                padHandle.holoSprite.visible = false;
                padHandle.ringMat.color.setHex(0x22d3ee);
                padHandle.ringMat.emissive.setHex(0x0ea5e9);
                padHandle.ringMat.emissiveIntensity = 0.55;
                padHandle.beaconMat.color.setHex(0x4ade80);
                padHandle.beaconMat.emissive.setHex(0x22c55e);
              } else {
                const targetArm =
                  occupant.state === 'erecting'
                    ? 0.08
                    : occupant.state === 'igniting' || occupant.state === 'launching'
                      ? 0.92
                      : 0.72;
                padHandle.clampArm.rotation.y +=
                  (targetArm - padHandle.clampArm.rotation.y) * Math.min(1, dt * 8);

                const tex = padHandle.holoTextures.get(occupant.color);
                if (tex) {
                  const mat = padHandle.holoSprite.material as THREE.MeshBasicMaterial;
                  if (mat.map !== tex) {
                    mat.map = tex;
                    mat.needsUpdate = true;
                  }
                }
                padHandle.holoSprite.visible = occupant.state !== 'launching';
                padHandle.holoSprite.position.y = 1.68 + Math.sin(sim.time * 4.5 + padHandle.index) * 0.05;

                if (occupant.state === 'igniting' || occupant.state === 'launching') {
                  padHandle.ringMat.color.setHex(0xf97316);
                  padHandle.ringMat.emissive.setHex(0xea580c);
                  padHandle.ringMat.emissiveIntensity = 1.35 + Math.sin(sim.time * 24) * 0.4;
                  padHandle.beaconMat.color.setHex(0xef4444);
                  padHandle.beaconMat.emissive.setHex(0xdc2626);
                } else {
                  padHandle.ringMat.color.setHex(0xfacc15);
                  padHandle.ringMat.emissive.setHex(0xf59e0b);
                  padHandle.ringMat.emissiveIntensity = 0.85;
                  padHandle.beaconMat.color.setHex(0xfacc15);
                  padHandle.beaconMat.emissive.setHex(0xf59e0b);
                }
              }
            }
          }

          sim.smokePool?.update(dt);

          // 2. Update rolling sled exhaust puffs
          for (let i = sim.exhaust.length - 1; i >= 0; i--) {
            const ep = sim.exhaust[i];
            ep.x += ep.vx * dt;
            ep.y += ep.vy * dt;
            ep.z += ep.vz * dt;
            ep.alpha -= dt * 2.1;
            ep.scale += dt * 1.4;
            if (ep.alpha <= 0) sim.exhaust.splice(i, 1);
          }

          if (sim.exhaustInstanced) {
            const exCount = Math.min(96, sim.exhaust.length);
            for (let i = 0; i < exCount; i++) {
              const ep = sim.exhaust[i];
              _exPos.set(ep.x, ep.y, ep.z);
              _exQuat.identity();
              _exScale.setScalar(ep.scale * Math.max(0.01, ep.alpha));
              _exMat.compose(_exPos, _exQuat, _exScale);
              sim.exhaustInstanced.setMatrixAt(i, _exMat);
            }
            sim.exhaustInstanced.count = exCount;
            sim.exhaustInstanced.instanceMatrix.needsUpdate = true;
          }

          // 3. Update passengers (feeders walk down, ring circulates continuously with swinging arms & legs!)
          for (const psg of sim.passengers) {
            if (psg.state === 'feeder') {
              const diff = psg.visualFeederPos - psg.feederIndex;
              if (diff > 0.03) {
                psg.visualFeederPos = Math.max(
                  psg.feederIndex,
                  psg.visualFeederPos - 52 * dt
                );
                psg.isWalking = true;
                psg.stridePhase += dt * 17;
              } else {
                psg.visualFeederPos = psg.feederIndex;
                psg.isWalking = false;
              }
            } else if (psg.state === 'ring') {
              psg.isWalking = true;
              psg.stridePhase += dt * 16;
              if (psg.hopProgress < 1) {
                psg.hopProgress = Math.min(1, psg.hopProgress + dt * 4.2);
              }
            } else if (psg.state === 'hopping') {
              psg.hopProgress += dt * 5.2;
              if (psg.hopProgress >= 1) {
                psg.state = 'boarded';
                const targetBus = sim.vehicles.find((v) => v.id === psg.targetVehicleId);
                if (targetBus) {
                  targetBus.boarded += 1;
                  targetBus.lastBoardTime = sim.time;
                  sound.playHop();

                  if (targetBus.boarded >= targetBus.capacity && targetBus.state === 'slot') {
                    if (targetBus.slotIndex !== null) {
                      const slot = sim.slots[targetBus.slotIndex];
                      slot.vehicleId = null;
                    }
                    assignRocketToLaunchPad(sim, targetBus);
                  }
                }
              }
            }
          }

          // 4. Feed empty slots in the circulating ring from BOTH top-left and top-right feeders
          feedMergePoint(sim, 'left', LEFT_MERGE_FRAC);
          feedMergePoint(sim, 'right', RIGHT_MERGE_FRAC);

          // 5. Boarding along the Bottom Arc ("jis k bhi age se pehle guzre")
          // Decay per-bus boarding cooldowns
          for (const [bid, cd] of sim.busBoardCooldown.entries()) {
            if (cd > 0) sim.busBoardCooldown.set(bid, Math.max(0, cd - dt));
          }

          const parkedBuses = sim.vehicles.filter((v) => v.state === 'slot');
          if (parkedBuses.length > 0) {
            // Find passengers passing through the bottom boarding arc of the rounded-triangle loop (z > -1.55)
            const ringPassengers = sim.passengers.filter((psg) => psg.state === 'ring');
            for (const cand of ringPassengers) {
              const pos = getRingPosition3D(cand.ringRow + sim.ringPhase, cand.ringCol);
              if (pos.hidden || pos.z < -1.55) continue;

              // Find matching parked buses that still have capacity and cooldown ready
              let bestBus: Vehicle | null = null;
              let bestDist = Infinity;

              for (const bus of parkedBuses) {
                if (bus.color !== cand.color) continue;
                const cd = sim.busBoardCooldown.get(bus.id) ?? 0;
                if (cd > 0) continue;

                const inFlight = sim.passengers.filter(
                  (o) => o.state === 'hopping' && o.targetVehicleId === bus.id
                ).length;
                if (bus.boarded + inFlight >= bus.capacity) continue;

                const dx = Math.abs(pos.x - bus.x);
                // Prefer boarding right in front of the bus ("jis k bhi age se pehle guzre")
                if (dx < 2.25 && dx < bestDist) {
                  bestDist = dx;
                  bestBus = bus;
                }
              }

              // Fallback: if passenger is right at the front center (z > -1.05) and a matching bus is on the dock
              if (!bestBus && pos.z > -1.05) {
                for (const bus of parkedBuses) {
                  if (bus.color !== cand.color) continue;
                  const cd = sim.busBoardCooldown.get(bus.id) ?? 0;
                  if (cd > 0) continue;
                  const inFlight = sim.passengers.filter(
                    (o) => o.state === 'hopping' && o.targetVehicleId === bus.id
                  ).length;
                  if (bus.boarded + inFlight >= bus.capacity) continue;
                  const dx = Math.abs(pos.x - bus.x);
                  if (dx < bestDist) {
                    bestDist = dx;
                    bestBus = bus;
                  }
                }
              }

              if (bestBus) {
                sim.ringGrid[cand.ringRow][cand.ringCol] = null;
                cand.state = 'hopping';
                cand.hopStart = { x: pos.x, z: pos.z };
                cand.hopEnd = { x: bestBus.x, z: bestBus.z };
                cand.hopProgress = 0;
                cand.targetVehicleId = bestBus.id;
                sim.busBoardCooldown.set(bestBus.id, 0.065);
              }
            }
          }

          // 6. Update 3D instanced crowd
          if (sim.crowd) {
            sim.crowd.update(sim.passengers, sim.ringPhase, sim.time);
          }

          // 7. Update projected DOM slot capacity badges
          const nextBadges: SlotBadgeInfo[] = [];
          let hash = '';
          for (const slot of sim.slots) {
            if (!slot.vehicleId) continue;
            const bus = sim.vehicles.find((v) => v.id === slot.vehicleId);
            if (!bus || (bus.state !== 'slot' && bus.state !== 'exiting')) continue;
            const rem = Math.max(0, bus.capacity - bus.boarded);
            _projVec.set(slot.x, 0.15, slot.z + 1.0);
            _projVec.project(camera);
            const sx = Math.round(((_projVec.x + 1) / 2) * 1000) / 10;
            const sy = Math.round(((-_projVec.y + 1) / 2) * 1000) / 10;
            nextBadges.push({
              slotIndex: slot.index,
              screenX: sx,
              screenY: sy,
              remaining: rem,
              color: bus.color,
            });
            hash += `${slot.index}:${rem}:${sx}:${sy}|`;
          }
          if (hash !== sim.lastBadgeHash) {
            sim.lastBadgeHash = hash;
            setSlotBadges(nextBadges);
          }

          // 8. Report progress
          const boardedCount = sim.passengers.filter((psg) => psg.state === 'boarded').length;
          if (boardedCount !== sim.lastReportedBoarded) {
            sim.lastReportedBoarded = boardedCount;
            p.onProgressChange(boardedCount, sim.passengers.length);
          }

          // 9. Win / Loss Check
          const anyActiveVehicles = sim.vehicles.some((v) => v.state !== 'gone');
          const anyUnboarded = sim.passengers.some((psg) => psg.state !== 'boarded');

          if (!anyActiveVehicles && !anyUnboarded) {
            sim.finished = true;
            sound.playWin();
            p.onWin();
          } else {
            const unlockedSlots = sim.slots.filter((s) => !s.locked);
            const allUnlockedFull = unlockedSlots.every((s) => s.vehicleId !== null);
            const anyExiting = sim.vehicles.some((v) => v.state === 'exiting');
            const anyHopping = sim.passengers.some((psg) => psg.state === 'hopping');

            if (allUnlockedFull && !anyExiting && !anyHopping) {
              const parkedColors = new Set(
                sim.vehicles.filter((v) => v.state === 'slot').map((v) => v.color)
              );
              const anyInRingMatches = sim.passengers.some(
                (psg) => psg.state === 'ring' && parkedColors.has(psg.color)
              );
              // Also check if ring still has empty spaces and feeders are actively entering
              const ringCount = sim.passengers.filter((psg) => psg.state === 'ring').length;
              const feederCount = sim.passengers.filter((psg) => psg.state === 'feeder').length;
              const ringFilling = ringCount < RING_ROWS * RING_COLS && feederCount > 0;

              if (!anyInRingMatches && !ringFilling) {
                sim.stuckTimer += dt;
                if (sim.stuckTimer >= 1.0) {
                  sim.finished = true;
                  sound.playLose();
                  p.onLose();
                }
              } else {
                sim.stuckTimer = 0;
              }
            } else {
              sim.stuckTimer = 0;
            }
          }
        } else {
          if (sim.crowd) {
            sim.crowd.update(sim.passengers, sim.ringPhase, sim.time);
          }
        }

        renderer.render(scene, camera);

        if (isSoftwareGl) {
          afterDraw(tick);
        } else {
          frameId = requestAnimationFrame(tick);
        }
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        resizeObserver.disconnect();
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
        crowd.dispose();
        smokePool.dispose();
        for (const h of simRef.current.vehicleMeshes.values()) {
          h.flameTex.dispose();
        }
        disposeGroupChildren(envHandles.roadStructuresGroup);
        envHandles.roadTex.dispose();
        exhaustGeo.dispose();
        exhaustMat.dispose();
        envTexture.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useImperativeHandle(ref, () => ({
      unlockSlot(slotIndex: number) {
        const slot = simRef.current.slots[slotIndex];
        if (slot && slot.locked) {
          slot.locked = false;
          const lockMesh = simRef.current.envHandles?.slotLockMeshes.get(slotIndex);
          if (lockMesh) lockMesh.visible = false;
          simRef.current.stuckTimer = 0;
          sound.playBooster();
        }
      },
      applyShuffle(): boolean {
        const sim = simRef.current;
        const lotVehicles = sim.vehicles.filter((v) => v.state === 'lot');
        if (lotVehicles.length < 2) return false;

        const anglesDeg = [0, 30, 60, 90, 120, 150, 180, -30, -60, -90, -120, -150, 45, 135, -45, -135];
        const rem = [...lotVehicles];
        while (rem.length > 0) {
          let moved = false;
          for (let i = 0; i < rem.length; i++) {
            const v = rem[i];
            const shuffled = [...anglesDeg].sort(() => Math.random() - 0.5);
            for (const deg of shuffled) {
              const rad = (deg * Math.PI) / 180;
              if (isVehiclePathClear3D({ ...v, angle: rad }, rem).clear) {
                v.angle = rad;
                rem.splice(i, 1);
                moved = true;
                break;
              }
            }
            if (moved) break;
          }
          if (!moved) rem.pop();
        }

        // Prefer swapping unblocked vehicles to colors currently circulating in the ring
        const ringColors = new Set<BusColor>(
          sim.passengers.filter((p) => p.state === 'ring').map((p) => p.color)
        );
        const unblocked = lotVehicles.filter((v) => isVehiclePathClear3D(v, lotVehicles).clear);
        const blocked = lotVehicles.filter((v) => !isVehiclePathClear3D(v, lotVehicles).clear);

        for (const ub of unblocked) {
          if (!ringColors.has(ub.color)) {
            const match = blocked.find(
              (b) => ringColors.has(b.color) && b.capacity === ub.capacity
            );
            if (match) {
              const tmp = ub.color;
              ub.color = match.color;
              match.color = tmp;
              const root = sim.vehicleGroupRoot;
              if (root) {
                for (const changed of [ub, match]) {
                  const oldHandle = sim.vehicleMeshes.get(changed.id);
                  if (oldHandle) {
                    oldHandle.flameTex.dispose();
                    root.remove(oldHandle.group);
                  }
                  const newHandle = createVehicleGroup3D(changed, propsRef.current.rocketDesign);
                  sim.vehicleMeshes.set(changed.id, newHandle);
                  root.add(newHandle.group);
                }
              }
              break;
            }
          }
        }

        sim.stuckTimer = 0;
        sound.playBooster();
        return true;
      },
      applySortQueue(): boolean {
        const sim = simRef.current;
        const parkedBuses = sim.vehicles.filter(
          (v) => (v.state === 'slot' || v.state === 'exiting') && v.boarded < v.capacity
        );
        if (parkedBuses.length === 0) return false;

        const neededColors = new Set<BusColor>(parkedBuses.map((b) => b.color));
        // Swap needed colors from feeders into the ring's bottom arc so they board immediately!
        const nonMatchingInRing = sim.passengers.filter(
          (p) => p.state === 'ring' && !neededColors.has(p.color)
        );
        const matchingInFeeders = sim.passengers.filter(
          (p) => p.state === 'feeder' && neededColors.has(p.color)
        );

        let swapped = 0;
        const limit = Math.min(nonMatchingInRing.length, matchingInFeeders.length, 24);
        for (let i = 0; i < limit; i++) {
          const rPsg = nonMatchingInRing[i];
          const fPsg = matchingInFeeders[i];
          const tmpColor = rPsg.color;
          rPsg.color = fPsg.color;
          fPsg.color = tmpColor;
          swapped++;
        }

        // Also pull matching colors to the front of both feeders
        for (const lane of ['left', 'right'] as const) {
          const lanePsgs = sim.passengers
            .filter((p) => p.state === 'feeder' && p.lane === lane)
            .sort((a, b) => a.feederIndex - b.feederIndex);
          const matching = lanePsgs.filter((p) => neededColors.has(p.color));
          const others = lanePsgs.filter((p) => !neededColors.has(p.color));
          if (matching.length > 0 && others.length > 0) {
            const reordered = [...matching, ...others];
            reordered.forEach((p, idx) => {
              p.feederIndex = idx;
              p.visualFeederPos = idx;
            });
            swapped++;
          }
        }

        if (swapped > 0) {
          sim.stuckTimer = 0;
          sound.playBooster();
          return true;
        }
        return false;
      },
    }));

    return (
      <div className="relative w-full h-full">
        <div ref={mountRef} className="w-full h-full cursor-pointer" />

        {slotBadges.map((b) => {
          const pal = COLOR_PALETTES[b.color];
          return (
            <div
              key={b.slotIndex}
              style={{
                left: `${b.screenX}%`,
                top: `${b.screenY}%`,
                backgroundColor: pal.badgeBg,
                color: pal.badgeText,
              }}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 px-2 py-0.5 rounded-md border-2 border-white shadow-md font-display font-bold text-xs tabular-nums leading-tight z-10"
            >
              {b.remaining}
            </div>
          );
        })}

        {contextLost && (
          <div className="absolute inset-0 bg-sky-900/90 flex items-center justify-center text-white font-display text-lg z-30">
            Restoring 3D View...
          </div>
        )}
      </div>
    );
  }
);

GameCanvas3D.displayName = 'GameCanvas3D';

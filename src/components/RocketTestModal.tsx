import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  BusColor,
  COLOR_PALETTES,
  CraftCategory,
  ROCKET_DESIGNS,
  RocketDesignId,
  Vehicle,
} from '../types/game';
import {
  createLaunchPadDeckTexture,
  createVehicleGroup3D,
  disposeGroupChildren,
  LaunchSmokePool3D,
  VehicleMeshHandle,
} from '../utils/meshes3d';
import {
  ensureDesignShowcaseSprites,
  getDesignSpriteUrl,
  setGridSpriteFrame,
} from '../utils/rocketSprites';
import { sound } from '../utils/sound';

const TEST_COLORS: BusColor[] = ['green', 'cyan', 'white', 'orange', 'yellow'];

interface RocketTestModalProps {
  activeDesign: RocketDesignId;
  onApplyDesign: (design: RocketDesignId) => void;
  onClose: () => void;
}

export const RocketTestModal: React.FC<RocketTestModalProps> = ({
  activeDesign,
  onApplyDesign,
  onClose,
}) => {
  const initialCategory: CraftCategory =
    ROCKET_DESIGNS.find((d) => d.id === activeDesign)?.category ?? 'rocket';
  const [activeCategory, setActiveCategory] = useState<CraftCategory>(initialCategory);
  const [previewDesign, setPreviewDesign] = useState<RocketDesignId>(activeDesign);
  const [previewColor, setPreviewColor] = useState<BusColor>('cyan');
  const [spritesReady, setSpritesReady] = useState<boolean>(() =>
    ensureDesignShowcaseSprites(() => setSpritesReady(true))
  );
  const [launchPhase, setLaunchPhase] = useState<'idle' | 'running'>('idle');

  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneStateRef = useRef<{
    scene: THREE.Scene | null;
    rocketRoot: THREE.Group | null;
    handle: VehicleMeshHandle | null;
    smokePool: LaunchSmokePool3D | null;
    ringMat: THREE.MeshStandardMaterial | null;
    yawOffset: number;
    dragging: boolean;
    lastX: number;
    testTime: number;
    launching: boolean;
    erectPlayed: boolean;
    blastPlayed: boolean;
  }>({
    scene: null,
    rocketRoot: null,
    handle: null,
    smokePool: null,
    ringMat: null,
    yawOffset: 0.45,
    dragging: false,
    lastX: 0,
    testTime: 0,
    launching: false,
    erectPlayed: false,
    blastPlayed: false,
  });

  useEffect(() => {
    ensureDesignShowcaseSprites(() => setSpritesReady(true));
  }, []);

  // Build isolated 3D Hangar & Launch Pad preview stage
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const w = container.clientWidth || 300;
    const h = container.clientHeight || 220;
    renderer.setSize(w, h);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.4;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(36, w / h, 0.2, 60);
    camera.position.set(0, 2.55, 5.55);
    camera.lookAt(0, 1.15, 0);

    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x334155, 0.85);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfffbeb, 1.25);
    key.position.set(3.5, 6, 4.5);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x38bdf8, 0.55);
    rim.position.set(-4, 3, -3.5);
    scene.add(rim);

    // Mini Test Launch Pad Plinth
    const padPlinth = new THREE.Mesh(
      new THREE.CylinderGeometry(1.38, 1.54, 0.22, 8),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55, metalness: 0.25 })
    );
    padPlinth.position.y = -0.11;
    padPlinth.rotation.y = Math.PI / 8;
    scene.add(padPlinth);

    const deckTex = createLaunchPadDeckTexture(1);
    const deckDisc = new THREE.Mesh(
      new THREE.CircleGeometry(1.32, 28),
      new THREE.MeshBasicMaterial({ map: deckTex, transparent: true })
    );
    deckDisc.rotation.x = -Math.PI / 2;
    deckDisc.position.y = 0.01;
    scene.add(deckDisc);

    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.8,
      roughness: 0.25,
    });
    const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.05, 10, 28), ringMat);
    ringMesh.rotation.x = Math.PI / 2;
    ringMesh.position.y = 0.025;
    scene.add(ringMesh);

    const rocketRoot = new THREE.Group();
    scene.add(rocketRoot);
    const smokePool = new LaunchSmokePool3D(scene, 24);

    sceneStateRef.current.scene = scene;
    sceneStateRef.current.rocketRoot = rocketRoot;
    sceneStateRef.current.smokePool = smokePool;
    sceneStateRef.current.ringMat = ringMat;

    const onPointerDown = (e: PointerEvent) => {
      sceneStateRef.current.dragging = true;
      sceneStateRef.current.lastX = e.clientX;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!sceneStateRef.current.dragging) return;
      const dx = e.clientX - sceneStateRef.current.lastX;
      sceneStateRef.current.lastX = e.clientX;
      sceneStateRef.current.yawOffset += dx * 0.015;
    };
    const onPointerUp = () => {
      sceneStateRef.current.dragging = false;
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
    };

    const dom = renderer.domElement;
    dom.addEventListener('webglcontextlost', onContextLost);
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    let animId = 0;
    let lastTs = performance.now();
    let clockTime = 0;

    const tick = (now: number) => {
      animId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      clockTime += dt;

      const st = sceneStateRef.current;
      const handle = st.handle;
      if (handle) {
        if (!st.launching) {
          // Showcase upright hover turntable
          if (!st.dragging) {
            st.yawOffset += dt * 0.85;
          }
          handle.group.position.set(0, 0.96 + Math.sin(clockTime * 2.4) * 0.05, 0);
          handle.group.rotation.y = st.yawOffset;
          handle.rocketPivot.rotation.z = Math.PI / 2;
          handle.rocketPivot.position.y = 0.35;
          handle.sledGroup.visible = false;
          handle.arrowMesh.visible = false;
          handle.flameGroup.visible = false;
          ringMat.color.setHex(0x22d3ee);
          ringMat.emissive.setHex(0x0ea5e9);
        } else {
          // Animated Test Blast-Off Sequence (erecting -> ignition -> skyward launch!)
          st.testTime += dt;
          const t = st.testTime;

          if (t < 0.65) {
            // Phase 1: Horizontal on sled -> erecting upright onto Launch Pad
            if (!st.erectPlayed) {
              st.erectPlayed = true;
              sound.playRocketErect();
            }
            const u = t / 0.65;
            const smooth = u * u * (3 - 2 * u);
            handle.group.position.set(0, 0.04, 0);
            handle.group.rotation.y = st.yawOffset;
            handle.sledGroup.visible = true;
            handle.rocketPivot.rotation.z = (smooth * Math.PI) / 2;
            handle.rocketPivot.position.y = 0.35 + smooth * 0.56;
            handle.flameGroup.visible = false;
            ringMat.color.setHex(0xfacc15);
            ringMat.emissive.setHex(0xf59e0b);
          } else if (t < 1.35) {
            // Phase 2: Main Engine Ignition + Billowing Smoke on Pad
            if (!st.blastPlayed) {
              st.blastPlayed = true;
              sound.playRocketLaunch();
            }
            const u = (t - 0.65) / 0.70;
            handle.sledGroup.visible = false;
            handle.rocketPivot.rotation.z = Math.PI / 2;
            handle.rocketPivot.position.y = 0.91;
            const shake = Math.sin(t * 58) * 0.04;
            handle.group.position.set(shake, 0.04, Math.cos(t * 51) * 0.03);
            handle.flameGroup.visible = true;
            setGridSpriteFrame(handle.flameTex, Math.floor(t * 20) % 8, 4, 2);
            const fPulse = 0.85 + Math.sin(t * 42) * 0.16 + u * 0.3;
            handle.flameGroup.scale.set(fPulse, 1, 1);
            ringMat.color.setHex(0xf97316);
            ringMat.emissive.setHex(0xea580c);

            if (Math.random() < dt * 26) {
              const ang = Math.random() * Math.PI * 2;
              const spd = 1.2 + Math.random() * 1.4;
              st.smokePool?.spawn(
                Math.cos(ang) * 0.15,
                0.22,
                Math.sin(ang) * 0.15,
                Math.cos(ang) * spd,
                0.35 + Math.random() * 0.5,
                Math.sin(ang) * spd,
                0.42,
                1.35,
                0.7
              );
            }
          } else if (t < 2.45) {
            // Phase 3: Liftoff Skyward!
            const u = (t - 1.35) / 1.10;
            const y = 0.04 + u * u * 7.8;
            handle.sledGroup.visible = false;
            handle.rocketPivot.rotation.z = Math.PI / 2;
            handle.rocketPivot.position.y = 0.91;
            handle.group.position.set(Math.sin(t * 40) * 0.025, y, 0);
            handle.flameGroup.visible = true;
            setGridSpriteFrame(handle.flameTex, Math.floor(t * 24) % 8, 4, 2);
            handle.flameGroup.scale.set(1.25 + Math.sin(t * 45) * 0.14, 1.05, 1.05);

            if (y < 4.5 && Math.random() < dt * 24) {
              st.smokePool?.spawn(
                (Math.random() - 0.5) * 0.18,
                y + 0.1,
                (Math.random() - 0.5) * 0.18,
                (Math.random() - 0.5) * 0.8,
                -0.8,
                (Math.random() - 0.5) * 0.8,
                0.38,
                1.25,
                0.65
              );
            }
          } else {
            // Finished test blast-off -> smoothly return to turntable inspect mode
            st.launching = false;
            setLaunchPhase('idle');
          }
        }
      }

      st.smokePool?.update(dt);
      renderer.render(scene, camera);
    };

    animId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(animId);
      dom.removeEventListener('webglcontextlost', onContextLost);
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      if (sceneStateRef.current.handle) {
        sceneStateRef.current.handle.flameTex.dispose();
      }
      disposeGroupChildren(rocketRoot);
      smokePool.dispose();
      deckTex.dispose();
      envTex.dispose();
      renderer.dispose();
      if (dom.parentNode === container) container.removeChild(dom);
    };
  }, []);

  // Rebuild 3D rocket mesh whenever user clicks a different Design or Color swatch
  useEffect(() => {
    const st = sceneStateRef.current;
    const root = st.rocketRoot;
    if (!root) return;

    if (st.handle) {
      st.handle.flameTex.dispose();
    }
    disposeGroupChildren(root);

    const dummyVehicle: Vehicle = {
      id: 'preview_rocket',
      color: previewColor,
      size: 'bus',
      capacity: 16,
      boarded: 0,
      x: 0,
      z: 0,
      angle: 0,
      width: 2.35,
      depth: 0.84,
      state: 'lot',
      slotIndex: null,
      bumpTimer: 0,
      exitPath: [],
      exitProgress: 0,
      departProgress: 0,
      lastBoardTime: 0,
    };

    const handle = createVehicleGroup3D(dummyVehicle, previewDesign);
    handle.arrowMesh.visible = false;
    handle.sledGroup.visible = false;
    root.add(handle.group);
    st.handle = handle;
  }, [previewDesign, previewColor]);

  const activeSpec = ROCKET_DESIGNS.find((d) => d.id === previewDesign) ?? ROCKET_DESIGNS[0];
  const visibleDesigns = ROCKET_DESIGNS.filter((d) => d.category === activeCategory);

  const handleCategorySwitch = (cat: CraftCategory) => {
    if (cat === activeCategory) return;
    sound.playTapBus();
    setActiveCategory(cat);
    sceneStateRef.current.launching = false;
    setLaunchPhase('idle');
    if (activeSpec.category !== cat) {
      const firstMatch = ROCKET_DESIGNS.find((d) => d.category === cat);
      if (firstMatch) setPreviewDesign(firstMatch.id);
    }
  };

  const triggerTestLaunch = () => {
    const st = sceneStateRef.current;
    st.launching = true;
    st.testTime = 0;
    st.erectPlayed = false;
    st.blastPlayed = false;
    setLaunchPhase('running');
  };

  return (
    <div className="absolute inset-0 z-40 bg-slate-950/80 backdrop-blur-[2px] flex items-center justify-center p-3">
      <div className="relative w-full max-w-[356px] rounded-[28px] bg-gradient-to-b from-[#0F2A4D] via-[#133866] to-[#0B203B] border-[4px] border-[#FBBF24] shadow-[0_20px_60px_rgba(0,0,0,0.7)] p-3.5 text-white">
        {/* Header */}
        <div className="flex items-center justify-between mb-2">
          <div>
            <h2 className="font-display font-bold text-lg text-[#FEF08A] leading-tight">
              Hangar Test Lab
            </h2>
            <p className="text-[11px] font-semibold text-sky-200/90 leading-tight truncate max-w-[260px]">
              {activeSpec.name} · {activeSpec.tagline}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              sound.playTapBus();
              onClose();
            }}
            aria-label="Close Hangar Test Lab"
            className="w-9 h-9 cursor-pointer active:scale-90 transition-transform shrink-0"
          >
            <img
              src="/assets/ui/icon_close.png"
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain drop-shadow"
            />
          </button>
        </div>

        {/* Interactive 3D Hangar Turntable & Launch Pad Test Stage */}
        <div className="relative w-full h-[178px] rounded-2xl overflow-hidden bg-[radial-gradient(circle_at_50%_38%,#1E4E8C_0%,#0B2242_72%,#061428_100%)] border-2 border-sky-400/35 shadow-inner mb-2">
          <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
          <div className="pointer-events-none absolute top-2 left-2.5 text-[10px] font-bold tracking-wide text-sky-200/90 drop-shadow">
            3D View · Drag to Spin
          </div>
          {previewDesign === activeDesign && (
            <div className="pointer-events-none absolute top-2 right-2.5 text-[10px] font-bold text-emerald-300 drop-shadow">
              Active in Game
            </div>
          )}
        </div>

        {/* Segmented Category Tabs: Rockets (10) vs Spaceships & Shuttles (5) */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-950/55 border border-white/15 mb-2">
          <button
            type="button"
            onClick={() => handleCategorySwitch('rocket')}
            className={`py-1.5 rounded-lg font-display font-bold text-xs transition-colors cursor-pointer whitespace-nowrap ${
              activeCategory === 'rocket'
                ? 'bg-sky-500 text-white shadow'
                : 'text-sky-200/80 hover:text-white'
            }`}
          >
            Rockets (10)
          </button>
          <button
            type="button"
            onClick={() => handleCategorySwitch('spaceship')}
            className={`py-1.5 rounded-lg font-display font-bold text-xs transition-colors cursor-pointer whitespace-nowrap ${
              activeCategory === 'spaceship'
                ? 'bg-amber-400 text-slate-950 shadow'
                : 'text-sky-200/80 hover:text-white'
            }`}
          >
            Spaceships & Shuttles (5)
          </button>
        </div>

        {/* Color Swatches to Test Any Craft in All 5 Game Colors */}
        <div className="flex items-center justify-between gap-2 mb-2 px-1">
          <span className="text-[11px] font-bold text-sky-200 tracking-wide">
            Test Color
          </span>
          <div className="flex items-center gap-2">
            {TEST_COLORS.map((col) => {
              const pal = COLOR_PALETTES[col];
              const selected = col === previewColor;
              return (
                <button
                  key={col}
                  type="button"
                  onClick={() => {
                    sound.playTapBus();
                    setPreviewColor(col);
                  }}
                  aria-label={`Test ${pal.label} color`}
                  className={`w-6 h-6 rounded-full border-2 transition-transform cursor-pointer ${
                    selected
                      ? 'scale-115 border-[#FACC15] shadow-[0_0_10px_rgba(250,204,21,0.85)]'
                      : 'border-white/60 hover:scale-105'
                  }`}
                  style={{ backgroundColor: pal.body }}
                />
              );
            })}
          </div>
        </div>

        {/* Design Grid (10 Rockets in 5x2 OR 5 Spaceships/Shuttles in 5x1) */}
        <div className="grid grid-cols-5 gap-1.5 mb-2.5">
          {visibleDesigns.map((spec) => {
            const isSelected = spec.id === previewDesign;
            const isEquipped = spec.id === activeDesign;
            const thumbUrl = spritesReady ? getDesignSpriteUrl(spec.id) : null;
            return (
              <button
                key={spec.id}
                type="button"
                onClick={() => {
                  sound.playTapBus();
                  setPreviewDesign(spec.id);
                  sceneStateRef.current.launching = false;
                  setLaunchPhase('idle');
                }}
                className={`relative flex flex-col items-center p-1 rounded-xl border-2 transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-sky-500/35 border-[#FACC15] shadow-[0_0_12px_rgba(250,204,21,0.5)] scale-[1.03]'
                    : 'bg-slate-900/55 border-white/15 hover:border-sky-300/60'
                }`}
              >
                {isEquipped && (
                  <span className="absolute -top-1.5 -right-1 w-3.5 h-3.5 rounded-full bg-emerald-400 border border-white shadow" />
                )}
                <div
                  className={`flex items-center justify-center ${
                    activeCategory === 'spaceship' ? 'w-11 h-12' : 'w-9 h-10'
                  }`}
                >
                  {thumbUrl ? (
                    <img
                      src={thumbUrl}
                      alt={spec.name}
                      referrerPolicy="no-referrer"
                      draggable={false}
                      className="w-full h-full object-contain drop-shadow"
                    />
                  ) : (
                    <div className="w-7 h-8 rounded-lg bg-sky-400/30" />
                  )}
                </div>
                <span className="text-[9px] font-display font-bold text-white leading-tight text-center mt-0.5 truncate w-full">
                  {spec.name}
                </span>
              </button>
            );
          })}
        </div>

        {/* Action Buttons: Test Blast-Off + Use Craft */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={triggerTestLaunch}
            className="relative flex items-center justify-center h-[46px] select-none cursor-pointer transition-transform duration-100 active:scale-95 hover:brightness-105"
          >
            <img
              src="/assets/ui/btn_purple.png"
              alt=""
              referrerPolicy="no-referrer"
              draggable={false}
              className="pointer-events-none absolute inset-0 w-full h-full object-fill drop-shadow"
            />
            <span className="relative z-10 font-display font-bold text-white tracking-wide game-btn-text text-[15px] -mt-0.5 whitespace-nowrap">
              {launchPhase === 'running' ? 'Launching...' : 'Test Launch'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              sound.playBooster();
              onApplyDesign(previewDesign);
            }}
            className="relative flex items-center justify-center h-[46px] select-none cursor-pointer transition-transform duration-100 active:scale-95 hover:brightness-105"
          >
            <img
              src="/assets/ui/btn_green.png"
              alt=""
              referrerPolicy="no-referrer"
              draggable={false}
              className="pointer-events-none absolute inset-0 w-full h-full object-fill drop-shadow"
            />
            <span className="relative z-10 font-display font-bold text-white tracking-wide game-btn-text text-[15px] -mt-0.5 whitespace-nowrap">
              {activeCategory === 'spaceship' ? 'Use Ship' : 'Use Rocket'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

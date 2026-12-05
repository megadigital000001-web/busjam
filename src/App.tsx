import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, Rocket, X } from 'lucide-react';
import { BackgroundModal } from './components/BackgroundModal';
import { AirliftIcon, ShuffleIcon, SortQueueIcon } from './components/BoosterIcons';
import { GameCanvas3D, GameCanvasHandle } from './components/GameCanvas3D';
import { RocketTestModal } from './components/RocketTestModal';
import { BoosterType, GameStatus, ROCKET_DESIGNS, RocketDesignId } from './types/game';
import { ALL_BACKGROUNDS, BackgroundId, getBackgroundById } from './utils/backgrounds';
import { generateLevel } from './utils/levels';
import { getPatternForLevel } from './utils/patterns';
import { getRoadShapeForLevel } from './utils/roadShapes';
import { getRocketSpriteUrl } from './utils/rocketSprites';
import { sound } from './utils/sound';

const BOOSTER_COST = 20;

interface SpriteButtonProps {
  sprite: 'green' | 'purple' | 'blue' | 'red';
  label: string;
  onClick: () => void;
  className?: string;
  textClassName?: string;
  ariaLabel?: string;
}

const SpriteButton: React.FC<SpriteButtonProps> = ({
  sprite,
  label,
  onClick,
  className = 'w-full h-12',
  textClassName = 'text-base',
  ariaLabel,
}) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={ariaLabel ?? label}
    className={`relative flex items-center justify-center select-none cursor-pointer transition-transform duration-100 active:scale-95 hover:brightness-105 focus-visible:outline-2 focus-visible:outline-amber-300 ${className}`}
  >
    <img
      src={`/assets/ui/btn_${sprite}.png`}
      alt=""
      referrerPolicy="no-referrer"
      draggable={false}
      className="pointer-events-none absolute inset-0 w-full h-full object-fill drop-shadow-[0_3px_4px_rgba(15,23,42,0.38)]"
    />
    <span
      className={`relative z-10 font-display font-bold text-white tracking-wide game-btn-text whitespace-nowrap px-3 -mt-0.5 ${textClassName}`}
    >
      {label}
    </span>
  </button>
);

export default function App() {
  const canvasRef = useRef<GameCanvasHandle | null>(null);

  // Default to Level 12 and 60 coins matching the reference video
  const [levelNumber, setLevelNumber] = useState<number>(12);
  const [seedOffset, setSeedOffset] = useState<number>(0);
  const [coins, setCoins] = useState<number>(60);
  const [status, setStatus] = useState<GameStatus>('PLAYING');
  const [muted, setMuted] = useState<boolean>(false);
  const [vibrationOn, setVibrationOn] = useState<boolean>(true);

  const [boosters, setBoosters] = useState<Record<BoosterType, number>>({
    airlift: 2,
    shuffle: 2,
    sort: 2,
  });
  const [airliftMode, setAirliftMode] = useState<boolean>(false);

  const [boardedProgress, setBoardedProgress] = useState<{ boarded: number; total: number }>({
    boarded: 0,
    total: 0,
  });

  const [rocketDesign, setRocketDesign] = useState<RocketDesignId>(() => {
    try {
      const saved = localStorage.getItem('frost_rocket_design') as RocketDesignId | null;
      if (saved && ROCKET_DESIGNS.some((d) => d.id === saved)) return saved;
    } catch {
      // Ignore storage failures
    }
    return 'candy';
  });
  const [showRocketTest, setShowRocketTest] = useState<boolean>(false);
  const [backgroundId, setBackgroundId] = useState<BackgroundId>(() => {
    try {
      const saved = localStorage.getItem('frost_background_id') as BackgroundId | null;
      if (saved && ALL_BACKGROUNDS.some((b) => b.id === saved)) return saved;
    } catch {
      // Ignore storage failures
    }
    return 'tropical';
  });
  const [showBackgroundModal, setShowBackgroundModal] = useState<boolean>(false);
  const [showCoinModal, setShowCoinModal] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const activeBg = useMemo(() => getBackgroundById(backgroundId), [backgroundId]);

  const triggerHaptic = useCallback(
    (ms = 14) => {
      if (vibrationOn && typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(ms);
      }
    },
    [vibrationOn]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 2100);
  }, []);

  const levelData = useMemo(
    () => generateLevel(levelNumber, seedOffset),
    [levelNumber, seedOffset]
  );

  const handleProgressChange = useCallback((boarded: number, total: number) => {
    setBoardedProgress({ boarded, total });
  }, []);

  const handleWin = useCallback(() => {
    setAirliftMode(false);
    setCoins((c) => c + 30);
    setStatus('WON');
  }, []);

  const handleLose = useCallback(() => {
    setAirliftMode(false);
    setStatus('LOST');
  }, []);

  const handleRestartLevel = useCallback(() => {
    triggerHaptic(18);
    setAirliftMode(false);
    setSeedOffset((s) => s + 1);
    setStatus('PLAYING');
  }, [triggerHaptic]);

  const handleSelectLevel = useCallback(
    (lvl: number) => {
      triggerHaptic(16);
      setAirliftMode(false);
      setLevelNumber(lvl);
      setSeedOffset(0);
      setStatus('PLAYING');
    },
    [triggerHaptic]
  );

  const handleNextLevel = useCallback(() => {
    triggerHaptic(18);
    setAirliftMode(false);
    setLevelNumber((l) => l + 1);
    setSeedOffset(0);
    setStatus('PLAYING');
  }, [triggerHaptic]);

  const toggleMute = () => {
    const next = !muted;
    sound.muted = next;
    setMuted(next);
    if (!next) sound.playTapBus();
    triggerHaptic(12);
  };

  const toggleVibration = () => {
    const next = !vibrationOn;
    setVibrationOn(next);
    sound.playTapBus();
    if (next && typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate(20);
    }
  };

  const handleUnlockSlotRequest = useCallback(
    (slotIndex: number, cost: number) => {
      if (coins >= cost) {
        setCoins((c) => c - cost);
        canvasRef.current?.unlockSlot(slotIndex);
        triggerHaptic(20);
        showToast(slotIndex === 0 ? 'VIP slot unlocked!' : 'Extra slot unlocked!');
      } else {
        showToast(`Need ${cost} coins to unlock`);
        setShowCoinModal(true);
      }
    },
    [coins, showToast, triggerHaptic]
  );

  const consumeBoosterOrCoins = (type: BoosterType): boolean => {
    if (boosters[type] > 0) {
      setBoosters((prev) => ({ ...prev, [type]: prev[type] - 1 }));
      return true;
    }
    if (coins >= BOOSTER_COST) {
      setCoins((c) => c - BOOSTER_COST);
      return true;
    }
    showToast(`Need ${BOOSTER_COST} coins`);
    setShowCoinModal(true);
    return false;
  };

  const handleBoosterClick = (type: BoosterType) => {
    if (status !== 'PLAYING') return;
    triggerHaptic(15);

    if (type === 'airlift') {
      if (airliftMode) {
        setAirliftMode(false);
        return;
      }
      if (boosters.airlift > 0 || coins >= BOOSTER_COST) {
        setAirliftMode(true);
        showToast('Tap any rocket in the lot to airlift!');
      } else {
        showToast(`Need ${BOOSTER_COST} coins`);
        setShowCoinModal(true);
      }
      return;
    }

    if (type === 'shuffle') {
      if (consumeBoosterOrCoins('shuffle')) {
        const ok = canvasRef.current?.applyShuffle();
        if (ok) showToast('Launch lot shuffled!');
      }
      return;
    }

    if (type === 'sort') {
      if (consumeBoosterOrCoins('sort')) {
        const ok = canvasRef.current?.applySortQueue();
        if (ok) {
          showToast('Matching passengers moved to front!');
        } else {
          showToast('Dock a rocket first to sort passengers');
        }
      }
    }
  };

  const handleAirliftUsed = useCallback(() => {
    setAirliftMode(false);
    if (boosters.airlift > 0) {
      setBoosters((prev) => ({ ...prev, airlift: prev.airlift - 1 }));
    } else {
      setCoins((c) => Math.max(0, c - BOOSTER_COST));
    }
  }, [boosters.airlift]);

  const progressPct =
    boardedProgress.total > 0
      ? Math.round((boardedProgress.boarded / boardedProgress.total) * 100)
      : 0;

  return (
    <div
      className={`w-full h-dvh bg-gradient-to-b ${activeBg.frameGradient} flex items-center justify-center overflow-hidden relative transition-colors duration-500`}
    >
      {/* Subtle ambient background glow on desktop */}
      <div
        className="pointer-events-none absolute inset-0 opacity-30"
        style={{
          background: `radial-gradient(circle at 50% 20%, ${activeBg.glowColor}, transparent 60%)`,
        }}
      />

      {/* Mobile Portrait 9:16 Game Frame */}
      <div className="relative w-full h-full sm:w-auto sm:h-[min(96dvh,860px)] sm:aspect-[9/16] sm:rounded-[28px] sm:border-[4px] sm:border-white/25 sm:shadow-[0_24px_70px_rgba(0,0,0,0.65)] overflow-hidden bg-[#0B7EE6]">
        {/* Full-bleed Illustrated Launchport Backdrop Layer */}
        <img
          src={activeBg.imageUrl}
          alt={activeBg.name}
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 w-full h-full object-cover object-center select-none"
        />

        {/* Interactive 60fps 3D WebGL Game Canvas (Transparent Overlay) */}
        <GameCanvas3D
          ref={canvasRef}
          levelData={levelData}
          status={status}
          rocketDesign={rocketDesign}
          hasDedicatedLaunchDeck={activeBg.hasDedicatedLaunchDeck}
          launchPadCoords={activeBg.launchPads}
          airliftMode={airliftMode}
          onCancelAirlift={() => setAirliftMode(false)}
          onAirliftUsed={handleAirliftUsed}
          onUnlockSlotRequest={handleUnlockSlotRequest}
          onProgressChange={handleProgressChange}
          onWin={handleWin}
          onLose={handleLose}
          onToast={showToast}
        />

        {/* TOP HUD OVERLAY */}
        <div className="pointer-events-none absolute top-0 left-0 right-0 px-2.5 pt-2.5 flex items-center justify-between gap-1.5 z-10">
          {/* Top Left: White Pill Coin Counter + Gold Coin + Green Plus Sprite */}
          <div className="pointer-events-auto relative flex items-center h-10 pl-3 pr-2 shrink-0">
            {/* White glossy pill sprite */}
            <img
              src="/assets/ui/hud_pill.png"
              alt=""
              referrerPolicy="no-referrer"
              draggable={false}
              className="pointer-events-none absolute left-2.5 right-2 top-0.5 bottom-0.5 w-[calc(100%-18px)] h-[calc(100%-4px)] object-fill drop-shadow-[0_3px_4px_rgba(15,23,42,0.3)]"
            />
            {/* Gold Coin Sprite */}
            <img
              src="/assets/ui/hud_coin.png"
              alt="Coins"
              referrerPolicy="no-referrer"
              draggable={false}
              className="relative z-10 w-9 h-9 -ml-3 object-contain drop-shadow-[0_2px_3px_rgba(15,23,42,0.35)] shrink-0"
            />
            <span className="relative z-10 font-display font-extrabold text-[#0F2942] text-[17px] pl-1.5 pr-2.5 min-w-[38px] text-center tabular-nums">
              {coins}
            </span>
            {/* Green Plus Circle Sprite */}
            <button
              type="button"
              onClick={() => {
                sound.playTapBus();
                triggerHaptic(12);
                setShowCoinModal(true);
              }}
              aria-label="Get coins"
              className="relative z-10 w-8 h-8 -mr-1.5 flex items-center justify-center cursor-pointer active:scale-90 transition-transform shrink-0"
            >
              <img
                src="/assets/ui/hud_plus.png"
                alt=""
                referrerPolicy="no-referrer"
                draggable={false}
                className="w-full h-full object-contain drop-shadow-[0_2px_3px_rgba(15,23,42,0.35)]"
              />
            </button>
          </div>

          {/* Top Center: Glossy Gold-Bezel Blue Level Banner */}
          <div className="pointer-events-auto flex flex-col items-center">
            <SpriteButton
              sprite="blue"
              label={`Level ${levelNumber}`}
              onClick={() => {
                sound.playTapBus();
                triggerHaptic(12);
                setStatus('PAUSED');
              }}
              className="w-[112px] h-[50px]"
              textClassName="text-[17px]"
              ariaLabel={`Level ${levelNumber} options`}
            />
            {/* Subtle Progress Line tucked neatly underneath */}
            <div className="pointer-events-none mt-0.5 w-20 h-1.5 rounded-full bg-slate-950/35 border border-white/25 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#4ADE80] to-[#22D3EE] transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* Top Right: Hangar (15), Worlds (5), and Settings Gear */}
          <div className="pointer-events-auto flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                sound.playTapBus();
                triggerHaptic(12);
                setShowRocketTest(true);
              }}
              aria-label="Open Rocket & Spaceship Test Mode"
              title="Test & Select 15 Rockets & Spaceships"
              className="relative w-9 h-9 flex items-center justify-center cursor-pointer active:scale-90 hover:brightness-105 transition-transform"
            >
              <img
                src="/assets/ui/booster_frame.png"
                alt=""
                referrerPolicy="no-referrer"
                draggable={false}
                className="pointer-events-none absolute inset-0 w-full h-full object-contain drop-shadow-[0_3px_4px_rgba(15,23,42,0.4)]"
              />
              <Rocket className="relative z-10 w-4.5 h-4.5 text-[#0B5EC7] drop-shadow-sm" />
              <span className="absolute -bottom-0.5 -right-0.5 z-20 px-1 rounded-full bg-amber-400 border border-white text-[8px] font-display font-extrabold text-slate-900 leading-tight shadow">
                15
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                sound.playTapBus();
                triggerHaptic(12);
                setShowBackgroundModal(true);
              }}
              aria-label="Choose Launchport Background"
              title="Preview & Select 5 Launchport Backgrounds"
              className="relative w-9 h-9 flex items-center justify-center cursor-pointer active:scale-90 hover:brightness-105 transition-transform"
            >
              <img
                src="/assets/ui/booster_frame.png"
                alt=""
                referrerPolicy="no-referrer"
                draggable={false}
                className="pointer-events-none absolute inset-0 w-full h-full object-contain drop-shadow-[0_3px_4px_rgba(15,23,42,0.4)]"
              />
              <ImageIcon className="relative z-10 w-4.5 h-4.5 text-[#0B5EC7] drop-shadow-sm" />
              <span className="absolute -bottom-0.5 -right-0.5 z-20 px-1 rounded-full bg-emerald-400 border border-white text-[8px] font-display font-extrabold text-slate-950 leading-tight shadow">
                5
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                sound.playTapBus();
                triggerHaptic(12);
                setStatus((s) => (s === 'PAUSED' ? 'PLAYING' : 'PAUSED'));
              }}
              aria-label="Settings and pause"
              className="w-10 h-10 flex items-center justify-center cursor-pointer active:scale-90 hover:brightness-105 transition-transform shrink-0"
            >
              <img
                src="/assets/ui/icon_settings.png"
                alt=""
                referrerPolicy="no-referrer"
                draggable={false}
                className="w-full h-full object-contain drop-shadow-[0_3px_4px_rgba(15,23,42,0.4)]"
              />
            </button>
          </div>
        </div>

        {/* Floating Toast Feedback */}
        {toast && (
          <div className="pointer-events-none absolute top-[76px] left-1/2 -translate-x-1/2 z-20 px-4 py-1.5 rounded-full bg-slate-900/85 text-white text-xs font-semibold shadow-lg whitespace-nowrap">
            {toast}
          </div>
        )}

        {/* Airlift Mode Banner */}
        {airliftMode && status === 'PLAYING' && (
          <div className="absolute top-[78px] left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-400 text-slate-900 font-display font-bold text-xs shadow-lg border-2 border-white">
            <span>Tap any rocket to airlift!</span>
            <button
              type="button"
              onClick={() => setAirliftMode(false)}
              aria-label="Cancel airlift"
              className="w-4 h-4 rounded-full bg-slate-900/15 flex items-center justify-center cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* BOTTOM BOOSTER BAR (3 Glossy Gold-Bezel Square Buttons) */}
        <div className="pointer-events-none absolute bottom-0 left-0 right-0 pb-3 pt-2 px-5 flex items-center justify-around z-10">
          {/* Booster 1: Airlift */}
          <button
            type="button"
            onClick={() => handleBoosterClick('airlift')}
            className={`pointer-events-auto relative w-[68px] h-[68px] flex items-center justify-center cursor-pointer transition-transform duration-100 active:scale-92 hover:brightness-105 ${
              airliftMode ? '-translate-y-1.5 scale-105 drop-shadow-[0_0_14px_rgba(250,204,21,0.95)]' : ''
            }`}
            title="Airlift any blocked rocket into a dock"
            aria-label="Airlift booster"
          >
            <img
              src="/assets/ui/booster_frame.png"
              alt=""
              referrerPolicy="no-referrer"
              draggable={false}
              className="pointer-events-none absolute inset-0 w-full h-full object-contain drop-shadow-[0_5px_6px_rgba(15,23,42,0.42)]"
            />
            <div className="relative z-10 flex items-center justify-center scale-105">
              <AirliftIcon />
            </div>
            <span className="absolute -bottom-1 -right-1 z-20 min-w-[24px] h-[24px] px-1 rounded-full bg-gradient-to-b from-[#FF5C5C] to-[#DC2626] border-2 border-white text-white font-display font-bold text-xs flex items-center justify-center shadow-md tabular-nums">
              {boosters.airlift > 0 ? boosters.airlift : '+'}
            </span>
          </button>

          {/* Booster 2: Shuffle */}
          <button
            type="button"
            onClick={() => handleBoosterClick('shuffle')}
            className="pointer-events-auto relative w-[68px] h-[68px] flex items-center justify-center cursor-pointer transition-transform duration-100 active:scale-92 hover:brightness-105"
            title="Shuffle directions of remaining rockets"
            aria-label="Shuffle booster"
          >
            <img
              src="/assets/ui/booster_frame.png"
              alt=""
              referrerPolicy="no-referrer"
              draggable={false}
              className="pointer-events-none absolute inset-0 w-full h-full object-contain drop-shadow-[0_5px_6px_rgba(15,23,42,0.42)]"
            />
            <div className="relative z-10 flex items-center justify-center scale-105">
              <ShuffleIcon />
            </div>
            <span className="absolute -bottom-1 -right-1 z-20 min-w-[24px] h-[24px] px-1 rounded-full bg-gradient-to-b from-[#FF5C5C] to-[#DC2626] border-2 border-white text-white font-display font-bold text-xs flex items-center justify-center shadow-md tabular-nums">
              {boosters.shuffle > 0 ? boosters.shuffle : '+'}
            </span>
          </button>

          {/* Booster 3: Sort Queue */}
          <button
            type="button"
            onClick={() => handleBoosterClick('sort')}
            className="pointer-events-auto relative w-[68px] h-[68px] flex items-center justify-center cursor-pointer transition-transform duration-100 active:scale-92 hover:brightness-105"
            title="Bring matching passengers to front"
            aria-label="Sort queue booster"
          >
            <img
              src="/assets/ui/booster_frame.png"
              alt=""
              referrerPolicy="no-referrer"
              draggable={false}
              className="pointer-events-none absolute inset-0 w-full h-full object-contain drop-shadow-[0_5px_6px_rgba(15,23,42,0.42)]"
            />
            <div className="relative z-10 flex items-center justify-center scale-105">
              <SortQueueIcon />
            </div>
            <span className="absolute -bottom-1 -right-1 z-20 min-w-[24px] h-[24px] px-1 rounded-full bg-gradient-to-b from-[#FF5C5C] to-[#DC2626] border-2 border-white text-white font-display font-bold text-xs flex items-center justify-center shadow-md tabular-nums">
              {boosters.sort > 0 ? boosters.sort : '+'}
            </span>
          </button>
        </div>

        {/* SETTINGS / PAUSE & LEVEL SELECT MODAL */}
        {status === 'PAUSED' && (
          <div className="absolute inset-0 z-30 bg-slate-950/75 flex items-center justify-center p-4">
            <div className="relative w-full max-w-[338px] rounded-[28px] bg-gradient-to-b from-[#FFFFFF] to-[#E6F2FF] border-[4px] border-[#FBBF24] shadow-[0_18px_50px_rgba(0,0,0,0.55)] p-5 text-slate-800">
              {/* Top Header + Close Sprite Button */}
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <img
                    src="/assets/ui/icon_settings.png"
                    alt=""
                    referrerPolicy="no-referrer"
                    className="w-8 h-8 object-contain"
                  />
                  <div>
                    <h2 className="font-display font-bold text-lg text-[#0B5EC7] leading-tight">
                      Level {levelNumber} · {levelData.patternName}
                    </h2>
                    <p className="text-[11px] font-semibold text-slate-500 leading-tight">
                      {levelData.roadShapeName}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    sound.playTapBus();
                    setStatus('PLAYING');
                  }}
                  aria-label="Close settings"
                  className="w-10 h-10 cursor-pointer active:scale-90 transition-transform"
                >
                  <img
                    src="/assets/ui/icon_close.png"
                    alt=""
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain drop-shadow"
                  />
                </button>
              </div>

              {/* Sound & Vibration Toggles using Setting Sprite Assets */}
              <div className="grid grid-cols-2 gap-3 mb-4">
                <button
                  type="button"
                  onClick={toggleMute}
                  className="flex items-center justify-between rounded-2xl bg-white/90 border-2 border-sky-200 px-2.5 py-2 shadow-sm cursor-pointer active:scale-95 transition-transform"
                  aria-label={muted ? 'Enable sound' : 'Disable sound'}
                >
                  <img
                    src="/assets/ui/tile_sound.png"
                    alt="Sound"
                    referrerPolicy="no-referrer"
                    className="w-11 h-11 object-contain"
                  />
                  <img
                    src={muted ? '/assets/ui/toggle_grey.png' : '/assets/ui/toggle_green.png'}
                    alt={muted ? 'Off' : 'On'}
                    referrerPolicy="no-referrer"
                    className="w-14 h-9 object-contain"
                  />
                </button>

                <button
                  type="button"
                  onClick={toggleVibration}
                  className="flex items-center justify-between rounded-2xl bg-white/90 border-2 border-sky-200 px-2.5 py-2 shadow-sm cursor-pointer active:scale-95 transition-transform"
                  aria-label={vibrationOn ? 'Disable vibration' : 'Enable vibration'}
                >
                  <img
                    src="/assets/ui/tile_vibration.png"
                    alt="Vibration"
                    referrerPolicy="no-referrer"
                    className="w-11 h-11 object-contain"
                  />
                  <img
                    src={vibrationOn ? '/assets/ui/toggle_blue.png' : '/assets/ui/toggle_grey.png'}
                    alt={vibrationOn ? 'On' : 'Off'}
                    referrerPolicy="no-referrer"
                    className="w-14 h-9 object-contain"
                  />
                </button>
              </div>

              {/* Glossy Green Resume + Purple Restart Buttons */}
              <div className="grid grid-cols-2 gap-2.5 mb-2.5">
                <SpriteButton
                  sprite="green"
                  label="Resume"
                  onClick={() => {
                    sound.playTapBus();
                    setStatus('PLAYING');
                  }}
                  className="w-full h-[50px]"
                  textClassName="text-[16px]"
                />
                <SpriteButton
                  sprite="purple"
                  label="Restart"
                  onClick={() => {
                    sound.playTapBus();
                    handleRestartLevel();
                  }}
                  className="w-full h-[50px]"
                  textClassName="text-[16px]"
                />
              </div>

              {/* Open 15-Design Rocket & Spaceship Test Mode + 5 Backgrounds Picker */}
              <div className="grid grid-cols-2 gap-2 mb-3">
                <SpriteButton
                  sprite="blue"
                  label="15 Rockets/Ships"
                  onClick={() => {
                    sound.playTapBus();
                    setStatus('PLAYING');
                    setShowRocketTest(true);
                  }}
                  className="w-full h-[46px]"
                  textClassName="text-[13px]"
                />
                <SpriteButton
                  sprite="blue"
                  label="5 Worlds"
                  onClick={() => {
                    sound.playTapBus();
                    setStatus('PLAYING');
                    setShowBackgroundModal(true);
                  }}
                  className="w-full h-[46px]"
                  textClassName="text-[13px]"
                />
              </div>

              <div className="text-xs font-bold text-slate-600 mb-2">Select Level (20 Patterns · 10 Roads)</div>
              <div className="grid grid-cols-4 gap-1.5 max-h-44 overflow-y-auto pr-1">
                {Array.from({ length: 20 }, (_, i) => i + 1).map((lvl) => {
                  const pat = getPatternForLevel(lvl);
                  const road = getRoadShapeForLevel(lvl);
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => handleSelectLevel(lvl)}
                      title={`Level ${lvl}: ${pat.name} · ${road.name}`}
                      className={`py-1.5 px-1 rounded-xl font-display font-bold transition-all cursor-pointer tabular-nums flex flex-col items-center leading-tight ${
                        lvl === levelNumber
                          ? 'bg-gradient-to-b from-[#38BDF8] to-[#0284C7] text-white border-2 border-[#FACC15] shadow'
                          : 'bg-white text-slate-700 hover:bg-sky-100 border border-slate-200'
                      }`}
                    >
                      <span className="text-sm">{lvl}</span>
                      <span
                        className={`text-[9px] font-semibold truncate max-w-full ${
                          lvl === levelNumber ? 'text-sky-100' : 'text-slate-500'
                        }`}
                      >
                        {pat.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* VICTORY MODAL */}
        {status === 'WON' && (
          <div className="absolute inset-0 z-30 bg-slate-950/75 flex items-center justify-center p-5">
            <div className="w-full max-w-[330px] rounded-[28px] bg-gradient-to-b from-[#FFFFFF] to-[#EFF6FF] border-[4px] border-[#FACC15] shadow-2xl p-6 text-center">
              <div className="flex items-end justify-center gap-1 mb-3">
                {(['green', 'cyan', 'white', 'orange', 'yellow'] as const).map((col, idx) => {
                  const spriteUrl = getRocketSpriteUrl(col);
                  const sizeCls =
                    idx === 2
                      ? 'w-14 h-16 -mt-2'
                      : idx === 1 || idx === 3
                        ? 'w-11 h-14'
                        : 'w-9 h-12 opacity-95';
                  return spriteUrl ? (
                    <img
                      key={col}
                      src={spriteUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      className={`${sizeCls} object-contain drop-shadow-md`}
                    />
                  ) : null;
                })}
              </div>
              <h2 className="font-display font-bold text-2xl text-[#0B5EC7] mb-1">
                Level {levelNumber} Launched!
              </h2>
              <p className="text-sm text-slate-600 mb-4">
                All {boardedProgress.total} passengers blasted off into orbit!
              </p>
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-amber-100 border border-amber-300 text-amber-800 font-display font-bold text-base mb-5">
                <img
                  src="/assets/ui/hud_coin.png"
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 object-contain"
                />
                +30 Coins
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <SpriteButton
                  sprite="blue"
                  label="Replay"
                  onClick={handleRestartLevel}
                  className="w-full h-[52px]"
                  textClassName="text-[16px]"
                />
                <SpriteButton
                  sprite="green"
                  label="Next Level"
                  onClick={handleNextLevel}
                  className="w-full h-[52px]"
                  textClassName="text-[16px]"
                />
              </div>
            </div>
          </div>
        )}

        {/* OUT OF SPACE MODAL */}
        {status === 'LOST' && (
          <div className="absolute inset-0 z-30 bg-slate-950/75 flex items-center justify-center p-5">
            <div className="w-full max-w-[330px] rounded-[28px] bg-gradient-to-b from-[#FFFFFF] to-[#FEF2F2] border-[4px] border-[#FBBF24] shadow-2xl p-6 text-center">
              <h2 className="font-display font-bold text-2xl text-red-600 mb-1">
                Launch Dock Full!
              </h2>
              <p className="text-sm text-slate-600 mb-5">
                No open bays left and waiting passengers do not match docked rockets.
              </p>
              <div className="flex flex-col gap-3">
                <SpriteButton
                  sprite="green"
                  label="Sort & Continue"
                  onClick={() => {
                    if (boosters.sort > 0 || coins >= BOOSTER_COST) {
                      if (boosters.sort > 0) {
                        setBoosters((b) => ({ ...b, sort: b.sort - 1 }));
                      } else {
                        setCoins((c) => c - BOOSTER_COST);
                      }
                      setStatus('PLAYING');
                      canvasRef.current?.applySortQueue();
                    } else {
                      setShowCoinModal(true);
                    }
                  }}
                  className="w-full h-[56px]"
                  textClassName="text-[17px]"
                />
                <SpriteButton
                  sprite="red"
                  label="Retry Level"
                  onClick={handleRestartLevel}
                  className="w-full h-[56px]"
                  textClassName="text-[17px]"
                />
              </div>
            </div>
          </div>
        )}

        {/* COIN BONUS MODAL */}
        {showCoinModal && (
          <div className="absolute inset-0 z-40 bg-slate-950/75 flex items-center justify-center p-5">
            <div className="relative w-full max-w-[310px] rounded-[28px] bg-gradient-to-b from-[#FFFFFF] to-[#FFFBEB] border-[4px] border-[#FBBF24] shadow-2xl p-5 text-center">
              <button
                type="button"
                onClick={() => setShowCoinModal(false)}
                aria-label="Close coin modal"
                className="absolute top-3 right-3 w-9 h-9 cursor-pointer active:scale-90 transition-transform"
              >
                <img
                  src="/assets/ui/icon_close.png"
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain drop-shadow"
                />
              </button>
              <img
                src="/assets/ui/hud_coin.png"
                alt=""
                referrerPolicy="no-referrer"
                className="w-16 h-16 mx-auto mb-2 object-contain drop-shadow-md"
              />
              <h3 className="font-display font-bold text-xl text-slate-800 mb-1">
                Free Coin Bonus
              </h3>
              <p className="text-xs text-slate-600 mb-4">
                Claim extra coins to unlock VIP bays or use boosters anytime.
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <SpriteButton
                  sprite="red"
                  label="Close"
                  onClick={() => setShowCoinModal(false)}
                  className="w-full h-[50px]"
                  textClassName="text-[15px]"
                />
                <SpriteButton
                  sprite="green"
                  label="Claim +50"
                  onClick={() => {
                    sound.playCoin();
                    triggerHaptic(18);
                    setCoins((c) => c + 50);
                    setShowCoinModal(false);
                    showToast('+50 Coins claimed!');
                  }}
                  className="w-full h-[50px]"
                  textClassName="text-[15px]"
                />
              </div>
            </div>
          </div>
        )}

        {/* INTERACTIVE 15-DESIGN ROCKET & SPACESHIP TEST LAB */}
        {showRocketTest && (
          <RocketTestModal
            activeDesign={rocketDesign}
            onApplyDesign={(design) => {
              setRocketDesign(design);
              try {
                localStorage.setItem('frost_rocket_design', design);
              } catch {
                // Ignore storage failures
              }
              setShowRocketTest(false);
              const spec = ROCKET_DESIGNS.find((d) => d.id === design);
              showToast(`${spec?.name ?? design} selected!`);
            }}
            onClose={() => setShowRocketTest(false)}
          />
        )}

        {/* 5 LAUNCHPORT BACKGROUNDS PICKER */}
        {showBackgroundModal && (
          <BackgroundModal
            activeBackground={backgroundId}
            onApplyBackground={(bgId) => {
              setBackgroundId(bgId);
              try {
                localStorage.setItem('frost_background_id', bgId);
              } catch {
                // Ignore storage failures
              }
              setShowBackgroundModal(false);
              const spec = getBackgroundById(bgId);
              showToast(`${spec.name} background active!`);
            }}
            onClose={() => setShowBackgroundModal(false)}
          />
        )}
      </div>
    </div>
  );
}

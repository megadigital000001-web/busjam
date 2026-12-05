import React, { useState } from 'react';
import {
  ALL_BACKGROUNDS,
  BackgroundId,
  getBackgroundById,
  NEW_BACKGROUNDS,
} from '../utils/backgrounds';
import { sound } from '../utils/sound';

interface BackgroundModalProps {
  activeBackground: BackgroundId;
  onApplyBackground: (id: BackgroundId) => void;
  onClose: () => void;
}

export const BackgroundModal: React.FC<BackgroundModalProps> = ({
  activeBackground,
  onApplyBackground,
  onClose,
}) => {
  const [selectedId, setSelectedId] = useState<BackgroundId>(activeBackground);
  const selectedSpec = getBackgroundById(selectedId);

  return (
    <div className="absolute inset-0 z-40 bg-slate-950/80 backdrop-blur-[2px] flex items-center justify-center p-3">
      <div className="relative w-full max-w-[356px] rounded-[28px] bg-gradient-to-b from-[#0F2A4D] via-[#133866] to-[#0B203B] border-[4px] border-[#FBBF24] shadow-[0_20px_60px_rgba(0,0,0,0.7)] p-3.5 text-white">
        {/* Header */}
        <div className="flex items-center justify-between mb-2">
          <div>
            <h2 className="font-display font-bold text-lg text-[#FEF08A] leading-tight">
              Launchport Worlds
            </h2>
            <p className="text-[11px] font-semibold text-sky-200/90 leading-tight truncate max-w-[260px]">
              {selectedSpec.name} · {selectedSpec.tagline}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              sound.playTapBus();
              onClose();
            }}
            aria-label="Close Launchport Worlds"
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

        {/* Selected Background Full-Detail Portrait Showcase */}
        <div className="relative w-full h-[214px] rounded-2xl overflow-hidden bg-slate-900 border-2 border-sky-400/40 shadow-inner mb-2.5 flex items-center justify-center">
          <img
            src={selectedSpec.imageUrl}
            alt={selectedSpec.name}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-center"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-slate-950/85 via-slate-950/40 to-transparent" />
          <div className="pointer-events-none absolute bottom-2 left-3 right-3 flex items-end justify-between gap-2">
            <div>
              <div className="font-display font-bold text-sm text-white leading-tight drop-shadow">
                {selectedSpec.name}
              </div>
              <div className="text-[10px] font-medium text-sky-200/95 leading-tight drop-shadow">
                {selectedSpec.tagline}
              </div>
            </div>
            {selectedId === activeBackground && (
              <span className="text-[10px] font-bold text-emerald-300 whitespace-nowrap shrink-0 drop-shadow">
                Active
              </span>
            )}
          </div>
        </div>

        {/* 5 New Launchport Background Cards */}
        <div className="grid grid-cols-5 gap-1.5 mb-2.5">
          {NEW_BACKGROUNDS.map((bg) => {
            const isSelected = bg.id === selectedId;
            const isEquipped = bg.id === activeBackground;
            return (
              <button
                key={bg.id}
                type="button"
                onClick={() => {
                  sound.playTapBus();
                  setSelectedId(bg.id);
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
                <div className="w-full aspect-[9/14] rounded-lg overflow-hidden bg-slate-800">
                  <img
                    src={bg.imageUrl}
                    alt={bg.name}
                    referrerPolicy="no-referrer"
                    draggable={false}
                    className="w-full h-full object-cover object-center"
                  />
                </div>
                <span className="text-[9px] font-display font-bold text-white leading-tight text-center mt-1 truncate w-full">
                  {bg.name.split(' ')[0]}
                </span>
              </button>
            );
          })}
        </div>

        {/* Actions: Optional Classic Frost Switch + Apply Selected World */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              sound.playTapBus();
              const classic = ALL_BACKGROUNDS.find((b) => b.id === 'classic');
              if (classic) setSelectedId(classic.id);
            }}
            className="relative flex items-center justify-center h-[46px] select-none cursor-pointer transition-transform duration-100 active:scale-95 hover:brightness-105"
          >
            <img
              src="/assets/ui/btn_blue.png"
              alt=""
              referrerPolicy="no-referrer"
              draggable={false}
              className="pointer-events-none absolute inset-0 w-full h-full object-fill drop-shadow"
            />
            <span className="relative z-10 font-display font-bold text-white tracking-wide game-btn-text text-[14px] -mt-0.5 whitespace-nowrap">
              Classic Frost
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              sound.playBooster();
              onApplyBackground(selectedId);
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
            <span className="relative z-10 font-display font-bold text-white tracking-wide game-btn-text text-[14px] -mt-0.5 whitespace-nowrap">
              Use World
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

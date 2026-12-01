import React from 'react';

export const AirliftIcon: React.FC = () => (
  <svg viewBox="0 0 48 48" className="w-10 h-10 drop-shadow-sm" fill="none">
    {/* Stylized rescue helicopter / lift over a red-and-blue bus */}
    <rect x="10" y="25" width="28" height="14" rx="4" fill="#EF4444" stroke="#991B1B" strokeWidth="1.5" />
    <rect x="13" y="28" width="9" height="5" rx="1.5" fill="#BAE6FD" />
    <rect x="24" y="28" width="9" height="5" rx="1.5" fill="#BAE6FD" />
    <circle cx="16" cy="40" r="2.5" fill="#1E293B" />
    <circle cx="32" cy="40" r="2.5" fill="#1E293B" />
    {/* Rotor & hook */}
    <path d="M24 14V25" stroke="#475569" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M20 22L24 25L28 22" stroke="#F59E0B" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    <ellipse cx="24" cy="12" rx="14" ry="3.2" fill="#38BDF8" stroke="#0284C7" strokeWidth="1.5" />
    <circle cx="24" cy="12" r="2.6" fill="#FACC15" />
  </svg>
);

export const ShuffleIcon: React.FC = () => (
  <svg viewBox="0 0 48 48" className="w-10 h-10 drop-shadow-sm" fill="none">
    {/* Bold orange circular double arrows matching the center button in the video */}
    <path
      d="M14 21C15.8 15.2 21.4 11.5 27.6 12.2C31.3 12.6 34.4 14.5 36.4 17.3"
      stroke="#FF8A00"
      strokeWidth="5.2"
      strokeLinecap="round"
    />
    <path d="M38.5 11.5L38 20.5L29.5 18.2L38.5 11.5Z" fill="#FF8A00" />

    <path
      d="M34 27C32.2 32.8 26.6 36.5 20.4 35.8C16.7 35.4 13.6 33.5 11.6 30.7"
      stroke="#FF8A00"
      strokeWidth="5.2"
      strokeLinecap="round"
    />
    <path d="M9.5 36.5L10 27.5L18.5 29.8L9.5 36.5Z" fill="#FF8A00" />
  </svg>
);

export const SortQueueIcon: React.FC = () => (
  <svg viewBox="0 0 48 48" className="w-10 h-10 drop-shadow-sm" fill="none">
    {/* Green & cyan crowd-sort / fast-board icon */}
    <rect x="8" y="23" width="32" height="16" rx="5" fill="#22C55E" stroke="#15803D" strokeWidth="1.6" />
    <rect x="12" y="26" width="10" height="6" rx="2" fill="#E0F2FE" />
    <rect x="25" y="26" width="11" height="6" rx="2" fill="#E0F2FE" />
    {/* Little colorful passenger heads hopping in */}
    <circle cx="15" cy="14" r="4.2" fill="#FDE047" stroke="#CA8A04" strokeWidth="1.4" />
    <circle cx="24" cy="11" r="4.5" fill="#06B6D4" stroke="#0E7490" strokeWidth="1.4" />
    <circle cx="33" cy="14" r="4.2" fill="#84CC16" stroke="#4D7C0F" strokeWidth="1.4" />
    <path d="M24 17V22M21 20L24 23L27 20" stroke="#FACC15" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

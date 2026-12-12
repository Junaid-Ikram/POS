import React, { useState } from 'react';

interface BillmateLogoProps {
  size?: number;
  borderRadius?: number;
  glow?: boolean;
  style?: React.CSSProperties;
}

export const BillmateLogo: React.FC<BillmateLogoProps> = ({
  size = 32,
  borderRadius,
  glow = false,
  style
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const radius = borderRadius ?? Math.max(6, Math.round(size * 0.24));

  if (!imgFailed) {
    return (
      <img
        src="./logo.png"
        alt="Billmate POS"
        width={size}
        height={size}
        draggable={false}
        onError={() => setImgFailed(true)}
        style={{
          width: `${size}px`,
          height: `${size}px`,
          borderRadius: `${radius}px`,
          objectFit: 'cover',
          flexShrink: 0,
          boxShadow: glow ? '0 6px 20px rgba(99, 102, 241, 0.35)' : '0 2px 6px rgba(0, 0, 0, 0.22)',
          ...style
        }}
      />
    );
  }

  // Vector fallback depicting the isometric POS checkout terminal + receipt slip
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: `${radius}px`,
        flexShrink: 0,
        boxShadow: glow ? '0 6px 20px rgba(99, 102, 241, 0.35)' : undefined,
        ...style
      }}
    >
      <defs>
        <linearGradient id="bmt_bg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0b1120" />
          <stop offset="100%" stopColor="#1e1b4b" />
        </linearGradient>
        <linearGradient id="bmt_term" x1="14" y1="22" x2="50" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6366f1" />
          <stop offset="100%" stopColor="#4338ca" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill="url(#bmt_bg)" />
      <rect x="13" y="23" width="38" height="29" rx="7" fill="url(#bmt_term)" />
      <rect x="22" y="10" width="20" height="17" rx="3" fill="#f8fafc" />
      <circle cx="32" cy="16.5" r="3.6" fill="#06b6d4" />
      <path d="M30.4 16.5L31.5 17.6L33.8 15.3" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="25" y="22" width="14" height="2" rx="1" fill="#64748b" />
      <rect x="17" y="29" width="30" height="13" rx="3" fill="#0f172a" />
      <rect x="20" y="32" width="15" height="4" rx="1.5" fill="#06b6d4" />
      <rect x="20" y="38" width="10" height="2" rx="1" fill="#818cf8" />
      <rect x="38" y="32" width="6" height="8" rx="1.5" fill="#6366f1" />
      <rect x="23" y="46" width="18" height="2.5" rx="1.25" fill="#38bdf8" />
    </svg>
  );
};

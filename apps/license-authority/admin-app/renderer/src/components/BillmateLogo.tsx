import React, { useState } from 'react';

interface BillmateLogoProps {
  size?: number;
  borderRadius?: number;
  style?: React.CSSProperties;
}

export const BillmateLogo: React.FC<BillmateLogoProps> = ({
  size = 32,
  borderRadius,
  style
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const radius = borderRadius ?? Math.max(6, Math.round(size * 0.24));

  if (!imgFailed) {
    return (
      <img
        src="./logo.png"
        alt="Billmate Authority"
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
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.22)',
          ...style
        }}
      />
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ borderRadius: `${radius}px`, flexShrink: 0, ...style }}>
      <rect width="64" height="64" rx="14" fill="#0f172a" />
      <rect x="13" y="23" width="38" height="29" rx="7" fill="#4f46e5" />
      <rect x="22" y="10" width="20" height="17" rx="3" fill="#f8fafc" />
      <circle cx="32" cy="16.5" r="3.6" fill="#06b6d4" />
      <rect x="17" y="29" width="30" height="13" rx="3" fill="#0f172a" />
      <rect x="20" y="32" width="15" height="4" rx="1.5" fill="#06b6d4" />
    </svg>
  );
};

import React, { useState, useEffect } from 'react';
import { Minus, Square, Copy, X, ArrowUpCircle, Info, ShieldCheck } from 'lucide-react';
import { BillmateLogo } from './BillmateLogo.tsx';

interface WindowTitleBarProps {
  storeName?: string;
  appVersion?: string;
  updateAvailableVersion?: string | null;
  onOpenAboutAndUpdates?: () => void;
}

export const WindowTitleBar: React.FC<WindowTitleBarProps> = ({
  storeName,
  appVersion = '1.0.0',
  updateAvailableVersion,
  onOpenAboutAndUpdates
}) => {
  const [isMaximized, setIsMaximized] = useState(false);
  const [hoveredBtn, setHoveredBtn] = useState<string | null>(null);

  const winApi = typeof window !== 'undefined' ? (window as any).billmateWindow : undefined;
  const isElectron = Boolean(winApi);

  useEffect(() => {
    if (!winApi) return;
    winApi.isMaximized?.().then((val: boolean) => setIsMaximized(Boolean(val))).catch(() => {});
    const unsub = winApi.onMaximizeChanged?.((maximized: boolean) => {
      setIsMaximized(Boolean(maximized));
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, [winApi]);

  return (
    <header
      className="custom-window-titlebar"
      onDoubleClick={() => winApi?.toggleMaximize?.()}
      style={{
        height: '36px',
        minHeight: '36px',
        width: '100%',
        backgroundColor: 'var(--bg-sidebar)',
        borderBottom: '1px solid var(--border-subtle)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingLeft: '12px',
        paddingRight: isElectron ? '0px' : '12px',
        userSelect: 'none',
        zIndex: 3000,
        WebkitAppRegion: 'drag'
      } as React.CSSProperties}
    >
      {/* Left: Brand Logo, Product Name, Version & Store Badge */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '9px', minWidth: 0 }}>
        <BillmateLogo size={20} borderRadius={5} />
        <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.01em', whiteSpace: 'nowrap' }}>
          Billmate POS
        </span>
        <span
          className="mono"
          style={{
            fontSize: '9.5px',
            fontWeight: 700,
            padding: '1px 6px',
            borderRadius: '4px',
            backgroundColor: 'var(--bg-surface-elevated)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-muted)'
          }}
        >
          v{appVersion}
        </span>

        {storeName && (
          <>
            <span style={{ color: 'var(--border-strong)', fontSize: '11px' }}>|</span>
            <span style={{
              fontSize: '11px',
              fontWeight: 600,
              color: 'var(--text-secondary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '240px'
            }}>
              {storeName}
            </span>
          </>
        )}
      </div>

      {/* Center: Update Available Pill OR Security Status */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        {updateAvailableVersion ? (
          <button
            type="button"
            onClick={onOpenAboutAndUpdates}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '3px 10px',
              borderRadius: '999px',
              border: '1px solid rgba(16, 185, 129, 0.4)',
              backgroundColor: 'rgba(16, 185, 129, 0.14)',
              color: 'var(--accent-emerald)',
              fontSize: '10.5px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
            title="Click to view release notes and install update"
          >
            <ArrowUpCircle size={12} />
            <span>Update v{updateAvailableVersion} Ready</span>
          </button>
        ) : (
          <span style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            fontSize: '10.5px',
            color: 'var(--text-muted)',
            fontWeight: 600,
            pointerEvents: 'none'
          }}>
            <ShieldCheck size={12} color="var(--accent-indigo)" />
            <span>Ed25519 Verified Commercial Terminal</span>
          </span>
        )}
      </div>

      {/* Right: About/Updates Trigger + Frameless Window Controls */}
      <div style={{ display: 'flex', alignItems: 'center', height: '100%', WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        {onOpenAboutAndUpdates && (
          <button
            type="button"
            onClick={onOpenAboutAndUpdates}
            title="About Billmate POS & Software Updates"
            onMouseEnter={() => setHoveredBtn('about')}
            onMouseLeave={() => setHoveredBtn(null)}
            style={{
              height: '26px',
              padding: '0 9px',
              marginRight: isElectron ? '6px' : '0',
              borderRadius: '6px',
              border: '1px solid var(--border-subtle)',
              backgroundColor: hoveredBtn === 'about' ? 'var(--bg-card-hover)' : 'var(--bg-surface-elevated)',
              color: 'var(--text-secondary)',
              fontSize: '10.5px',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              position: 'relative',
              transition: 'all 0.12s ease'
            }}
          >
            <Info size={12} color="var(--accent-indigo)" />
            <span>About & Updates</span>
            {updateAvailableVersion && (
              <span style={{
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                backgroundColor: 'var(--accent-emerald)'
              }} />
            )}
          </button>
        )}

        {isElectron && (
          <div style={{ display: 'flex', alignItems: 'center', height: '100%' }}>
            <button
              type="button"
              aria-label="Minimize window"
              title="Minimize"
              onClick={() => winApi?.minimize?.()}
              onMouseEnter={() => setHoveredBtn('min')}
              onMouseLeave={() => setHoveredBtn(null)}
              style={{
                width: '44px',
                height: '100%',
                border: 'none',
                backgroundColor: hoveredBtn === 'min' ? 'var(--bg-card-hover)' : 'transparent',
                color: 'var(--text-secondary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                transition: 'background-color 0.12s ease'
              }}
            >
              <Minus size={14} />
            </button>

            <button
              type="button"
              aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
              title={isMaximized ? 'Restore Down' : 'Maximize'}
              onClick={() => winApi?.toggleMaximize?.()}
              onMouseEnter={() => setHoveredBtn('max')}
              onMouseLeave={() => setHoveredBtn(null)}
              style={{
                width: '44px',
                height: '100%',
                border: 'none',
                backgroundColor: hoveredBtn === 'max' ? 'var(--bg-card-hover)' : 'transparent',
                color: 'var(--text-secondary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                transition: 'background-color 0.12s ease'
              }}
            >
              {isMaximized ? <Copy size={12} /> : <Square size={12} />}
            </button>

            <button
              type="button"
              aria-label="Close window"
              title="Close"
              onClick={() => winApi?.close?.()}
              onMouseEnter={() => setHoveredBtn('close')}
              onMouseLeave={() => setHoveredBtn(null)}
              style={{
                width: '46px',
                height: '100%',
                border: 'none',
                backgroundColor: hoveredBtn === 'close' ? '#e11d48' : 'transparent',
                color: hoveredBtn === 'close' ? '#ffffff' : 'var(--text-secondary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                transition: 'all 0.12s ease'
              }}
            >
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};

import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  ShieldAlert,
  Wifi,
  WifiOff,
  QrCode,
  RefreshCw
} from 'lucide-react';
import { AirgapLeaseExtensionModal } from './AirgapLeaseExtensionModal.tsx';

interface LeaseStatusHeaderBadgeProps {
  onLeaseExpired?: (reason?: string) => void;
  showBannerWhenWarning?: boolean;
}

export const LeaseStatusHeaderBadge: React.FC<LeaseStatusHeaderBadgeProps> = ({
  onLeaseExpired,
  showBannerWhenWarning = true
}) => {
  const [leaseSummary, setLeaseSummary] = useState<any>(null);
  const [isOnlineReachable, setIsOnlineReachable] = useState<boolean>(true);
  const [showDetailsPopover, setShowDetailsPopover] = useState(false);
  const [showAirgapModal, setShowAirgapModal] = useState(false);
  const [isRefreshingOnline, setIsRefreshingOnline] = useState(false);

  const pollLeaseAndNetwork = async () => {
    const win = window as any;
    try {
      if (win.billmateLicensing?.getLeaseStatus) {
        const st = await win.billmateLicensing.getLeaseStatus();
        setLeaseSummary(st);
        if (st && !st.isValid && (st.errorCode === 'LEASE_EXPIRED' || st.errorCode === 'CLOCK_ROLLBACK')) {
          onLeaseExpired?.(st.errorMessage);
        }
      }
      if (win.billmateLicensing?.checkServerHealth) {
        const health = await win.billmateLicensing.checkServerHealth();
        setIsOnlineReachable(Boolean(health?.reachable));
      } else {
        setIsOnlineReachable(navigator.onLine);
      }
    } catch {
      setIsOnlineReachable(false);
    }
  };

  useEffect(() => {
    pollLeaseAndNetwork();
    const timer = setInterval(pollLeaseAndNetwork, 20000);
    window.addEventListener('focus', pollLeaseAndNetwork);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', pollLeaseAndNetwork);
    };
  }, []);

  const handleOnlineRefresh = async () => {
    const win = window as any;
    if (!win.billmateLicensing?.renewLeaseNow) return;
    setIsRefreshingOnline(true);
    try {
      const res = await win.billmateLicensing.renewLeaseNow();
      if (res?.leaseSummary) {
        setLeaseSummary(res.leaseSummary);
      }
      await pollLeaseAndNetwork();
    } finally {
      setIsRefreshingOnline(false);
    }
  };

  if (!leaseSummary || !leaseSummary.validUntil) {
    return null;
  }

  const days = Number(leaseSummary.daysRemaining ?? 0);
  const level: 'NORMAL' | 'WARNING_3D' | 'WARNING_2D' | 'CRITICAL_1D' | 'EXPIRED' =
    leaseSummary.warningLevel ||
    (!leaseSummary.isValid || days <= 0
      ? 'EXPIRED'
      : days === 1
      ? 'CRITICAL_1D'
      : days === 2
      ? 'WARNING_2D'
      : days <= 3
      ? 'WARNING_3D'
      : 'NORMAL');

  const palette =
    level === 'EXPIRED' || level === 'CRITICAL_1D'
      ? {
          bg: 'rgba(239, 68, 68, 0.14)',
          border: 'rgba(239, 68, 68, 0.45)',
          color: '#ef4444',
          label: level === 'EXPIRED' ? 'Lease Expired' : `Critical: 1 Day Left (${leaseSummary.hoursRemaining || 24}h)`
        }
      : level === 'WARNING_2D'
      ? {
          bg: 'rgba(249, 115, 22, 0.15)',
          border: 'rgba(249, 115, 22, 0.45)',
          color: '#f97316',
          label: 'Warning: 2 Days Left'
        }
      : level === 'WARNING_3D'
      ? {
          bg: 'rgba(245, 158, 11, 0.14)',
          border: 'rgba(245, 158, 11, 0.4)',
          color: '#f59e0b',
          label: 'Lease: 3 Days Left'
        }
      : {
          bg: 'var(--bg-surface-elevated)',
          border: 'var(--border-subtle)',
          color: 'var(--accent-emerald)',
          label: `Lease Active (${days}d)`
        };

  const formattedExpiry = new Date(leaseSummary.validUntil).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

  return (
    <>
      <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
        <button
          type="button"
          onClick={() => setShowDetailsPopover((v) => !v)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '5px 10px',
            borderRadius: '999px',
            backgroundColor: palette.bg,
            border: `1px solid ${palette.border}`,
            color: level === 'NORMAL' ? 'var(--text-secondary)' : palette.color,
            fontSize: '11px',
            fontWeight: 800,
            cursor: 'pointer',
            whiteSpace: 'nowrap'
          }}
          title={`Offline Lease Status: ${palette.label} • Expires ${formattedExpiry}`}
        >
          {level === 'NORMAL' ? (
            <ShieldCheck size={13} color={palette.color} />
          ) : level === 'CRITICAL_1D' || level === 'EXPIRED' ? (
            <ShieldAlert size={13} color={palette.color} />
          ) : (
            <AlertTriangle size={13} color={palette.color} />
          )}
          <span>{palette.label}</span>
          {!isOnlineReachable && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', opacity: 0.9 }}>
              • <WifiOff size={11} /> Offline
            </span>
          )}
        </button>

        {showDetailsPopover && (
          <div
            style={{
              position: 'absolute',
              top: 'calc(100% + 8px)',
              right: 0,
              width: '320px',
              padding: '14px',
              borderRadius: '12px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-strong)',
              boxShadow: '0 18px 36px rgba(0, 0, 0, 0.35)',
              zIndex: 9600,
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              textAlign: 'left'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)' }}>
                Offline License Lease Status
              </span>
              <span
                className={`badge ${isOnlineReachable ? 'badge-success' : 'badge-warning'}`}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '10px' }}
              >
                {isOnlineReachable ? <Wifi size={10} /> : <WifiOff size={10} />}
                {isOnlineReachable ? 'AUTHORITY ONLINE' : 'OPERATING OFFLINE'}
              </span>
            </div>

            <div
              style={{
                padding: '9px 11px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-surface-elevated)',
                border: '1px solid var(--border-subtle)',
                fontSize: '11.5px',
                color: 'var(--text-secondary)',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px'
              }}
            >
              <div>
                <strong>Status:</strong>{' '}
                <span style={{ color: palette.color, fontWeight: 800 }}>
                  {leaseSummary.isValid ? 'ACTIVE' : 'EXPIRED'} ({days} day{days === 1 ? '' : 's'} remaining)
                </span>
              </div>
              <div>
                <strong>Exact Expiration:</strong> <span className="mono">{formattedExpiry}</span>
              </div>
              <div>
                <strong>Authorization Source:</strong>{' '}
                <span>{leaseSummary.source === 'AIRGAP_EXTENSION' ? 'Air-Gapped QR/PIN Extension' : 'Ed25519 Signed Lease'}</span>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '7px' }}>
              <button
                type="button"
                className="btn-secondary"
                style={{ flex: 1, justifyContent: 'center', fontSize: '11px', padding: '7px 8px' }}
                disabled={isRefreshingOnline}
                onClick={handleOnlineRefresh}
              >
                <RefreshCw size={12} />
                <span>{isRefreshingOnline ? 'Syncing...' : 'Refresh Online'}</span>
              </button>
              <button
                type="button"
                className="btn-primary"
                style={{ flex: 1.2, justifyContent: 'center', fontSize: '11px', padding: '7px 8px' }}
                onClick={() => {
                  setShowDetailsPopover(false);
                  setShowAirgapModal(true);
                }}
              >
                <QrCode size={12} />
                <span>Extend via QR / PIN</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Prominent Header Warning Strip when <= 3 days remain */}
      {showBannerWhenWarning && level !== 'NORMAL' && (
        <div
          style={{
            position: 'fixed',
            bottom: '12px',
            right: '16px',
            maxWidth: '480px',
            zIndex: 9200,
            padding: '10px 14px',
            borderRadius: '11px',
            backgroundColor: 'var(--bg-card)',
            border: `1.5px solid ${palette.color}`,
            boxShadow: '0 12px 28px rgba(0,0,0,0.32)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
            {level === 'CRITICAL_1D' || level === 'EXPIRED' ? (
              <ShieldAlert size={18} color={palette.color} style={{ flexShrink: 0 }} />
            ) : (
              <AlertTriangle size={18} color={palette.color} style={{ flexShrink: 0 }} />
            )}
            <div style={{ fontSize: '11.5px', lineHeight: 1.35 }}>
              <div style={{ fontWeight: 800, color: palette.color }}>
                {level === 'CRITICAL_1D'
                  ? `CRITICAL LEASE WARNING — ${days} Day (${leaseSummary.hoursRemaining}h) Remaining`
                  : level === 'WARNING_2D'
                  ? 'PROMINENT WARNING — 2 Days Remaining on Offline Lease'
                  : level === 'WARNING_3D'
                  ? 'Offline Lease Warning — 3 Days Remaining'
                  : 'Offline Lease Expired — Checkout Restricted'}
              </div>
              <div style={{ color: 'var(--text-secondary)', fontSize: '11px' }}>
                Expires <span className="mono">{formattedExpiry}</span>{' '}
                {!isOnlineReachable ? '• Terminal Operating Offline' : ''}
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn-primary"
            style={{
              backgroundColor: palette.color,
              borderColor: palette.color,
              fontSize: '11px',
              padding: '6px 11px',
              whiteSpace: 'nowrap'
            }}
            onClick={() => setShowAirgapModal(true)}
          >
            <QrCode size={12} />
            <span>Extend Lease</span>
          </button>
        </div>
      )}

      {showAirgapModal && (
        <AirgapLeaseExtensionModal
          onClose={() => setShowAirgapModal(false)}
          onExtendedSuccess={() => {
            setShowAirgapModal(false);
            pollLeaseAndNetwork();
          }}
        />
      )}
    </>
  );
};

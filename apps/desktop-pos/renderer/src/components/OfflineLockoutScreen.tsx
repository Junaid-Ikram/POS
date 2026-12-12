import React, { useState, useEffect } from 'react';
import { WifiOff, RefreshCw, QrCode, AlertCircle, Clock } from 'lucide-react';
import { BillmateLogo } from './BillmateLogo.tsx';
import { AirgapLeaseExtensionModal } from './AirgapLeaseExtensionModal.tsx';

interface OfflineLockoutScreenProps {
  onUnlockSuccess: () => void;
  errorMessage?: string;
  errorCode?: string;
}

export const OfflineLockoutScreen: React.FC<OfflineLockoutScreenProps> = ({
  onUnlockSuccess,
  errorMessage,
  errorCode
}) => {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [showAirGappedModal, setShowAirGappedModal] = useState(false);
  const [leaseSummary, setLeaseSummary] = useState<any>(null);
  const [deviceId, setDeviceId] = useState(
    localStorage.getItem('billmate_terminal_device_id') || localStorage.getItem('billmate_device_id') || 'dev_terminal_01'
  );

  useEffect(() => {
    const win = window as any;
    if (win.billmateLicensing?.getDeviceInfo) {
      win.billmateLicensing.getDeviceInfo().then((info: any) => {
        if (info?.deviceId) setDeviceId(info.deviceId);
      }).catch(() => {});
    }
    if (win.billmateLicensing?.getLeaseStatus) {
      win.billmateLicensing.getLeaseStatus().then((st: any) => {
        setLeaseSummary(st);
      }).catch(() => {});
    }
  }, []);

  const isClockRollback =
    errorCode === 'CLOCK_ROLLBACK' ||
    leaseSummary?.errorCode === 'CLOCK_ROLLBACK' ||
    String(errorMessage || '').toLowerCase().includes('clock');

  const handleRetryOnline = async () => {
    setIsRefreshing(true);
    setRefreshError(null);

    try {
      const win = window as any;
      if (win.billmateLicensing?.renewLeaseNow) {
        const result = await win.billmateLicensing.renewLeaseNow();
        if (result.success && result.leaseSummary?.isValid) {
          onUnlockSuccess();
          return;
        } else {
          setRefreshError(
            result.leaseSummary?.errorMessage ||
              'Unable to reach License Authority Server or lease has been revoked.'
          );
        }
      } else {
        setTimeout(() => {
          onUnlockSuccess();
        }, 800);
        return;
      }
    } catch (err: any) {
      setRefreshError(`Connection error: ${err.message || 'Server unreachable'}`);
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        backgroundColor: 'var(--bg-canvas)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        overflowY: 'auto',
        boxSizing: 'border-box',
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-sans)'
      }}
    >
      <div
        style={{
          maxWidth: '560px',
          width: '100%',
          backgroundColor: 'var(--bg-card, #131b2e)',
          border: '1px solid #ef4444',
          borderRadius: '16px',
          padding: '34px 36px',
          boxShadow: '0 25px 50px -12px rgba(239, 68, 68, 0.25)',
          textAlign: 'center'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '14px' }}>
          <BillmateLogo size={44} glow />
        </div>

        <div
          style={{
            width: '70px',
            height: '70px',
            borderRadius: '50%',
            backgroundColor: 'rgba(239, 68, 68, 0.15)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 18px auto',
            border: '1px solid rgba(239, 68, 68, 0.3)'
          }}
        >
          {isClockRollback ? <Clock size={34} color="#ef4444" /> : <WifiOff size={34} color="#ef4444" />}
        </div>

        <h1 style={{ fontSize: '21px', fontWeight: 800, margin: '0 0 8px 0', color: '#f87171' }}>
          {isClockRollback
            ? 'System Clock Tampering / Rollback Detected'
            : 'Offline License Lease Expired'}
        </h1>

        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '0 0 18px 0', lineHeight: 1.5 }}>
          {isClockRollback
            ? 'Windows system date/time was rolled backward behind the cryptographically sealed monotonic timestamp anchor. Restore accurate Windows system time or synchronize online with the Licensing Authority.'
            : 'This POS terminal has operated offline beyond its authorized lease expiration window. Checkout operations are paused until the lease is refreshed online or extended via Air-Gapped WhatsApp / QR PIN.'}
        </p>

        {leaseSummary?.validUntil && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-subtle)',
              marginBottom: '16px',
              fontSize: '12px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px'
            }}
          >
            <span>
              <strong>Status:</strong>{' '}
              <span style={{ color: '#ef4444', fontWeight: 800 }}>
                {isClockRollback ? 'CLOCK ROLLBACK LOCKOUT' : 'EXPIRED'}
              </span>
            </span>
            <span>
              <strong>Lease Expiration:</strong>{' '}
              <span className="mono">{new Date(leaseSummary.validUntil).toLocaleString()}</span>
            </span>
          </div>
        )}

        <div
          style={{
            backgroundColor: 'rgba(239, 68, 68, 0.08)',
            border: '1px dashed rgba(239, 68, 68, 0.3)',
            borderRadius: '8px',
            padding: '11px 16px',
            marginBottom: '20px',
            fontSize: '13px',
            color: 'var(--text-primary)',
            direction: 'rtl'
          }}
        >
          {isClockRollback
            ? 'کمپیوٹر کی تاریخ یا وقت پیچھے کیا گیا ہے۔ براہ کرم ونڈوز کا درست وقت بحال کریں یا سرور سے آن لائن تجدید کریں۔'
            : 'اس ٹرمینل کی آف لائن لائسنس مدت ختم ہو چکی ہے۔ انٹرنیٹ سے تجدید کریں یا واٹس ایپ QR کوڈ کے ذریعے 8 ہندسوں کا پن حاصل کریں۔'}
        </div>

        {(errorMessage || refreshError) && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              backgroundColor: 'rgba(220, 38, 38, 0.16)',
              border: '1px solid #dc2626',
              borderRadius: '8px',
              padding: '10px 14px',
              marginBottom: '18px',
              textAlign: 'left',
              fontSize: '12px',
              color: '#fca5a5'
            }}
          >
            <AlertCircle size={16} color="#f87171" style={{ flexShrink: 0 }} />
            <span>{refreshError || errorMessage}</span>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <button
            type="button"
            onClick={handleRetryOnline}
            disabled={isRefreshing}
            style={{
              height: '45px',
              backgroundColor: '#3b82f6',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              fontWeight: 700,
              fontSize: '13.5px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '10px',
              cursor: isRefreshing ? 'not-allowed' : 'pointer',
              opacity: isRefreshing ? 0.7 : 1
            }}
          >
            <RefreshCw size={17} className={isRefreshing ? 'spin' : ''} />
            <span>{isRefreshing ? 'Contacting Authority Server...' : 'Connect to Internet & Refresh Lease'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAirGappedModal(true)}
            style={{
              height: '42px',
              backgroundColor: 'var(--bg-surface-elevated)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-strong)',
              borderRadius: '8px',
              fontWeight: 700,
              fontSize: '13px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              cursor: 'pointer'
            }}
          >
            <QrCode size={16} color="var(--accent-indigo)" />
            <span>Air-Gapped WhatsApp / QR Code Lease Extension (8-Char PIN)</span>
          </button>
        </div>

        <div
          style={{
            marginTop: '24px',
            paddingTop: '14px',
            borderTop: '1px solid var(--border-subtle)',
            fontSize: '11px',
            color: 'var(--text-muted)',
            display: 'flex',
            justifyContent: 'space-between'
          }}
        >
          <span>
            Terminal ID: <code className="mono" style={{ color: 'var(--text-secondary)' }}>{deviceId}</code>
          </span>
          <span>Protocol: Ed25519 + Challenge-Bound Verifier</span>
        </div>
      </div>

      {showAirGappedModal && (
        <AirgapLeaseExtensionModal
          onClose={() => setShowAirGappedModal(false)}
          onExtendedSuccess={() => {
            setShowAirGappedModal(false);
            onUnlockSuccess();
          }}
        />
      )}
    </div>
  );
};

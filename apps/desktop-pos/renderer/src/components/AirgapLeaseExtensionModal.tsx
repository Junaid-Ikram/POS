import React, { useState, useEffect } from 'react';
import {
  QrCode,
  KeyRound,
  Copy,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  X
} from 'lucide-react';

interface AirgapLeaseExtensionModalProps {
  onClose: () => void;
  onExtendedSuccess?: (result: { grantedDays: number; validUntil: string }) => void;
}

export const AirgapLeaseExtensionModal: React.FC<AirgapLeaseExtensionModalProps> = ({
  onClose,
  onExtendedSuccess
}) => {
  const [requestedDays, setRequestedDays] = useState<7 | 14 | 30>(14);
  const [challengeData, setChallengeData] = useState<{
    challengeId: string;
    licenseId: string;
    businessName: string;
    deviceId: string;
    counter: number;
    currentLeaseValidUntil: string;
    expiresAt: string;
    failedAttempts: number;
    status: string;
    encodedChallenge: string;
    qrSvg: string;
  } | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [isRedeeming, setIsRedeeming] = useState(false);
  const [copiedChallenge, setCopiedChallenge] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successResult, setSuccessResult] = useState<{ grantedDays: number; validUntil: string } | null>(null);

  const loadOrCreateChallenge = async (forceNew: boolean = false, daysTier: 7 | 14 | 30 = requestedDays) => {
    setIsGenerating(true);
    setErrorMessage(null);
    try {
      const win = window as any;
      if (win.billmateLicensing?.getOrCreateAirgapChallenge) {
        const res = await win.billmateLicensing.getOrCreateAirgapChallenge({
          requestedDays: daysTier,
          forceNew
        });
        if (res?.success && res.challenge) {
          setChallengeData(res.challenge);
        } else {
          setErrorMessage(res?.error || 'Could not generate offline QR challenge.');
        }
      } else {
        setErrorMessage('Air-gapped cryptographic challenge generation requires the Billmate POS Desktop runtime.');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Challenge generation failed.');
    } finally {
      setIsGenerating(false);
    }
  };

  useEffect(() => {
    loadOrCreateChallenge(false, requestedDays);
  }, []);

  const handleCopyForWhatsApp = async () => {
    if (!challengeData) return;
    const whatsappMessage = [
      `Billmate POS Offline Lease Extension Request`,
      `Business: ${challengeData.businessName}`,
      `Terminal ID: ${challengeData.deviceId}`,
      `Challenge ID: ${challengeData.challengeId} (Slot #${challengeData.counter})`,
      `Requested Extension: ${requestedDays} Days`,
      `Code:`,
      challengeData.encodedChallenge
    ].join('\n');

    try {
      await navigator.clipboard.writeText(whatsappMessage);
      setCopiedChallenge(true);
      setTimeout(() => setCopiedChallenge(false), 2500);
    } catch {
      // Fallback selection
    }
  };

  const formatPinAsTyped = (raw: string): string => {
    const clean = raw.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 8);
    if (clean.length <= 4) return clean;
    return `${clean.slice(0, 4)}-${clean.slice(4, 8)}`;
  };

  const handleRedeemPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinInput.trim()) return;
    setIsRedeeming(true);
    setErrorMessage(null);

    try {
      const win = window as any;
      if (!win.billmateLicensing?.redeemAirgapPin) {
        setErrorMessage('Offline PIN verification requires the Billmate POS Desktop runtime.');
        return;
      }
      const res = await win.billmateLicensing.redeemAirgapPin(pinInput.trim());
      if (res?.success) {
        const result = {
          grantedDays: res.grantedDays || 14,
          validUntil: res.validUntil
        };
        setSuccessResult(result);
        setTimeout(() => {
          onExtendedSuccess?.(result);
        }, 1100);
      } else {
        setErrorMessage(res?.error || 'Invalid or expired 8-character extension PIN.');
        if (res?.challenge) {
          setChallengeData(res.challenge);
        }
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'PIN verification failed.');
    } finally {
      setIsRedeeming(false);
    }
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 10000 }}>
      <div
        className="modal-content"
        style={{
          maxWidth: '720px',
          width: '95vw',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: 'var(--bg-card)',
          color: 'var(--text-primary)'
        }}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
            <QrCode size={18} color="var(--accent-indigo)" />
            <div>
              <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 800 }}>
                Air-Gapped WhatsApp / QR Lease Extension
              </h3>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                Renew offline POS lease via smartphone without connecting this computer to the internet
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex' }}
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {errorMessage && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: '9px',
                backgroundColor: 'rgba(239, 68, 68, 0.14)',
                border: '1px solid rgba(239, 68, 68, 0.38)',
                color: '#ef4444',
                fontSize: '12px',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'flex-start',
                gap: '9px'
              }}
            >
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '1px' }} />
              <span>{errorMessage}</span>
            </div>
          )}

          {successResult ? (
            <div
              style={{
                padding: '28px 24px',
                borderRadius: '12px',
                backgroundColor: 'rgba(16, 185, 129, 0.12)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '10px'
              }}
            >
              <CheckCircle2 size={42} color="#10b981" />
              <div style={{ fontSize: '17px', fontWeight: 800, color: 'var(--text-primary)' }}>
                Offline Lease Extended by {successResult.grantedDays} Days
              </div>
              <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
                Verified cryptographically offline. New Lease Expiration:{' '}
                <strong className="mono">{new Date(successResult.validUntil).toLocaleString()}</strong>
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(275px, 1fr))', gap: '18px' }}>
              {/* STEP 1 & 2: SCAN QR CHALLENGE */}
              <div
                style={{
                  padding: '16px',
                  borderRadius: '12px',
                  backgroundColor: 'var(--bg-surface-elevated)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '12px'
                }}
              >
                <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-indigo)', textTransform: 'uppercase' }}>
                    Step 1 — Scan QR with Phone
                  </span>
                  {challengeData && (
                    <span className="badge badge-info mono" style={{ fontSize: '10px' }}>
                      Slot #{challengeData.counter}
                    </span>
                  )}
                </div>

                <div
                  style={{
                    padding: '10px',
                    borderRadius: '10px',
                    backgroundColor: '#ffffff',
                    border: '1px solid #cbd5e1',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minWidth: '220px',
                    minHeight: '220px'
                  }}
                >
                  {isGenerating ? (
                    <span style={{ fontSize: '12px', color: '#475569' }}>Generating QR Challenge...</span>
                  ) : challengeData?.qrSvg ? (
                    <div
                      style={{ lineHeight: 0 }}
                      dangerouslySetInnerHTML={{ __html: challengeData.qrSvg }}
                    />
                  ) : (
                    <span style={{ fontSize: '12px', color: '#64748b' }}>Challenge Unavailable</span>
                  )}
                </div>

                <p style={{ margin: 0, fontSize: '11.5px', color: 'var(--text-secondary)', textAlign: 'center', lineHeight: 1.45 }}>
                  Scan or photograph this QR code with your smartphone and send it via WhatsApp to the Billmate Licensing Authority.
                </p>

                <div style={{ width: '100%', display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <select
                    className="form-select"
                    style={{ height: '32px', fontSize: '11.5px', flex: 1 }}
                    value={requestedDays}
                    onChange={(e) => {
                      const next = Number(e.target.value) as 7 | 14 | 30;
                      setRequestedDays(next);
                      loadOrCreateChallenge(true, next);
                    }}
                  >
                    <option value={7}>Request 7-Day Extension</option>
                    <option value={14}>Request 14-Day Extension</option>
                    <option value={30}>Request 30-Day Extension</option>
                  </select>

                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ height: '32px', padding: '0 10px', fontSize: '11px' }}
                    disabled={isGenerating}
                    onClick={() => loadOrCreateChallenge(true, requestedDays)}
                    title="Generate a fresh single-use QR challenge"
                  >
                    <RefreshCw size={12} />
                    <span>New QR</span>
                  </button>
                </div>

                {challengeData && (
                  <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div
                      className="mono"
                      style={{
                        padding: '8px 10px',
                        borderRadius: '7px',
                        backgroundColor: 'var(--bg-inset)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: '10px',
                        color: 'var(--text-muted)',
                        wordBreak: 'break-all',
                        maxHeight: '56px',
                        overflowY: 'auto'
                      }}
                    >
                      {challengeData.encodedChallenge}
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ width: '100%', justifyContent: 'center', fontSize: '11.5px', height: '32px' }}
                      onClick={handleCopyForWhatsApp}
                    >
                      <Copy size={12} />
                      <span>{copiedChallenge ? 'Copied WhatsApp Challenge Text' : 'Copy Challenge Text'}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* STEP 3–5: ENTER 8-CHAR SIGNED EXTENSION PIN */}
              <div
                style={{
                  padding: '16px',
                  borderRadius: '12px',
                  backgroundColor: 'var(--bg-surface-elevated)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '14px'
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-emerald)', textTransform: 'uppercase' }}>
                    Step 2 — Enter 8-Character Extension PIN
                  </div>

                  {challengeData && (
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: '8px',
                        backgroundColor: 'var(--bg-inset)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: '11.5px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                        color: 'var(--text-secondary)'
                      }}
                    >
                      <div><strong>Challenge ID:</strong> <span className="mono">{challengeData.challengeId}</span></div>
                      <div><strong>Terminal ID:</strong> <span className="mono">{challengeData.deviceId}</span></div>
                      <div><strong>License ID:</strong> <span className="mono">{challengeData.licenseId}</span></div>
                      <div><strong>Challenge Expires:</strong> <span className="mono">{new Date(challengeData.expiresAt).toLocaleString()}</span></div>
                      {challengeData.failedAttempts > 0 && (
                        <div style={{ color: '#f59e0b', fontWeight: 700 }}>
                          Remaining PIN Attempts: {Math.max(0, 5 - challengeData.failedAttempts)} / 5
                        </div>
                      )}
                    </div>
                  )}

                  <form onSubmit={handleRedeemPin} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Authority 8-Character Extension PIN *</label>
                      <input
                        type="text"
                        required
                        autoFocus
                        maxLength={9}
                        placeholder="XXXX-XXXX"
                        className="form-input mono"
                        style={{
                          height: '46px',
                          fontSize: '19px',
                          fontWeight: 800,
                          letterSpacing: '2.5px',
                          textAlign: 'center',
                          textTransform: 'uppercase'
                        }}
                        value={pinInput}
                        onChange={(e) => setPinInput(formatPinAsTyped(e.target.value))}
                      />
                    </div>

                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={isRedeeming || pinInput.replace(/[^0-9A-Z]/gi, '').length !== 8}
                      style={{ height: '42px', justifyContent: 'center', fontWeight: 800, fontSize: '13px' }}
                    >
                      <KeyRound size={15} />
                      <span>{isRedeeming ? 'Verifying Cryptographic Commitment...' : 'Verify PIN & Extend Offline Lease'}</span>
                    </button>
                  </form>
                </div>

                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    backgroundColor: 'var(--bg-inset)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: '11px',
                    color: 'var(--text-muted)',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '8px',
                    lineHeight: 1.45
                  }}
                >
                  <ShieldCheck size={15} color="var(--accent-emerald)" style={{ flexShrink: 0, marginTop: '1px' }} />
                  <span>
                    Single-use PIN verified offline against Ed25519-signed commitments bound to this Terminal ID, License ID, and Challenge Slot. Invalid or replayed PINs are logged as security events.
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

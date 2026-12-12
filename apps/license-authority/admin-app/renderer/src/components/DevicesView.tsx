import React, { useState } from 'react';
import {
  KeyRound,
  QrCode,
  FileKey2,
  Download,
  X,
  Check,
  Copy,
  ShieldCheck
} from 'lucide-react';
import { AuthorityApiClient } from '../api/authority-api.ts';
import { copyToClipboard } from '../utils/clipboard.ts';

interface DevicesViewProps {
  devices: any[];
  licenses?: any[];
  adminRole?: 'SUPER_ADMIN' | 'OPERATOR' | 'AUDITOR';
  onDeactivateDevice: (licenseId: string, deviceId: string) => void;
  onRefresh?: () => void;
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

export const DevicesView: React.FC<DevicesViewProps> = ({
  devices,
  licenses = [],
  adminRole = 'SUPER_ADMIN',
  onDeactivateDevice,
  onRefresh,
  onNotify
}) => {
  const [unlockModal, setUnlockModal] = useState<{
    deviceName: string;
    deviceId: string;
    code: string;
    grantedDays: number;
    counter: number;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Section 8: Offline Terminal Activation Bundle Modal
  const [showOfflineActModal, setShowOfflineActModal] = useState(false);
  const [offlineLicenseRef, setOfflineLicenseRef] = useState('');
  const [offlineReqCode, setOfflineReqCode] = useState('');
  const [offlineDeviceId, setOfflineDeviceId] = useState('');
  const [offlineDeviceName, setOfflineDeviceName] = useState('');
  const [offlineResult, setOfflineResult] = useState<any | null>(null);
  const [copiedBundle, setCopiedBundle] = useState(false);
  const [issuingBundle, setIssuingBundle] = useState(false);

  // Section 9: Air-Gapped WhatsApp / QR Challenge Approval Modal
  const [showAirgapModal, setShowAirgapModal] = useState(false);
  const [airgapChallengeInput, setAirgapChallengeInput] = useState('');
  const [airgapDays, setAirgapDays] = useState<7 | 14 | 30>(14);
  const [airgapNotes, setAirgapNotes] = useState('');
  const [airgapApproval, setAirgapApproval] = useState<any | null>(null);
  const [approvingAirgap, setApprovingAirgap] = useState(false);
  const [copiedAirgapPin, setCopiedAirgapPin] = useState(false);

  const isReadOnly = adminRole === 'AUDITOR';

  const handleGenerateEmergencyCode = async (dev: any) => {
    try {
      const res = await AuthorityApiClient.getEmergencyUnlockCode(dev.licenseId, dev.deviceId, 1, 7);
      setUnlockModal({
        deviceName: dev.deviceName,
        deviceId: dev.deviceId,
        code: res.code,
        grantedDays: res.grantedDays || 7,
        counter: res.counter || 1
      });
      setCopiedCode(false);
    } catch (err: any) {
      onNotify?.('error', `Failed to generate offline extension PIN: ${err.message}`);
    }
  };

  const handleCopyUnlockCode = async () => {
    if (!unlockModal?.code) return;
    const ok = await copyToClipboard(unlockModal.code);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  const handleIssueOfflineBundle = async (e: React.FormEvent) => {
    e.preventDefault();
    setIssuingBundle(true);
    try {
      const res = await AuthorityApiClient.generateOfflineActivationBundle({
        licenseIdOrKey: offlineLicenseRef.trim(),
        activationRequestCode: offlineReqCode.trim() || undefined,
        deviceId: offlineDeviceId.trim() || undefined,
        deviceName: offlineDeviceName.trim() || undefined
      });
      setOfflineResult(res);
      setCopiedBundle(false);
      onNotify?.('success', `Node-locked Offline Activation Bundle generated for terminal ${res.deviceRecord?.deviceName || ''}.`);
      onRefresh?.();
    } catch (err: any) {
      onNotify?.('error', `Offline activation failed: ${err.message}`);
    } finally {
      setIssuingBundle(false);
    }
  };

  const handleDownloadOfflineBundle = () => {
    if (!offlineResult?.encodedBundle) return;
    const blob = new Blob([offlineResult.encodedBundle], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `terminal-${offlineResult.deviceRecord?.deviceId || 'pos'}.billmate-activation`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleApproveAirgapChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    setApprovingAirgap(true);
    try {
      const res = await AuthorityApiClient.approveAirgapChallenge({
        encodedChallenge: airgapChallengeInput.trim(),
        approvedDays: airgapDays,
        notes: airgapNotes.trim() || undefined
      });
      setAirgapApproval(res);
      setCopiedAirgapPin(false);
      onNotify?.('success', `Approved ${res.grantedDays}-day offline lease extension for ${res.terminalName}.`);
      onRefresh?.();
    } catch (err: any) {
      onNotify?.('error', `Challenge rejected: ${err.message}`);
    } finally {
      setApprovingAirgap(false);
    }
  };

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '16px',
          marginBottom: '16px',
          flexWrap: 'wrap'
        }}
      >
        <div style={{ color: 'var(--text-secondary)', fontSize: '12px', maxWidth: '640px' }}>
          Active physical counter terminals registered to commercial licenses. Manage seat bindings, issue air-gapped node-locked activation bundles, or approve WhatsApp/QR offline lease-extension challenges.
        </div>

        {!isReadOnly && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}
              onClick={() => {
                setOfflineResult(null);
                setShowOfflineActModal(true);
              }}
            >
              <FileKey2 size={14} /> Offline Terminal Activation
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}
              onClick={() => {
                setAirgapApproval(null);
                setShowAirgapModal(true);
              }}
            >
              <QrCode size={14} /> Approve WhatsApp / QR Lease Extension
            </button>
          </div>
        )}
      </div>

      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Device Name</th>
              <th>Terminal ID</th>
              <th>License ID</th>
              <th>App Version</th>
              <th>Status</th>
              <th>Platform</th>
              <th>Activated</th>
              <th>Last Seen</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {devices.length === 0 ? (
              <tr>
                <td colSpan={9} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '32px' }}>
                  No active counter terminals registered yet.
                </td>
              </tr>
            ) : (
              devices.map((dev) => (
                <tr key={`${dev.licenseId}:${dev.deviceId}`}>
                  <td style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{dev.deviceName}</td>
                  <td className="mono" style={{ fontSize: '10px' }}>{dev.deviceId}</td>
                  <td className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{dev.licenseId}</td>
                  <td className="mono" style={{ fontSize: '11px' }}>v{dev.appVersion || '1.0.0'}</td>
                  <td>
                    <span className={`badge ${dev.isActive ? 'badge-active' : 'badge-revoked'}`}>
                      {dev.isActive ? 'ONLINE / ACTIVE' : 'DEACTIVATED'}
                    </span>
                  </td>
                  <td className="mono">{dev.platform || 'win32'}</td>
                  <td className="mono">{new Date(dev.activatedAt).toLocaleDateString()}</td>
                  <td className="mono">{new Date(dev.lastSeenAt).toLocaleTimeString()}</td>
                  <td>
                    {!isReadOnly && (
                      <div style={{ display: 'flex', gap: '6px' }}>
                        {dev.isActive && (
                          <>
                            <button
                              className="btn btn-secondary"
                              style={{ padding: '4px 8px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                              onClick={() => handleGenerateEmergencyCode(dev)}
                              title="Issue Direct Slot #1 8-Char Extension PIN"
                            >
                              <KeyRound size={11} /> Direct PIN
                            </button>
                            <button
                              className="btn btn-danger"
                              style={{ padding: '4px 8px', fontSize: '10px' }}
                              onClick={() => onDeactivateDevice(dev.licenseId, dev.deviceId)}
                            >
                              Release Seat
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Direct PIN Modal */}
      {unlockModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '440px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0 }}>
                Terminal-Bound 8-Character Extension PIN
              </h3>
              <button
                type="button"
                onClick={() => setUnlockModal(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
                Terminal: <strong>{unlockModal.deviceName}</strong> (<code className="mono">{unlockModal.deviceId}</code>)
              </div>
              <div
                className="mono"
                style={{
                  fontSize: '26px',
                  fontWeight: 800,
                  letterSpacing: '0.14em',
                  color: '#60a5fa',
                  padding: '16px',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-app)',
                  border: '1px solid var(--border-subtle)',
                  marginBottom: '12px'
                }}
              >
                {unlockModal.code}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '16px' }}>
                Bound to Slot #{unlockModal.counter} ({unlockModal.grantedDays}-day extension). For subsequent renewals, use the store owner's QR Challenge (`BMTCHAL1:...`) so the exact counter slot matches.
              </div>
              <div style={{ display: 'flex', justifyContent: 'center', gap: '10px' }}>
                <button type="button" className="btn btn-primary" onClick={handleCopyUnlockCode} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  {copiedCode ? <><Check size={14} /> Copied!</> : <><Copy size={14} /> Copy 8-Char PIN</>}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setUnlockModal(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Section 8: Air-Gapped Offline Terminal Activation Bundle Modal */}
      {showOfflineActModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '540px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <FileKey2 size={16} /> Issue Offline Terminal Activation Bundle
              </h3>
              <button
                type="button"
                onClick={() => setShowOfflineActModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <form onSubmit={handleIssueOfflineBundle}>
                <div className="form-group" style={{ marginBottom: '12px' }}>
                  <label className="form-label">Commercial License</label>
                  <select
                    className="form-input"
                    value={offlineLicenseRef}
                    onChange={(e) => setOfflineLicenseRef(e.target.value)}
                    required
                  >
                    <option value="">Select license...</option>
                    {licenses.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.licenseKey} ({l.plan} • {l.status})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: '12px' }}>
                  <label className="form-label">POS Offline Activation Request Code (BMTREQ1:...)</label>
                  <textarea
                    className="form-input mono"
                    rows={3}
                    value={offlineReqCode}
                    onChange={(e) => setOfflineReqCode(e.target.value)}
                    placeholder="Paste BMTREQ1:... code scanned or copied from the offline POS Activation Screen..."
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '14px' }}>
                  <div className="form-group">
                    <label className="form-label">Or Manual Hardware Device ID</label>
                    <input
                      type="text"
                      className="form-input mono"
                      value={offlineDeviceId}
                      onChange={(e) => setOfflineDeviceId(e.target.value)}
                      placeholder="Optional if BMTREQ1 provided"
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Terminal Label Override</label>
                    <input
                      type="text"
                      className="form-input"
                      value={offlineDeviceName}
                      onChange={(e) => setOfflineDeviceName(e.target.value)}
                      placeholder="e.g. Remote Branch Counter 1"
                    />
                  </div>
                </div>

                <button type="submit" className="btn btn-primary" disabled={issuingBundle} style={{ width: '100%', justifyContent: 'center' }}>
                  {issuingBundle ? 'Signing Bundle...' : 'Sign & Bind Offline Activation Bundle (Ed25519)'}
                </button>
              </form>

              {offlineResult && (
                <div
                  style={{
                    marginTop: '16px',
                    padding: '14px',
                    borderRadius: '8px',
                    backgroundColor: 'var(--bg-app)',
                    border: '1px solid rgba(16, 185, 129, 0.35)'
                  }}
                >
                  <div style={{ fontSize: '12px', fontWeight: 700, color: '#10b981', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <ShieldCheck size={14} /> Node-Locked Bundle Signed for {offlineResult.deviceRecord?.deviceName} ({offlineResult.deviceRecord?.deviceId})
                  </div>
                  <textarea
                    className="form-input mono"
                    rows={3}
                    readOnly
                    value={offlineResult.encodedBundle}
                    style={{ fontSize: '10px', marginBottom: '10px' }}
                  />
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}
                      onClick={handleDownloadOfflineBundle}
                    >
                      <Download size={13} /> Download .billmate-activation
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}
                      onClick={async () => {
                        const ok = await copyToClipboard(offlineResult.encodedBundle);
                        if (ok) {
                          setCopiedBundle(true);
                          setTimeout(() => setCopiedBundle(false), 2000);
                        }
                      }}
                    >
                      {copiedBundle ? <><Check size={13} /> Copied!</> : <><Copy size={13} /> Copy BMTACT1 Text</>}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Section 9: Air-Gapped WhatsApp / QR Lease Extension Challenge Approval Modal */}
      {showAirgapModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '540px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <QrCode size={16} /> Air-Gapped WhatsApp / QR Lease Extension
              </h3>
              <button
                type="button"
                onClick={() => setShowAirgapModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <form onSubmit={handleApproveAirgapChallenge}>
                <div className="form-group" style={{ marginBottom: '12px' }}>
                  <label className="form-label">Store Owner QR Challenge Payload (BMTCHAL1:...)</label>
                  <textarea
                    className="form-input mono"
                    rows={3}
                    value={airgapChallengeInput}
                    onChange={(e) => setAirgapChallengeInput(e.target.value)}
                    placeholder="Paste the BMTCHAL1:... text scanned from the store owner's WhatsApp QR code..."
                    required
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: '10px', marginBottom: '14px' }}>
                  <div className="form-group">
                    <label className="form-label">Authorized Extension Period</label>
                    <select
                      className="form-input"
                      value={airgapDays}
                      onChange={(e) => setAirgapDays(Number(e.target.value) as 7 | 14 | 30)}
                    >
                      <option value={7}>+7 Days Offline Lease</option>
                      <option value={14}>+14 Days Offline Lease</option>
                      <option value={30}>+30 Days Offline Lease</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Audit Note (Optional)</label>
                    <input
                      type="text"
                      className="form-input"
                      value={airgapNotes}
                      onChange={(e) => setAirgapNotes(e.target.value)}
                      placeholder="e.g. Approved via WhatsApp support"
                    />
                  </div>
                </div>

                <button type="submit" className="btn btn-primary" disabled={approvingAirgap} style={{ width: '100%', justifyContent: 'center' }}>
                  {approvingAirgap ? 'Validating Challenge...' : 'Validate Challenge & Generate 8-Character Extension PIN'}
                </button>
              </form>

              {airgapApproval && (
                <div
                  style={{
                    marginTop: '16px',
                    padding: '16px',
                    borderRadius: '10px',
                    backgroundColor: 'var(--bg-app)',
                    border: '1px solid rgba(16, 185, 129, 0.35)',
                    textAlign: 'center'
                  }}
                >
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>
                    <strong>{airgapApproval.businessName}</strong> ({airgapApproval.customerName}) • Terminal{' '}
                    <strong>{airgapApproval.terminalName}</strong> • Slot <code className="mono">#{airgapApproval.challenge?.cnt}</code>
                  </div>
                  <div
                    className="mono"
                    style={{
                      fontSize: '28px',
                      fontWeight: 800,
                      letterSpacing: '0.16em',
                      color: '#10b981',
                      padding: '14px',
                      borderRadius: '8px',
                      backgroundColor: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      marginBottom: '10px'
                    }}
                  >
                    {airgapApproval.extensionPin}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '12px' }}>
                    Grants +{airgapApproval.grantedDays} days (until {new Date(airgapApproval.estimatedValidUntil).toLocaleDateString()}). Send this 8-character PIN back to the store owner on WhatsApp.
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                    onClick={async () => {
                      const ok = await copyToClipboard(airgapApproval.extensionPin);
                      if (ok) {
                        setCopiedAirgapPin(true);
                        setTimeout(() => setCopiedAirgapPin(false), 2000);
                      }
                    }}
                  >
                    {copiedAirgapPin ? <><Check size={14} /> Copied PIN!</> : <><Copy size={14} /> Copy 8-Character PIN</>}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

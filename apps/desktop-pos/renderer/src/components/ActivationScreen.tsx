import React, { useState, useEffect } from 'react';
import { Terminal, AlertTriangle, Network, RefreshCw, CheckCircle2, QrCode, Upload, Copy, WifiOff, KeyRound } from 'lucide-react';
import { ThemeSwitcher } from './ThemeSwitcher.tsx';
import { BillmateLogo } from './BillmateLogo.tsx';

interface ActivationScreenProps {
  onActivated: (payload: any) => void;
}

export const ActivationScreen: React.FC<ActivationScreenProps> = ({ onActivated }) => {
  const [activationCode, setActivationCode] = useState('');
  const [deviceName, setDeviceName] = useState('POS Terminal');
  const [deviceInfo, setDeviceInfo] = useState<any>(null);
  const [serverUrl, setServerUrl] = useState('http://161.97.163.157:4000');
  const [isAutoDetecting, setIsAutoDetecting] = useState(false);
  const [autoDetected, setAutoDetected] = useState(false);
  const [serverReachable, setServerReachable] = useState<boolean | null>(null);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [revokedNotice, setRevokedNotice] = useState<string | null>(null);
  const [activationMode, setActivationMode] = useState<'ONLINE' | 'OFFLINE'>('ONLINE');
  const [offlineReq, setOfflineReq] = useState<{ encodedRequest: string; qrSvg: string; request?: any } | null>(null);
  const [offlineBundleInput, setOfflineBundleInput] = useState('');
  const [copiedOfflineReq, setCopiedOfflineReq] = useState(false);

  const loadOfflineActivationRequest = async (customDevName?: string, keyHint?: string) => {
    const win = window as any;
    if (win.billmateLicensing?.getOfflineActivationRequest) {
      const res = await win.billmateLicensing.getOfflineActivationRequest({
        deviceName: customDevName ?? deviceName,
        licenseKeyHint: keyHint ?? activationCode
      });
      if (res?.success) {
        setOfflineReq(res);
      }
    }
  };

  const handleActivateOfflineBundle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offlineBundleInput.trim()) return;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const win = window as any;
      if (!win.billmateLicensing?.activateOfflineBundle) {
        setErrorMessage('Air-gapped offline activation requires the installed Billmate POS Desktop application.');
        return;
      }
      const res = await win.billmateLicensing.activateOfflineBundle(offlineBundleInput.trim());
      if (res?.success && res.payload) {
        localStorage.removeItem('billmate_license_revoked_notice');
        onActivated(res.payload);
      } else {
        setErrorMessage(res?.error || 'Offline activation bundle failed Ed25519 or hardware binding verification.');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Offline bundle verification error.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleImportOfflineBundleFile = async () => {
    const win = window as any;
    if (!win.billmateLicensing?.importOfflineActivationFile) {
      setErrorMessage('File import requires the installed Billmate POS Desktop application.');
      return;
    }
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const res = await win.billmateLicensing.importOfflineActivationFile();
      if (res?.canceled) return;
      if (res?.success && res.payload) {
        localStorage.removeItem('billmate_license_revoked_notice');
        onActivated(res.payload);
      } else if (res?.error) {
        setErrorMessage(res.error);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Offline activation file import failed.');
    } finally {
      setIsLoading(false);
    }
  };

  const testServerUrl = async (targetUrl?: string) => {
    const win = window as any;
    const candidate = (targetUrl ?? serverUrl).trim();
    if (!candidate) return;
    setIsAutoDetecting(true);
    try {
      if (win.billmateLicensing?.checkServerHealth) {
        const res = await win.billmateLicensing.checkServerHealth(candidate);
        setServerUrl(res.url || candidate);
        setServerReachable(Boolean(res.reachable));
        if (res.reachable) {
          setErrorMessage(null);
          localStorage.setItem('billmate_authority_url', res.url);
        }
      } else {
        let clean = candidate.startsWith('http') ? candidate : `http://${candidate}`;
        clean = clean.replace(/\/+$/, '');
        const r = await fetch(`${clean}/api/v1/licensing/public-keys`, { signal: AbortSignal.timeout(1500) });
        setServerReachable(r.ok);
        if (r.ok) {
          setServerUrl(clean);
          setErrorMessage(null);
          localStorage.setItem('billmate_authority_url', clean);
        }
      }
    } catch {
      setServerReachable(false);
    } finally {
      setIsAutoDetecting(false);
    }
  };

  const runServerAutoDiscovery = async () => {
    const win = window as any;
    if (!win.billmateLicensing?.discoverServer) {
      await testServerUrl();
      return;
    }

    setIsAutoDetecting(true);
    try {
      const res = await win.billmateLicensing.discoverServer();
      if (res?.url) {
        setServerUrl(res.url);
      }
      if (res?.reachable || res?.success) {
        setAutoDetected(true);
        setServerReachable(true);
        setErrorMessage(null);
        localStorage.setItem('billmate_authority_url', res.url);
      } else {
        setServerReachable(false);
        setShowServerConfig(true);
      }
    } catch {
      setServerReachable(false);
      setShowServerConfig(true);
    } finally {
      setIsAutoDetecting(false);
    }
  };

  useEffect(() => {
    const notice = localStorage.getItem('billmate_license_revoked_notice');
    if (notice) {
      setRevokedNotice(notice);
    }

    const win = window as any;
    if (win.billmateLicensing?.getDeviceInfo) {
      win.billmateLicensing.getDeviceInfo().then((info: any) => {
        setDeviceInfo(info);
        if (info?.hostname) {
          setDeviceName(info.hostname);
        }
      });
    } else {
      let storedDeviceId = localStorage.getItem('billmate_terminal_device_id');
      if (!storedDeviceId) {
        storedDeviceId = `dev_term_${Math.random().toString(36).substring(2, 10)}`;
        localStorage.setItem('billmate_terminal_device_id', storedDeviceId);
      }
      setDeviceInfo({
        deviceId: storedDeviceId,
        platform: 'win32'
      });
    }

    if (win.billmateLicensing?.getAuthorityUrl) {
      win.billmateLicensing.getAuthorityUrl().then(async (url: string) => {
        const isOldLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:4000)?\/?$/i.test((url || '').trim());
        const targetUrl = !url || isOldLocal ? 'http://161.97.163.157:4000' : url.trim();
        setServerUrl(targetUrl);
        localStorage.setItem('billmate_authority_url', targetUrl);
        if (isOldLocal && win.billmateLicensing?.setAuthorityUrl) {
          await win.billmateLicensing.setAuthorityUrl(targetUrl).catch(() => {});
        }
        // Verify Cloud VPS directly first; only auto-scan LAN if Cloud VPS is unreachable
        const health = win.billmateLicensing?.checkServerHealth
          ? await win.billmateLicensing.checkServerHealth(targetUrl).catch(() => null)
          : null;
        if (health?.reachable) {
          setServerReachable(true);
          setServerUrl(health.url || targetUrl);
          localStorage.setItem('billmate_authority_url', health.url || targetUrl);
        } else {
          runServerAutoDiscovery();
        }
      });
    } else {
      const storedUrl = localStorage.getItem('billmate_authority_url');
      const isOldLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:4000)?\/?$/i.test((storedUrl || '').trim());
      const clean = !storedUrl || isOldLocal ? 'http://161.97.163.157:4000' : storedUrl;
      setServerUrl(clean);
      localStorage.setItem('billmate_authority_url', clean);
    }

    const savedKey = localStorage.getItem('billmate_license_key');
    if (savedKey) {
      setActivationCode(savedKey);
    }
  }, []);

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activationCode.trim()) return;

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const win = window as any;
      if (win.billmateLicensing?.activateLicense) {
        // Always pass serverUrl so user's configured VPS or LAN URL is respected
        const trimmedUrl = serverUrl.trim();
        const customUrl = trimmedUrl || undefined;
        const res = await win.billmateLicensing.activateLicense(activationCode, deviceName, customUrl);
        if (res.success) {
          if (res.authorityUrl) {
            setServerUrl(res.authorityUrl);
            setServerReachable(true);
            localStorage.setItem('billmate_authority_url', res.authorityUrl);
          }
          localStorage.setItem('billmate_license_key', activationCode.trim().toUpperCase());
          localStorage.removeItem('billmate_license_revoked_notice');
          onActivated(res.payload);
          return;
        } else {
          setErrorMessage(res.error || 'Activation failed. Please verify your license key or server connection.');
          if (res.error && (res.error.includes('License Server') || res.error.includes('contact License Authority'))) {
            setServerReachable(false);
            setShowServerConfig(true);
          }
          return;
        }
      }

      // Direct HTTP Fallback for browser preview mode
      const devId = deviceInfo?.deviceId || localStorage.getItem('billmate_terminal_device_id') || 'dev_terminal_01';
      let cleanUrl = serverUrl.trim() || 'http://161.97.163.157:4000';
      if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
        cleanUrl = `http://${cleanUrl}`;
      }
      cleanUrl = cleanUrl.replace(/\/+$/, '');
      localStorage.setItem('billmate_authority_url', cleanUrl);

      const response = await fetch(`${cleanUrl}/api/v1/licensing/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          licenseKey: activationCode.trim().toUpperCase(),
          deviceId: devId,
          deviceName: deviceName || 'POS Terminal',
          platform: 'win32',
          appVersion: '1.0.0'
        })
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        setErrorMessage(data.error || 'Activation failed on License Authority.');
        return;
      }

      const payload = data.data.licenseArtifact.payload;
      const licId = payload.license_id;
      const busId = payload.business_id || 'store_default';

      localStorage.setItem('billmate_license_artifact', JSON.stringify(data.data.licenseArtifact));
      if (data.data.leaseArtifact) {
        localStorage.setItem('billmate_lease_artifact', JSON.stringify(data.data.leaseArtifact));
      }
      if (data.data.syncToken) {
        localStorage.setItem('billmate_sync_token', data.data.syncToken);
      }
      localStorage.setItem('billmate_license_key', activationCode.trim().toUpperCase());
      localStorage.setItem('billmate_terminal_device_id', devId);
      localStorage.removeItem('billmate_license_revoked_notice');

      // Query Central Sync Relay to check whether another terminal has ALREADY onboarded this exact license_id:
      // - If YES (hasStoreConfigured === true): hydrate synced Store, Settings, Admin/Cashier Users & Products and skip onboarding.
      // - If NO (brand-new license): DO NOT fabricate a default Admin or PIN! Leave onboarding incomplete so StoreOnboardingWizard
      //   prompts the client Admin to set their own Administrator Name, Username, and 4-digit PIN.
      try {
        const syncHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
        if (data.data.syncToken) {
          syncHeaders['X-Billmate-Sync-Token'] = data.data.syncToken;
        }
        const pullRes = await fetch(`${cleanUrl}/api/v1/sync/pull`, {
          method: 'POST',
          headers: syncHeaders,
          body: JSON.stringify({
            licenseId: licId,
            deviceId: devId,
            sinceSeq: 0,
            limit: 1000,
            syncToken: data.data.syncToken
          })
        });
        if (pullRes.ok) {
          const pullJson = await pullRes.json();
          if (pullJson?.success && Array.isArray(pullJson.envelopes) && pullJson.envelopes.length > 0) {
            const { POSBridge } = await import('../api/pos-bridge.ts');
            if ((POSBridge as any).sync?.hydrateBrowserEnvelopes) {
              (POSBridge as any).sync.hydrateBrowserEnvelopes(licId, busId, pullJson.envelopes, pullJson.latestSeq);
            }
          }
          if (pullJson?.hasStoreConfigured) {
            localStorage.setItem(`billmate_pos_onboarding_complete_${licId}`, 'true');
          }
        }
      } catch {
        // Offline browser fallback: rely on existing local state for this licenseId only
      }

      onActivated(data.data.licenseArtifact.payload);
    } catch (err: any) {
      setErrorMessage(err.message || 'Network error contacting License Authority.');
      setShowServerConfig(true);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="activation-wrapper" style={{ position: 'relative' }}>
      <div style={{ position: 'absolute', top: '24px', right: '28px', zIndex: 10 }}>
        <ThemeSwitcher />
      </div>
      <div className="activation-card">
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '16px' }}>
          <BillmateLogo size={54} glow />
        </div>
        <h1 className="activation-title">Activate Terminal Seat</h1>
        <p className="activation-subtitle">
          Activate online via your Licensing Server or complete air-gapped offline terminal activation without internet access.
        </p>

        {/* Online vs Air-Gapped Offline Mode Selector */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '6px',
            padding: '5px',
            borderRadius: '10px',
            backgroundColor: 'var(--bg-inset, rgba(15, 23, 42, 0.5))',
            border: '1px solid var(--border-subtle)',
            marginBottom: '16px'
          }}
        >
          <button
            type="button"
            onClick={() => {
              setActivationMode('ONLINE');
              setErrorMessage(null);
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              padding: '8px 10px',
              borderRadius: '7px',
              border: 'none',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              backgroundColor: activationMode === 'ONLINE' ? '#6366f1' : 'transparent',
              color: activationMode === 'ONLINE' ? '#ffffff' : 'var(--text-secondary)'
            }}
          >
            <Network size={13} />
            <span>Online Activation</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActivationMode('OFFLINE');
              setErrorMessage(null);
              loadOfflineActivationRequest();
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              padding: '8px 10px',
              borderRadius: '7px',
              border: 'none',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              backgroundColor: activationMode === 'OFFLINE' ? '#6366f1' : 'transparent',
              color: activationMode === 'OFFLINE' ? '#ffffff' : 'var(--text-secondary)'
            }}
          >
            <WifiOff size={13} />
            <span>Air-Gapped Offline</span>
          </button>
        </div>

        {revokedNotice && (
          <div style={{
            backgroundColor: 'rgba(239, 68, 68, 0.14)',
            border: '1px solid rgba(239, 68, 68, 0.45)',
            borderRadius: '8px',
            padding: '12px 14px',
            color: '#dc2626',
            fontSize: '12px',
            marginBottom: '18px',
            textAlign: 'left',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '10px',
            lineHeight: '1.45'
          }}>
            <AlertTriangle size={18} color="#dc2626" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong style={{ color: '#b91c1c', display: 'block', marginBottom: '2px', fontWeight: 800 }}>
                Commercial License Disconnected
              </strong>
              <span>{revokedNotice}</span>
            </div>
          </div>
        )}

        {errorMessage && (
          <div style={{
            backgroundColor: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            borderRadius: '6px',
            padding: '10px 14px',
            color: '#ef4444',
            fontSize: '12px',
            marginBottom: '16px',
            textAlign: 'left',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <AlertTriangle size={15} />
            <span>{errorMessage}</span>
          </div>
        )}

        {activationMode === 'OFFLINE' ? (
          <div style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div
              style={{
                padding: '14px',
                borderRadius: '10px',
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '10px'
              }}
            >
              <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#6366f1', textTransform: 'uppercase', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <QrCode size={13} /> Step 1: Send Terminal Request to Authority
                </span>
                <button
                  type="button"
                  onClick={() => loadOfflineActivationRequest()}
                  style={{ background: 'none', border: 'none', color: '#6366f1', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                >
                  Refresh QR
                </button>
              </div>

              {offlineReq?.qrSvg && (
                <div
                  style={{
                    padding: '8px',
                    borderRadius: '8px',
                    backgroundColor: '#ffffff',
                    border: '1px solid #cbd5e1',
                    lineHeight: 0
                  }}
                  dangerouslySetInnerHTML={{ __html: offlineReq.qrSvg }}
                />
              )}

              <div style={{ width: '100%', display: 'flex', gap: '6px', alignItems: 'center' }}>
                <input
                  type="text"
                  readOnly
                  className="form-input mono"
                  style={{ fontSize: '10.5px', height: '32px', flex: 1 }}
                  value={offlineReq?.encodedRequest || 'Generating hardware fingerprint request...'}
                />
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ height: '32px', padding: '0 10px', fontSize: '11px', whiteSpace: 'nowrap' }}
                  onClick={async () => {
                    if (!offlineReq?.encodedRequest) return;
                    await navigator.clipboard.writeText(offlineReq.encodedRequest);
                    setCopiedOfflineReq(true);
                    setTimeout(() => setCopiedOfflineReq(false), 2200);
                  }}
                >
                  <Copy size={12} />
                  <span>{copiedOfflineReq ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>

            <form onSubmit={handleActivateOfflineBundle} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label className="form-label" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <KeyRound size={13} color="#10b981" />
                  <span>Step 2: Paste Signed Activation Bundle (BMTACT1:...)</span>
                </label>
                <button
                  type="button"
                  onClick={handleImportOfflineBundleFile}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#6366f1',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px'
                  }}
                >
                  <Upload size={12} />
                  <span>Import .billmate-activation File</span>
                </button>
              </div>

              <textarea
                rows={3}
                placeholder="Paste BMTACT1:... bundle issued by the Licensing Authority for this Terminal ID"
                className="form-input mono"
                style={{ fontSize: '11px', resize: 'vertical' }}
                value={offlineBundleInput}
                onChange={(e) => setOfflineBundleInput(e.target.value)}
              />

              <button
                type="submit"
                className="btn-activate"
                disabled={isLoading || offlineBundleInput.trim().length < 20}
              >
                {isLoading ? 'Verifying Ed25519 Signature...' : 'Verify & Activate Terminal Offline'}
              </button>
            </form>
          </div>
        ) : (
        <form onSubmit={handleActivate}>
          <input
            type="text"
            placeholder="BMT-____-____-____"
            className="activation-input-box"
            maxLength={19}
            value={activationCode}
            onChange={(e) => setActivationCode(e.target.value.toUpperCase())}
          />

          <div style={{ textAlign: 'left', marginBottom: '16px' }}>
            <label className="form-label">
              Terminal Identifier
            </label>
            <input
              type="text"
              className="activation-input-box"
              style={{ fontSize: '13px', textAlign: 'left', padding: '10px 12px', letterSpacing: 'normal' }}
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
            />
          </div>

          {/* Automatic Network Discovery + Cloud Server Option */}
          <div style={{ textAlign: 'left', marginBottom: '18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: 0 }}>
                <Network size={14} color="#6366f1" />
                <span>License & Sync Server</span>
              </label>
              <button
                type="button"
                onClick={() => setShowServerConfig(!showServerConfig)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#6366f1',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  padding: 0
                }}
              >
                {showServerConfig ? 'Hide Custom URL' : 'Cloud / Custom URL'}
              </button>
            </div>

            {showServerConfig ? (
              <div style={{
                background: 'rgba(99, 102, 241, 0.06)',
                border: '1px solid rgba(99, 102, 241, 0.25)',
                borderRadius: '8px',
                padding: '12px',
                marginTop: '6px'
              }}>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                  <input
                    type="text"
                    className="activation-input-box"
                    style={{
                      fontSize: '12px',
                      textAlign: 'left',
                      padding: '8px 10px',
                      letterSpacing: 'normal',
                      marginBottom: 0,
                      fontFamily: 'monospace',
                      flex: 1
                    }}
                    placeholder="e.g. http://192.168.1.14:4000 or https://license.yourdomain.com"
                    value={serverUrl}
                    onChange={(e) => {
                      setServerUrl(e.target.value);
                      setAutoDetected(false);
                      setServerReachable(null);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => testServerUrl()}
                    disabled={isAutoDetecting}
                    title="Test connection to entered Server URL"
                    style={{
                      padding: '0 10px',
                      borderRadius: '6px',
                      border: '1px solid rgba(99, 102, 241, 0.4)',
                      background: 'rgba(99, 102, 241, 0.14)',
                      color: '#6366f1',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={runServerAutoDiscovery}
                    disabled={isAutoDetecting}
                    title="Auto-detect Server on LAN / Wi-Fi"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '0 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-subtle)',
                      color: 'var(--text-primary)',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    <RefreshCw size={12} />
                    <span>{isAutoDetecting ? 'Scanning...' : 'Auto-Detect'}</span>
                  </button>
                </div>

                {serverReachable === true && (
                  <div style={{ fontSize: '11px', color: '#10b981', fontWeight: 600, marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <CheckCircle2 size={13} />
                    <span>Connected to License Server ({serverUrl})</span>
                  </div>
                )}
                {serverReachable === false && (
                  <div style={{ fontSize: '11px', color: '#f59e0b', fontWeight: 600, marginBottom: '6px', display: 'flex', alignItems: 'flex-start', gap: '5px' }}>
                    <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: '1px' }} />
                    <span>Server not reachable at {serverUrl} — enter System 1 IP (e.g. http://192.168.1.14:4000) or click Auto-Detect.</span>
                  </div>
                )}

                <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-muted)', lineHeight: '1.4' }}>
                  Local LAN cable & Wi-Fi servers are scanned automatically. If your Wi-Fi router isolates devices or your server runs on a remote VPS, enter its IP/URL above and click Test.
                </p>
              </div>
            ) : (
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 10px',
                borderRadius: '6px',
                background: 'var(--bg-subtle)',
                fontSize: '11px',
                color: 'var(--text-muted)'
              }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {isAutoDetecting ? (
                    <>
                      <RefreshCw size={12} color="#6366f1" />
                      <span>Scanning LAN & Wi-Fi subnet for License Server...</span>
                    </>
                  ) : serverReachable === false ? (
                    <>
                      <AlertTriangle size={13} color="#f59e0b" />
                      <span>
                        Unreachable: <strong style={{ color: '#f59e0b' }}>{serverUrl}</strong>
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={13} color="#22c55e" />
                      <span>
                        {autoDetected ? 'Auto-detected: ' : 'Connected: '}
                        <strong style={{ color: 'var(--text-primary)' }}>{serverUrl}</strong>
                      </span>
                    </>
                  )}
                </span>
                <span
                  style={{ color: '#6366f1', cursor: 'pointer', fontWeight: 600 }}
                  onClick={runServerAutoDiscovery}
                >
                  Rescan
                </span>
              </div>
            )}
          </div>

          <button
            type="submit"
            className="btn-activate"
            disabled={isLoading || activationCode.length < 10}
          >
            {isLoading ? 'Activating & Syncing Business Data...' : 'Activate Terminal Seat'}
          </button>
        </form>
        )}

        <div style={{ marginTop: '24px', paddingTop: '16px', borderTop: '1px solid var(--border-subtle)', fontSize: '11px', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>Terminal ID: <span className="mono" style={{ color: 'var(--text-secondary)' }}>{deviceInfo?.deviceId || 'dev_local_pos'}</span></div>
          <button
            type="button"
            onClick={async () => {
              const { POSBridge } = await import('../api/pos-bridge.ts');
              await POSBridge.system.clearAllData();
              window.location.reload();
            }}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              fontSize: '11px',
              textDecoration: 'underline'
            }}
          >
            Clear Local Cache
          </button>
        </div>
      </div>
    </div>
  );
};

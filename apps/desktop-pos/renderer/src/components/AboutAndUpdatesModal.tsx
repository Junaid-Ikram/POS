import React, { useState, useEffect } from 'react';
import {
  RefreshCw,
  Download,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Clock,
  Sparkles,
  Wrench,
  Lock,
  Info,
  X,
  ArrowUpCircle,
  SkipForward,
  History,
  HardDrive,
  Cpu
} from 'lucide-react';
import { BillmateLogo } from './BillmateLogo.tsx';
import { POSBridge } from '../api/pos-bridge.ts';

interface AboutAndUpdatesPanelProps {
  embedded?: boolean;
  licensePayload?: any;
  onClose?: () => void;
  onStatusBroadcast?: (status: any) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const AboutAndUpdatesModal: React.FC<AboutAndUpdatesPanelProps> = ({
  embedded = false,
  licensePayload,
  onClose,
  onStatusBroadcast
}) => {
  const [activeTab, setActiveTab] = useState<'UPDATES' | 'SETTINGS' | 'HISTORY' | 'ABOUT'>('UPDATES');
  const [appInfo, setAppInfo] = useState<any>({
    name: 'Billmate POS',
    version: '1.0.0',
    platform: 'win32',
    arch: 'x64',
    deviceId: ''
  });
  const [status, setStatus] = useState<any>(null);
  const [settings, setSettings] = useState<any>({
    checkOnStartup: true,
    checkIntervalMinutes: 240,
    notifyOnAvailable: true,
    autoDownload: false,
    autoInstall: false,
    channel: 'stable',
    skippedVersion: null,
    postponedUntil: null,
    customUpdateUrl: ''
  });
  const [history, setHistory] = useState<any[]>([]);
  const [customUrlDraft, setCustomUrlDraft] = useState<string>('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const loadInitialState = async () => {
    try {
      const [info, st, cfg, hist] = await Promise.all([
        (POSBridge as any).system.getAppInfo(),
        (POSBridge as any).updates.getStatus(),
        (POSBridge as any).updates.getSettings(),
        (POSBridge as any).updates.getReleaseHistory()
      ]);
      if (info) setAppInfo(info);
      if (st) {
        setStatus(st);
        onStatusBroadcast?.(st);
      }
      if (cfg) {
        setSettings(cfg);
        setCustomUrlDraft(cfg.customUpdateUrl || '');
      }
      if (hist?.history) setHistory(hist.history);
    } catch {
      // Handled gracefully
    }
  };

  useEffect(() => {
    loadInitialState();
    const win = window as any;
    const unsubs: Array<() => void> = [];

    if (win.billmateUpdates?.onStatusChanged) {
      unsubs.push(
        win.billmateUpdates.onStatusChanged((nextStatus: any) => {
          setStatus(nextStatus);
          onStatusBroadcast?.(nextStatus);
        })
      );
    }
    if (win.billmateUpdates?.onProgress) {
      unsubs.push(
        win.billmateUpdates.onProgress((prog: any) => {
          setStatus((prev: any) => (prev ? { ...prev, phase: 'downloading', progress: prog } : prev));
        })
      );
    }

    return () => {
      unsubs.forEach((u) => {
        try { u(); } catch { /* ignore */ }
      });
    };
  }, []);

  const handleManualCheck = async () => {
    setIsBusy(true);
    setNotice(null);
    try {
      const next = await (POSBridge as any).updates.checkForUpdates(true);
      if (next) {
        setStatus(next);
        onStatusBroadcast?.(next);
      }
      const hist = await (POSBridge as any).updates.getReleaseHistory();
      if (hist?.history) setHistory(hist.history);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Update check failed.' });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDownload = async () => {
    setIsBusy(true);
    setNotice(null);
    try {
      const res = await (POSBridge as any).updates.downloadUpdate();
      if (res) {
        setStatus(res);
        onStatusBroadcast?.(res);
        if (res.phase === 'downloaded') {
          setNotice({
            type: 'success',
            text: `Update v${res.latestVersion} downloaded and verified (Ed25519 + SHA-256). Ready to install.`
          });
        }
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Download interrupted.' });
    } finally {
      setIsBusy(false);
    }
  };

  const handleInstall = async () => {
    setIsBusy(true);
    setNotice(null);
    try {
      const res = await (POSBridge as any).updates.installUpdate(false);
      if (res && res.success === false) {
        setNotice({ type: 'error', text: res.error || 'Installation could not be started.' });
      } else {
        setNotice({
          type: 'success',
          text: 'SQLite safety backup completed. Launching verified setup wizard...'
        });
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to launch installer.' });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDownloadAndInstall = async () => {
    setIsBusy(true);
    setNotice(null);
    try {
      const dlRes = await (POSBridge as any).updates.downloadUpdate();
      if (dlRes) {
        setStatus(dlRes);
        onStatusBroadcast?.(dlRes);
        if (dlRes.phase === 'downloaded') {
          const instRes = await (POSBridge as any).updates.installUpdate(false);
          if (instRes && instRes.success === false) {
            setNotice({ type: 'error', text: instRes.error || 'Installation could not be started.' });
          } else {
            setNotice({
              type: 'success',
              text: 'Update verified, SQLite safety backup completed, and setup wizard launched.'
            });
          }
        } else if (dlRes.phase === 'error') {
          setNotice({ type: 'error', text: dlRes.errorMessage || 'Update download failed.' });
        }
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Update download & install failed.' });
    } finally {
      setIsBusy(false);
    }
  };

  const handlePostpone = async () => {
    const res = await (POSBridge as any).updates.postponeUpdate(24);
    if (res?.settings) setSettings(res.settings);
    setNotice({ type: 'success', text: 'Automatic update reminders postponed for 24 hours.' });
  };

  const handleSkipVersion = async (ver: string) => {
    const res = await (POSBridge as any).updates.skipVersion(ver);
    if (res?.settings) setSettings(res.settings);
    setNotice({ type: 'success', text: `Version v${ver} skipped for automatic alerts. You can still install manually anytime.` });
  };

  const handleUpdateSettingToggle = async (patch: Record<string, any>) => {
    const nextOptimistic = { ...settings, ...patch };
    setSettings(nextOptimistic);
    const res = await (POSBridge as any).updates.saveSettings(patch);
    if (res?.success === false) {
      setNotice({ type: 'error', text: res.error || 'Failed to save update setting.' });
      const reverted = await (POSBridge as any).updates.getSettings();
      if (reverted) setSettings(reverted);
    } else if (res?.settings) {
      setSettings(res.settings);
      setNotice({ type: 'success', text: 'Update preferences saved.' });
    }
  };

  const currentVersion = status?.currentVersion || appInfo?.version || '1.0.0';
  const latestRelease = status?.latestRelease || history[0] || null;
  const latestVersion = status?.latestVersion || latestRelease?.version || currentVersion;
  const isUpdateAvailable = Boolean(status?.updateAvailable);
  const phase = status?.phase || 'idle';
  const progress = status?.progress;

  const renderReleaseNotesCard = (rel: any, highlightBadge?: string) => {
    if (!rel) return null;
    const notes = rel.releaseNotes || {};
    return (
      <div
        key={rel.version}
        style={{
          padding: '16px 18px',
          borderRadius: '12px',
          backgroundColor: 'var(--bg-surface-elevated)',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span className="mono" style={{ fontSize: '14px', fontWeight: 800, color: 'var(--text-primary)' }}>
              Version {rel.version}
            </span>
            <span className="badge badge-info" style={{ textTransform: 'uppercase' }}>
              {rel.channel || 'stable'}
            </span>
            {highlightBadge && (
              <span className="badge badge-success">{highlightBadge}</span>
            )}
          </div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }} className="mono">
            {rel.publishedAt ? new Date(rel.publishedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : ''}
            {rel.fileSize ? ` • ${formatBytes(rel.fileSize)}` : ''}
          </div>
        </div>

        {notes.summary && (
          <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            {notes.summary}
          </p>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '10px' }}>
          {Array.isArray(notes.features) && notes.features.length > 0 && (
            <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontSize: '10.5px', fontWeight: 800, textTransform: 'uppercase', color: 'var(--accent-indigo)', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <Sparkles size={12} /> New Features
              </div>
              <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '11.5px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                {notes.features.map((item: string, i: number) => <li key={i}>{item}</li>)}
              </ul>
            </div>
          )}

          {Array.isArray(notes.improvements) && notes.improvements.length > 0 && (
            <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontSize: '10.5px', fontWeight: 800, textTransform: 'uppercase', color: 'var(--accent-cyan)', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <ArrowUpCircle size={12} /> Improvements
              </div>
              <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '11.5px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                {notes.improvements.map((item: string, i: number) => <li key={i}>{item}</li>)}
              </ul>
            </div>
          )}

          {Array.isArray(notes.fixes) && notes.fixes.length > 0 && (
            <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontSize: '10.5px', fontWeight: 800, textTransform: 'uppercase', color: 'var(--accent-amber)', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <Wrench size={12} /> Bug Fixes
              </div>
              <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '11.5px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                {notes.fixes.map((item: string, i: number) => <li key={i}>{item}</li>)}
              </ul>
            </div>
          )}

          {Array.isArray(notes.security) && notes.security.length > 0 && (
            <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontSize: '10.5px', fontWeight: 800, textTransform: 'uppercase', color: 'var(--accent-emerald)', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <Lock size={12} /> Security & Verification
              </div>
              <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '11.5px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                {notes.security.map((item: string, i: number) => <li key={i}>{item}</li>)}
              </ul>
            </div>
          )}
        </div>

        {rel.sha256 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', paddingTop: '6px', borderTop: '1px dashed var(--border-subtle)', fontSize: '10.5px', color: 'var(--text-muted)' }}>
            <span className="mono">SHA-256: {rel.sha256.slice(0, 24)}...</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--accent-emerald)', fontWeight: 700 }}>
              <ShieldCheck size={12} /> Signed ({rel.kid || 'Ed25519'})
            </span>
          </div>
        )}
      </div>
    );
  };

  const panelBody = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Top Brand Summary Banner */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '14px',
        padding: '16px 20px',
        borderRadius: '12px',
        backgroundColor: 'var(--bg-inset)',
        border: '1px solid var(--border-subtle)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <BillmateLogo size={50} glow />
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: 'var(--text-primary)' }}>
                Billmate POS Commercial Edition
              </h3>
              <span className="badge badge-info mono">v{currentVersion}</span>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '3px' }}>
              Offline-First Retail, Boutique, Pharmacy, Grocery & Restaurant Point of Sale
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '6px', backgroundColor: 'var(--bg-card)', padding: '4px', borderRadius: '9px', border: '1px solid var(--border-subtle)' }}>
          {[
            { id: 'UPDATES', label: 'Software Updates', icon: <RefreshCw size={13} /> },
            { id: 'SETTINGS', label: 'Update Preferences', icon: <ShieldCheck size={13} /> },
            { id: 'HISTORY', label: 'Release History', icon: <History size={13} /> },
            { id: 'ABOUT', label: 'About Terminal', icon: <Info size={13} /> }
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as any)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 12px',
                  borderRadius: '6px',
                  border: 'none',
                  backgroundColor: active ? 'var(--accent-indigo)' : 'transparent',
                  color: active ? '#ffffff' : 'var(--text-secondary)',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {notice && (
        <div style={{
          padding: '10px 14px',
          borderRadius: '9px',
          backgroundColor: notice.type === 'success' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
          border: `1px solid ${notice.type === 'success' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)'}`,
          color: notice.type === 'success' ? 'var(--accent-emerald)' : 'var(--accent-rose)',
          fontSize: '12px',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px'
        }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            {notice.type === 'success' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
            <span>{notice.text}</span>
          </span>
          <button type="button" onClick={() => setNotice(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', display: 'inline-flex' }}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* TAB 1: SOFTWARE UPDATES */}
      {activeTab === 'UPDATES' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{
            padding: '18px 20px',
            borderRadius: '12px',
            backgroundColor: 'var(--bg-card)',
            border: isUpdateAvailable ? '1px solid var(--border-accent)' : '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)' }}>
                    Installed Version
                  </div>
                  <div className="mono" style={{ fontSize: '20px', fontWeight: 800, color: 'var(--text-primary)', marginTop: '2px' }}>
                    v{currentVersion}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)' }}>
                    Latest Available
                  </div>
                  <div className="mono" style={{ fontSize: '20px', fontWeight: 800, color: isUpdateAvailable ? 'var(--accent-emerald)' : 'var(--accent-text)', marginTop: '2px' }}>
                    v{latestVersion}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)' }}>
                    Update Status
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 700, marginTop: '5px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {phase === 'checking' && <span style={{ color: 'var(--accent-indigo)' }}>Checking Authority release feed...</span>}
                    {phase === 'up-to-date' && (
                      <span style={{ color: 'var(--accent-emerald)', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <CheckCircle2 size={15} /> Up to date (Ed25519 verified)
                      </span>
                    )}
                    {phase === 'available' && (
                      <span style={{ color: 'var(--accent-amber)', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <ArrowUpCircle size={15} /> New signed update ready to download
                      </span>
                    )}
                    {phase === 'downloading' && (
                      <span style={{ color: 'var(--accent-cyan)' }}>
                        Downloading package ({progress?.percent ?? 0}%)...
                      </span>
                    )}
                    {phase === 'downloaded' && (
                      <span style={{ color: 'var(--accent-emerald)', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <ShieldCheck size={15} /> Verified & staged — ready to install
                      </span>
                    )}
                    {phase === 'installing' && <span style={{ color: 'var(--accent-emerald)' }}>Backing up SQLite DB & launching installer...</span>}
                    {phase === 'error' && (
                      <span style={{ color: 'var(--accent-rose)', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <AlertTriangle size={14} /> {status?.errorMessage || 'Unable to contact update server'}
                      </span>
                    )}
                    {phase === 'idle' && <span style={{ color: 'var(--text-secondary)' }}>Click "Check for Updates" to query latest release</span>}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={isBusy || phase === 'checking' || phase === 'downloading'}
                  onClick={handleManualCheck}
                >
                  <RefreshCw size={14} />
                  <span>{phase === 'checking' ? 'Checking...' : 'Check for Updates'}</span>
                </button>

                {isUpdateAvailable && phase !== 'downloaded' && (
                  <>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={isBusy || phase === 'downloading'}
                      onClick={handleDownload}
                    >
                      <Download size={14} />
                      <span>{phase === 'downloading' ? 'Downloading...' : `Download Only`}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={isBusy || phase === 'downloading'}
                      onClick={handleDownloadAndInstall}
                    >
                      <ArrowUpCircle size={14} />
                      <span>{phase === 'downloading' ? 'Downloading...' : `Download & Install v${latestVersion}`}</span>
                    </button>
                  </>
                )}

                {phase === 'downloaded' && (
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={isBusy}
                    onClick={handleInstall}
                  >
                    <ArrowUpCircle size={14} />
                    <span>Install Update & Restart</span>
                  </button>
                )}
              </div>
            </div>

            {/* Live Download Progress Bar */}
            {phase === 'downloading' && progress && (
              <div style={{ padding: '12px 14px', borderRadius: '9px', backgroundColor: 'var(--bg-inset)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', fontWeight: 700, marginBottom: '6px' }}>
                  <span style={{ color: 'var(--text-primary)' }}>
                    Downloading {latestRelease?.fileName || 'update package'} {progress.resumedFromBytes > 0 ? `(Resumed from ${formatBytes(progress.resumedFromBytes)})` : ''}
                  </span>
                  <span className="mono" style={{ color: 'var(--accent-cyan)' }}>
                    {progress.percent}% • {formatBytes(progress.transferredBytes)} / {formatBytes(progress.totalBytes)} ({formatBytes(progress.bytesPerSecond)}/s)
                  </span>
                </div>
                <div style={{ width: '100%', height: '8px', borderRadius: '999px', backgroundColor: 'var(--bg-surface)', overflow: 'hidden' }}>
                  <div style={{
                    width: `${progress.percent}%`,
                    height: '100%',
                    borderRadius: '999px',
                    background: 'linear-gradient(90deg, var(--accent-indigo), var(--accent-cyan))',
                    transition: 'width 0.2s ease'
                  }} />
                </div>
              </div>
            )}

            {/* Postpone / Skip Controls when an optional update is available */}
            {isUpdateAvailable && !latestRelease?.mandatory && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', paddingTop: '10px', borderTop: '1px solid var(--border-subtle)' }}>
                <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  Installing creates an automatic SQLite snapshot backup first and preserves all store data, licenses, and settings.
                </span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" className="btn-secondary" style={{ padding: '5px 11px', fontSize: '11px' }} onClick={handlePostpone}>
                    <Clock size={12} /> Postpone 24h
                  </button>
                  <button type="button" className="btn-secondary" style={{ padding: '5px 11px', fontSize: '11px' }} onClick={() => handleSkipVersion(latestVersion)}>
                    <SkipForward size={12} /> Skip v{latestVersion}
                  </button>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', fontSize: '11px', color: 'var(--text-muted)' }}>
              <span>
                Active Release Feed:{' '}
                <code className="mono" style={{ color: 'var(--text-secondary)' }}>
                  {status?.feedEndpointUrl || settings?.customUpdateUrl || appInfo?.authorityUrl || 'http://161.97.163.157:4000'}
                </code>
              </span>
              {status?.lastCheckedAt && (
                <span>Last checked: {new Date(status.lastCheckedAt).toLocaleString()}</span>
              )}
            </div>
          </div>

          {latestRelease && renderReleaseNotesCard(latestRelease, isUpdateAvailable ? 'New Release' : 'Installed Release')}
        </div>
      )}

      {/* TAB 2: UPDATE PREFERENCES */}
      {activeTab === 'SETTINGS' && (
        <div style={{
          padding: '18px 20px',
          borderRadius: '12px',
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px'
        }}>
          {[
            {
              key: 'checkOnStartup',
              title: 'Check for updates on application startup',
              desc: 'Automatically query the signed Authority release channel when Billmate POS launches.'
            },
            {
              key: 'notifyOnAvailable',
              title: 'Notify me when updates are available',
              desc: 'Display a non-intrusive badge in the titlebar and Windows notification when a new release is published.'
            },
            {
              key: 'autoDownload',
              title: 'Automatically download updates in background',
              desc: 'Download and verify update packages (SHA-256 + Ed25519) in the background with HTTP Range resume.'
            },
            {
              key: 'autoInstall',
              title: 'Automatically install downloaded updates',
              desc: 'Create a pre-update SQLite backup and launch silent installation once verification succeeds.'
            }
          ].map((pref) => (
            <label
              key={pref.key}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '16px',
                padding: '12px 14px',
                borderRadius: '10px',
                backgroundColor: 'var(--bg-surface-elevated)',
                border: '1px solid var(--border-subtle)',
                cursor: 'pointer'
              }}
            >
              <div>
                <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-primary)' }}>{pref.title}</div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', marginTop: '2px' }}>{pref.desc}</div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(settings[pref.key])}
                onChange={(e) => handleUpdateSettingToggle({ [pref.key]: e.target.checked })}
                style={{ width: '18px', height: '18px', cursor: 'pointer' }}
              />
            </label>
          ))}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginTop: '4px' }}>
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label">Background Check Interval</label>
              <select
                className="form-select"
                value={settings.checkIntervalMinutes || 240}
                onChange={(e) => handleUpdateSettingToggle({ checkIntervalMinutes: Number(e.target.value) })}
              >
                <option value={60}>Every 1 Hour</option>
                <option value={240}>Every 4 Hours (Recommended)</option>
                <option value={720}>Every 12 Hours</option>
                <option value={1440}>Once Daily (24 Hours)</option>
              </select>
            </div>

            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label">Release Channel</label>
              <select
                className="form-select"
                value={settings.channel || 'stable'}
                onChange={(e) => handleUpdateSettingToggle({ channel: e.target.value })}
              >
                <option value="stable">Stable Commercial Channel</option>
                <option value="beta">Beta / Preview Channel</option>
              </select>
            </div>
          </div>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px'
            }}
          >
            <div>
              <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-primary)' }}>
                Update Feed Server Override (Optional)
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                Leave blank to automatically follow your bound License Authority server (<code className="mono">{appInfo?.authorityUrl || 'http://161.97.163.157:4000'}</code>) with automatic Cloud VPS failover.
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="text"
                className="form-input mono"
                style={{ flex: 1, minWidth: '240px', fontSize: '12px' }}
                value={customUrlDraft}
                onChange={(e) => setCustomUrlDraft(e.target.value)}
                placeholder="Automatic (Bound License Authority + Cloud VPS Failover)"
              />
              <button
                type="button"
                className="btn-primary"
                style={{ padding: '7px 14px', fontSize: '11.5px' }}
                onClick={async () => {
                  const trimmed = customUrlDraft.trim();
                  await handleUpdateSettingToggle({ customUpdateUrl: trimmed });
                }}
              >
                Save Feed URL
              </button>
              {(settings.customUpdateUrl || customUrlDraft) && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '7px 12px', fontSize: '11.5px' }}
                  onClick={async () => {
                    setCustomUrlDraft('');
                    await handleUpdateSettingToggle({ customUpdateUrl: '' });
                  }}
                >
                  Reset to Bound License Server
                </button>
              )}
            </div>
          </div>

          {(settings.skippedVersion || settings.postponedUntil) && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderRadius: '8px', backgroundColor: 'var(--bg-inset)', border: '1px solid var(--border-subtle)', fontSize: '12px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>
                {settings.skippedVersion ? `Skipped version: v${settings.skippedVersion}` : ''}
                {settings.skippedVersion && settings.postponedUntil ? ' • ' : ''}
                {settings.postponedUntil ? `Postponed until: ${new Date(settings.postponedUntil).toLocaleString()}` : ''}
              </span>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: '4px 10px', fontSize: '11px' }}
                onClick={() => handleUpdateSettingToggle({ skippedVersion: null, postponedUntil: null })}
              >
                Clear Deferrals
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: RELEASE HISTORY */}
      {activeTab === 'HISTORY' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {history.length === 0 ? (
            <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)', backgroundColor: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
              No release history loaded yet. Click "Check for Updates" to sync release notes from the Authority server.
            </div>
          ) : (
            history.map((rel) =>
              renderReleaseNotesCard(rel, rel.version === currentVersion ? 'Currently Installed' : undefined)
            )
          )}
        </div>
      )}

      {/* TAB 4: ABOUT TERMINAL */}
      {activeTab === 'ABOUT' && (
        <div style={{
          padding: '20px',
          borderRadius: '12px',
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: '14px'
        }}>
          <div style={{ padding: '14px', borderRadius: '10px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
            <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-indigo)', textTransform: 'uppercase', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Cpu size={13} /> Application & Runtime
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '5px' }}>
              <div><strong>Product:</strong> Billmate POS Commercial Edition</div>
              <div><strong>Version:</strong> <span className="mono">v{currentVersion}</span></div>
              <div><strong>Publisher:</strong> Billmate Engineering</div>
              <div><strong>Architecture:</strong> <span className="mono">{appInfo.platform} ({appInfo.arch})</span></div>
              <div><strong>Terminal ID:</strong> <span className="mono">{appInfo.deviceId || 'Local Terminal'}</span></div>
            </div>
          </div>

          <div style={{ padding: '14px', borderRadius: '10px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
            <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-emerald)', textTransform: 'uppercase', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <ShieldCheck size={13} /> Cryptographic Licensing & Protected Vault
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '5px' }}>
              <div><strong>Signature Engine:</strong> Ed25519 (RFC 8032) + JCS (RFC 8785)</div>
              <div><strong>License Plan:</strong> <span style={{ textTransform: 'capitalize' }}>{licensePayload?.plan || 'Commercial'}</span></div>
              <div><strong>Licensed Business:</strong> {licensePayload?.business_name || 'Local POS Terminal'}</div>
              <div><strong>Storage Encryption:</strong> <span className="mono" style={{ fontSize: '11px', color: 'var(--accent-emerald)' }}>{appInfo.vaultProtection || 'AES-256-GCM + Windows DPAPI Keyring'}</span></div>
              <div><strong>Authorized Vault ID:</strong> <span className="mono" style={{ fontSize: '11px' }}>{appInfo.dbIdentityId || 'License-Isolated Vault'}</span></div>
              <div><strong>Integrity Seal:</strong> <span className="mono" style={{ fontSize: '11px' }}>{appInfo.vaultIntegrityStatus || 'Verified (HMAC Seal + Audit Hash Chain)'}</span></div>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (embedded) {
    return panelBody;
  }

  return (
    <div className="modal-overlay" style={{ zIndex: 9800 }}>
      <div className="modal-content" style={{ maxWidth: '880px', width: '94vw', maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
            <HardDrive size={17} color="var(--accent-indigo)" />
            <h2 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: 'var(--text-primary)' }}>
              Software Updates & About Billmate POS
            </h2>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
            >
              <X size={18} />
            </button>
          )}
        </div>
        <div className="modal-body" style={{ overflowY: 'auto', flex: 1 }}>
          {panelBody}
        </div>
      </div>
    </div>
  );
};

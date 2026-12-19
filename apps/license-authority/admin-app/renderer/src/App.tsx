import React, { useState, useEffect } from 'react';
import {
  LayoutDashboard,
  Building2,
  FileBadge,
  MonitorSmartphone,
  KeyRound,
  ShieldCheck,
  ShieldAlert,
  LifeBuoy,
  Server,
  AlertTriangle,
  CheckCircle2,
  LogOut,
  Users,
  Lock,
  Trash2,
  Upload,
  Download,
  X
} from 'lucide-react';
import { DashboardView } from './components/DashboardView.tsx';
import { CustomersView } from './components/CustomersView.tsx';
import { LicensesView } from './components/LicensesView.tsx';
import { DevicesView } from './components/DevicesView.tsx';
import { SigningKeysView } from './components/SigningKeysView.tsx';
import { AuditLogView } from './components/AuditLogView.tsx';
import { CreateLicenseModal } from './components/CreateLicenseModal.tsx';
import { AdminAuthGateScreen } from './components/AdminAuthGateScreen.tsx';
import { IssuesManagementView } from './components/IssuesManagementView.tsx';
import { SecurityAndDiagnosticsView } from './components/SecurityAndDiagnosticsView.tsx';
import { ThemeSwitcher } from './components/ThemeSwitcher.tsx';
import { BillmateLogo } from './components/BillmateLogo.tsx';
import {
  AuthorityApiClient,
  getStoredAdminToken,
  resolveDefaultServerOrigin,
  setOnAdminUnauthorized
} from './api/authority-api.ts';

export type NavTab =
  | 'dashboard'
  | 'customers'
  | 'licenses'
  | 'devices'
  | 'issues'
  | 'security'
  | 'keys'
  | 'audit'
  | 'settings';

interface AdminSessionProfile {
  actor: string;
  userId: string | null;
  role: 'SUPER_ADMIN' | 'OPERATOR' | 'AUDITOR';
}

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [currentAdmin, setCurrentAdmin] = useState<AdminSessionProfile | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [overview, setOverview] = useState<any>({});
  const [licenses, setLicenses] = useState<any[]>([]);
  const [devices, setDevices] = useState<any[]>([]);
  const [signingKeys, setSigningKeys] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [businesses, setBusinesses] = useState<any[]>([]);
  const [syncStats, setSyncStats] = useState<any>({ totalEnvelopes: 0, totalLicensesSynced: 0, tenants: [] });
  const [adminUsers, setAdminUsers] = useState<any[]>([]);

  const [serverUrlInput, setServerUrlInput] = useState(() => resolveDefaultServerOrigin());
  const [configSavedNotice, setConfigSavedNotice] = useState(false);

  const [currentPasswordInput, setCurrentPasswordInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [newAdminUsername, setNewAdminUsername] = useState('');
  const [newAdminFullName, setNewAdminFullName] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<'SUPER_ADMIN' | 'OPERATOR' | 'AUDITOR'>('OPERATOR');
  const [remoteDbPrefill, setRemoteDbPrefill] = useState<{ licenseId: string; deviceId: string; reason: string } | null>(null);

  const [publishedUpdates, setPublishedUpdates] = useState<any[]>([]);
  const [updVersion, setUpdVersion] = useState('1.0.1');
  const [updChannel, setUpdChannel] = useState<'stable' | 'beta'>('stable');
  const [updSummary, setUpdSummary] = useState('');
  const [updSelectedFile, setUpdSelectedFile] = useState<File | null>(null);
  const [uploadProgressPct, setUploadProgressPct] = useState<number | null>(null);
  const [publishingUpdate, setPublishingUpdate] = useState(false);
  const [installerInfo, setInstallerInfo] = useState<{
    available: boolean;
    fileName?: string;
    version?: string;
    sizeBytes?: number;
    sha256?: string;
    source?: string;
  } | null>(null);
  const [downloadingInstallerVersion, setDownloadingInstallerVersion] = useState<string | null>(null);
  const [confirmDeleteReleaseVer, setConfirmDeleteReleaseVer] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [targetCustomerId, setTargetCustomerId] = useState<string | undefined>();
  const [targetBusinessId, setTargetBusinessId] = useState<string | undefined>();
  const [serverError, setServerError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const notify = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 4500);
  };

  useEffect(() => {
    setOnAdminUnauthorized(() => {
      setCurrentAdmin(null);
    });

    const bootstrapSession = async () => {
      try {
        const cfg = await AuthorityApiClient.getConnectionConfig();
        if (cfg?.authorityUrl) setServerUrlInput(cfg.authorityUrl);
        if (!getStoredAdminToken() && !cfg?.adminToken) {
          setCurrentAdmin(null);
          return;
        }
        const me = await AuthorityApiClient.getMe();
        setCurrentAdmin({
          actor: me.actor,
          userId: me.userId,
          role: me.role
        });
      } catch {
        setCurrentAdmin(null);
      } finally {
        setAuthChecking(false);
      }
    };

    bootstrapSession();
    return () => setOnAdminUnauthorized(null);
  }, []);

  const loadData = async () => {
    if (!currentAdmin) return;
    try {
      const ov = await AuthorityApiClient.getOverview();
      setServerError(null);
      const [lic, dev, keys, logs, cust, biz, sync, users, upds, instInfo] = await Promise.all([
        AuthorityApiClient.getLicenses().catch(() => []),
        AuthorityApiClient.getDevices().catch(() => []),
        AuthorityApiClient.getSigningKeys().catch(() => []),
        AuthorityApiClient.getAuditLogs().catch(() => []),
        AuthorityApiClient.getCustomers().catch(() => []),
        AuthorityApiClient.getBusinesses().catch(() => []),
        AuthorityApiClient.getSyncStatus().catch(() => ({ totalEnvelopes: 0, totalLicensesSynced: 0, tenants: [] })),
        currentAdmin.role === 'SUPER_ADMIN' ? AuthorityApiClient.listAdminUsers().catch(() => []) : Promise.resolve([]),
        AuthorityApiClient.getPublishedUpdates().catch(() => []),
        currentAdmin.role === 'SUPER_ADMIN' ? AuthorityApiClient.getInstallerInfo().catch(() => null) : Promise.resolve(null)
      ]);
      setOverview(ov || {});
      setLicenses(lic || []);
      setDevices(dev || []);
      setSigningKeys(keys || []);
      setAuditLogs(logs || []);
      setCustomers(cust || []);
      setBusinesses(biz || []);
      setSyncStats(sync || { totalEnvelopes: 0, totalLicensesSynced: 0, tenants: [] });
      setAdminUsers(users || []);
      setPublishedUpdates(upds || []);
      if (instInfo) setInstallerInfo(instInfo);
    } catch (err: any) {
      if (err?.status !== 401) {
        setServerError(err?.message || 'Unable to connect to License Authority Server.');
      }
    }
  };

  useEffect(() => {
    if (!currentAdmin) return;
    loadData();
    const interval = setInterval(loadData, 5000);
    return () => clearInterval(interval);
  }, [currentAdmin]);

  if (authChecking) {
    return null;
  }

  if (!currentAdmin) {
    return <AdminAuthGateScreen onAuthenticated={(profile) => setCurrentAdmin(profile)} />;
  }

  const isReadOnly = currentAdmin.role === 'AUDITOR';
  const isSuperAdmin = currentAdmin.role === 'SUPER_ADMIN';

  const handleSignOut = async () => {
    await AuthorityApiClient.logout();
    setCurrentAdmin(null);
  };

  const handleStatusChange = async (id: string, status: string) => {
    try {
      await AuthorityApiClient.setLicenseStatus(id, status);
      notify('success', `License status updated to ${status}.`);
      await loadData();
    } catch (err: any) {
      notify('error', `Status update failed: ${err.message}`);
    }
  };

  const handleDeactivateDevice = async (licenseId: string, deviceId: string) => {
    try {
      await AuthorityApiClient.deactivateDevice(licenseId, deviceId);
      notify('success', `Terminal seat ${deviceId} released.`);
      await loadData();
    } catch (err: any) {
      notify('error', `Device release failed: ${err.message}`);
    }
  };

  const handleRotateSigningKey = async (newKid: string) => {
    try {
      await AuthorityApiClient.rotateSigningKey(newKid);
      notify('success', `Signing key rotated to ${newKid}.`);
      await loadData();
    } catch (err: any) {
      notify('error', `Key rotation failed: ${err.message}`);
    }
  };

  const handleIssueForCustomer = (customerId: string, businessId?: string) => {
    setTargetCustomerId(customerId);
    setTargetBusinessId(businessId);
    setShowCreateModal(true);
  };

  const handleOpenCreateModal = () => {
    setTargetCustomerId(undefined);
    setTargetBusinessId(undefined);
    setShowCreateModal(true);
  };

  const handleRotatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await AuthorityApiClient.changePassword(currentPasswordInput, newPasswordInput);
      setCurrentPasswordInput('');
      setNewPasswordInput('');
      notify('success', 'Password rotated. Please sign in with your new password.');
      await handleSignOut();
    } catch (err: any) {
      notify('error', err.message || 'Password update failed.');
    }
  };

  const handleCreateTeamUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await AuthorityApiClient.createAdminUser({
        username: newAdminUsername.trim(),
        fullName: newAdminFullName.trim(),
        password: newAdminPassword,
        role: newAdminRole
      });
      setNewAdminUsername('');
      setNewAdminFullName('');
      setNewAdminPassword('');
      notify('success', `Created ${created.role} account @${created.username}.`);
      await loadData();
    } catch (err: any) {
      notify('error', err.message || 'Failed to create administrator user.');
    }
  };

  const handleDeleteTeamUser = async (id: string) => {
    try {
      await AuthorityApiClient.deleteAdminUser(id);
      notify('success', 'Administrator account removed.');
      await loadData();
    } catch (err: any) {
      notify('error', err.message || 'Could not remove administrator account.');
    }
  };

  const handleDownloadInstallerExe = async (version?: string) => {
    if (!isSuperAdmin) return;
    const tag = version || 'latest';
    setDownloadingInstallerVersion(tag);
    try {
      const saved = await AuthorityApiClient.downloadInstallerExe(version);
      notify('success', `Downloaded authenticated POS installer: ${saved.fileName}`);
    } catch (err: any) {
      notify('error', err?.message || 'POS installer (.exe) is not uploaded to this server yet. Upload one under Access, RBAC & Server.');
      if (!installerInfo?.available) {
        setActiveTab('settings');
      }
    } finally {
      setDownloadingInstallerVersion(null);
    }
  };

  const formatSizeMb = (bytes?: number) => {
    if (!bytes || bytes <= 0) return '0 MB';
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const openIssuesBadge = Number(overview.openIssuesCount || 0);
  const securityAlertBadge = Number(overview.securityViolationsCount || 0) + Number(overview.openSyncConflictsCount || 0);

  return (
    <div className="app-container">
      {/* Sidebar Navigation */}
      <div className="sidebar">
        <div className="brand-header">
          <BillmateLogo size={32} />
          <div>
            <div className="brand-title">Billmate Authority</div>
            <div className="brand-subtitle">License Control Center</div>
          </div>
        </div>

        <div className="nav-section">
          <div className="nav-label">Overview</div>
          <div
            className={`nav-item ${activeTab === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveTab('dashboard')}
          >
            <span className="nav-icon" style={{ display: 'inline-flex', alignItems: 'center' }}><LayoutDashboard size={16} /></span>
            <span>Dashboard</span>
          </div>

          <div className="nav-label" style={{ marginTop: '12px' }}>Licensing Authority</div>
          <div
            className={`nav-item ${activeTab === 'customers' ? 'active' : ''}`}
            onClick={() => setActiveTab('customers')}
          >
            <span className="nav-icon" style={{ display: 'inline-flex', alignItems: 'center' }}><Building2 size={16} /></span>
            <span>Businesses & Customers</span>
          </div>
          <div
            className={`nav-item ${activeTab === 'licenses' ? 'active' : ''}`}
            onClick={() => setActiveTab('licenses')}
          >
            <span className="nav-icon" style={{ display: 'inline-flex', alignItems: 'center' }}><FileBadge size={16} /></span>
            <span>Commercial Licenses</span>
          </div>
          <div
            className={`nav-item ${activeTab === 'devices' ? 'active' : ''}`}
            onClick={() => setActiveTab('devices')}
          >
            <span className="nav-icon" style={{ display: 'inline-flex', alignItems: 'center' }}><MonitorSmartphone size={16} /></span>
            <span>Terminals & Air-Gap</span>
          </div>

          <div className="nav-label" style={{ marginTop: '12px' }}>Diagnostics & Security</div>
          <div
            className={`nav-item ${activeTab === 'issues' ? 'active' : ''}`}
            onClick={() => setActiveTab('issues')}
            style={{ justifyContent: 'space-between' }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
              <span className="nav-icon" style={{ display: 'inline-flex', alignItems: 'center' }}><LifeBuoy size={16} /></span>
              <span>Customer Issues</span>
            </span>
            {openIssuesBadge > 0 && (
              <span
                className="mono"
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  padding: '1px 6px',
                  borderRadius: '999px',
                  backgroundColor: 'rgba(245, 158, 11, 0.2)',
                  color: '#f59e0b'
                }}
              >
                {openIssuesBadge}
              </span>
            )}
          </div>
          <div
            className={`nav-item ${activeTab === 'security' ? 'active' : ''}`}
            onClick={() => setActiveTab('security')}
            style={{ justifyContent: 'space-between' }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
              <span className="nav-icon" style={{ display: 'inline-flex', alignItems: 'center' }}><ShieldAlert size={16} /></span>
              <span>Security, Vaults & Sync</span>
            </span>
            {securityAlertBadge > 0 && (
              <span
                className="mono"
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  padding: '1px 6px',
                  borderRadius: '999px',
                  backgroundColor: 'rgba(239, 68, 68, 0.2)',
                  color: '#ef4444'
                }}
              >
                {securityAlertBadge}
              </span>
            )}
          </div>

          <div className="nav-label" style={{ marginTop: '12px' }}>Cryptography & Ops</div>
          <div
            className={`nav-item ${activeTab === 'keys' ? 'active' : ''}`}
            onClick={() => setActiveTab('keys')}
          >
            <span className="nav-icon" style={{ display: 'inline-flex', alignItems: 'center' }}><KeyRound size={16} /></span>
            <span>Signing Keys (Ed25519)</span>
          </div>
          <div
            className={`nav-item ${activeTab === 'audit' ? 'active' : ''}`}
            onClick={() => setActiveTab('audit')}
          >
            <span className="nav-icon" style={{ display: 'inline-flex', alignItems: 'center' }}><ShieldCheck size={16} /></span>
            <span>Authority Audit Log</span>
          </div>
          <div
            className={`nav-item ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <span className="nav-icon" style={{ display: 'inline-flex', alignItems: 'center' }}><Server size={16} /></span>
            <span>Access, RBAC & Server</span>
          </div>
        </div>

        <div className="sidebar-footer" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '8px 10px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-app)',
              border: '1px solid var(--border-subtle)',
              fontSize: '11px'
            }}
          >
            <div style={{ overflow: 'hidden' }}>
              <div style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {currentAdmin.actor.split(' ')[0]}
              </div>
              <div className="mono" style={{ fontSize: '9px', color: 'var(--accent-primary)' }}>
                {currentAdmin.role}
              </div>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign Out of Authority Portal"
              style={{
                background: 'none',
                border: '1px solid var(--border-subtle)',
                borderRadius: '6px',
                padding: '5px 7px',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center'
              }}
            >
              <LogOut size={13} />
            </button>
          </div>

          <div className="key-status-indicator">
            <div className={`status-dot ${serverError ? '' : 'active'}`} style={serverError ? { backgroundColor: '#ef4444', boxShadow: '0 0 8px #ef4444' } : undefined}></div>
            <div>
              <div style={{ color: serverError ? '#ef4444' : 'var(--text-primary)', fontWeight: 600 }}>
                {serverError ? 'Server Disconnected' : 'Active Authority'}
              </div>
              <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                {serverError ? 'Check Server URL' : (overview.activeSigningKey || 'bmt_key_2026_01')}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Workspace */}
      <div className="main-content">
        <div className="top-bar">
          <div className="page-title">
            {activeTab === 'dashboard' && 'Authority Overview'}
            {activeTab === 'customers' && 'Registered Customers & Merchant Outlets'}
            {activeTab === 'licenses' && 'Commercial Licenses Management'}
            {activeTab === 'devices' && 'Active Terminal Seats, Offline Activation & Air-Gap Lease Extensions'}
            {activeTab === 'issues' && 'Customer Issue Reports & Scoped Database Diagnostics'}
            {activeTab === 'security' && 'Security Violations, Inventory Conflicts, Vault Backups & Remote Inspection'}
            {activeTab === 'keys' && 'Ed25519 Asymmetric Signing Keys'}
            {activeTab === 'audit' && 'Cryptographic & Operator Audit Trail'}
            {activeTab === 'settings' && 'Administrator Security, RBAC Team & Authority Server'}
          </div>

          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <ThemeSwitcher />
            {isSuperAdmin && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={downloadingInstallerVersion !== null}
                onClick={() => handleDownloadInstallerExe()}
                title={
                  installerInfo?.available
                    ? `Download ${installerInfo.fileName} (v${installerInfo.version} • ${formatSizeMb(installerInfo.sizeBytes)})`
                    : 'Upload or download Billmate POS Setup (.exe) (SUPER_ADMIN only)'
                }
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                <Download size={14} />
                <span>
                  {downloadingInstallerVersion === 'latest'
                    ? 'Downloading .exe...'
                    : installerInfo?.available
                      ? `Download POS .exe (v${installerInfo.version})`
                      : 'Download POS .exe'}
                </span>
              </button>
            )}
            {!isReadOnly && (
              <button className="btn btn-primary" onClick={handleOpenCreateModal}>
                + Create License
              </button>
            )}
          </div>
        </div>

        <div className="workspace-body">
          {serverError && (
            <div
              style={{
                marginBottom: '16px',
                padding: '12px 16px',
                borderRadius: '8px',
                backgroundColor: 'rgba(239, 68, 68, 0.14)',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                color: '#ef4444',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                fontSize: '12px'
              }}
            >
              <div>
                <strong>Authority Server Connection Issue:</strong> {serverError}
              </div>
              <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                <button type="button" className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: '11px' }} onClick={loadData}>
                  Retry Now
                </button>
                <button type="button" className="btn btn-primary" style={{ padding: '4px 10px', fontSize: '11px' }} onClick={() => setActiveTab('settings')}>
                  Server Settings
                </button>
              </div>
            </div>
          )}

          {toast && (
            <div
              style={{
                marginBottom: '16px',
                padding: '10px 16px',
                borderRadius: '8px',
                backgroundColor: toast.type === 'error' ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.14)',
                border: `1px solid ${toast.type === 'error' ? 'rgba(239, 68, 68, 0.35)' : 'rgba(16, 185, 129, 0.35)'}`,
                color: toast.type === 'error' ? '#ef4444' : '#10b981',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: '12px',
                fontWeight: 600
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                {toast.type === 'error' ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
                <span>{toast.message}</span>
              </span>
              <button
                type="button"
                onClick={() => setToast(null)}
                style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
              >
                <X size={15} />
              </button>
            </div>
          )}

          {activeTab === 'dashboard' && (
            <DashboardView
              overview={overview}
              licenses={licenses}
              devices={devices}
              auditLogs={auditLogs}
              syncStats={syncStats}
              canCreateLicense={!isReadOnly}
              onCreateLicense={handleOpenCreateModal}
              onNavigateTab={(tab) => setActiveTab(tab)}
            />
          )}

          {activeTab === 'customers' && (
            <CustomersView
              customers={customers}
              businesses={businesses}
              licenses={licenses}
              onRefresh={loadData}
              onIssueLicenseForCustomer={handleIssueForCustomer}
              onNotify={notify}
            />
          )}

          {activeTab === 'licenses' && (
            <LicensesView
              licenses={licenses}
              customers={customers}
              businesses={businesses}
              devices={devices}
              onStatusChange={handleStatusChange}
              onCreateLicense={handleOpenCreateModal}
              onRefresh={loadData}
              onNotify={notify}
            />
          )}

          {activeTab === 'devices' && (
            <DevicesView
              devices={devices}
              licenses={licenses}
              adminRole={currentAdmin.role}
              onDeactivateDevice={handleDeactivateDevice}
              onRefresh={loadData}
              onNotify={notify}
            />
          )}

          {activeTab === 'issues' && (
            <IssuesManagementView
              licenses={licenses}
              businesses={businesses}
              adminRole={currentAdmin.role}
              onJumpToRemoteDb={(target) => {
                setRemoteDbPrefill(target);
                setActiveTab('security');
              }}
              onDataChanged={loadData}
              onNotify={notify}
            />
          )}

          {activeTab === 'security' && (
            <SecurityAndDiagnosticsView
              licenses={licenses}
              devices={devices}
              businesses={businesses}
              adminRole={currentAdmin.role}
              initialSubTab="remote"
              prefillRemoteTarget={remoteDbPrefill}
              onClearPrefill={() => setRemoteDbPrefill(null)}
              onDataChanged={loadData}
              onNotify={notify}
            />
          )}

          {activeTab === 'keys' && (
            <SigningKeysView
              keys={signingKeys}
              onRotateKey={handleRotateSigningKey}
            />
          )}

          {activeTab === 'audit' && (
            <AuditLogView auditLogs={auditLogs} />
          )}

          {activeTab === 'settings' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
                {/* Password Rotation */}
                <div style={{ padding: '20px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', borderRadius: '10px' }}>
                  <h3 style={{ fontSize: '15px', fontWeight: 700, marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Lock size={15} /> Rotate Administrator Password
                  </h3>
                  <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '14px' }}>
                    Signed in as <strong className="mono">{currentAdmin.actor}</strong>. Rotating your password immediately revokes all active browser/workstation sessions.
                  </p>
                  <form onSubmit={handleRotatePassword}>
                    <div className="form-group" style={{ marginBottom: '10px' }}>
                      <label className="form-label">Current Password</label>
                      <input
                        type="password"
                        className="form-input"
                        value={currentPasswordInput}
                        onChange={(e) => setCurrentPasswordInput(e.target.value)}
                        required
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: '14px' }}>
                      <label className="form-label">New Strong Password (10+ characters)</label>
                      <input
                        type="password"
                        className="form-input"
                        value={newPasswordInput}
                        onChange={(e) => setNewPasswordInput(e.target.value)}
                        minLength={10}
                        required
                      />
                    </div>
                    <button type="submit" className="btn btn-primary">
                      Update Password & Revoke Old Sessions
                    </button>
                  </form>
                </div>

                {/* Remote / Local Endpoint */}
                <div style={{ padding: '20px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', borderRadius: '10px' }}>
                  <h3 style={{ fontSize: '15px', fontWeight: 700, marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Server size={15} /> Target Authority Server Endpoint
                  </h3>
                  <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '14px' }}>
                    Connect this workstation to <code className="mono">http://localhost:4000</code> locally or to your live HTTPS Cloud VPS endpoint (e.g. <code className="mono">https://license.yourdomain.com</code>).
                  </p>
                  <div className="form-group" style={{ marginBottom: '14px' }}>
                    <label className="form-label">Authority Server Base URL</label>
                    <input
                      type="text"
                      className="form-input mono"
                      value={serverUrlInput}
                      onChange={(e) => setServerUrlInput(e.target.value)}
                      placeholder="https://license.yourdomain.com"
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={async () => {
                      await AuthorityApiClient.setConnectionConfig(serverUrlInput);
                      setConfigSavedNotice(true);
                      setTimeout(() => setConfigSavedNotice(false), 2500);
                      await loadData();
                    }}
                  >
                    {configSavedNotice ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <CheckCircle2 size={14} /> Endpoint Updated!
                      </span>
                    ) : (
                      'Save Endpoint URL'
                    )}
                  </button>
                </div>
              </div>

              {/* RBAC Team Management (SUPER_ADMIN only) */}
              {isSuperAdmin && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.35fr', gap: '20px' }}>
                  <div style={{ padding: '20px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', borderRadius: '10px' }}>
                    <h3 style={{ fontSize: '15px', fontWeight: 700, marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Users size={15} /> Create Role-Based Authority Operator
                    </h3>
                    <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '14px' }}>
                      <strong>OPERATOR</strong> can issue licenses & resolve support tickets; <strong>AUDITOR</strong> is strictly read-only; <strong>SUPER_ADMIN</strong> controls signing keys, deletes & remote DB diagnostic grants.
                    </p>
                    <form onSubmit={handleCreateTeamUser}>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                        <div className="form-group">
                          <label className="form-label">Username</label>
                          <input
                            type="text"
                            className="form-input mono"
                            value={newAdminUsername}
                            onChange={(e) => setNewAdminUsername(e.target.value)}
                            required
                          />
                        </div>
                        <div className="form-group">
                          <label className="form-label">Role</label>
                          <select
                            className="form-input"
                            value={newAdminRole}
                            onChange={(e) => setNewAdminRole(e.target.value as any)}
                          >
                            <option value="OPERATOR">OPERATOR (Support & Licensing)</option>
                            <option value="AUDITOR">AUDITOR (Read-Only)</option>
                            <option value="SUPER_ADMIN">SUPER_ADMIN (Full Root)</option>
                          </select>
                        </div>
                      </div>
                      <div className="form-group" style={{ marginBottom: '10px' }}>
                        <label className="form-label">Full Name</label>
                        <input
                          type="text"
                          className="form-input"
                          value={newAdminFullName}
                          onChange={(e) => setNewAdminFullName(e.target.value)}
                          required
                        />
                      </div>
                      <div className="form-group" style={{ marginBottom: '14px' }}>
                        <label className="form-label">Initial Password (10+ chars)</label>
                        <input
                          type="password"
                          className="form-input"
                          value={newAdminPassword}
                          onChange={(e) => setNewAdminPassword(e.target.value)}
                          minLength={10}
                          required
                        />
                      </div>
                      <button type="submit" className="btn btn-primary">
                        Create Authority Account
                      </button>
                    </form>
                  </div>

                  <div className="table-container">
                    <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 700, fontSize: '13px' }}>
                      Authorized Licensing Authority Accounts ({adminUsers.length})
                    </div>
                    <table>
                      <thead>
                        <tr>
                          <th>Username</th>
                          <th>Full Name</th>
                          <th>RBAC Role</th>
                          <th>Last Login</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {adminUsers.map((u) => (
                          <tr key={u.id}>
                            <td className="mono" style={{ fontWeight: 700 }}>{u.username}</td>
                            <td>{u.fullName}</td>
                            <td><span className="badge badge-plan">{u.role}</span></td>
                            <td className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                              {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}
                            </td>
                            <td>
                              {u.id !== currentAdmin.userId && (
                                <button
                                  type="button"
                                  className="btn btn-danger"
                                  style={{ padding: '4px 8px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                  onClick={() => handleDeleteTeamUser(u.id)}
                                >
                                  <Trash2 size={11} /> Remove
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* SUPER_ADMIN Authenticated POS .exe Download & Signed POS Software Update Publisher */}
              {isSuperAdmin && (
                <>
                  <div
                    style={{
                      padding: '18px 20px',
                      backgroundColor: 'var(--bg-surface)',
                      border: '1px solid rgba(59, 130, 246, 0.35)',
                      borderRadius: '10px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '16px'
                    }}
                  >
                    <div>
                      <h3 style={{ fontSize: '15px', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Download size={16} color="#3b82f6" />
                        <span>Billmate POS Desktop Installer (.exe) — Super Admin Download</span>
                        <span className="badge badge-plan" style={{ fontSize: '10px' }}>SUPER_ADMIN ONLY</span>
                      </h3>
                      <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '6px 0 0 0' }}>
                        {installerInfo?.available ? (
                          <>
                            Ready on server: <strong className="mono">{installerInfo.fileName}</strong> (v{installerInfo.version} •{' '}
                            {formatSizeMb(installerInfo.sizeBytes)} • SHA-256:{' '}
                            <code className="mono">{String(installerInfo.sha256 || '').slice(0, 18)}...</code>)
                          </>
                        ) : (
                          'No .exe installer binary is currently stored on this server. Upload a built Billmate POS Setup .exe below to enable 1-click download and OTA updates.'
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!installerInfo?.available || downloadingInstallerVersion !== null}
                      onClick={() => handleDownloadInstallerExe()}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}
                    >
                      <Download size={15} />
                      <span>
                        {downloadingInstallerVersion === 'latest'
                          ? 'Streaming Verified .exe...'
                          : installerInfo?.available
                            ? `Download ${installerInfo.fileName}`
                            : 'Upload .exe Below First'}
                      </span>
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.35fr', gap: '20px' }}>
                    <div style={{ padding: '20px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', borderRadius: '10px' }}>
                      <h3 style={{ fontSize: '15px', fontWeight: 700, marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Upload size={15} /> Publish Signed POS Software Update (.exe)
                      </h3>
                      <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '14px' }}>
                        Stream a built <code className="mono">Billmate POS Setup 1.x.x.exe</code> installer directly to the server (supports 130+ MB binaries without memory limits). The Authority computes SHA-256 and signs the release manifest with Ed25519 so all connected POS terminals can fetch and install it.
                      </p>
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!updSelectedFile || !updVersion.trim()) {
                            notify('error', 'Select an installer .exe binary and enter a semantic version (e.g. 1.0.1).');
                            return;
                          }
                          setPublishingUpdate(true);
                          setUploadProgressPct(0);
                          try {
                            const pub = await AuthorityApiClient.uploadSoftwareUpdateBinary(
                              {
                                version: updVersion.trim(),
                                channel: updChannel,
                                fileName: updSelectedFile.name,
                                summary: updSummary.trim() || `Billmate POS v${updVersion.trim()} commercial release.`
                              },
                              updSelectedFile,
                              (pct: number) => setUploadProgressPct(pct)
                            );
                            setUpdSelectedFile(null);
                            setUploadProgressPct(null);
                            setUpdSummary('');
                            const parts = pub.version.split('.').map((n: string) => parseInt(n, 10) || 0);
                            if (parts.length >= 3) {
                              setUpdVersion(`${parts[0]}.${parts[1]}.${parts[2] + 1}`);
                            }
                            notify('success', `Published Ed25519-signed Billmate POS v${pub.version} (${pub.channel})!`);
                            await loadData();
                          } catch (err: any) {
                            notify('error', `Publish failed: ${err.message}`);
                          } finally {
                            setPublishingUpdate(false);
                            setUploadProgressPct(null);
                          }
                        }}
                      >
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                          <div className="form-group">
                            <label className="form-label">New Version (Semver)</label>
                            <input
                              type="text"
                              className="form-input mono"
                              value={updVersion}
                              onChange={(e) => setUpdVersion(e.target.value)}
                              placeholder="1.0.1"
                              required
                            />
                          </div>
                          <div className="form-group">
                            <label className="form-label">Channel</label>
                            <select
                              className="form-input"
                              value={updChannel}
                              onChange={(e) => setUpdChannel(e.target.value as 'stable' | 'beta')}
                            >
                              <option value="stable">stable (All POS Stores)</option>
                              <option value="beta">beta</option>
                            </select>
                          </div>
                        </div>
                        <div className="form-group" style={{ marginBottom: '10px' }}>
                          <label className="form-label">Select Installer File (Billmate POS Setup 1.x.x.exe)</label>
                          <input
                            type="file"
                            accept=".exe"
                            className="form-input"
                            onChange={(e) => {
                              const f = e.target.files?.[0] || null;
                              setUpdSelectedFile(f);
                              if (f) {
                                const verMatch = f.name.match(/(\d+\.\d+\.\d+)/);
                                if (verMatch && verMatch[1] !== '1.0.0') {
                                  setUpdVersion(verMatch[1]);
                                }
                              }
                            }}
                            required
                          />
                          {updSelectedFile && (
                            <div className="mono" style={{ fontSize: '11px', color: '#10b981', marginTop: '4px' }}>
                              Ready to stream: {updSelectedFile.name} ({formatSizeMb(updSelectedFile.size)})
                            </div>
                          )}
                        </div>
                        <div className="form-group" style={{ marginBottom: '14px' }}>
                          <label className="form-label">Release Notes Summary</label>
                          <input
                            type="text"
                            className="form-input"
                            value={updSummary}
                            onChange={(e) => setUpdSummary(e.target.value)}
                            placeholder="e.g. Barcode sticker printer, expiry alerts & scale improvements"
                            required
                          />
                        </div>

                        {publishingUpdate && uploadProgressPct !== null && (
                          <div style={{ marginBottom: '12px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', marginBottom: '4px' }}>
                              <span>Streaming binary &amp; signing with Ed25519...</span>
                              <span className="mono">{uploadProgressPct}%</span>
                            </div>
                            <div style={{ width: '100%', height: '7px', borderRadius: '999px', backgroundColor: 'var(--bg-app)', overflow: 'hidden' }}>
                              <div
                                style={{
                                  width: `${uploadProgressPct}%`,
                                  height: '100%',
                                  backgroundColor: '#3b82f6',
                                  transition: 'width 0.15s ease'
                                }}
                              />
                            </div>
                          </div>
                        )}

                        <button type="submit" className="btn btn-primary" disabled={publishingUpdate}>
                          {publishingUpdate
                            ? `Uploading & Signing (${uploadProgressPct ?? 0}%)...`
                            : 'Sign & Publish POS Software Update'}
                        </button>
                      </form>
                    </div>

                    <div className="table-container">
                      <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 700, fontSize: '13px' }}>
                        Published Ed25519-Signed Releases ({publishedUpdates.length})
                      </div>
                      <table>
                        <thead>
                          <tr>
                            <th>Version</th>
                            <th>Channel</th>
                            <th>Installer File</th>
                            <th>Published</th>
                            <th style={{ textAlign: 'right' }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {publishedUpdates.length === 0 ? (
                            <tr>
                              <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>
                                No update releases published yet. Upload a .exe on the left to publish an OTA update and enable direct download.
                              </td>
                            </tr>
                          ) : (
                            publishedUpdates.map((rel: any) => (
                              <tr key={`${rel.channel}-${rel.version}`}>
                                <td className="mono" style={{ fontWeight: 700 }}>v{rel.version}</td>
                                <td><span className="badge badge-plan">{rel.channel}</span></td>
                                <td className="mono" style={{ fontSize: '11px' }}>
                                  <div>{rel.fileName}</div>
                                  <div style={{ fontSize: '10px', color: rel.hasInstallerBinary === false ? '#ef4444' : 'var(--text-muted)' }}>
                                    {rel.hasInstallerBinary === false
                                      ? 'Metadata only (upload .exe)'
                                      : `${formatSizeMb(rel.fileSize)} • SHA256 ${String(rel.sha256 || '').slice(0, 12)}...`}
                                  </div>
                                </td>
                                <td className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                                  {new Date(rel.publishedAt).toLocaleString()}
                                </td>
                                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                                  <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                                    {rel.hasInstallerBinary !== false && (
                                      <button
                                        type="button"
                                        className="btn btn-secondary"
                                        disabled={downloadingInstallerVersion === rel.version}
                                        style={{ padding: '4px 8px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                        onClick={() => handleDownloadInstallerExe(rel.version)}
                                      >
                                        <Download size={11} />
                                        <span>{downloadingInstallerVersion === rel.version ? '...' : '.exe'}</span>
                                      </button>
                                    )}
                                    {confirmDeleteReleaseVer === rel.version ? (
                                      <>
                                        <button
                                          type="button"
                                          className="btn btn-danger"
                                          style={{ padding: '4px 8px', fontSize: '10px' }}
                                          onClick={async () => {
                                            try {
                                              await AuthorityApiClient.deleteSoftwareUpdate(rel.version);
                                              setConfirmDeleteReleaseVer(null);
                                              notify('success', `Removed release v${rel.version}.`);
                                              await loadData();
                                            } catch (err: any) {
                                              notify('error', err.message || 'Could not remove release.');
                                            }
                                          }}
                                        >
                                          Confirm
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn-secondary"
                                          style={{ padding: '4px 7px', fontSize: '10px' }}
                                          onClick={() => setConfirmDeleteReleaseVer(null)}
                                        >
                                          Cancel
                                        </button>
                                      </>
                                    ) : (
                                      <button
                                        type="button"
                                        className="btn btn-danger"
                                        style={{ padding: '4px 8px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                        onClick={() => setConfirmDeleteReleaseVer(rel.version)}
                                      >
                                        <Trash2 size={11} />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}

              {/* Central Sync Relay Status */}
              <div className="table-container">
                <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 700, fontSize: '13px', display: 'flex', justifyContent: 'space-between' }}>
                  <span>Central Multi-Terminal Sync Relay Status</span>
                  <span className="mono" style={{ color: '#10b981' }}>{syncStats?.totalEnvelopes || 0} Envelopes</span>
                </div>
                <table>
                  <thead>
                    <tr>
                      <th>License ID</th>
                      <th>Onboarded</th>
                      <th>Envelopes</th>
                      <th>Latest Seq</th>
                      <th>Last Synced</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(!syncStats?.tenants || syncStats.tenants.length === 0) ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>
                          No multi-terminal sync envelopes relayed yet.
                        </td>
                      </tr>
                    ) : (
                      syncStats.tenants.map((t: any) => (
                        <tr key={t.licenseId}>
                          <td className="mono" style={{ fontSize: '11px' }}>{t.licenseId}</td>
                          <td>
                            <span className={`badge ${t.hasStoreConfigured ? 'badge-active' : 'badge-suspended'}`}>
                              {t.hasStoreConfigured ? 'READY' : 'PENDING'}
                            </span>
                          </td>
                          <td className="mono">{t.envelopeCount}</td>
                          <td className="mono">#{t.latestSeq}</td>
                          <td className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                            {new Date(t.lastReceivedAt).toLocaleString()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Create License Modal */}
      {showCreateModal && (
        <CreateLicenseModal
          customers={customers}
          businesses={businesses}
          initialCustomerId={targetCustomerId}
          initialBusinessId={targetBusinessId}
          onClose={() => setShowCreateModal(false)}
          onCreated={loadData}
        />
      )}
    </div>
  );
}

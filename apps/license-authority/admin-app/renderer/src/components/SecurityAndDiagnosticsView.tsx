import React, { useEffect, useState } from 'react';
import {
  ShieldAlert,
  AlertTriangle,
  Database,
  HardDrive,
  RefreshCw,
  Eye,
  Lock,
  CheckCircle2,
  Download,
  Upload,
  Search,
  Table,
  X
} from 'lucide-react';
import { AuthorityApiClient } from '../api/authority-api.ts';

interface SecurityAndDiagnosticsViewProps {
  licenses: any[];
  devices: any[];
  businesses?: any[];
  adminRole: 'SUPER_ADMIN' | 'OPERATOR' | 'AUDITOR';
  initialSubTab?: 'violations' | 'conflicts' | 'backups' | 'remote';
  prefillRemoteTarget?: { licenseId: string; deviceId: string; reason: string } | null;
  onClearPrefill?: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export const SecurityAndDiagnosticsView: React.FC<SecurityAndDiagnosticsViewProps> = ({
  licenses,
  devices,
  businesses = [],
  adminRole,
  initialSubTab,
  prefillRemoteTarget,
  onClearPrefill,
  onNotify
}) => {
  const [subTab, setSubTab] = useState<'violations' | 'conflicts' | 'backups' | 'remote'>(
    initialSubTab || 'remote'
  );
  const [filterLicenseId, setFilterLicenseId] = useState('');

  const [violations, setViolations] = useState<any[]>([]);
  const [conflicts, setConflicts] = useState<any[]>([]);
  const [backups, setBackups] = useState<any[]>([]);
  const [grants, setGrants] = useState<any[]>([]);
  const [repairs, setRepairs] = useState<any[]>([]);

  // Pull DB Grant Form
  const [grantLicenseId, setGrantLicenseId] = useState('');
  const [grantDeviceId, setGrantDeviceId] = useState('');
  const [grantReason, setGrantReason] = useState('');
  const [grantMode, setGrantMode] = useState<'FULL_SQLITE_PULL' | 'SCOPED_TABLES'>('FULL_SQLITE_PULL');
  const [issuingGrant, setIssuingGrant] = useState(false);

  // Visual Spreadsheet Table Explorer State
  const [exploringGrant, setExploringGrant] = useState<any | null>(null);
  const [explorerData, setExplorerData] = useState<{
    hasSqliteBinary: boolean;
    sqliteSizeBytes: number | null;
    dbIdentityId: string | null;
    databaseIntegrity: any;
    tables: Array<{ name: string; totalCount: number; columns: string[]; rows: Record<string, unknown>[] }>;
  } | null>(null);
  const [activeTableName, setActiveTableName] = useState<string>('');
  const [tableRowSearch, setTableRowSearch] = useState<string>('');
  const [loadingExplorer, setLoadingExplorer] = useState(false);
  const [downloadingGrantId, setDownloadingGrantId] = useState<string | null>(null);

  // Push Repaired .sqlite Modal State
  const [showRepairModal, setShowRepairModal] = useState(false);
  const [repairLicenseId, setRepairLicenseId] = useState('');
  const [repairDeviceId, setRepairDeviceId] = useState('');
  const [repairSourceGrantId, setRepairSourceGrantId] = useState<string>('');
  const [repairScope, setRepairScope] = useState<'ALL_LICENSE_TERMINALS' | 'TARGET_TERMINAL_ONLY'>('ALL_LICENSE_TERMINALS');
  const [repairPreserveRecent, setRepairPreserveRecent] = useState(true);
  const [repairReason, setRepairReason] = useState('');
  const [repairFileName, setRepairFileName] = useState('');
  const [repairFileBase64, setRepairFileBase64] = useState('');
  const [pushingRepair, setPushingRepair] = useState(false);

  const loadAll = async () => {
    const lic = filterLicenseId || undefined;
    const [v, c, b, g, r] = await Promise.all([
      AuthorityApiClient.getSecurityEvents(lic).catch(() => []),
      AuthorityApiClient.getSyncConflicts(lic).catch(() => []),
      AuthorityApiClient.getBackupTelemetry(lic).catch(() => []),
      AuthorityApiClient.listRemoteDiagnosticGrants(lic).catch(() => []),
      AuthorityApiClient.listRemoteDbRepairs(lic).catch(() => [])
    ]);
    setViolations(v || []);
    setConflicts(c || []);
    setBackups(b || []);
    setGrants(g || []);
    setRepairs(r || []);
  };

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  useEffect(() => {
    if (prefillRemoteTarget) {
      setSubTab('remote');
      setGrantLicenseId(prefillRemoteTarget.licenseId);
      setGrantDeviceId(prefillRemoteTarget.deviceId);
      setGrantReason(prefillRemoteTarget.reason);
      setGrantMode('FULL_SQLITE_PULL');
      onClearPrefill?.();
    }
  }, [prefillRemoteTarget]);

  useEffect(() => {
    loadAll();
    const timer = setInterval(loadAll, 4500);
    return () => clearInterval(timer);
  }, [filterLicenseId]);

  const getBusinessLabel = (licenseId: string) => {
    const lic = licenses.find((l) => l.id === licenseId);
    if (!lic) return licenseId;
    const biz = businesses.find((b) => b.id === lic.businessId);
    return biz ? `${biz.name} (${lic.licenseKey})` : `${lic.licenseKey} (${lic.id})`;
  };

  const matchingDevices = devices.filter((d) => !grantLicenseId || d.licenseId === grantLicenseId);
  const matchingRepairDevices = devices.filter((d) => !repairLicenseId || d.licenseId === repairLicenseId);

  const handleIssueGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantLicenseId || !grantDeviceId || !grantReason.trim()) {
      onNotify('error', 'Select a license, terminal device, and enter a brief audit reason.');
      return;
    }
    setIssuingGrant(true);
    try {
      const created = await AuthorityApiClient.createRemoteDiagnosticGrant({
        licenseId: grantLicenseId,
        deviceId: grantDeviceId,
        grantMode,
        reason: grantReason.trim(),
        ttlMinutes: 30
      });
      setGrantReason('');
      onNotify(
        'success',
        `Full SQLite Pull Grant (${created.grantId}) sent! Waiting ~12 seconds for terminal ${grantDeviceId} heartbeat...`
      );
      await loadAll();
    } catch (err: any) {
      onNotify('error', `Failed to issue DB pull grant: ${err.message}`);
    } finally {
      setIssuingGrant(false);
    }
  };

  const handleOpenTableExplorer = async (grant: any) => {
    setExploringGrant(grant);
    setLoadingExplorer(true);
    setTableRowSearch('');
    try {
      const res = await AuthorityApiClient.getRemoteGrantTables(grant.grantId);
      setExplorerData(res);
      const preferred =
        res.tables.find((t) => t.name === 'sales' && t.totalCount > 0)?.name ||
        res.tables.find((t) => t.name === 'products' && t.totalCount > 0)?.name ||
        res.tables[0]?.name ||
        '';
      setActiveTableName(preferred);
    } catch (err: any) {
      onNotify('error', `Failed to load database tables: ${err.message}`);
    } finally {
      setLoadingExplorer(false);
    }
  };

  const handleDownloadSqliteFile = async (grant: any) => {
    setDownloadingGrantId(grant.grantId);
    try {
      const lic = licenses.find((l) => l.id === grant.licenseId);
      const biz = businesses.find((b) => b.id === lic?.businessId);
      const slug = (biz?.name || grant.licenseId || 'store').replace(/[^a-zA-Z0-9_-]/g, '_');
      const fileName = `billmate-${slug}-${grant.deviceId}-${grant.grantId}.sqlite`;
      await AuthorityApiClient.downloadRemoteGrantSqlite(grant.grantId, fileName);
      onNotify('success', `Downloaded decrypted ${fileName} — open it directly in DB Browser for SQLite!`);
    } catch (err: any) {
      onNotify('error', `SQLite download failed: ${err.message}`);
    } finally {
      setDownloadingGrantId(null);
    }
  };

  const handleOpenPushRepairModal = (fromGrant?: any) => {
    setRepairLicenseId(fromGrant?.licenseId || grantLicenseId || licenses[0]?.id || '');
    setRepairDeviceId(fromGrant?.deviceId || grantDeviceId || '');
    setRepairSourceGrantId(fromGrant?.grantId || '');
    setRepairScope('ALL_LICENSE_TERMINALS');
    setRepairPreserveRecent(true);
    setRepairReason(fromGrant ? `DB repair based on ${fromGrant.grantId} (${fromGrant.reason})` : '');
    setRepairFileName('');
    setRepairFileBase64('');
    setShowRepairModal(true);
  };

  const handleSelectSqliteFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRepairFileName(`${file.name} (${(file.size / 1024).toFixed(1)} KB)`);
    const reader = new FileReader();
    reader.onload = () => {
      const arrayBuf = reader.result as ArrayBuffer;
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      setRepairFileBase64(btoa(binary));
    };
    reader.readAsArrayBuffer(file);
  };

  const handlePushRepairedSqlite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repairLicenseId || !repairDeviceId || !repairReason.trim() || !repairFileBase64) {
      onNotify('error', 'Select target license, terminal, your edited .sqlite file, and enter a repair summary.');
      return;
    }
    setPushingRepair(true);
    try {
      const created = await AuthorityApiClient.pushRemoteDbRepair({
        licenseId: repairLicenseId,
        targetDeviceId: repairDeviceId,
        scope: repairScope,
        preserveRecentTransactions: repairPreserveRecent,
        sourceGrantId: repairSourceGrantId || undefined,
        reason: repairReason.trim(),
        sqliteBase64: repairFileBase64
      });
      setShowRepairModal(false);
      onNotify(
        'success',
        `Signed DB Repair (${created.repairId}) validated & queued for ${created.deliveries?.length || 1} terminal(s)! POS will apply automatically within ~12s.`
      );
      await loadAll();
    } catch (err: any) {
      onNotify('error', `DB Repair blocked: ${err.message}`);
    } finally {
      setPushingRepair(false);
    }
  };

  const activeTableObj = explorerData?.tables.find((t) => t.name === activeTableName) || null;
  const filteredRows = (activeTableObj?.rows || []).filter((row) => {
    if (!tableRowSearch.trim()) return true;
    const q = tableRowSearch.trim().toLowerCase();
    return Object.values(row).some((val) => String(val ?? '').toLowerCase().includes(q));
  });

  return (
    <div>
      {/* Sub-navigation & License Scope Filter */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          marginBottom: '16px',
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn ${subTab === 'remote' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setSubTab('remote')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}
          >
            <Database size={14} /> Remote DB Pull, Table Explorer & Repair ({grants.length})
          </button>
          <button
            type="button"
            className={`btn ${subTab === 'violations' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setSubTab('violations')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}
          >
            <ShieldAlert size={14} /> Security Violations ({violations.length})
          </button>
          <button
            type="button"
            className={`btn ${subTab === 'conflicts' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setSubTab('conflicts')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}
          >
            <AlertTriangle size={14} /> Inventory Sync Conflicts ({conflicts.length})
          </button>
          <button
            type="button"
            className={`btn ${subTab === 'backups' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setSubTab('backups')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}
          >
            <HardDrive size={14} /> Backups & Authorized Vaults ({backups.length})
          </button>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <select
            className="form-input"
            style={{ fontSize: '12px', minWidth: '220px' }}
            value={filterLicenseId}
            onChange={(e) => setFilterLicenseId(e.target.value)}
          >
            <option value="">All Licensed Environments</option>
            {licenses.map((l) => (
              <option key={l.id} value={l.id}>{getBusinessLabel(l.id)}</option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={loadAll}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px' }}
          >
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      {subTab === 'remote' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {/* Clear 3-Step Workflow Banner */}
          <div
            style={{
              padding: '14px 18px',
              borderRadius: '10px',
              backgroundColor: 'rgba(59, 130, 246, 0.09)',
              border: '1px solid rgba(59, 130, 246, 0.28)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '16px',
              flexWrap: 'wrap'
            }}
          >
            <div style={{ fontSize: '12px', lineHeight: 1.55, color: 'var(--text-secondary)' }}>
              <strong style={{ color: 'var(--text-primary)', display: 'block', marginBottom: '2px' }}>
                Super Admin Full Database Pull, Edit & Push Workflow
              </strong>
              <span>
                <strong>1. Pull DB:</strong> Request a signed Full SQLite Pull from any online terminal (~12s).{' '}
                <strong>2. Inspect or Edit:</strong> Browse tables visually right here OR click <em>Download .sqlite</em> to open & edit columns in <strong>DB Browser for SQLite</strong>.{' '}
                <strong>3. Push Fix:</strong> Click <em>Push Repaired .sqlite to POS</em> to deploy your fix to that terminal or all terminals on the license.
              </span>
            </div>
            {adminRole === 'SUPER_ADMIN' && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleOpenPushRepairModal()}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}
              >
                <Upload size={14} /> Push Repaired .sqlite to POS
              </button>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '0.95fr 1.55fr', gap: '18px' }}>
            {/* Step 1: Request Full Decrypted SQLite Pull */}
            <div
              style={{
                padding: '18px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '10px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                <Lock size={15} color="#60a5fa" />
                <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 700 }}>
                  Step 1 — Pull Customer SQLite Database
                </h3>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '14px', lineHeight: 1.5 }}>
                Signs an Ed25519 grant so the customer's POS automatically decrypts its live in-memory vault and uploads a standard, ready-to-open <code className="mono">.sqlite</code> file on its next heartbeat.
              </p>

              {adminRole !== 'SUPER_ADMIN' ? (
                <div
                  style={{
                    padding: '12px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.3)',
                    color: '#f59e0b',
                    fontSize: '12px'
                  }}
                >
                  Only <strong>SUPER_ADMIN</strong> accounts can pull full customer SQLite databases or push repairs.
                </div>
              ) : (
                <form onSubmit={handleIssueGrant}>
                  <div className="form-group" style={{ marginBottom: '10px' }}>
                    <label className="form-label">Target Business & License</label>
                    <select
                      className="form-input"
                      value={grantLicenseId}
                      onChange={(e) => {
                        const nextLic = e.target.value;
                        setGrantLicenseId(nextLic);
                        const firstDev = devices.find((d) => d.licenseId === nextLic && d.isActive);
                        setGrantDeviceId(firstDev ? firstDev.deviceId : '');
                      }}
                      required
                    >
                      <option value="">Select business license...</option>
                      {licenses.map((l) => (
                        <option key={l.id} value={l.id}>{getBusinessLabel(l.id)}</option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group" style={{ marginBottom: '10px' }}>
                    <label className="form-label">Target POS Terminal</label>
                    <select
                      className="form-input"
                      value={grantDeviceId}
                      onChange={(e) => setGrantDeviceId(e.target.value)}
                      required
                    >
                      <option value="">Select activated terminal...</option>
                      {matchingDevices.map((d) => (
                        <option key={`${d.licenseId}:${d.deviceId}`} value={d.deviceId}>
                          {d.deviceName} ({d.deviceId}) {d.isActive ? '' : '[INACTIVE]'}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group" style={{ marginBottom: '10px' }}>
                    <label className="form-label">Pull Mode</label>
                    <select
                      className="form-input"
                      value={grantMode}
                      onChange={(e) => setGrantMode(e.target.value as 'FULL_SQLITE_PULL' | 'SCOPED_TABLES')}
                    >
                      <option value="FULL_SQLITE_PULL">Full Decrypted .sqlite Database (Downloadable + All Tables)</option>
                      <option value="SCOPED_TABLES">Lightweight Redacted Summary Only</option>
                    </select>
                  </div>

                  <div className="form-group" style={{ marginBottom: '14px' }}>
                    <label className="form-label">Audit Reason / Ticket Number</label>
                    <input
                      type="text"
                      className="form-input"
                      value={grantReason}
                      onChange={(e) => setGrantReason(e.target.value)}
                      placeholder="e.g. Ticket RPT-6HRES-3A1A missing bill investigation"
                      required
                    />
                  </div>

                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={issuingGrant}
                    style={{ width: '100%', justifyContent: 'center', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  >
                    <Download size={14} />
                    <span>{issuingGrant ? 'Signing Request...' : 'Request Full Decrypted .sqlite Database'}</span>
                  </button>
                </form>
              )}
            </div>

            {/* Step 2: Pulled Databases List (Browse Visually, Download .sqlite, or Push Fix) */}
            <div className="table-container">
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 700, fontSize: '13px' }}>
                Step 2 — Pulled Customer Databases ({grants.length})
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Grant / Time</th>
                    <th>Business / Terminal</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th>Actions (Browse / Download / Push Fix)</th>
                  </tr>
                </thead>
                <tbody>
                  {grants.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', padding: '28px', color: 'var(--text-muted)' }}>
                        No database pulls requested yet. Select a license and terminal on the left to pull its full SQLite database.
                      </td>
                    </tr>
                  ) : (
                    grants.map((g) => (
                      <tr key={g.grantId}>
                        <td className="mono" style={{ fontSize: '11px' }}>
                          <div style={{ fontWeight: 700 }}>{g.grantId}</div>
                          <div style={{ color: 'var(--text-muted)', fontSize: '10px' }}>
                            {new Date(g.createdAt).toLocaleTimeString()}
                          </div>
                        </td>
                        <td style={{ fontSize: '11px' }}>
                          <div style={{ fontWeight: 600 }}>{getBusinessLabel(g.licenseId)}</div>
                          <div className="mono" style={{ color: 'var(--text-muted)', fontSize: '10px' }}>{g.deviceId}</div>
                        </td>
                        <td style={{ fontSize: '11px' }}>
                          <div>{g.reason}</div>
                          {g.sqliteSizeBytes && (
                            <div className="mono" style={{ fontSize: '10px', color: '#10b981' }}>
                              SQLite: {(g.sqliteSizeBytes / 1024).toFixed(1)} KB
                            </div>
                          )}
                        </td>
                        <td>
                          <span
                            className={`badge ${g.status === 'FULFILLED' ? 'badge-active' : g.status === 'PENDING' ? 'badge-suspended' : 'badge-revoked'}`}
                          >
                            {g.status === 'PENDING' ? 'WAITING POS (~12s)' : g.status}
                          </span>
                        </td>
                        <td>
                          {g.status === 'FULFILLED' && adminRole === 'SUPER_ADMIN' && (
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ padding: '4px 8px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                onClick={() => handleOpenTableExplorer(g)}
                              >
                                <Table size={11} /> Browse Tables
                              </button>
                              {g.hasSqliteBinary && (
                                <button
                                  type="button"
                                  className="btn btn-primary"
                                  disabled={downloadingGrantId === g.grantId}
                                  style={{ padding: '4px 8px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                  onClick={() => handleDownloadSqliteFile(g)}
                                >
                                  <Download size={11} />
                                  <span>{downloadingGrantId === g.grantId ? 'Saving...' : 'Download .sqlite'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ padding: '4px 8px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                onClick={() => handleOpenPushRepairModal(g)}
                              >
                                <Upload size={11} /> Push Edited DB
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Visual Spreadsheet-Style SQLite Table Explorer */}
          {exploringGrant && (
            <div
              style={{
                padding: '18px',
                borderRadius: '10px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid rgba(59, 130, 246, 0.35)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <CheckCircle2 size={15} color="#10b981" />
                    <span>
                      Visual Database Table Explorer — {getBusinessLabel(exploringGrant.licenseId)} ({exploringGrant.deviceId})
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Grant: {exploringGrant.grantId} • Vault ID: {explorerData?.dbIdentityId || 'Verified'} • Integrity:{' '}
                    {String(explorerData?.databaseIntegrity?.valid ?? true)}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  {exploringGrant.hasSqliteBinary && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ fontSize: '11px', padding: '5px 10px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                      onClick={() => handleDownloadSqliteFile(exploringGrant)}
                    >
                      <Download size={12} /> Download .sqlite to Edit in DB Browser
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ fontSize: '11px', padding: '5px 10px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                    onClick={() => handleOpenPushRepairModal(exploringGrant)}
                  >
                    <Upload size={12} /> Push Repaired .sqlite
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ fontSize: '11px', padding: '5px 10px' }}
                    onClick={() => {
                      setExploringGrant(null);
                      setExplorerData(null);
                    }}
                  >
                    Close Explorer
                  </button>
                </div>
              </div>

              {loadingExplorer ? (
                <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '12px' }}>
                  Parsing SQLite tables...
                </div>
              ) : explorerData && explorerData.tables.length > 0 ? (
                <div>
                  {/* Table Selector Pills */}
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' }}>
                    {explorerData.tables.map((t) => (
                      <button
                        key={t.name}
                        type="button"
                        className={`btn ${activeTableName === t.name ? 'btn-primary' : 'btn-secondary'}`}
                        style={{ padding: '4px 10px', fontSize: '11px' }}
                        onClick={() => setActiveTableName(t.name)}
                      >
                        <span className="mono">{t.name}</span>{' '}
                        <span style={{ opacity: 0.8 }}>({t.totalCount})</span>
                      </button>
                    ))}
                  </div>

                  {/* Row Search Box */}
                  <div style={{ position: 'relative', maxWidth: '360px', marginBottom: '10px' }}>
                    <Search size={13} style={{ position: 'absolute', left: '10px', top: '9px', color: 'var(--text-muted)' }} />
                    <input
                      type="text"
                      className="form-input"
                      style={{ paddingLeft: '30px', fontSize: '12px', padding: '6px 10px 6px 30px' }}
                      value={tableRowSearch}
                      onChange={(e) => setTableRowSearch(e.target.value)}
                      placeholder={`Filter rows inside ${activeTableName}...`}
                    />
                  </div>

                  {/* Clean Spreadsheet Grid */}
                  <div className="table-container" style={{ maxHeight: '420px', overflow: 'auto' }}>
                    <table>
                      <thead>
                        <tr>
                          {(activeTableObj?.columns || []).map((col) => (
                            <th key={col} className="mono" style={{ whiteSpace: 'nowrap', fontSize: '10px' }}>
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRows.length === 0 ? (
                          <tr>
                            <td colSpan={Math.max(1, activeTableObj?.columns.length || 1)} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>
                              No rows in <code className="mono">{activeTableName}</code>.
                            </td>
                          </tr>
                        ) : (
                          filteredRows.map((row, idx) => (
                            <tr key={idx}>
                              {(activeTableObj?.columns || []).map((col) => {
                                const rawVal = row[col];
                                const strVal =
                                  rawVal === null || rawVal === undefined
                                    ? 'NULL'
                                    : typeof rawVal === 'object'
                                      ? JSON.stringify(rawVal)
                                      : String(rawVal);
                                return (
                                  <td
                                    key={col}
                                    className="mono"
                                    title={strVal}
                                    style={{
                                      fontSize: '11px',
                                      maxWidth: '260px',
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                      color: rawVal === null ? 'var(--text-muted)' : 'var(--text-primary)'
                                    }}
                                  >
                                    {strVal}
                                  </td>
                                );
                              })}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px' }}>
                  No table rows returned in this grant.
                </div>
              )}
            </div>
          )}

          {/* Step 3: Pushed Database Repairs & Multi-Terminal Delivery Status */}
          <div className="table-container">
            <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 700, fontSize: '13px' }}>
              Step 3 — Pushed Database Repairs & Per-Terminal Sync Status ({repairs.length})
            </div>
            <table>
              <thead>
                <tr>
                  <th>Repair ID</th>
                  <th>Business / License</th>
                  <th>Propagation Scope</th>
                  <th>Repair Summary & Issuer</th>
                  <th>Per-Terminal Delivery Status</th>
                  <th>Issued At</th>
                </tr>
              </thead>
              <tbody>
                {repairs.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                      No database repair packages pushed yet.
                    </td>
                  </tr>
                ) : (
                  repairs.map((rep) => (
                    <tr key={rep.repairId}>
                      <td className="mono" style={{ fontSize: '11px', fontWeight: 700 }}>{rep.repairId}</td>
                      <td style={{ fontSize: '11px' }}>{getBusinessLabel(rep.licenseId)}</td>
                      <td>
                        <span className="badge badge-plan" style={{ fontSize: '10px' }}>
                          {rep.scope === 'ALL_LICENSE_TERMINALS' ? 'ALL LICENSE TERMINALS' : `ONLY ${rep.targetDeviceId}`}
                        </span>
                        {rep.preserveRecentTransactions && (
                          <div style={{ fontSize: '10px', color: '#10b981', marginTop: '3px' }}>+ Preserves New Live Sales</div>
                        )}
                      </td>
                      <td style={{ fontSize: '11px' }}>
                        <div>{rep.reason}</div>
                        <div className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                          By {rep.issuedBy} • {(rep.sizeBytes / 1024).toFixed(1)} KB
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {(rep.deliveries || []).map((d: any) => (
                            <div key={d.deviceId} className="mono" style={{ fontSize: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span
                                className={`badge ${d.status === 'APPLIED' ? 'badge-active' : d.status === 'FAILED' ? 'badge-revoked' : 'badge-suspended'}`}
                                style={{ fontSize: '9px', padding: '1px 6px' }}
                              >
                                {d.status}
                              </span>
                              <span>{d.deviceId}</span>
                              {d.status === 'APPLIED' && d.mergedNewSalesCount > 0 && (
                                <span style={{ color: '#10b981' }}>(+{d.mergedNewSalesCount} live sales kept)</span>
                              )}
                              {d.errorMessage && <span style={{ color: '#ef4444' }}>({d.errorMessage})</span>}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                        {new Date(rep.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'violations' && (
        <div className="table-container">
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 700, fontSize: '13px' }}>
            Database Tampering, Unauthorized Import, Clock Rollback & PIN Security Violations
          </div>
          <table>
            <thead>
              <tr>
                <th>Violation Type</th>
                <th>Severity</th>
                <th>License / Terminal</th>
                <th>Diagnostic Summary</th>
                <th>Client IP</th>
                <th>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {violations.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                    Zero security violations reported across monitored terminals.
                  </td>
                </tr>
              ) : (
                violations.map((v) => (
                  <tr key={v.id}>
                    <td className="mono" style={{ fontWeight: 700, color: '#ef4444', fontSize: '11px' }}>{v.violationType}</td>
                    <td>
                      <span className="badge badge-revoked" style={{ fontSize: '10px' }}>{v.severity}</span>
                    </td>
                    <td className="mono" style={{ fontSize: '11px' }}>
                      <div>{v.licenseId || 'UNBOUND'}</div>
                      <div style={{ color: 'var(--text-muted)', fontSize: '10px' }}>{v.terminalId} • v{v.appVersion}</div>
                    </td>
                    <td style={{ fontSize: '12px' }}>
                      <div>{v.message}</div>
                      {v.details && Object.keys(v.details).length > 0 && (
                        <div className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '3px' }}>
                          {JSON.stringify(v.details)}
                        </div>
                      )}
                    </td>
                    <td className="mono" style={{ fontSize: '11px' }}>{v.clientIp || 'N/A'}</td>
                    <td className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{new Date(v.createdAt).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'conflicts' && (
        <div className="table-container">
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 700, fontSize: '13px' }}>
            Multi-Terminal Offline Inventory Discrepancies & Oversell Conflict Audit
          </div>
          <table>
            <thead>
              <tr>
                <th>Product / Variant</th>
                <th>License / Terminal</th>
                <th>Original Stock</th>
                <th>Total Sold</th>
                <th>Discrepancy</th>
                <th>Sync Stock</th>
                <th>Status & Resolution</th>
              </tr>
            </thead>
            <tbody>
              {conflicts.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                    No multi-terminal inventory oversell conflicts detected.
                  </td>
                </tr>
              ) : (
                conflicts.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{c.productName}{c.variantName ? ` (${c.variantName})` : ''}</div>
                      <div className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>SKU: {c.sku}</div>
                    </td>
                    <td className="mono" style={{ fontSize: '11px' }}>
                      <div>{c.licenseId}</div>
                      <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{c.terminalId}</div>
                    </td>
                    <td className="mono">{c.originalStock}</td>
                    <td className="mono">{c.totalSoldQty}</td>
                    <td className="mono" style={{ color: '#ef4444', fontWeight: 700 }}>-{c.discrepancyQty} oversold</td>
                    <td className="mono">{c.synchronizedStock}</td>
                    <td>
                      <span className={`badge ${c.status === 'RESOLVED' ? 'badge-active' : 'badge-revoked'}`}>{c.status}</span>
                      {c.adminDecision && (
                        <div style={{ fontSize: '10px', color: 'var(--text-secondary)', marginTop: '3px' }}>
                          {c.resolutionAction}: {c.adminDecision} ({c.resolvedByName})
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'backups' && (
        <div className="table-container">
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 700, fontSize: '13px' }}>
            Authorized Database Vault Identities & Encrypted Backup / Recovery Events
          </div>
          <table>
            <thead>
              <tr>
                <th>Action</th>
                <th>License ID</th>
                <th>Authorized Vault ID</th>
                <th>Terminal / Version</th>
                <th>Trigger / SHA-256</th>
                <th>Status</th>
                <th>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {backups.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                    No backup or restoration telemetry events reported yet.
                  </td>
                </tr>
              ) : (
                backups.map((b) => (
                  <tr key={b.id}>
                    <td className="mono" style={{ fontWeight: 700, fontSize: '11px' }}>{b.actionType}</td>
                    <td className="mono" style={{ fontSize: '11px' }}>{b.licenseId}</td>
                    <td className="mono" style={{ fontSize: '11px', color: '#10b981' }}>{b.dbIdentityId || 'N/A'}</td>
                    <td className="mono" style={{ fontSize: '11px' }}>{b.terminalId} • v{b.appVersion}</td>
                    <td className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                      <div>{b.reason || b.backupId || '-'}</div>
                      {b.sha256 && <div>SHA256: {String(b.sha256).slice(0, 18)}...</div>}
                    </td>
                    <td>
                      <span className={`badge ${b.status === 'SUCCESS' ? 'badge-active' : 'badge-revoked'}`}>{b.status}</span>
                    </td>
                    <td className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{new Date(b.createdAt).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Push Repaired .sqlite Database Modal */}
      {showRepairModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '560px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Upload size={16} /> Push Repaired .sqlite Database to Customer POS
              </h3>
              <button
                type="button"
                onClick={() => setShowRepairModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <form onSubmit={handlePushRepairedSqlite}>
                <div className="form-group" style={{ marginBottom: '12px' }}>
                  <label className="form-label">Target Business & License</label>
                  <select
                    className="form-input"
                    value={repairLicenseId}
                    onChange={(e) => {
                      const nextLic = e.target.value;
                      setRepairLicenseId(nextLic);
                      const firstDev = devices.find((d) => d.licenseId === nextLic && d.isActive);
                      setRepairDeviceId(firstDev ? firstDev.deviceId : '');
                    }}
                    required
                  >
                    <option value="">Select license...</option>
                    {licenses.map((l) => (
                      <option key={l.id} value={l.id}>{getBusinessLabel(l.id)}</option>
                    ))}
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: '12px' }}>
                  <label className="form-label">Primary Target Terminal</label>
                  <select
                    className="form-input"
                    value={repairDeviceId}
                    onChange={(e) => setRepairDeviceId(e.target.value)}
                    required
                  >
                    <option value="">Select terminal...</option>
                    {matchingRepairDevices.map((d) => (
                      <option key={`${d.licenseId}:${d.deviceId}`} value={d.deviceId}>
                        {d.deviceName} ({d.deviceId})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: '12px' }}>
                  <label className="form-label">Multi-Terminal Delivery Scope (This Terminal or All?)</label>
                  <select
                    className="form-input"
                    value={repairScope}
                    onChange={(e) => setRepairScope(e.target.value as 'ALL_LICENSE_TERMINALS' | 'TARGET_TERMINAL_ONLY')}
                  >
                    <option value="ALL_LICENSE_TERMINALS">
                      All Active Terminals on This License (Recommended — Keeps All Counters Synchronized)
                    </option>
                    <option value="TARGET_TERMINAL_ONLY">
                      Target Terminal Only (Use Only When Fixing a Single Counter's Local Glitch)
                    </option>
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: '12px' }}>
                  <label className="form-label">Select Edited .sqlite / .db File (Saved from DB Browser for SQLite)</label>
                  <input
                    type="file"
                    accept=".sqlite,.db,.sqlite3"
                    className="form-input"
                    onChange={handleSelectSqliteFile}
                    required
                  />
                  {repairFileName && (
                    <div className="mono" style={{ fontSize: '11px', color: '#10b981', marginTop: '4px' }}>
                      Loaded: {repairFileName}
                    </div>
                  )}
                </div>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '8px',
                    fontSize: '12px',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(16, 185, 129, 0.09)',
                    border: '1px solid rgba(16, 185, 129, 0.28)',
                    marginBottom: '12px',
                    cursor: 'pointer'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={repairPreserveRecent}
                    onChange={(e) => setRepairPreserveRecent(e.target.checked)}
                    style={{ marginTop: '2px' }}
                  />
                  <div>
                    <strong style={{ display: 'block', color: 'var(--text-primary)' }}>
                      Preserve New Sales Rung Up While You Were Editing (Recommended)
                    </strong>
                    <span style={{ color: 'var(--text-secondary)', fontSize: '11px' }}>
                      Automatically merges any new invoices created on the store counter after you pulled the database, while creating an automatic pre-repair safety backup on the POS.
                    </span>
                  </div>
                </label>

                <div className="form-group" style={{ marginBottom: '16px' }}>
                  <label className="form-label">Audited Repair Summary</label>
                  <input
                    type="text"
                    className="form-input"
                    value={repairReason}
                    onChange={(e) => setRepairReason(e.target.value)}
                    placeholder="e.g. Corrected invoice INV-1234 payment amount & stock count"
                    required
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setShowRepairModal(false)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={pushingRepair}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  >
                    <Eye size={14} />
                    <span>{pushingRepair ? 'Validating & Signing...' : 'Validate, Sign (Ed25519) & Push to POS'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

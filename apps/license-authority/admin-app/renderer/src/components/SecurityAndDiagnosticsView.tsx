import React, { useEffect, useState } from 'react';
import {
  ShieldAlert,
  AlertTriangle,
  Database,
  HardDrive,
  RefreshCw,
  Eye,
  Lock,
  CheckCircle2
} from 'lucide-react';
import { AuthorityApiClient } from '../api/authority-api.ts';

interface SecurityAndDiagnosticsViewProps {
  licenses: any[];
  devices: any[];
  adminRole: 'SUPER_ADMIN' | 'OPERATOR' | 'AUDITOR';
  onNotify: (type: 'success' | 'error', message: string) => void;
}

const WHITELISTED_INSPECT_TABLES = [
  'sales',
  'sale_items',
  'products',
  'product_variants',
  'inventory_movements',
  'inventory_conflicts',
  'transaction_execution_traces',
  'sync_outbox',
  'backup_audit_history',
  'integrity_audit_chain'
];

export const SecurityAndDiagnosticsView: React.FC<SecurityAndDiagnosticsViewProps> = ({
  licenses,
  devices,
  adminRole,
  onNotify
}) => {
  const [subTab, setSubTab] = useState<'violations' | 'conflicts' | 'backups' | 'remote'>('violations');
  const [filterLicenseId, setFilterLicenseId] = useState('');

  const [violations, setViolations] = useState<any[]>([]);
  const [conflicts, setConflicts] = useState<any[]>([]);
  const [backups, setBackups] = useState<any[]>([]);
  const [grants, setGrants] = useState<any[]>([]);
  const [selectedGrant, setSelectedGrant] = useState<any | null>(null);

  const [grantLicenseId, setGrantLicenseId] = useState('');
  const [grantDeviceId, setGrantDeviceId] = useState('');
  const [grantReason, setGrantReason] = useState('');
  const [grantTtl, setGrantTtl] = useState(15);
  const [grantTables, setGrantTables] = useState<string[]>([
    'sales',
    'transaction_execution_traces',
    'inventory_conflicts',
    'sync_outbox'
  ]);
  const [issuingGrant, setIssuingGrant] = useState(false);

  const loadAll = async () => {
    const lic = filterLicenseId || undefined;
    const [v, c, b, g] = await Promise.all([
      AuthorityApiClient.getSecurityEvents(lic).catch(() => []),
      AuthorityApiClient.getSyncConflicts(lic).catch(() => []),
      AuthorityApiClient.getBackupTelemetry(lic).catch(() => []),
      AuthorityApiClient.listRemoteDiagnosticGrants(lic).catch(() => [])
    ]);
    setViolations(v || []);
    setConflicts(c || []);
    setBackups(b || []);
    setGrants(g || []);
  };

  useEffect(() => {
    loadAll();
  }, [filterLicenseId]);

  const matchingDevices = devices.filter((d) => !grantLicenseId || d.licenseId === grantLicenseId);

  const toggleTable = (tbl: string) => {
    setGrantTables((prev) => (prev.includes(tbl) ? prev.filter((x) => x !== tbl) : [...prev, tbl]));
  };

  const handleIssueGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantLicenseId || !grantDeviceId || !grantReason.trim()) {
      onNotify('error', 'Select a target license, terminal device, and enter an audited troubleshooting reason.');
      return;
    }
    setIssuingGrant(true);
    try {
      const created = await AuthorityApiClient.createRemoteDiagnosticGrant({
        licenseId: grantLicenseId,
        deviceId: grantDeviceId,
        allowedTables: grantTables,
        reason: grantReason.trim(),
        ttlMinutes: grantTtl
      });
      setGrantReason('');
      onNotify('success', `Ed25519-signed read-only diagnostic grant ${created.grantId} queued for terminal ${grantDeviceId}.`);
      await loadAll();
    } catch (err: any) {
      onNotify('error', `Failed to issue diagnostic grant: ${err.message}`);
    } finally {
      setIssuingGrant(false);
    }
  };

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
          <button
            type="button"
            className={`btn ${subTab === 'remote' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setSubTab('remote')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}
          >
            <Database size={14} /> Protected Remote DB Inspection ({grants.length})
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
              <option key={l.id} value={l.id}>{l.licenseKey} ({l.id})</option>
            ))}
          </select>
          <button type="button" className="btn btn-secondary" onClick={loadAll} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px' }}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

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

      {subTab === 'remote' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.35fr', gap: '18px' }}>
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
                Issue Time-Limited Read-Only Diagnostic Grant
              </h3>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '14px', lineHeight: 1.5 }}>
              Signs a time-limited Ed25519 <code className="mono">BILLMATE-DIAG-GRANT-V1</code> token using the Authority private key. No universal database password exists in the POS client; the target terminal verifies the cryptographic signature, enforces read-only table whitelisting & PII redaction, and logs the inspection locally.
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
                Only <strong>SUPER_ADMIN</strong> accounts can issue signed remote database inspection grants.
              </div>
            ) : (
              <form onSubmit={handleIssueGrant}>
                <div className="form-group" style={{ marginBottom: '10px' }}>
                  <label className="form-label">Target License</label>
                  <select
                    className="form-input"
                    value={grantLicenseId}
                    onChange={(e) => {
                      setGrantLicenseId(e.target.value);
                      setGrantDeviceId('');
                    }}
                    required
                  >
                    <option value="">Select license...</option>
                    {licenses.map((l) => (
                      <option key={l.id} value={l.id}>{l.licenseKey} ({l.id})</option>
                    ))}
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: '10px' }}>
                  <label className="form-label">Target Activated Terminal</label>
                  <select
                    className="form-input"
                    value={grantDeviceId}
                    onChange={(e) => setGrantDeviceId(e.target.value)}
                    required
                  >
                    <option value="">Select terminal...</option>
                    {matchingDevices.map((d) => (
                      <option key={`${d.licenseId}:${d.deviceId}`} value={d.deviceId}>
                        {d.deviceName} ({d.deviceId})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: '10px' }}>
                  <label className="form-label">Authorization TTL Window (Minutes)</label>
                  <select className="form-input" value={grantTtl} onChange={(e) => setGrantTtl(Number(e.target.value))}>
                    <option value={10}>10 Minutes</option>
                    <option value={15}>15 Minutes (Recommended)</option>
                    <option value={30}>30 Minutes</option>
                    <option value={60}>60 Minutes</option>
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: '10px' }}>
                  <label className="form-label">Whitelisted Read-Only Diagnostic Tables</label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', fontSize: '11px' }}>
                    {WHITELISTED_INSPECT_TABLES.map((tbl) => (
                      <label key={tbl} className="mono" style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                        <input type="checkbox" checked={grantTables.includes(tbl)} onChange={() => toggleTable(tbl)} />
                        <span>{tbl}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: '14px' }}>
                  <label className="form-label">Mandatory Audited Troubleshooting Reason</label>
                  <input
                    type="text"
                    className="form-input"
                    value={grantReason}
                    onChange={(e) => setGrantReason(e.target.value)}
                    placeholder="e.g. Ticket RPT-92A1F missing invoice investigation"
                    required
                  />
                </div>

                <button type="submit" className="btn btn-primary" disabled={issuingGrant} style={{ width: '100%', justifyContent: 'center' }}>
                  {issuingGrant ? 'Signing Grant...' : 'Sign & Issue Read-Only Diagnostic Grant'}
                </button>
              </form>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div className="table-container">
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 700, fontSize: '13px' }}>
                Issued Diagnostic Grants & Returned Table Snapshots
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Grant ID</th>
                    <th>License / Terminal</th>
                    <th>Reason & Issuer</th>
                    <th>Status</th>
                    <th>Expires</th>
                    <th>Inspect</th>
                  </tr>
                </thead>
                <tbody>
                  {grants.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                        No remote diagnostic grants issued yet.
                      </td>
                    </tr>
                  ) : (
                    grants.map((g) => (
                      <tr key={g.grantId}>
                        <td className="mono" style={{ fontSize: '11px', fontWeight: 700 }}>{g.grantId}</td>
                        <td className="mono" style={{ fontSize: '10px' }}>
                          <div>{g.licenseId}</div>
                          <div style={{ color: 'var(--text-muted)' }}>{g.deviceId}</div>
                        </td>
                        <td style={{ fontSize: '11px' }}>
                          <div>{g.reason}</div>
                          <div className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>By {g.issuedBy}</div>
                        </td>
                        <td>
                          <span className={`badge ${g.status === 'FULFILLED' ? 'badge-active' : g.status === 'PENDING' ? 'badge-suspended' : 'badge-revoked'}`}>
                            {g.status}
                          </span>
                        </td>
                        <td className="mono" style={{ fontSize: '10px' }}>{new Date(g.expiresAt).toLocaleTimeString()}</td>
                        <td>
                          {g.responsePayload && (
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ padding: '4px 8px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                              onClick={() => setSelectedGrant(g)}
                            >
                              <Eye size={11} /> View Rows
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {selectedGrant?.responsePayload && (
              <div
                style={{
                  padding: '14px',
                  borderRadius: '10px',
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <div style={{ fontWeight: 700, fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <CheckCircle2 size={14} color="#10b981" />
                    <span>
                      Redacted Read-Only Snapshot — Grant <code className="mono">{selectedGrant.grantId}</code> (Vault{' '}
                      <code className="mono">{selectedGrant.responsePayload.dbIdentityId}</code>)
                    </span>
                  </div>
                  <button type="button" className="btn btn-secondary" style={{ padding: '3px 8px', fontSize: '10px' }} onClick={() => setSelectedGrant(null)}>
                    Close
                  </button>
                </div>
                <pre
                  className="mono"
                  style={{
                    padding: '10px',
                    borderRadius: '8px',
                    backgroundColor: 'var(--bg-app)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: '10px',
                    maxHeight: '320px',
                    overflow: 'auto',
                    whiteSpace: 'pre-wrap'
                  }}
                >
                  {JSON.stringify(selectedGrant.responsePayload, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

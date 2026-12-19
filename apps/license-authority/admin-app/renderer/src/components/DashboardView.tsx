import React, { useState } from 'react';
import { Copy, Check, AlertTriangle, ShieldAlert, LifeBuoy } from 'lucide-react';
import { copyToClipboard } from '../utils/clipboard.ts';

interface DashboardViewProps {
  overview: any;
  licenses: any[];
  devices: any[];
  auditLogs: any[];
  syncStats?: any;
  canCreateLicense?: boolean;
  onCreateLicense: () => void;
  onNavigateTab?: (tab: any) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  overview,
  licenses,
  auditLogs,
  syncStats,
  canCreateLicense = true,
  onCreateLicense,
  onNavigateTab
}) => {
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);

  const handleCopyKey = async (key: string, id: string) => {
    const ok = await copyToClipboard(key);
    if (ok) {
      setCopiedKeyId(id);
      setTimeout(() => setCopiedKeyId(null), 2000);
    }
  };

  return (
    <div>
      {/* Metric Cards */}
      <div className="metrics-grid">
        <div className="metric-card success">
          <div className="metric-label">Active Licenses</div>
          <div className="metric-value">{overview.activeLicenses || 0}</div>
        </div>
        <div className="metric-card warning">
          <div className="metric-label">Expiring Soon (30d)</div>
          <div className="metric-value">{overview.expiringSoon || 0}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Active Terminals (Seats)</div>
          <div className="metric-value">{overview.activeDevices || 0}</div>
        </div>
        <div
          className={`metric-card ${(overview.openIssuesCount || 0) > 0 ? 'warning' : ''}`}
          style={{ cursor: onNavigateTab ? 'pointer' : undefined }}
          onClick={() => onNavigateTab?.('issues')}
        >
          <div className="metric-label" style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
            <LifeBuoy size={12} /> Open Customer Issues
          </div>
          <div className="metric-value">{overview.openIssuesCount || 0}</div>
        </div>
      </div>

      {/* Telemetry & Security Alert Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: '12px',
          marginBottom: '18px'
        }}
      >
        <div
          onClick={() => onNavigateTab?.('security')}
          style={{
            padding: '12px 16px',
            borderRadius: '8px',
            backgroundColor: 'var(--bg-surface)',
            border: `1px solid ${(overview.securityViolationsCount || 0) > 0 ? 'rgba(239, 68, 68, 0.4)' : 'var(--border-subtle)'}`,
            cursor: onNavigateTab ? 'pointer' : undefined,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600 }}>
            <ShieldAlert size={15} color={(overview.securityViolationsCount || 0) > 0 ? '#ef4444' : '#10b981'} />
            <span>Security Violation Reports</span>
          </div>
          <span className="mono" style={{ fontWeight: 800, color: (overview.securityViolationsCount || 0) > 0 ? '#ef4444' : 'var(--text-primary)' }}>
            {overview.securityViolationsCount || 0}
          </span>
        </div>

        <div
          onClick={() => onNavigateTab?.('security')}
          style={{
            padding: '12px 16px',
            borderRadius: '8px',
            backgroundColor: 'var(--bg-surface)',
            border: `1px solid ${(overview.openSyncConflictsCount || 0) > 0 ? 'rgba(245, 158, 11, 0.4)' : 'var(--border-subtle)'}`,
            cursor: onNavigateTab ? 'pointer' : undefined,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600 }}>
            <AlertTriangle size={15} color={(overview.openSyncConflictsCount || 0) > 0 ? '#f59e0b' : '#10b981'} />
            <span>Unresolved Inventory Sync Conflicts</span>
          </div>
          <span className="mono" style={{ fontWeight: 800, color: (overview.openSyncConflictsCount || 0) > 0 ? '#f59e0b' : 'var(--text-primary)' }}>
            {overview.openSyncConflictsCount || 0}
          </span>
        </div>

        <div
          onClick={() => onNavigateTab?.('security')}
          style={{
            padding: '12px 16px',
            borderRadius: '8px',
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            cursor: onNavigateTab ? 'pointer' : undefined,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}
        >
          <div style={{ fontSize: '12px', fontWeight: 600 }}>Encrypted Backup & Recovery Audits</div>
          <span className="mono" style={{ fontWeight: 800, color: '#60a5fa' }}>
            {overview.backupEventsCount || 0}
          </span>
        </div>
      </div>

      {/* Quick Status Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '16px 20px',
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '8px',
          marginBottom: '24px',
          flexWrap: 'wrap',
          gap: '12px'
        }}
      >
        <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
          <div>
            <span style={{ color: 'var(--text-muted)', fontSize: '11px', textTransform: 'uppercase' }}>Active Signing Key: </span>
            <span className="mono" style={{ color: 'var(--accent-primary)', fontWeight: 700 }}>{overview.activeSigningKey || 'bmt_key_2026_01'}</span>
          </div>
          <div>
            <span style={{ color: 'var(--text-muted)', fontSize: '11px', textTransform: 'uppercase' }}>Registered Customers: </span>
            <span style={{ fontWeight: 700 }}>{overview.totalCustomers || 0}</span>
          </div>
          <div>
            <span style={{ color: 'var(--text-muted)', fontSize: '11px', textTransform: 'uppercase' }}>Total Issued Licenses: </span>
            <span style={{ fontWeight: 700 }}>{overview.totalLicenses || 0}</span>
          </div>
          <div>
            <span style={{ color: 'var(--text-muted)', fontSize: '11px', textTransform: 'uppercase' }}>Central Sync Envelopes: </span>
            <span className="mono" style={{ fontWeight: 700, color: '#10b981' }}>
              {syncStats?.totalEnvelopes || 0} ({syncStats?.totalLicensesSynced || 0} tenants)
            </span>
          </div>
          {Array.isArray(overview.lanUrls) && overview.lanUrls.length > 0 && (
            <div>
              <span style={{ color: 'var(--text-muted)', fontSize: '11px', textTransform: 'uppercase' }}>LAN / Wi-Fi Server URL: </span>
              <span className="mono" style={{ fontWeight: 700, color: '#60a5fa' }}>{overview.lanUrls[0]}</span>
              <button
                type="button"
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '11px',
                  marginLeft: '6px',
                  color: copiedKeyId === 'lan_url' ? '#10b981' : 'var(--text-muted)',
                  display: 'inline-flex',
                  alignItems: 'center'
                }}
                onClick={() => handleCopyKey(overview.lanUrls[0], 'lan_url')}
                title="Copy LAN Server URL"
              >
                {copiedKeyId === 'lan_url' ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
          )}
        </div>
        {canCreateLicense && (
          <button className="btn btn-primary" onClick={onCreateLicense}>
            + Issue New License
          </button>
        )}
      </div>

      {/* Tables Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(460px, 1fr))', gap: '20px', alignItems: 'start' }}>
        {/* Recent Licenses */}
        <div className="table-container">
          <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 700, fontSize: '13px' }}>
            Recently Issued Licenses
          </div>
          <table>
            <thead>
              <tr>
                <th>License Key</th>
                <th>Plan</th>
                <th>Status</th>
                <th>Devices</th>
                <th>Expires</th>
              </tr>
            </thead>
            <tbody>
              {licenses.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>
                    No licenses issued yet. Click "Issue New License" to generate an activation code.
                  </td>
                </tr>
              ) : (
                licenses.slice(0, 5).map((lic) => (
                  <tr key={lic.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span className="mono" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                          {lic.licenseKey}
                        </span>
                        <button
                          type="button"
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            fontSize: '11px',
                            color: copiedKeyId === lic.id ? '#10b981' : 'var(--text-muted)',
                            display: 'inline-flex',
                            alignItems: 'center'
                          }}
                          title="Copy Activation Code"
                          onClick={() => handleCopyKey(lic.licenseKey, lic.id)}
                        >
                          {copiedKeyId === lic.id ? <Check size={13} /> : <Copy size={13} />}
                        </button>
                      </div>
                    </td>
                    <td><span className="badge badge-plan">{lic.plan}</span></td>
                    <td><span className={`badge badge-${lic.status.toLowerCase()}`}>{lic.status}</span></td>
                    <td className="mono">{lic.maxDevices} max</td>
                    <td className="mono" style={{ whiteSpace: 'nowrap' }}>{new Date(lic.expiresAt).toLocaleDateString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Recent Audit Logs */}
        <div className="table-container">
          <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 700, fontSize: '13px' }}>
            Authority Audit Log
          </div>
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>Actor</th>
                <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>Time</th>
              </tr>
            </thead>
            <tbody>
              {auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={3} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>
                    No audit records recorded yet.
                  </td>
                </tr>
              ) : (
                auditLogs.slice(0, 5).map((log) => (
                  <tr key={log.id}>
                    <td style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '11px', wordBreak: 'break-word' }}>{log.eventType}</td>
                    <td className="mono" style={{ fontSize: '11px', wordBreak: 'break-all' }}>{log.actor}</td>
                    <td className="mono" style={{ fontSize: '10.5px', color: 'var(--text-muted)', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

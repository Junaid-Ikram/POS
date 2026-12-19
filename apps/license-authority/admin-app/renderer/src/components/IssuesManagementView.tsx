import React, { useEffect, useState } from 'react';
import {
  Search,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Database,
  FileText,
  Image,
  Clock,
  Send,
  GitCompare,
  Layers,
  Download,
  Trash2
} from 'lucide-react';
import { AuthorityApiClient } from '../api/authority-api.ts';

interface IssuesManagementViewProps {
  licenses: any[];
  businesses: any[];
  adminRole: 'SUPER_ADMIN' | 'OPERATOR' | 'AUDITOR';
  onJumpToRemoteDb?: (target: { licenseId: string; deviceId: string; reason: string }) => void;
  onDataChanged?: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

const ISSUE_STATUSES = [
  'NEW',
  'UNDER_INVESTIGATION',
  'AWAITING_CUSTOMER_RESPONSE',
  'AWAITING_DIAGNOSTIC_DATA',
  'IDENTIFIED',
  'RESOLUTION_AVAILABLE',
  'RESOLVED',
  'CLOSED'
] as const;

const ISSUE_CATEGORIES = [
  'ALL',
  'BILLING',
  'INVENTORY',
  'SYNCHRONIZATION',
  'LICENSING',
  'DATABASE_INTEGRITY',
  'RUNTIME_EXCEPTION',
  'BACKUP_RECOVERY',
  'OTHER'
] as const;

export const IssuesManagementView: React.FC<IssuesManagementViewProps> = ({
  licenses,
  businesses,
  adminRole,
  onJumpToRemoteDb,
  onDataChanged,
  onNotify
}) => {
  const [issues, setIssues] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedIssueIds, setSelectedIssueIds] = useState<string[]>([]);
  const [pendingIssueDelete, setPendingIssueDelete] = useState<{
    mode: 'SINGLE' | 'BULK';
    ids: string[];
    label: string;
  } | null>(null);
  const [deletingIssues, setDeletingIssues] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterLicenseId, setFilterLicenseId] = useState('ALL');
  const [filterBusinessId, setFilterBusinessId] = useState('ALL');
  const [filterCategory, setFilterCategory] = useState('ALL');
  const [filterSeverity, setFilterSeverity] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');

  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [selectedDetails, setSelectedDetails] = useState<any | null>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'snapshot' | 'compare' | 'artifacts' | 'timeline'>('overview');

  const [editStatus, setEditStatus] = useState<string>('UNDER_INVESTIGATION');
  const [editAssignedTo, setEditAssignedTo] = useState<string>('');
  const [internalNote, setInternalNote] = useState<string>('');
  const [resolutionNotes, setResolutionNotes] = useState<string>('');
  const [requestExtraDiag, setRequestExtraDiag] = useState<boolean>(false);
  const [savingUpdate, setSavingUpdate] = useState(false);

  const fetchIssues = async () => {
    setLoading(true);
    try {
      const list = await AuthorityApiClient.getIssues({
        licenseId: filterLicenseId !== 'ALL' ? filterLicenseId : undefined,
        businessId: filterBusinessId !== 'ALL' ? filterBusinessId : undefined,
        category: filterCategory !== 'ALL' ? filterCategory : undefined,
        severity: filterSeverity !== 'ALL' ? filterSeverity : undefined,
        status: filterStatus !== 'ALL' ? filterStatus : undefined,
        search: searchQuery.trim() || undefined
      });
      const safeList = list || [];
      setIssues(safeList);
      setSelectedIssueIds((prev) => {
        if (prev.length === 0) return prev;
        const valid = new Set(safeList.map((row: any) => String(row.id)));
        return prev.filter((id) => valid.has(id));
      });
    } catch (err: any) {
      onNotify('error', `Failed to load issue reports: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchIssues();
  }, [filterLicenseId, filterBusinessId, filterCategory, filterSeverity, filterStatus]);

  const loadIssueDetail = async (id: string) => {
    setSelectedIssueId(id);
    try {
      const full = await AuthorityApiClient.getIssueDetails(id);
      setSelectedDetails(full);
      setEditStatus(full.status || 'UNDER_INVESTIGATION');
      setEditAssignedTo(full.assignedTo || '');
      setResolutionNotes(full.resolutionNotes || '');
      setRequestExtraDiag(Boolean(full.requestedExtraDiagnostics));
      setInternalNote('');
    } catch (err: any) {
      onNotify('error', `Could not load full diagnostic payload: ${err.message}`);
    }
  };

  const handleSaveInvestigation = async () => {
    if (!selectedDetails) return;
    setSavingUpdate(true);
    try {
      const updated = await AuthorityApiClient.updateIssue(selectedDetails.id, {
        status: editStatus,
        assignedTo: editAssignedTo.trim(),
        internalNote: internalNote.trim() || undefined,
        resolutionNotes: resolutionNotes.trim() || undefined,
        requestExtraDiagnostics: requestExtraDiag
      });
      setSelectedDetails(updated);
      setInternalNote('');
      onNotify('success', `Issue ${updated.reportCode} updated (${updated.status}).`);
      await fetchIssues();
    } catch (err: any) {
      onNotify('error', `Update failed: ${err.message}`);
    } finally {
      setSavingUpdate(false);
    }
  };

  const renderSeverityBadge = (sev: string) => {
    const colors: Record<string, { bg: string; fg: string }> = {
      CRITICAL: { bg: 'rgba(239, 68, 68, 0.18)', fg: '#ef4444' },
      HIGH: { bg: 'rgba(245, 158, 11, 0.18)', fg: '#f59e0b' },
      MEDIUM: { bg: 'rgba(59, 130, 246, 0.18)', fg: '#60a5fa' },
      LOW: { bg: 'rgba(16, 185, 129, 0.18)', fg: '#10b981' }
    };
    const c = colors[sev] || colors.MEDIUM;
    return (
      <span
        style={{
          padding: '2px 8px',
          borderRadius: '999px',
          fontSize: '10px',
          fontWeight: 700,
          backgroundColor: c.bg,
          color: c.fg
        }}
      >
        {sev}
      </span>
    );
  };

  const isReadOnly = adminRole === 'AUDITOR';
  const isSuperAdmin = adminRole === 'SUPER_ADMIN';

  const handleToggleSelectIssue = (id: string) => {
    setSelectedIssueIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleToggleAllIssues = () => {
    if (issues.length === 0) return;
    if (selectedIssueIds.length === issues.length) {
      setSelectedIssueIds([]);
    } else {
      setSelectedIssueIds(issues.map((iss) => String(iss.id)));
    }
  };

  const handleConfirmDeleteIssues = async () => {
    if (!pendingIssueDelete || !isSuperAdmin) return;
    setDeletingIssues(true);
    try {
      if (pendingIssueDelete.mode === 'SINGLE' && pendingIssueDelete.ids.length === 1) {
        await AuthorityApiClient.deleteIssue(pendingIssueDelete.ids[0]);
        onNotify('success', `Customer issue report ${pendingIssueDelete.label} deleted permanently.`);
      } else {
        const res = await AuthorityApiClient.bulkDeleteIssues(pendingIssueDelete.ids);
        onNotify('success', `Deleted ${res.deletedCount} customer issue report(s).`);
      }
      if (selectedIssueId && pendingIssueDelete.ids.includes(selectedIssueId)) {
        setSelectedIssueId(null);
        setSelectedDetails(null);
      }
      setSelectedIssueIds((prev) => prev.filter((id) => !pendingIssueDelete.ids.includes(id)));
      setPendingIssueDelete(null);
      await fetchIssues();
      onDataChanged?.();
    } catch (err: any) {
      onNotify('error', `Failed to delete issue report: ${err.message}`);
    } finally {
      setDeletingIssues(false);
    }
  };

  return (
    <div>
      {/* Filter & Search Toolbar */}
      <div
        style={{
          padding: '14px 16px',
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '10px',
          marginBottom: '16px',
          display: 'grid',
          gridTemplateColumns: '1.6fr repeat(5, 1fr) auto',
          gap: '10px',
          alignItems: 'center'
        }}
      >
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <Search size={14} style={{ position: 'absolute', left: '10px', color: 'var(--text-muted)' }} />
          <input
            type="text"
            className="form-input"
            style={{ paddingLeft: '30px', fontSize: '12px' }}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && fetchIssues()}
            placeholder="Search Report ID, Bill/Invoice ID, Tx ID, Terminal..."
          />
        </div>

        <select className="form-input" style={{ fontSize: '12px' }} value={filterBusinessId} onChange={(e) => setFilterBusinessId(e.target.value)}>
          <option value="ALL">All Businesses</option>
          {businesses.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </select>

        <select className="form-input" style={{ fontSize: '12px' }} value={filterLicenseId} onChange={(e) => setFilterLicenseId(e.target.value)}>
          <option value="ALL">All Licenses</option>
          {licenses.map((l) => (
            <option key={l.id} value={l.id}>{l.licenseKey} ({l.id})</option>
          ))}
        </select>

        <select className="form-input" style={{ fontSize: '12px' }} value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}>
          {ISSUE_CATEGORIES.map((c) => (
            <option key={c} value={c}>{c === 'ALL' ? 'All Categories' : c}</option>
          ))}
        </select>

        <select className="form-input" style={{ fontSize: '12px' }} value={filterSeverity} onChange={(e) => setFilterSeverity(e.target.value)}>
          <option value="ALL">All Severities</option>
          <option value="CRITICAL">CRITICAL</option>
          <option value="HIGH">HIGH</option>
          <option value="MEDIUM">MEDIUM</option>
          <option value="LOW">LOW</option>
        </select>

        <select className="form-input" style={{ fontSize: '12px' }} value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
          <option value="ALL">All Statuses</option>
          {ISSUE_STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>

        <button
          type="button"
          className="btn btn-secondary"
          onClick={fetchIssues}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px' }}
        >
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      {/* Master-Detail Workspace */}
      <div style={{ display: 'grid', gridTemplateColumns: selectedDetails ? '1.05fr 1.35fr' : '1fr', gap: '16px' }}>
        <div className="table-container">
          <div
            style={{
              padding: '12px 16px',
              borderBottom: '1px solid var(--border-subtle)',
              fontWeight: 700,
              fontSize: '13px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px'
            }}
          >
            <div>
              <div>Submitted Customer &amp; Runtime Diagnostic Reports ({issues.length})</div>
              {isSuperAdmin && (
                <div style={{ fontSize: '11px', fontWeight: 400, color: 'var(--text-muted)', marginTop: '2px' }}>
                  Reports persist until explicitly deleted by a <code className="mono">SUPER_ADMIN</code>.
                </div>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {loading && <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Refreshing...</span>}
              {isSuperAdmin && selectedIssueIds.length > 0 && (
                <button
                  type="button"
                  className="btn btn-danger"
                  style={{ padding: '5px 12px', fontSize: '11.5px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  onClick={() =>
                    setPendingIssueDelete({
                      mode: 'BULK',
                      ids: [...selectedIssueIds],
                      label: `${selectedIssueIds.length} selected customer issue report(s)`
                    })
                  }
                >
                  <Trash2 size={13} />
                  <span>Delete Selected ({selectedIssueIds.length})</span>
                </button>
              )}
            </div>
          </div>

          {pendingIssueDelete && isSuperAdmin && (
            <div
              style={{
                padding: '12px 16px',
                backgroundColor: 'rgba(239, 68, 68, 0.12)',
                borderBottom: '1px solid rgba(239, 68, 68, 0.35)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px'
              }}
            >
              <div style={{ fontSize: '12px', color: '#ef4444', display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600 }}>
                <AlertTriangle size={15} />
                <span>
                  Confirm permanent deletion of <strong>{pendingIssueDelete.label}</strong>? Recorded in Authority Audit Log.
                </span>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={deletingIssues}
                  style={{ padding: '4px 10px', fontSize: '11px' }}
                  onClick={() => setPendingIssueDelete(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={deletingIssues}
                  style={{ padding: '4px 12px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                  onClick={handleConfirmDeleteIssues}
                >
                  <Trash2 size={12} />
                  <span>{deletingIssues ? 'Deleting...' : 'Confirm Delete'}</span>
                </button>
              </div>
            </div>
          )}

          <table>
            <thead>
              <tr>
                {isSuperAdmin && (
                  <th style={{ width: '34px' }}>
                    <input
                      type="checkbox"
                      checked={issues.length > 0 && selectedIssueIds.length === issues.length}
                      onChange={handleToggleAllIssues}
                      title="Select all issue reports"
                    />
                  </th>
                )}
                <th>Report</th>
                <th>Business / Terminal</th>
                <th>Category</th>
                <th>Severity</th>
                <th>Status</th>
                <th>Payloads</th>
                <th>Created</th>
                {isSuperAdmin && <th style={{ textAlign: 'right' }}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {issues.length === 0 ? (
                <tr>
                  <td colSpan={isSuperAdmin ? 9 : 7} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                    No customer issue reports or runtime diagnostic faults match the active filters.
                  </td>
                </tr>
              ) : (
                issues.map((iss) => {
                  const iid = String(iss.id);
                  const isChecked = selectedIssueIds.includes(iid);
                  return (
                    <tr
                      key={iid}
                      onClick={() => loadIssueDetail(iid)}
                      style={{
                        cursor: 'pointer',
                        backgroundColor:
                          selectedIssueId === iid
                            ? 'rgba(59, 130, 246, 0.08)'
                            : isChecked
                              ? 'rgba(239, 68, 68, 0.05)'
                              : undefined
                      }}
                    >
                      {isSuperAdmin && (
                        <td onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleSelectIssue(iid)}
                          />
                        </td>
                      )}
                      <td>
                        <div className="mono" style={{ fontWeight: 700, fontSize: '11px', color: 'var(--accent-primary)' }}>
                          {iss.reportCode}
                        </div>
                        <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)' }}>{iss.title}</div>
                        {iss.relatedInvoiceId && (
                          <div className="mono" style={{ fontSize: '10px', color: '#f59e0b' }}>
                            Bill: {iss.relatedInvoiceId}
                          </div>
                        )}
                        {iss.duplicateOfId && (
                          <div style={{ fontSize: '10px', color: '#f59e0b' }}>Duplicate candidate</div>
                        )}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, fontSize: '12px' }}>{iss.businessName || iss.businessId || 'Unbound POS'}</div>
                        <div className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                          {iss.terminalId} • v{iss.appVersion}
                        </div>
                      </td>
                      <td>
                        <span className="badge badge-plan" style={{ fontSize: '10px' }}>{iss.category}</span>
                        {iss.source === 'AUTO_RUNTIME' && (
                          <div style={{ fontSize: '9px', color: '#ef4444', marginTop: '3px', fontWeight: 700 }}>AUTO-CAPTURED</div>
                        )}
                      </td>
                      <td>{renderSeverityBadge(iss.severity)}</td>
                      <td>
                        <span
                          className={`badge ${iss.status === 'RESOLVED' || iss.status === 'CLOSED' ? 'badge-active' : 'badge-suspended'}`}
                          style={{ fontSize: '10px' }}
                        >
                          {iss.status}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '6px', color: 'var(--text-secondary)' }}>
                          {iss.hasDbSnapshot && <span title="Scoped DB Snapshot Attached"><Database size={13} color="#10b981" /></span>}
                          {iss.hasLogs && <span title="Diagnostic Logs Attached"><FileText size={13} color="#60a5fa" /></span>}
                          {iss.hasScreenshot && <span title="Screenshot Attached"><Image size={13} color="#f59e0b" /></span>}
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                        {new Date(iss.createdAt).toLocaleString()}
                      </td>
                      {isSuperAdmin && (
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="btn btn-danger"
                            style={{ padding: '4px 9px', fontSize: '10.5px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                            onClick={() =>
                              setPendingIssueDelete({
                                mode: 'SINGLE',
                                ids: [iid],
                                label: `${iss.reportCode} (${iss.title.slice(0, 32)})`
                              })
                            }
                          >
                            <Trash2 size={11} />
                            <span>Delete</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Investigation & Diagnostic Inspector */}
        {selectedDetails && (
          <div
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '10px',
              padding: '18px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <span className="mono" style={{ fontWeight: 800, color: 'var(--accent-primary)', fontSize: '13px' }}>
                    {selectedDetails.reportCode}
                  </span>
                  {renderSeverityBadge(selectedDetails.severity)}
                  <span className="badge badge-plan" style={{ fontSize: '10px' }}>
                    {selectedDetails.category}
                  </span>
                  {selectedDetails.autoCategory && selectedDetails.autoCategory !== selectedDetails.category && (
                    <span className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                      (Auto: {selectedDetails.autoCategory})
                    </span>
                  )}
                </div>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700 }}>{selectedDetails.title}</h3>
                <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                  License: {selectedDetails.licenseId || 'N/A'} • Terminal: {selectedDetails.terminalId || 'N/A'} • Vault: {selectedDetails.dbIdentityId || 'N/A'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexShrink: 0 }}>
                {adminRole === 'SUPER_ADMIN' && selectedDetails.licenseId && selectedDetails.terminalId && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '5px 10px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                    onClick={async () => {
                      try {
                        const created = await AuthorityApiClient.createRemoteDiagnosticGrant({
                          licenseId: selectedDetails.licenseId,
                          deviceId: selectedDetails.terminalId,
                          grantMode: 'FULL_SQLITE_PULL',
                          reason: `Issue ${selectedDetails.reportCode}: ${selectedDetails.title}`
                        });
                        onNotify(
                          'success',
                          `Requested full decrypted .sqlite DB (${created.grantId}) from terminal ${selectedDetails.terminalId}. Opening Remote DB Explorer...`
                        );
                        onJumpToRemoteDb?.({
                          licenseId: selectedDetails.licenseId,
                          deviceId: selectedDetails.terminalId,
                          reason: `Issue ${selectedDetails.reportCode}`
                        });
                      } catch (err: any) {
                        onNotify('error', `Could not request full DB pull: ${err.message}`);
                      }
                    }}
                  >
                    <Download size={12} /> Pull Full .sqlite DB
                  </button>
                )}
                {isSuperAdmin && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    style={{ padding: '4px 10px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                    onClick={() =>
                      setPendingIssueDelete({
                        mode: 'SINGLE',
                        ids: [String(selectedDetails.id)],
                        label: `${selectedDetails.reportCode} (${selectedDetails.title.slice(0, 32)})`
                      })
                    }
                  >
                    <Trash2 size={12} /> Delete Report
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '4px 10px', fontSize: '11px' }}
                  onClick={() => {
                  setSelectedIssueId(null);
                  setSelectedDetails(null);
                }}
              >
                Close
              </button>
              </div>
            </div>

            {/* Sub-Tabs */}
            <div style={{ display: 'flex', gap: '6px', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '10px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`btn ${detailTab === 'overview' ? 'btn-primary' : 'btn-secondary'}`}
                style={{ padding: '5px 10px', fontSize: '11px' }}
                onClick={() => setDetailTab('overview')}
              >
                Investigation & Resolution
              </button>
              <button
                type="button"
                className={`btn ${detailTab === 'snapshot' ? 'btn-primary' : 'btn-secondary'}`}
                style={{ padding: '5px 10px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                onClick={() => setDetailTab('snapshot')}
              >
                <Database size={12} /> DB State & Tx Trace
              </button>
              <button
                type="button"
                className={`btn ${detailTab === 'compare' ? 'btn-primary' : 'btn-secondary'}`}
                style={{ padding: '5px 10px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                onClick={() => setDetailTab('compare')}
              >
                <GitCompare size={12} /> Terminal Compare ({selectedDetails.peerTerminalSnapshots?.length || 0})
              </button>
              <button
                type="button"
                className={`btn ${detailTab === 'artifacts' ? 'btn-primary' : 'btn-secondary'}`}
                style={{ padding: '5px 10px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                onClick={() => setDetailTab('artifacts')}
              >
                <Layers size={12} /> Logs & Screenshot
              </button>
              <button
                type="button"
                className={`btn ${detailTab === 'timeline' ? 'btn-primary' : 'btn-secondary'}`}
                style={{ padding: '5px 10px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                onClick={() => setDetailTab('timeline')}
              >
                <Clock size={12} /> History ({selectedDetails.timeline?.length || 0})
              </button>
            </div>

            {detailTab === 'overview' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div
                  style={{
                    padding: '12px',
                    borderRadius: '8px',
                    backgroundColor: 'var(--bg-app)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: '12px',
                    lineHeight: 1.5
                  }}
                >
                  <div style={{ fontWeight: 700, marginBottom: '4px', color: 'var(--text-secondary)' }}>Customer / Runtime Description</div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{selectedDetails.description}</div>
                  {selectedDetails.errorMessage && (
                    <div className="mono" style={{ marginTop: '8px', color: '#ef4444', fontSize: '11px' }}>
                      Error: {selectedDetails.errorMessage}
                    </div>
                  )}
                  <div className="mono" style={{ marginTop: '8px', fontSize: '11px', color: 'var(--text-muted)' }}>
                    OS: {selectedDetails.osInfo || 'Unknown'} • Module: {selectedDetails.affectedModule} • Bill Ref: {selectedDetails.relatedInvoiceId || 'None'} • Tx Ref: {selectedDetails.relatedTransactionId || 'None'}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div className="form-group">
                    <label className="form-label">Workflow Status</label>
                    <select
                      className="form-input"
                      value={editStatus}
                      disabled={isReadOnly}
                      onChange={(e) => setEditStatus(e.target.value)}
                    >
                      {ISSUE_STATUSES.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Assigned Support Engineer</label>
                    <input
                      type="text"
                      className="form-input"
                      disabled={isReadOnly}
                      value={editAssignedTo}
                      onChange={(e) => setEditAssignedTo(e.target.value)}
                      placeholder="e.g. Tier-2 POS Diagnostics"
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Add Internal Investigation Note (Authority Only)</label>
                  <textarea
                    className="form-input"
                    rows={2}
                    disabled={isReadOnly}
                    value={internalNote}
                    onChange={(e) => setInternalNote(e.target.value)}
                    placeholder="Record root cause analysis or SQL trace observations..."
                  />
                  {selectedDetails.internalNotes && (
                    <pre
                      className="mono"
                      style={{
                        marginTop: '6px',
                        padding: '8px',
                        borderRadius: '6px',
                        backgroundColor: 'var(--bg-app)',
                        fontSize: '10px',
                        whiteSpace: 'pre-wrap',
                        maxHeight: '90px',
                        overflowY: 'auto',
                        color: 'var(--text-secondary)'
                      }}
                    >
                      {selectedDetails.internalNotes}
                    </pre>
                  )}
                </div>

                <div className="form-group">
                  <label className="form-label">Customer Resolution / Troubleshooting Instructions (Delivered to POS)</label>
                  <textarea
                    className="form-input"
                    rows={3}
                    disabled={isReadOnly}
                    value={resolutionNotes}
                    onChange={(e) => setResolutionNotes(e.target.value)}
                    placeholder="Provide clear resolution guidance that will appear inside the customer's Support panel..."
                  />
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', cursor: isReadOnly ? 'not-allowed' : 'pointer' }}>
                  <input
                    type="checkbox"
                    disabled={isReadOnly}
                    checked={requestExtraDiag}
                    onChange={(e) => setRequestExtraDiag(e.target.checked)}
                  />
                  <span>Flag POS terminal to upload an updated Database State Snapshot on next heartbeat</span>
                </label>

                {!isReadOnly && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={savingUpdate}
                    onClick={handleSaveInvestigation}
                    style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  >
                    <Send size={13} />
                    <span>{savingUpdate ? 'Saving...' : 'Save Investigation & Notify Customer POS'}</span>
                  </button>
                )}
              </div>
            )}

            {detailTab === 'snapshot' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '500px', overflowY: 'auto' }}>
                {!selectedDetails.dbSnapshot ? (
                  <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px' }}>
                    Customer did not include a database state snapshot with this report. Enable "Request Additional DB Diagnostic Snapshot" on the Overview tab to request one.
                  </div>
                ) : (
                  <>
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: '8px',
                        backgroundColor: 'var(--bg-app)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: '11px'
                      }}
                    >
                      <div style={{ fontWeight: 700, marginBottom: '4px' }}>Database Integrity & Vault Verification</div>
                      <div className="mono">
                        Integrity Valid: {String(selectedDetails.dbSnapshot.databaseIntegrity?.valid ?? true)} • Audit Chain Intact:{' '}
                        {String(selectedDetails.dbSnapshot.databaseIntegrity?.auditChainValid ?? true)} • Financial Seal Intact:{' '}
                        {String(selectedDetails.dbSnapshot.databaseIntegrity?.financialSealValid ?? true)}
                      </div>
                    </div>

                    {selectedDetails.dbSnapshot.investigatedReference && (
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: '8px',
                          backgroundColor: 'rgba(59, 130, 246, 0.08)',
                          border: '1px solid rgba(59, 130, 246, 0.25)',
                          fontSize: '11px'
                        }}
                      >
                        <div style={{ fontWeight: 700, marginBottom: '6px', color: '#60a5fa' }}>
                          Targeted Bill / Transaction Audit ({selectedDetails.dbSnapshot.investigatedReference.queriedInvoiceId || selectedDetails.dbSnapshot.investigatedReference.queriedTransactionId})
                        </div>
                        <div className="mono" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                          <div>
                            Committed in Sales Table:{' '}
                            <strong>{selectedDetails.dbSnapshot.investigatedReference.saleCommittedInDatabase ? 'YES' : 'NO (MISSING/ROLLED BACK)'}</strong>
                          </div>
                          <div>
                            Stock Movements Deducted:{' '}
                            <strong>{selectedDetails.dbSnapshot.investigatedReference.inventoryMovementsRecorded ? 'YES' : 'NO'}</strong>
                          </div>
                          <div>
                            Sync Outbox Envelopes:{' '}
                            <strong>{selectedDetails.dbSnapshot.investigatedReference.syncOutboxRecords?.length || 0}</strong>
                          </div>
                          <div>
                            Execution Trace Records:{' '}
                            <strong>{selectedDetails.dbSnapshot.investigatedReference.matchingExecutionTraces?.length || 0}</strong>
                          </div>
                        </div>
                      </div>
                    )}

                    {selectedDetails.dbSnapshot.tableCounts && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
                        {Object.entries(selectedDetails.dbSnapshot.tableCounts).map(([k, v]) => (
                          <div
                            key={k}
                            style={{
                              padding: '8px 10px',
                              borderRadius: '6px',
                              backgroundColor: 'var(--bg-app)',
                              border: '1px solid var(--border-subtle)',
                              fontSize: '11px'
                            }}
                          >
                            <div style={{ color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase' }}>{k}</div>
                            <div className="mono" style={{ fontWeight: 700, fontSize: '14px' }}>{String(v)}</div>
                          </div>
                        ))}
                      </div>
                    )}

                    {Array.isArray(selectedDetails.dbSnapshot.recentSalesSummary) && selectedDetails.dbSnapshot.recentSalesSummary.length > 0 && (
                      <div className="table-container">
                        <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--border-subtle)', fontSize: '11px', fontWeight: 700 }}>
                          Recent Sales on Terminal ({selectedDetails.dbSnapshot.recentSalesSummary.length})
                        </div>
                        <table>
                          <thead>
                            <tr>
                              <th>Invoice #</th>
                              <th>Status</th>
                              <th>Total (PKR)</th>
                              <th>Items</th>
                              <th>Mode</th>
                              <th>Time</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selectedDetails.dbSnapshot.recentSalesSummary.map((s: any) => (
                              <tr key={s.id}>
                                <td className="mono" style={{ fontSize: '11px', fontWeight: 700 }}>{s.invoice_number}</td>
                                <td><span className="badge badge-active" style={{ fontSize: '9px' }}>{s.status}</span></td>
                                <td className="mono" style={{ fontSize: '11px' }}>{((Number(s.total_cents || 0)) / 100).toFixed(2)}</td>
                                <td className="mono" style={{ fontSize: '11px' }}>{s.items_count}</td>
                                <td className="mono" style={{ fontSize: '10px' }}>{s.created_offline ? 'OFFLINE' : 'ONLINE'}</td>
                                <td className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{new Date(s.created_at).toLocaleString()}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <details>
                      <summary style={{ cursor: 'pointer', fontSize: '11px', fontWeight: 700, color: 'var(--text-secondary)', padding: '6px 0' }}>
                        Show Raw Technical Trace JSON
                      </summary>
                      <pre
                        className="mono"
                        style={{
                          padding: '10px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-app)',
                          border: '1px solid var(--border-subtle)',
                          fontSize: '10px',
                          overflowX: 'auto',
                          whiteSpace: 'pre-wrap'
                        }}
                      >
                        {JSON.stringify(selectedDetails.dbSnapshot, null, 2)}
                      </pre>
                    </details>
                  </>
                )}
              </div>
            )}

            {detailTab === 'compare' && (
              <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
                {(!selectedDetails.peerTerminalSnapshots || selectedDetails.peerTerminalSnapshots.length === 0) ? (
                  <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px' }}>
                    No sibling terminal snapshots have been submitted under license <code className="mono">{selectedDetails.licenseId}</code> yet.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {selectedDetails.peerTerminalSnapshots.map((peer: any) => (
                      <div
                        key={peer.issueId}
                        style={{
                          padding: '12px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-app)',
                          border: '1px solid var(--border-subtle)',
                          fontSize: '11px'
                        }}
                      >
                        <div style={{ fontWeight: 700, marginBottom: '4px' }}>
                          Sibling Terminal <span className="mono">{peer.terminalId}</span> (Report {peer.reportCode} • v{peer.appVersion})
                        </div>
                        <div className="mono" style={{ color: 'var(--text-muted)', marginBottom: '6px' }}>
                          Vault ID: {peer.dbIdentityId} • Captured: {new Date(peer.createdAt).toLocaleString()}
                        </div>
                        <div className="mono">
                          Integrity Healthy: {String(peer.dbSnapshot?.databaseIntegrity?.healthy)} • Open Conflicts:{' '}
                          {peer.dbSnapshot?.openInventoryConflicts?.length || 0} • Outbox Buckets:{' '}
                          {JSON.stringify(peer.dbSnapshot?.syncOutboxBreakdown || [])}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {detailTab === 'artifacts' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxHeight: '500px', overflowY: 'auto' }}>
                {selectedDetails.screenshotDataUrl && (
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 700, marginBottom: '6px' }}>Attached POS Screenshot</div>
                    <img
                      src={selectedDetails.screenshotDataUrl}
                      alt="POS Diagnostic Screenshot"
                      style={{ width: '100%', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}
                    />
                  </div>
                )}
                {selectedDetails.errorStack && (
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 700, marginBottom: '6px', color: '#ef4444' }}>Redacted Runtime Stack Trace</div>
                    <pre className="mono" style={{ padding: '10px', borderRadius: '8px', backgroundColor: 'var(--bg-app)', fontSize: '10px', whiteSpace: 'pre-wrap' }}>
                      {selectedDetails.errorStack}
                    </pre>
                  </div>
                )}
                <div>
                  <div style={{ fontSize: '11px', fontWeight: 700, marginBottom: '6px' }}>Recent UI Steps / Breadcrumbs</div>
                  <pre className="mono" style={{ padding: '10px', borderRadius: '8px', backgroundColor: 'var(--bg-app)', fontSize: '10px', whiteSpace: 'pre-wrap' }}>
                    {JSON.stringify(selectedDetails.stepsBreadcrumbs || [], null, 2)}
                  </pre>
                </div>
                <div>
                  <div style={{ fontSize: '11px', fontWeight: 700, marginBottom: '6px' }}>Redacted Diagnostic Logs</div>
                  <pre className="mono" style={{ padding: '10px', borderRadius: '8px', backgroundColor: 'var(--bg-app)', fontSize: '10px', whiteSpace: 'pre-wrap' }}>
                    {selectedDetails.diagnosticLogs || 'No log lines attached.'}
                  </pre>
                </div>
              </div>
            )}

            {detailTab === 'timeline' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '500px', overflowY: 'auto' }}>
                {(selectedDetails.timeline || []).map((ev: any) => (
                  <div
                    key={ev.id}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      backgroundColor: ev.isInternal ? 'rgba(245, 158, 11, 0.08)' : 'var(--bg-app)',
                      border: `1px solid ${ev.isInternal ? 'rgba(245, 158, 11, 0.25)' : 'var(--border-subtle)'}`,
                      fontSize: '11px'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                      <span style={{ fontWeight: 700 }}>
                        {ev.eventType} {ev.isInternal ? '(INTERNAL)' : ''} — <span className="mono">{ev.actor}</span>
                      </span>
                      <span className="mono" style={{ color: 'var(--text-muted)', fontSize: '10px' }}>
                        {new Date(ev.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div style={{ color: 'var(--text-secondary)' }}>{ev.summary}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

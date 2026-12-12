import React, { useState, useEffect } from 'react';
import {
  LifeBuoy,
  Send,
  Camera,
  Database,
  FileText,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Eye,
  ShieldCheck,
  Clock,
  Upload,
  X
} from 'lucide-react';
import { POSBridge } from '../api/pos-bridge.ts';

interface SupportAndDiagnosticsPanelProps {
  licensePayload?: any;
  storeName?: string;
  registerId?: string;
  onBack?: () => void;
}

const ISSUE_CATEGORIES = [
  { value: 'MISSING_BILL', label: 'Missing Bill / Transaction Not in Sales History' },
  { value: 'INVENTORY_DISCREPANCY', label: 'Inventory Not Updated / Stock Discrepancy' },
  { value: 'PAYMENT_MISMATCH', label: 'Customer Payment / Khata Balance Recorded Incorrectly' },
  { value: 'SYNC_CONFLICT', label: 'Multi-Terminal Synchronization Issue' },
  { value: 'DATABASE_BACKUP', label: 'Database Integrity / Backup & Restore Issue' },
  { value: 'LICENSING_LEASE', label: 'License Activation / Offline Lease Issue' },
  { value: 'HARDWARE_PRINTER', label: 'Thermal Printer / Barcode Scanner / Cash Drawer' },
  { value: 'RUNTIME_ERROR', label: 'Unexpected Application Error / Crash' },
  { value: 'OTHER', label: 'Other Feature / Operational Issue' }
];

export const SupportAndDiagnosticsPanel: React.FC<SupportAndDiagnosticsPanelProps> = ({
  licensePayload,
  storeName,
  registerId,
  onBack
}) => {
  const [activeSubView, setActiveSubView] = useState<'REPORT' | 'HISTORY'>('REPORT');
  const [category, setCategory] = useState('MISSING_BILL');
  const [severity, setSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('MEDIUM');
  const [affectedModule, setAffectedModule] = useState('POS Billing & Sales History');
  const [relatedInvoiceId, setRelatedInvoiceId] = useState('');
  const [relatedTransactionId, setRelatedTransactionId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');

  // Consent & Privacy Controls (Section 6.5)
  const [includeDetailedLogs, setIncludeDetailedLogs] = useState(true);
  const [includeDbStateSnapshot, setIncludeDbStateSnapshot] = useState(true);
  const [captureLiveWindowScreenshot, setCaptureLiveWindowScreenshot] = useState(false);
  const [uploadedScreenshotUrl, setUploadedScreenshotUrl] = useState<string | null>(null);
  const [consentAccepted, setConsentAccepted] = useState(true);

  const [snapshotPreview, setSnapshotPreview] = useState<any | null>(null);
  const [showSnapshotModal, setShowSnapshotModal] = useState(false);
  const [issues, setIssues] = useState<any[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSyncingIssues, setIsSyncingIssues] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadSubmittedIssues = async () => {
    try {
      const list = await (POSBridge as any).diagnostics?.listIssues?.();
      if (Array.isArray(list)) setIssues(list);
    } catch {
      // Handled gracefully
    }
  };

  useEffect(() => {
    loadSubmittedIssues();
  }, []);

  const handlePreviewSnapshot = async () => {
    try {
      const snap = await (POSBridge as any).diagnostics?.previewDbSnapshot?.({
        relatedInvoiceId,
        relatedTransactionId
      });
      setSnapshotPreview(snap || { notice: 'Scoped snapshot preview available on Desktop runtime.' });
      setShowSnapshotModal(true);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to build snapshot preview.' });
    }
  };

  const handleUploadImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      setNotice({ type: 'error', text: 'Attached screenshot image must be 3 MB or smaller.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setUploadedScreenshotUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);

    if (!title.trim() || !description.trim()) {
      setNotice({ type: 'error', text: 'Provide an issue summary title and description.' });
      return;
    }
    if ((includeDetailedLogs || includeDbStateSnapshot || captureLiveWindowScreenshot || uploadedScreenshotUrl) && !consentAccepted) {
      setNotice({
        type: 'error',
        text: 'Please confirm diagnostic data disclosure consent or uncheck optional logs, DB snapshot, and screenshot attachments.'
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await (POSBridge as any).diagnostics?.submitIssue?.({
        source: 'MANUAL',
        category,
        severity,
        affectedModule,
        relatedInvoiceId: relatedInvoiceId.trim() || undefined,
        relatedTransactionId: relatedTransactionId.trim() || undefined,
        title: title.trim(),
        description: description.trim(),
        screenshotDataUrl: uploadedScreenshotUrl || undefined,
        captureLiveWindowScreenshot: !uploadedScreenshotUrl && captureLiveWindowScreenshot,
        consent: {
          includeBasicErrorInfo: true,
          includeDetailedLogs,
          includeDbStateSnapshot,
          includeScreenshot: Boolean(uploadedScreenshotUrl || captureLiveWindowScreenshot),
          consentAccepted
        }
      });

      if (res?.success) {
        setTitle('');
        setDescription('');
        setRelatedInvoiceId('');
        setRelatedTransactionId('');
        setUploadedScreenshotUrl(null);
        setNotice({
          type: 'success',
          text: res.transmittedOnline
            ? `Issue Report ${res.issue?.reportCode || ''} submitted directly to the Licensing Authority.`
            : `Issue Report ${res.issue?.reportCode || ''} saved locally and queued for automatic transmission when online.`
        });
        await loadSubmittedIssues();
        setActiveSubView('HISTORY');
      } else {
        setNotice({ type: 'error', text: res?.error || 'Could not submit issue report.' });
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Error submitting diagnostic report.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSyncIssueUpdates = async () => {
    setIsSyncingIssues(true);
    try {
      await (POSBridge as any).diagnostics?.flushNow?.();
      await loadSubmittedIssues();
      setNotice({ type: 'success', text: 'Synchronized diagnostic reports and resolution updates with Licensing Authority.' });
    } catch {
      setNotice({ type: 'error', text: 'Authority server unreachable — queued reports will transmit automatically when online.' });
    } finally {
      setIsSyncingIssues(false);
    }
  };

  const handleSendExtraDiagnosticsForIssue = async (issue: any) => {
    setIsSyncingIssues(true);
    try {
      await (POSBridge as any).diagnostics?.submitIssue?.({
        source: 'MANUAL',
        category: issue.category,
        severity: issue.severity,
        affectedModule: issue.affectedModule,
        relatedInvoiceId: issue.relatedInvoiceId || undefined,
        relatedTransactionId: issue.relatedTransactionId || undefined,
        title: `[Follow-Up Diagnostics for ${issue.reportCode}] ${issue.title}`,
        description: `Follow-up scoped database state snapshot and redacted logs requested by Licensing Authority for report ${issue.reportCode}.`,
        captureLiveWindowScreenshot: true,
        consent: {
          includeBasicErrorInfo: true,
          includeDetailedLogs: true,
          includeDbStateSnapshot: true,
          includeScreenshot: true,
          consentAccepted: true
        }
      });
      await loadSubmittedIssues();
      setNotice({ type: 'success', text: `Follow-up diagnostic snapshot queued for ${issue.reportCode}.` });
    } finally {
      setIsSyncingIssues(false);
    }
  };

  return (
    <div style={{ maxWidth: '1040px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px', paddingBottom: '28px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <LifeBuoy size={22} color="var(--accent-indigo)" />
          <div>
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: 'var(--text-primary)' }}>
              Report an Issue &amp; Technical Support Diagnostics
            </h2>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              Submit structured diagnostic reports, transaction traces, and redacted database snapshots directly to the Licensing Authority
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <button
            type="button"
            className={activeSubView === 'REPORT' ? 'btn-primary' : 'btn-secondary'}
            style={{ fontSize: '12px', padding: '7px 14px' }}
            onClick={() => setActiveSubView('REPORT')}
          >
            New Issue Report
          </button>
          <button
            type="button"
            className={activeSubView === 'HISTORY' ? 'btn-primary' : 'btn-secondary'}
            style={{ fontSize: '12px', padding: '7px 14px' }}
            onClick={() => {
              setActiveSubView('HISTORY');
              loadSubmittedIssues();
            }}
          >
            Submitted Reports &amp; Authority Replies ({issues.length})
          </button>
          {onBack && (
            <button type="button" className="btn-secondary" style={{ fontSize: '12px', padding: '7px 14px' }} onClick={onBack}>
              Back to Register
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          style={{
            padding: '11px 16px',
            borderRadius: '10px',
            backgroundColor: notice.type === 'success' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
            border: `1px solid ${notice.type === 'success' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)'}`,
            color: notice.type === 'success' ? 'var(--accent-emerald)' : '#ef4444',
            fontSize: '12.5px',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '9px'
          }}
        >
          {notice.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span>{notice.text}</span>
        </div>
      )}

      {activeSubView === 'REPORT' ? (
        <form
          onSubmit={handleSubmitIssue}
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '12px',
            padding: '22px 24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px'
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Issue Category *</label>
              <select
                className="form-select"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {ISSUE_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Severity Level *</label>
              <select
                className="form-select"
                value={severity}
                onChange={(e) => setSeverity(e.target.value as any)}
              >
                <option value="LOW">Low — Minor UI or cosmetic question</option>
                <option value="MEDIUM">Medium — Feature anomaly with workaround</option>
                <option value="HIGH">High — Missing bill, stock mismatch, or sync stall</option>
                <option value="CRITICAL">Critical — Checkout blocked or database error</option>
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Affected Feature / Module</label>
              <input
                type="text"
                className="form-input"
                value={affectedModule}
                onChange={(e) => setAffectedModule(e.target.value)}
                placeholder="e.g. POS Checkout, Inventory GRN, Khata"
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Related Bill / Invoice Number (Optional)</label>
              <input
                type="text"
                className="form-input mono"
                placeholder="e.g. INV-43070582-655"
                value={relatedInvoiceId}
                onChange={(e) => setRelatedInvoiceId(e.target.value)}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Related Transaction / Sale / Product ID (Optional)</label>
              <input
                type="text"
                className="form-input mono"
                placeholder="e.g. sale_a1b2c3... or SKU"
                value={relatedTransactionId}
                onChange={(e) => setRelatedTransactionId(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Issue Summary Title *</label>
            <input
              type="text"
              required
              className="form-input"
              placeholder="e.g. Bill INV-43070582-655 printed on receipt but missing from Sales History"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Detailed Description &amp; Steps Leading to Issue *</label>
            <textarea
              rows={3}
              required
              className="form-input"
              placeholder="Describe what happened, what you expected to occur, and any error notice displayed..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          {/* Configurable Diagnostic Levels & Customer Consent (Section 6.5) */}
          <div
            style={{
              padding: '16px',
              borderRadius: '10px',
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', fontWeight: 800, color: 'var(--text-primary)' }}>
                <ShieldCheck size={15} color="var(--accent-emerald)" />
                <span>Diagnostic Scope &amp; Privacy Protection Controls</span>
              </div>
              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: '11px', padding: '5px 10px' }}
                onClick={handlePreviewSnapshot}
              >
                <Eye size={12} />
                <span>Preview Scoped DB State Snapshot</span>
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '10px', fontSize: '12px' }}>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '10px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={includeDbStateSnapshot}
                  onChange={(e) => setIncludeDbStateSnapshot(e.target.checked)}
                  style={{ marginTop: '2px' }}
                />
                <div>
                  <div style={{ fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <Database size={12} color="var(--accent-indigo)" /> Scoped Database State Snapshot
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Includes transaction commit/rollback trace, sync queue health &amp; related invoice records (never uploads full DB)
                  </div>
                </div>
              </label>

              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '10px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={includeDetailedLogs}
                  onChange={(e) => setIncludeDetailedLogs(e.target.checked)}
                  style={{ marginTop: '2px' }}
                />
                <div>
                  <div style={{ fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <FileText size={12} color="var(--accent-cyan)" /> Redacted Diagnostic Logs
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Attaches recent terminal runtime log lines with PIN hashes, keys, and tokens automatically redacted
                  </div>
                </div>
              </label>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={captureLiveWindowScreenshot}
                    onChange={(e) => setCaptureLiveWindowScreenshot(e.target.checked)}
                  />
                  <span style={{ fontWeight: 700, color: 'var(--text-primary)', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <Camera size={12} color="var(--accent-emerald)" /> Capture Current Window
                  </span>
                </label>
                <label style={{ fontSize: '11px', color: 'var(--accent-indigo)', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <Upload size={11} />
                  <span>{uploadedScreenshotUrl ? 'Image Attached (Click to change)' : 'Or Upload Screenshot Image'}</span>
                  <input type="file" accept="image/*" onChange={handleUploadImageFile} style={{ display: 'none' }} />
                </label>
              </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '9px', fontSize: '11.5px', color: 'var(--text-secondary)', cursor: 'pointer', paddingTop: '4px' }}>
              <input
                type="checkbox"
                checked={consentAccepted}
                onChange={(e) => setConsentAccepted(e.target.checked)}
              />
              <span>
                I authorize transmitting the selected diagnostic telemetry for <strong>{licensePayload?.business_name || storeName || 'this terminal'}</strong> (Register <span className="mono">{registerId || 'REG-01'}</span>) to the Billmate Licensing Authority for technical troubleshooting. Passwords, PINs, encryption keys, and payment credentials are never collected.
              </span>
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn-primary" disabled={isSubmitting} style={{ padding: '10px 22px', fontWeight: 800 }}>
              <Send size={14} />
              <span>{isSubmitting ? 'Capturing Snapshot & Submitting...' : 'Submit Diagnostic Report to Licensing Authority'}</span>
            </button>
          </div>
        </form>
      ) : (
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ margin: 0, fontSize: '14.5px', fontWeight: 800 }}>
              Submitted Issues &amp; Automatic Runtime Reports
            </h3>
            <button type="button" className="btn-secondary" style={{ fontSize: '11.5px', padding: '6px 12px' }} disabled={isSyncingIssues} onClick={handleSyncIssueUpdates}>
              <RefreshCw size={12} />
              <span>{isSyncingIssues ? 'Syncing...' : 'Check for Authority Updates'}</span>
            </button>
          </div>

          {issues.length === 0 ? (
            <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12.5px' }}>
              No customer issues or runtime diagnostic reports have been recorded on this terminal yet.
            </div>
          ) : (
            issues.map((iss) => (
              <div
                key={iss.id}
                style={{
                  padding: '14px 16px',
                  borderRadius: '10px',
                  backgroundColor: 'var(--bg-surface-elevated)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span className="mono" style={{ fontSize: '12px', fontWeight: 800, color: 'var(--accent-indigo)' }}>
                      {iss.reportCode}
                    </span>
                    <span style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--text-primary)' }}>
                      {iss.title}
                    </span>
                    <span className="badge badge-info">{iss.category}</span>
                    <span className={`badge ${iss.severity === 'CRITICAL' || iss.severity === 'HIGH' ? 'badge-danger' : 'badge-warning'}`}>
                      {iss.severity}
                    </span>
                    {iss.source === 'AUTO_RUNTIME' && (
                      <span className="badge badge-cyan">AUTO-CAPTURED</span>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span className={`badge ${iss.status === 'RESOLVED' || iss.status === 'CLOSED' ? 'badge-success' : 'badge-info'}`}>
                      {iss.status}
                    </span>
                    <span className="mono" style={{ fontSize: '10.5px', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <Clock size={11} /> {iss.transmissionStatus}
                    </span>
                  </div>
                </div>

                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{iss.description}</div>

                {(iss.relatedInvoiceId || iss.relatedTransactionId) && (
                  <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    {iss.relatedInvoiceId ? `Invoice: ${iss.relatedInvoiceId} ` : ''}
                    {iss.relatedTransactionId ? `• Tx: ${iss.relatedTransactionId}` : ''}
                  </div>
                )}

                {iss.authorityResponse && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(16, 185, 129, 0.1)',
                      border: '1px solid rgba(16, 185, 129, 0.3)',
                      fontSize: '12px'
                    }}
                  >
                    <strong style={{ color: 'var(--accent-emerald)' }}>Licensing Authority Resolution / Instructions: </strong>
                    <span style={{ color: 'var(--text-primary)' }}>{iss.authorityResponse}</span>
                  </div>
                )}

                {iss.authorityRequestedDiagnostics && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderRadius: '8px', backgroundColor: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.35)', fontSize: '11.5px' }}>
                    <span style={{ fontWeight: 700, color: '#f59e0b' }}>
                      The Licensing Authority requested an updated database diagnostic snapshot for this report.
                    </span>
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ fontSize: '11px', padding: '5px 10px' }}
                      onClick={() => handleSendExtraDiagnosticsForIssue(iss)}
                    >
                      Send Requested Snapshot
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {showSnapshotModal && (
        <div className="modal-overlay" style={{ zIndex: 9900 }}>
          <div className="modal-content" style={{ maxWidth: '720px', width: '94vw', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>Scoped Database Diagnostic Snapshot Preview (PII Redacted)</h3>
              <button type="button" onClick={() => setShowSnapshotModal(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex' }}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ overflowY: 'auto' }}>
              <pre
                className="mono"
                style={{
                  margin: 0,
                  padding: '12px',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-inset)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: '11px',
                  color: 'var(--text-secondary)',
                  overflowX: 'auto',
                  whiteSpace: 'pre-wrap'
                }}
              >
                {JSON.stringify(snapshotPreview, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

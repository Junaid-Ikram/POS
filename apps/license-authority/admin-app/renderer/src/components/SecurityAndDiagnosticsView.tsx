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
  Edit3,
  Trash2,
  RotateCcw,
  Send,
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
  onDataChanged?: () => void;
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
  onDataChanged,
  onNotify
}) => {
  const [subTab, setSubTab] = useState<'violations' | 'conflicts' | 'backups' | 'remote'>(
    initialSubTab || 'remote'
  );
  const [filterLicenseId, setFilterLicenseId] = useState('');

  const [violations, setViolations] = useState<any[]>([]);
  const [selectedViolationIds, setSelectedViolationIds] = useState<string[]>([]);
  const [pendingViolationDelete, setPendingViolationDelete] = useState<{ mode: 'SINGLE' | 'BULK'; ids: string[]; label: string } | null>(null);
  const [deletingViolations, setDeletingViolations] = useState(false);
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

  // Visual Spreadsheet Table Explorer & Inline Direct-Push Editor State
  const [exploringGrant, setExploringGrant] = useState<any | null>(null);
  const [explorerData, setExplorerData] = useState<{
    hasSqliteBinary: boolean;
    sqliteSizeBytes: number | null;
    dbIdentityId: string | null;
    databaseIntegrity: any;
    tables: Array<{
      name: string;
      totalCount: number;
      primaryKeyColumn?: string | null;
      editable?: boolean;
      columns: string[];
      rows: Record<string, unknown>[];
    }>;
  } | null>(null);
  const [activeTableName, setActiveTableName] = useState<string>('');
  const [tableRowSearch, setTableRowSearch] = useState<string>('');
  const [loadingExplorer, setLoadingExplorer] = useState(false);
  const [downloadingGrantId, setDownloadingGrantId] = useState<string | null>(null);

  // Staged Inline Cell Edits & Row Deletions (keyed by `${table}::${rowKey}`)
  const [stagedRowEdits, setStagedRowEdits] = useState<
    Record<
      string,
      {
        table: string;
        rowid?: number;
        matchColumn?: string;
        matchValue?: string | number | null;
        deleted?: boolean;
        changes: Record<string, string | number | null>;
        originals: Record<string, string>;
      }
    >
  >({});
  const [editingCellKey, setEditingCellKey] = useState<string | null>(null);
  const [editingCellDraft, setEditingCellDraft] = useState<string>('');
  const [inlineScope, setInlineScope] = useState<'ALL_LICENSE_TERMINALS' | 'TARGET_TERMINAL_ONLY'>('ALL_LICENSE_TERMINALS');
  const [inlinePreserveSales, setInlinePreserveSales] = useState<boolean>(true);
  const [inlineReason, setInlineReason] = useState<string>('');
  const [pushingInlineEdits, setPushingInlineEdits] = useState<boolean>(false);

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
    const listViolations = v || [];
    setViolations(listViolations);
    setSelectedViolationIds((prev) => {
      if (prev.length === 0) return prev;
      const validSet = new Set(listViolations.map((row: any) => String(row.id)));
      return prev.filter((id) => validSet.has(id));
    });
    setConflicts(c || []);
    setBackups(b || []);
    setGrants(g || []);
    setRepairs(r || []);
  };

  const isSuperAdmin = adminRole === 'SUPER_ADMIN';

  const handleToggleViolationSelect = (id: string) => {
    setSelectedViolationIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleToggleAllViolations = () => {
    if (violations.length === 0) return;
    if (selectedViolationIds.length === violations.length) {
      setSelectedViolationIds([]);
    } else {
      setSelectedViolationIds(violations.map((v) => String(v.id)));
    }
  };

  const handleConfirmDeleteViolations = async () => {
    if (!pendingViolationDelete || !isSuperAdmin) return;
    setDeletingViolations(true);
    try {
      if (pendingViolationDelete.mode === 'SINGLE' && pendingViolationDelete.ids.length === 1) {
        await AuthorityApiClient.deleteSecurityViolation(pendingViolationDelete.ids[0]);
        onNotify('success', `Security violation ${pendingViolationDelete.label} deleted permanently.`);
      } else {
        const res = await AuthorityApiClient.bulkDeleteSecurityViolations(pendingViolationDelete.ids);
        onNotify('success', `Deleted ${res.deletedCount} security violation record(s).`);
      }
      setSelectedViolationIds((prev) => prev.filter((id) => !pendingViolationDelete.ids.includes(id)));
      setPendingViolationDelete(null);
      await loadAll();
      onDataChanged?.();
    } catch (err: any) {
      onNotify('error', `Failed to delete security violation: ${err.message}`);
    } finally {
      setDeletingViolations(false);
    }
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
    setStagedRowEdits({});
    setEditingCellKey(null);
    setInlineScope('ALL_LICENSE_TERMINALS');
    setInlinePreserveSales(true);
    setInlineReason(`Inline table repair on ${grant.grantId} (${grant.reason || 'support fix'})`);
    try {
      const res = await AuthorityApiClient.getRemoteGrantTables(grant.grantId);
      setExplorerData(res);
      const preferred =
        res.tables.find((t) => t.name === 'sales' && t.totalCount > 0)?.name ||
        res.tables.find((t) => t.name === 'products' && t.totalCount > 0)?.name ||
        res.tables.find((t) => t.totalCount > 0)?.name ||
        res.tables[0]?.name ||
        '';
      setActiveTableName(preferred);
    } catch (err: any) {
      onNotify('error', `Failed to load database tables: ${err.message}`);
    } finally {
      setLoadingExplorer(false);
    }
  };

  const resolveRowMeta = (
    tableObj: { name: string; primaryKeyColumn?: string | null; columns: string[] },
    row: Record<string, unknown>,
    fallbackIdx: number
  ) => {
    const rawRowId = row._bmt_rowid;
    const rowid = typeof rawRowId === 'number' && Number.isFinite(rawRowId) ? rawRowId : undefined;
    const pkCol = tableObj.primaryKeyColumn || (tableObj.columns.includes('id') ? 'id' : tableObj.columns[0] || undefined);
    const pkVal = pkCol !== undefined ? (row[pkCol] as string | number | null) : undefined;
    const stableKey = rowid !== undefined ? `rowid_${rowid}` : pkCol ? `pk_${pkCol}_${String(pkVal)}` : `idx_${fallbackIdx}`;
    return {
      rowCompositeKey: `${tableObj.name}::${stableKey}`,
      rowid,
      matchColumn: pkCol,
      matchValue: pkVal ?? null
    };
  };

  const formatCellDisplay = (val: unknown): string => {
    if (val === null || val === undefined) return 'NULL';
    if (typeof val === 'object') return JSON.stringify(val);
    return String(val);
  };

  const commitInlineCellDraft = (
    tableObj: { name: string; primaryKeyColumn?: string | null; columns: string[] },
    row: Record<string, unknown>,
    rowIdx: number,
    col: string,
    draftValue: string
  ) => {
    setEditingCellKey(null);
    const meta = resolveRowMeta(tableObj, row, rowIdx);
    const origStr = formatCellDisplay(row[col]);

    setStagedRowEdits((prev) => {
      const next = { ...prev };
      const entry = next[meta.rowCompositeKey]
        ? {
            ...next[meta.rowCompositeKey],
            changes: { ...next[meta.rowCompositeKey].changes },
            originals: { ...next[meta.rowCompositeKey].originals }
          }
        : {
            table: tableObj.name,
            rowid: meta.rowid,
            matchColumn: meta.matchColumn,
            matchValue: meta.matchValue,
            deleted: false,
            changes: {},
            originals: {}
          };

      if (draftValue === origStr) {
        delete entry.changes[col];
        delete entry.originals[col];
      } else {
        entry.changes[col] = draftValue.trim().toUpperCase() === 'NULL' ? null : draftValue;
        entry.originals[col] = origStr;
      }

      if (!entry.deleted && Object.keys(entry.changes).length === 0) {
        delete next[meta.rowCompositeKey];
      } else {
        next[meta.rowCompositeKey] = entry;
      }
      return next;
    });
  };

  const resetSingleCellEdit = (rowCompositeKey: string, col: string) => {
    setStagedRowEdits((prev) => {
      const existing = prev[rowCompositeKey];
      if (!existing) return prev;
      const next = { ...prev };
      const updatedChanges = { ...existing.changes };
      const updatedOriginals = { ...existing.originals };
      delete updatedChanges[col];
      delete updatedOriginals[col];
      if (!existing.deleted && Object.keys(updatedChanges).length === 0) {
        delete next[rowCompositeKey];
      } else {
        next[rowCompositeKey] = {
          ...existing,
          changes: updatedChanges,
          originals: updatedOriginals
        };
      }
      return next;
    });
  };

  const toggleStageRowDelete = (
    tableObj: { name: string; primaryKeyColumn?: string | null; columns: string[] },
    row: Record<string, unknown>,
    rowIdx: number
  ) => {
    const meta = resolveRowMeta(tableObj, row, rowIdx);
    setStagedRowEdits((prev) => {
      const next = { ...prev };
      const existing = next[meta.rowCompositeKey];
      if (existing?.deleted) {
        if (Object.keys(existing.changes).length === 0) {
          delete next[meta.rowCompositeKey];
        } else {
          next[meta.rowCompositeKey] = { ...existing, deleted: false };
        }
      } else {
        next[meta.rowCompositeKey] = {
          table: tableObj.name,
          rowid: meta.rowid,
          matchColumn: meta.matchColumn,
          matchValue: meta.matchValue,
          deleted: true,
          changes: existing?.changes || {},
          originals: existing?.originals || {}
        };
      }
      return next;
    });
  };

  const stagedEntriesList = Object.values(stagedRowEdits);
  const totalStagedCellCount = stagedEntriesList.reduce(
    (sum, item) => sum + (item.deleted ? 1 : Object.keys(item.changes).length),
    0
  );

  const handlePushInlineEditsToPos = async () => {
    if (!exploringGrant) return;
    if (stagedEntriesList.length === 0) {
      onNotify('error', 'Click any cell in the table below to edit a value before pushing.');
      return;
    }
    if (!inlineReason.trim()) {
      onNotify('error', 'Enter a brief repair note / audit reason before pushing.');
      return;
    }

    const mutations = stagedEntriesList.map((entry) =>
      entry.deleted
        ? {
            op: 'DELETE' as const,
            table: entry.table,
            rowid: entry.rowid,
            matchColumn: entry.matchColumn,
            matchValue: entry.matchValue
          }
        : {
            op: 'UPDATE' as const,
            table: entry.table,
            rowid: entry.rowid,
            matchColumn: entry.matchColumn,
            matchValue: entry.matchValue,
            changes: entry.changes
          }
    );

    setPushingInlineEdits(true);
    try {
      const pushed = await AuthorityApiClient.pushInlineGrantTableEdits(exploringGrant.grantId, {
        scope: inlineScope,
        preserveRecentTransactions: inlinePreserveSales,
        reason: inlineReason.trim(),
        mutations
      });
      setStagedRowEdits({});
      setEditingCellKey(null);
      const refreshedTables = await AuthorityApiClient.getRemoteGrantTables(exploringGrant.grantId);
      setExplorerData(refreshedTables);
      await loadAll();
      onNotify(
        'success',
        `Saved & signed repair (${pushed.repairId}) directly from browser table! Queued for ${pushed.deliveries?.length || 1} POS terminal(s) — zero file download needed.`
      );
    } catch (err: any) {
      onNotify('error', `Inline repair push failed: ${err.message}`);
    } finally {
      setPushingInlineEdits(false);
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
                <strong>1. Pull DB:</strong> Request a signed SQLite Pull from any online terminal (~12s).{' '}
                <strong>2. Edit Right in Browser (Zero Download!):</strong> Click <strong>Browse &amp; Edit Tables</strong>, click any cell to change its value directly on screen, and click <strong>Sign &amp; Push Edits to POS</strong>!{' '}
                <span style={{ opacity: 0.85 }}>(Optional: You can also Download / Upload raw <code className="mono">.sqlite</code> files if using DB Browser for SQLite.)</span>
              </span>
            </div>
            {adminRole === 'SUPER_ADMIN' && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => handleOpenPushRepairModal()}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0, fontSize: '12px' }}
              >
                <Upload size={14} /> Upload External .sqlite File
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
                          {d.deviceName} ({d.deviceId}) {d.isActive ? '' : '[INACTIVE]'}{' '}
                          {d.lastSeenAt ? `• Last seen ${new Date(d.lastSeenAt).toLocaleTimeString()}` : ''}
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
                          {g.status === 'PENDING' && (
                            <div style={{ fontSize: '9.5px', color: 'var(--text-muted)', marginTop: '3px', lineHeight: 1.35 }}>
                              Ensure Billmate POS is open &amp; online on {g.deviceId}
                            </div>
                          )}
                        </td>
                        <td>
                          {g.status === 'FULFILLED' && adminRole === 'SUPER_ADMIN' && (
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="btn btn-primary"
                                style={{ padding: '4px 9px', fontSize: '10.5px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                onClick={() => handleOpenTableExplorer(g)}
                              >
                                <Edit3 size={11} /> Browse &amp; Edit Tables
                              </button>
                              {g.hasSqliteBinary && (
                                <button
                                  type="button"
                                  className="btn btn-secondary"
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
                                <Upload size={11} /> Upload .sqlite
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

          {/* Interactive In-Browser Spreadsheet Editor & Direct Push */}
          {exploringGrant && (
            <div
              style={{
                padding: '18px',
                borderRadius: '10px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid rgba(59, 130, 246, 0.4)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <CheckCircle2 size={15} color="#10b981" />
                    <span>
                      Interactive Database Table Editor — {getBusinessLabel(exploringGrant.licenseId)} ({exploringGrant.deviceId})
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Grant: {exploringGrant.grantId} • Mode: {explorerData?.hasSqliteBinary ? 'Full SQLite DB' : 'Scoped Table Snapshot'} • Vault ID:{' '}
                    {explorerData?.dbIdentityId || 'Verified'} • Integrity: {String(explorerData?.databaseIntegrity?.valid ?? true)}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  {exploringGrant.hasSqliteBinary && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: '11px', padding: '5px 10px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                      onClick={() => handleDownloadSqliteFile(exploringGrant)}
                    >
                      <Download size={12} /> Optional: Download .sqlite
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ fontSize: '11px', padding: '5px 10px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                    onClick={() => handleOpenPushRepairModal(exploringGrant)}
                  >
                    <Upload size={12} /> Optional: Upload .sqlite File
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ fontSize: '11px', padding: '5px 10px' }}
                    onClick={() => {
                      setExploringGrant(null);
                      setExplorerData(null);
                      setStagedRowEdits({});
                      setEditingCellKey(null);
                    }}
                  >
                    Close Editor
                  </button>
                </div>
              </div>

              {/* Instruction + Direct Inline Push Bar (Zero File Download Required!) */}
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: '8px',
                  marginBottom: '12px',
                  backgroundColor: totalStagedCellCount > 0 ? 'rgba(16, 185, 129, 0.11)' : 'rgba(59, 130, 246, 0.08)',
                  border: totalStagedCellCount > 0 ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid rgba(59, 130, 246, 0.25)'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
                  <div style={{ fontSize: '12px', lineHeight: 1.45 }}>
                    <strong style={{ color: totalStagedCellCount > 0 ? '#10b981' : '#60a5fa' }}>
                      {totalStagedCellCount > 0
                        ? `${totalStagedCellCount} Inline Edit(s) Staged Across ${stagedEntriesList.length} Row(s)`
                        : 'Edit Directly in Browser (No Download Required):'}
                    </strong>{' '}
                    <span>
                      Click any cell in the table below to modify its value (press <code className="mono">Enter</code> to confirm cell, type <code className="mono">NULL</code> for null), then click <strong>Sign &amp; Push Edits Directly to POS</strong>.
                    </span>
                  </div>
                  {totalStagedCellCount > 0 && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: '11px', padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                      onClick={() => {
                        setStagedRowEdits({});
                        setEditingCellKey(null);
                      }}
                    >
                      <RotateCcw size={12} /> Discard All Staged Edits
                    </button>
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1.1fr 1.2fr auto auto', gap: '10px', alignItems: 'center' }}>
                  <select
                    className="form-input"
                    style={{ fontSize: '11.5px', padding: '6px 10px' }}
                    value={inlineScope}
                    onChange={(e) => setInlineScope(e.target.value as 'ALL_LICENSE_TERMINALS' | 'TARGET_TERMINAL_ONLY')}
                  >
                    <option value="ALL_LICENSE_TERMINALS">Send to ALL Active Terminals on License (Recommended)</option>
                    <option value="TARGET_TERMINAL_ONLY">Send to Target Terminal Only ({exploringGrant.deviceId})</option>
                  </select>

                  <input
                    type="text"
                    className="form-input"
                    style={{ fontSize: '11.5px', padding: '6px 10px' }}
                    value={inlineReason}
                    onChange={(e) => setInlineReason(e.target.value)}
                    placeholder="Audit note (e.g. Fixed stock / price column directly in table)"
                  />

                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11px', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                    <input
                      type="checkbox"
                      checked={inlinePreserveSales}
                      onChange={(e) => setInlinePreserveSales(e.target.checked)}
                    />
                    <span>Keep New Live Sales</span>
                  </label>

                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={pushingInlineEdits || totalStagedCellCount === 0}
                    onClick={handlePushInlineEditsToPos}
                    style={{
                      fontSize: '11.5px',
                      padding: '6px 14px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      whiteSpace: 'nowrap',
                      opacity: totalStagedCellCount === 0 ? 0.55 : 1
                    }}
                  >
                    <Send size={12} />
                    <span>
                      {pushingInlineEdits
                        ? 'Signing & Pushing...'
                        : `Sign & Push Edits Directly to POS${totalStagedCellCount > 0 ? ` (${totalStagedCellCount})` : ''}`}
                    </span>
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
                    {explorerData.tables.map((t) => {
                      const tableEditCount = stagedEntriesList.filter((e) => e.table === t.name).length;
                      return (
                        <button
                          key={t.name}
                          type="button"
                          className={`btn ${activeTableName === t.name ? 'btn-primary' : 'btn-secondary'}`}
                          style={{
                            padding: '4px 10px',
                            fontSize: '11px',
                            border: tableEditCount > 0 ? '1px solid #10b981' : undefined
                          }}
                          onClick={() => {
                            setActiveTableName(t.name);
                            setEditingCellKey(null);
                          }}
                        >
                          <span className="mono">{t.name}</span>{' '}
                          <span style={{ opacity: 0.8 }}>({t.totalCount})</span>
                          {tableEditCount > 0 && (
                            <span style={{ marginLeft: '5px', color: '#10b981', fontWeight: 700 }}>
                              • {tableEditCount} edited
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Row Search Box + Table Editability Notice */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '10px', flexWrap: 'wrap' }}>
                    <div style={{ position: 'relative', minWidth: '300px', maxWidth: '380px', flex: 1 }}>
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
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      {activeTableObj?.editable === false
                        ? 'System audit/migration table (Read-Only to preserve cryptographic chain)'
                        : 'Click any cell value below to edit inline'}
                    </div>
                  </div>

                  {/* Interactive Click-to-Edit Spreadsheet Grid */}
                  <div className="table-container" style={{ maxHeight: '440px', overflow: 'auto' }}>
                    <table>
                      <thead>
                        <tr>
                          {activeTableObj?.editable !== false && (
                            <th style={{ width: '58px', fontSize: '10px', whiteSpace: 'nowrap' }}>Row</th>
                          )}
                          {(activeTableObj?.columns || []).map((col) => (
                            <th key={col} className="mono" style={{ whiteSpace: 'nowrap', fontSize: '10px' }}>
                              {col}
                              {activeTableObj?.primaryKeyColumn === col ? ' (PK)' : ''}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={Math.max(1, (activeTableObj?.columns.length || 1) + (activeTableObj?.editable !== false ? 1 : 0))}
                              style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}
                            >
                              No rows in <code className="mono">{activeTableName}</code>.
                            </td>
                          </tr>
                        ) : (
                          filteredRows.map((row, idx) => {
                            const rowMeta = activeTableObj
                              ? resolveRowMeta(activeTableObj, row, idx)
                              : { rowCompositeKey: `row_${idx}`, rowid: undefined, matchColumn: undefined, matchValue: null };
                            const stagedForRow = stagedRowEdits[rowMeta.rowCompositeKey];
                            const isRowDeleted = Boolean(stagedForRow?.deleted);

                            return (
                              <tr
                                key={rowMeta.rowCompositeKey}
                                style={{
                                  backgroundColor: isRowDeleted ? 'rgba(239, 68, 68, 0.14)' : undefined,
                                  opacity: isRowDeleted ? 0.65 : 1
                                }}
                              >
                                {activeTableObj?.editable !== false && (
                                  <td style={{ whiteSpace: 'nowrap' }}>
                                    <button
                                      type="button"
                                      className="btn btn-secondary"
                                      title={isRowDeleted ? 'Undo delete row' : 'Stage row deletion'}
                                      style={{
                                        padding: '2px 6px',
                                        fontSize: '10px',
                                        color: isRowDeleted ? '#10b981' : '#ef4444'
                                      }}
                                      onClick={() => activeTableObj && toggleStageRowDelete(activeTableObj, row, idx)}
                                    >
                                      {isRowDeleted ? <RotateCcw size={11} /> : <Trash2 size={11} />}
                                    </button>
                                  </td>
                                )}

                                {(activeTableObj?.columns || []).map((col) => {
                                  const hasStagedCell =
                                    stagedForRow && Object.prototype.hasOwnProperty.call(stagedForRow.changes, col);
                                  const effectiveVal = hasStagedCell ? stagedForRow.changes[col] : row[col];
                                  const strVal = formatCellDisplay(effectiveVal);
                                  const cellId = `${rowMeta.rowCompositeKey}::${col}`;
                                  const isEditingThisCell = editingCellKey === cellId;
                                  const isPkCol = activeTableObj?.primaryKeyColumn === col;
                                  const isMaskedHash = row[col] === '[HASHED]' || row[col] === '[REDACTED]';
                                  const canEditCell =
                                    activeTableObj?.editable !== false && !isRowDeleted && !isPkCol && !isMaskedHash;

                                  return (
                                    <td
                                      key={col}
                                      className="mono"
                                      title={
                                        hasStagedCell
                                          ? `Edited: "${stagedForRow.originals[col]}" -> "${strVal}"`
                                          : canEditCell
                                            ? `${strVal} (Click to edit)`
                                            : strVal
                                      }
                                      onClick={() => {
                                        if (!canEditCell || isEditingThisCell) return;
                                        setEditingCellKey(cellId);
                                        setEditingCellDraft(effectiveVal === null || effectiveVal === undefined ? 'NULL' : formatCellDisplay(effectiveVal));
                                      }}
                                      style={{
                                        fontSize: '11px',
                                        maxWidth: '280px',
                                        overflow: isEditingThisCell ? 'visible' : 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                        cursor: canEditCell ? 'pointer' : 'default',
                                        backgroundColor: hasStagedCell ? 'rgba(16, 185, 129, 0.16)' : undefined,
                                        borderBottom: hasStagedCell ? '1px solid #10b981' : undefined,
                                        color:
                                          effectiveVal === null
                                            ? 'var(--text-muted)'
                                            : hasStagedCell
                                              ? '#10b981'
                                              : 'var(--text-primary)'
                                      }}
                                    >
                                      {isEditingThisCell && activeTableObj ? (
                                        <input
                                          type="text"
                                          autoFocus
                                          className="form-input mono"
                                          style={{
                                            fontSize: '11px',
                                            padding: '3px 6px',
                                            minWidth: '130px',
                                            height: '24px'
                                          }}
                                          value={editingCellDraft}
                                          onChange={(e) => setEditingCellDraft(e.target.value)}
                                          onClick={(e) => e.stopPropagation()}
                                          onBlur={() =>
                                            commitInlineCellDraft(activeTableObj, row, idx, col, editingCellDraft)
                                          }
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              e.preventDefault();
                                              commitInlineCellDraft(activeTableObj, row, idx, col, editingCellDraft);
                                            } else if (e.key === 'Escape') {
                                              e.preventDefault();
                                              setEditingCellKey(null);
                                            }
                                          }}
                                        />
                                      ) : (
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                          <span style={{ textDecoration: isRowDeleted ? 'line-through' : undefined }}>
                                            {strVal}
                                          </span>
                                          {hasStagedCell && (
                                            <button
                                              type="button"
                                              title={`Revert back to "${stagedForRow.originals[col]}"`}
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                resetSingleCellEdit(rowMeta.rowCompositeKey, col);
                                              }}
                                              style={{
                                                background: 'none',
                                                border: 'none',
                                                color: '#f59e0b',
                                                cursor: 'pointer',
                                                padding: 0,
                                                lineHeight: 1
                                              }}
                                            >
                                              <RotateCcw size={10} />
                                            </button>
                                          )}
                                        </span>
                                      )}
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                          })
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
          <div
            style={{
              padding: '12px 16px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px'
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: '13px' }}>
                Database Tampering, Unauthorized Import, Clock Rollback &amp; PIN Security Violations
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Records persist permanently across views and refreshes until explicitly deleted by a <code className="mono">SUPER_ADMIN</code>.
              </div>
            </div>

            {isSuperAdmin && selectedViolationIds.length > 0 && (
              <button
                type="button"
                className="btn btn-danger"
                style={{ padding: '5px 12px', fontSize: '11.5px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                onClick={() =>
                  setPendingViolationDelete({
                    mode: 'BULK',
                    ids: [...selectedViolationIds],
                    label: `${selectedViolationIds.length} selected security violations`
                  })
                }
              >
                <Trash2 size={13} />
                <span>Delete Selected ({selectedViolationIds.length})</span>
              </button>
            )}
          </div>

          {pendingViolationDelete && isSuperAdmin && (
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
                  Confirm permanent deletion of <strong>{pendingViolationDelete.label}</strong>? This action is recorded in the Authority Audit Log.
                </span>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={deletingViolations}
                  style={{ padding: '4px 10px', fontSize: '11px' }}
                  onClick={() => setPendingViolationDelete(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={deletingViolations}
                  style={{ padding: '4px 12px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                  onClick={handleConfirmDeleteViolations}
                >
                  <Trash2 size={12} />
                  <span>{deletingViolations ? 'Deleting...' : 'Confirm Delete'}</span>
                </button>
              </div>
            </div>
          )}

          <table>
            <thead>
              <tr>
                {isSuperAdmin && (
                  <th style={{ width: '36px' }}>
                    <input
                      type="checkbox"
                      checked={violations.length > 0 && selectedViolationIds.length === violations.length}
                      onChange={handleToggleAllViolations}
                      title="Select all security violations"
                    />
                  </th>
                )}
                <th>Violation Type</th>
                <th>Severity</th>
                <th>License / Terminal</th>
                <th>Diagnostic Summary</th>
                <th>Client IP</th>
                <th>Timestamp</th>
                {isSuperAdmin && <th style={{ textAlign: 'right' }}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {violations.length === 0 ? (
                <tr>
                  <td colSpan={isSuperAdmin ? 8 : 6} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                    Zero security violations reported across monitored terminals.
                  </td>
                </tr>
              ) : (
                violations.map((v) => {
                  const vid = String(v.id);
                  const isChecked = selectedViolationIds.includes(vid);
                  return (
                    <tr key={vid} style={isChecked ? { backgroundColor: 'rgba(239, 68, 68, 0.06)' } : undefined}>
                      {isSuperAdmin && (
                        <td>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleViolationSelect(vid)}
                          />
                        </td>
                      )}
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
                      {isSuperAdmin && (
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            className="btn btn-danger"
                            style={{ padding: '4px 9px', fontSize: '10.5px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                            onClick={() =>
                              setPendingViolationDelete({
                                mode: 'SINGLE',
                                ids: [vid],
                                label: `${v.violationType} (${v.terminalId || vid})`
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

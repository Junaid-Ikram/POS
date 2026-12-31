import React, { useState, useRef } from 'react';
import {
  Upload,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  X,
  RefreshCw,
  Sliders,
  Trash2,
  ArrowRight,
  RotateCcw
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';

interface BulkFileImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  storeId?: string;
  vertical?: string;
  onImported: () => void;
}

type ImportFieldKey =
  | 'barcode'
  | 'sku'
  | 'name'
  | 'urduName'
  | 'categoryName'
  | 'brandName'
  | 'unit'
  | 'costPrice'
  | 'sellingPrice'
  | 'wholesalePrice'
  | 'stockQty'
  | 'lowStockThreshold'
  | 'rackLocation'
  | 'description';

const MAPPABLE_FIELDS: Array<{ key: ImportFieldKey; label: string; required?: boolean }> = [
  { key: 'barcode', label: 'Barcode (EAN / UPC / Code)', required: true },
  { key: 'name', label: 'Product Name', required: true },
  { key: 'sellingPrice', label: 'Selling Price (PKR)', required: true },
  { key: 'costPrice', label: 'Purchase / Cost Price (PKR)' },
  { key: 'stockQty', label: 'Stock Quantity' },
  { key: 'sku', label: 'SKU / Item Code' },
  { key: 'categoryName', label: 'Category' },
  { key: 'brandName', label: 'Brand' },
  { key: 'unit', label: 'Unit (PIECE, PACK, KG, etc.)' },
  { key: 'urduName', label: 'Urdu / Local Name' },
  { key: 'wholesalePrice', label: 'Wholesale Price (PKR)' },
  { key: 'lowStockThreshold', label: 'Low Stock Alert Level' },
  { key: 'rackLocation', label: 'Rack / Shelf Location' },
  { key: 'description', label: 'Description / Notes' }
];

const UNIT_OPTIONS = ['PIECE', 'PACK', 'BOX', 'CARTON', 'SET', 'COIL', 'METRE', 'FOOT', 'KW', 'BOTTLE', 'KG', 'GRAM', 'LITER', 'DOZEN'];

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(''));
}

export const BulkFileImportModal: React.FC<BulkFileImportModalProps> = ({
  isOpen,
  onClose,
  storeId,
  vertical,
  onImported
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [loadedFileName, setLoadedFileName] = useState<string>('');
  const [detectedFormat, setDetectedFormat] = useState<string>('');
  const [fileHeaders, setFileHeaders] = useState<string[]>([]);
  const [rawFileRows, setRawFileRows] = useState<Array<{ sourceRowNumber: number; values: Record<string, string> }>>([]);
  const [columnMapping, setColumnMapping] = useState<Partial<Record<ImportFieldKey, string>>>({});
  const [showColumnMapper, setShowColumnMapper] = useState<boolean>(false);

  const [duplicateStrategy, setDuplicateStrategy] = useState<'REJECT_DUPLICATES' | 'UPDATE_EXISTING'>('REJECT_DUPLICATES');
  const [duplicateStockMode, setDuplicateStockMode] = useState<'ADD_TO_EXISTING' | 'REPLACE_STOCK'>('ADD_TO_EXISTING');
  const [autoGenerateMissingBarcode, setAutoGenerateMissingBarcode] = useState<boolean>(false);

  // Editable preview rows & latest server-side validation summary
  const [editableRows, setEditableRows] = useState<any[]>([]);
  const [previewSummary, setPreviewSummary] = useState<any | null>(null);
  const [filterTab, setFilterTab] = useState<'ALL' | 'READY' | 'DUPLICATE' | 'INVALID'>('ALL');
  const [hasUnvalidatedEdits, setHasUnvalidatedEdits] = useState<boolean>(false);

  // Post-import results state (with inline error correction & re-import for failed records)
  const [commitResultBanner, setCommitResultBanner] = useState<{
    succeededCount: number;
    createdCount: number;
    updatedCount: number;
    failedCount: number;
  } | null>(null);

  const [statusNotice, setStatusNotice] = useState<{ type: 'info' | 'success' | 'error'; text: string } | null>(null);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  if (!isOpen) return null;

  const resetAll = () => {
    setLoadedFileName('');
    setDetectedFormat('');
    setFileHeaders([]);
    setRawFileRows([]);
    setColumnMapping({});
    setEditableRows([]);
    setPreviewSummary(null);
    setFilterTab('ALL');
    setHasUnvalidatedEdits(false);
    setCommitResultBanner(null);
    setStatusNotice(null);
  };

  const applyPreviewSummary = (summary: any) => {
    setPreviewSummary(summary);
    setEditableRows((summary?.rows || []).map((r: any) => ({ ...r.row })));
    setHasUnvalidatedEdits(false);
  };

  const runPreviewWithMapping = async (
    nextRawRows: Array<{ sourceRowNumber: number; values: Record<string, string> }>,
    nextMapping: Partial<Record<ImportFieldKey, string>>,
    opts?: {
      dupStrategy?: 'REJECT_DUPLICATES' | 'UPDATE_EXISTING';
      dupStockMode?: 'ADD_TO_EXISTING' | 'REPLACE_STOCK';
      autoGenBc?: boolean;
    }
  ) => {
    setIsBusy(true);
    try {
      const res = await POSBridge.products.previewBulkImport({
        rawRows: nextRawRows,
        mapping: nextMapping,
        options: {
          storeId,
          duplicateStrategy: opts?.dupStrategy ?? duplicateStrategy,
          duplicateStockMode: opts?.dupStockMode ?? duplicateStockMode,
          autoGenerateMissingBarcode: opts?.autoGenBc ?? autoGenerateMissingBarcode
        }
      });
      if (res?.success && res.summary) {
        applyPreviewSummary(res.summary);
      } else {
        setStatusNotice({ type: 'error', text: res?.error || 'Failed to validate import rows.' });
      }
    } finally {
      setIsBusy(false);
    }
  };

  const runPreviewOnEditableRows = async (
    rowsToValidate: any[] = editableRows,
    opts?: {
      dupStrategy?: 'REJECT_DUPLICATES' | 'UPDATE_EXISTING';
      dupStockMode?: 'ADD_TO_EXISTING' | 'REPLACE_STOCK';
      autoGenBc?: boolean;
    }
  ) => {
    if (rowsToValidate.length === 0) return;
    setIsBusy(true);
    try {
      const res = await POSBridge.products.previewBulkImport({
        rows: rowsToValidate,
        options: {
          storeId,
          duplicateStrategy: opts?.dupStrategy ?? duplicateStrategy,
          duplicateStockMode: opts?.dupStockMode ?? duplicateStockMode,
          autoGenerateMissingBarcode: opts?.autoGenBc ?? autoGenerateMissingBarcode
        }
      });
      if (res?.success && res.summary) {
        applyPreviewSummary(res.summary);
      } else {
        setStatusNotice({ type: 'error', text: res?.error || 'Validation failed.' });
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleBrowserFileSelected = async (file: File) => {
    setIsBusy(true);
    setStatusNotice(null);
    setCommitResultBanner(null);
    try {
      const buf = await file.arrayBuffer();
      const base64Data = arrayBufferToBase64(buf);
      const res = await POSBridge.products.parseImportFile({
        fileName: file.name,
        base64Data
      });
      if (!res?.success) {
        setStatusNotice({ type: 'error', text: res?.error || 'Could not parse spreadsheet file.' });
        return;
      }
      setLoadedFileName(res.fileName || file.name);
      setDetectedFormat(res.format || '');
      setFileHeaders(res.headers || []);
      setRawFileRows(res.rawRows || []);
      setColumnMapping(res.suggestedMapping || {});

      if (res.preview) {
        applyPreviewSummary(res.preview);
      } else {
        await runPreviewWithMapping(res.rawRows || [], res.suggestedMapping || {});
      }

      // Auto-expand column mapper if any required field could not be auto-detected
      const map = res.suggestedMapping || {};
      if (!map.name || !map.sellingPrice || (!map.barcode && !autoGenerateMissingBarcode)) {
        setShowColumnMapper(true);
      } else {
        setShowColumnMapper(false);
      }
    } catch (err: any) {
      setStatusNotice({ type: 'error', text: err?.message || 'Error reading selected file.' });
    } finally {
      setIsBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleOpenNativeFileDialog = async () => {
    const win = window as any;
    if (!win.billmateAPI?.products?.parseImportFile) {
      fileInputRef.current?.click();
      return;
    }
    setIsBusy(true);
    setStatusNotice(null);
    setCommitResultBanner(null);
    try {
      const res = await POSBridge.products.parseImportFile({ openDialog: true });
      if (res?.canceled) return;
      if (!res?.success) {
        setStatusNotice({ type: 'error', text: res?.error || 'Could not parse selected file.' });
        return;
      }
      setLoadedFileName(res.fileName || 'Imported Sheet');
      setDetectedFormat(res.format || '');
      setFileHeaders(res.headers || []);
      setRawFileRows(res.rawRows || []);
      setColumnMapping(res.suggestedMapping || {});
      if (res.preview) {
        applyPreviewSummary(res.preview);
      } else {
        await runPreviewWithMapping(res.rawRows || [], res.suggestedMapping || {});
      }
      const map = res.suggestedMapping || {};
      setShowColumnMapper(!map.name || !map.sellingPrice || (!map.barcode && !autoGenerateMissingBarcode));
    } finally {
      setIsBusy(false);
    }
  };

  const handleDownloadSampleTemplate = async (format: 'xlsx' | 'csv') => {
    const res = await POSBridge.products.downloadImportTemplate({ format, vertical });
    if (res?.canceled) return;
    if (res?.success) {
      setStatusNotice({
        type: 'success',
        text: res.savedPath
          ? `Sample ${format.toUpperCase()} template saved to: ${res.savedPath}`
          : `Downloaded ${res.fileName || `sample.${format}`}`
      });
    } else {
      setStatusNotice({ type: 'error', text: res?.error || 'Could not save sample template.' });
    }
  };

  const handleChangeColumnMapping = async (field: ImportFieldKey, headerName: string) => {
    const nextMapping = {
      ...columnMapping,
      [field]: headerName || undefined
    };
    setColumnMapping(nextMapping);
    if (rawFileRows.length > 0) {
      await runPreviewWithMapping(rawFileRows, nextMapping);
    }
  };

  const handleInlineCellEdit = (rowId: string, field: string, nextValue: string) => {
    setEditableRows((prev) =>
      prev.map((r) => (r.rowId === rowId ? { ...r, [field]: nextValue } : r))
    );
    setHasUnvalidatedEdits(true);
  };

  const handleRemovePreviewRow = async (rowId: string) => {
    const nextRows = editableRows.filter((r) => r.rowId !== rowId);
    setEditableRows(nextRows);
    if (nextRows.length === 0) {
      setPreviewSummary({
        totalRows: 0,
        validNewCount: 0,
        validUpdateCount: 0,
        duplicateCount: 0,
        invalidCount: 0,
        readyToCommitCount: 0,
        rows: []
      });
      setHasUnvalidatedEdits(false);
    } else {
      await runPreviewOnEditableRows(nextRows);
    }
  };

  const handleCommitImport = async () => {
    if (editableRows.length === 0) return;
    setIsBusy(true);
    setStatusNotice(null);
    try {
      const res = await POSBridge.products.commitBulkImport({
        rows: editableRows,
        options: {
          storeId,
          duplicateStrategy,
          duplicateStockMode,
          autoGenerateMissingBarcode,
          source: 'FILE_IMPORT'
        }
      });

      if (!res?.success || !res.result) {
        setStatusNotice({ type: 'error', text: res?.error || 'Bulk import failed.' });
        return;
      }

      const result = res.result;
      setCommitResultBanner((prev) => ({
        succeededCount: (prev?.succeededCount || 0) + result.succeededCount,
        createdCount: (prev?.createdCount || 0) + result.createdCount,
        updatedCount: (prev?.updatedCount || 0) + result.updatedCount,
        failedCount: result.failedCount
      }));

      if (result.succeededCount > 0) {
        onImported();
      }

      if (result.failedCount === 0) {
        setEditableRows([]);
        setPreviewSummary({
          totalRows: 0,
          validNewCount: 0,
          validUpdateCount: 0,
          duplicateCount: 0,
          invalidCount: 0,
          readyToCommitCount: 0,
          rows: []
        });
        setHasUnvalidatedEdits(false);
        setStatusNotice({
          type: 'success',
          text: `Import complete: ${result.succeededCount} product(s) saved (${result.createdCount} created, ${result.updatedCount} updated) with 0 errors.`
        });
      } else {
        // Retain ONLY failed records in the editable preview table so the user can fix & re-import them right away!
        const failedValidatedRows = result.failed || [];
        const failedDupCount = failedValidatedRows.filter((r: any) => r.status === 'DUPLICATE').length;
        const failedInvCount = failedValidatedRows.length - failedDupCount;

        setEditableRows(failedValidatedRows.map((f: any) => ({ ...f.row })));
        setPreviewSummary({
          totalRows: failedValidatedRows.length,
          validNewCount: 0,
          validUpdateCount: 0,
          duplicateCount: failedDupCount,
          invalidCount: failedInvCount,
          readyToCommitCount: 0,
          rows: failedValidatedRows
        });
        setFilterTab('ALL');
        setHasUnvalidatedEdits(false);
        setStatusNotice({
          type: 'info',
          text: `Imported ${result.succeededCount} valid product(s). ${result.failedCount} failed/duplicate record(s) remain below — correct them inline and click "Re-Import Corrected Records".`
        });
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportFailedCsv = () => {
    const failedList = previewSummary?.rows || [];
    if (failedList.length === 0) return;
    const esc = (v: any) => {
      const s = String(v ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = [
      'Barcode', 'SKU', 'Product Name', 'Urdu Name', 'Category', 'Brand', 'Unit',
      'Purchase Price', 'Selling Price', 'Wholesale Price', 'Stock Quantity', 'Low Stock Alert', 'Error Details'
    ];
    const lines = [
      header.join(','),
      ...failedList.map((item: any) => {
        const r = editableRows.find((er) => er.rowId === item.rowId) || item.row;
        return [
          r.barcode, r.sku, r.name, r.urduName, r.categoryName, r.brandName, r.unit,
          r.costPrice, r.sellingPrice, r.wholesalePrice, r.stockQty, r.lowStockThreshold,
          (item.errors || []).join('; ')
        ].map(esc).join(',');
      })
    ];
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Billmate_Failed_Product_Imports.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const validatedById = new Map<string, any>();
  for (const vr of previewSummary?.rows || []) {
    validatedById.set(vr.rowId, vr);
  }

  const displayedRows = editableRows.filter((er) => {
    const meta = validatedById.get(er.rowId);
    if (!meta || filterTab === 'ALL') return true;
    if (filterTab === 'READY') return meta.status === 'VALID_NEW' || meta.status === 'VALID_UPDATE';
    if (filterTab === 'DUPLICATE') return meta.status === 'DUPLICATE';
    if (filterTab === 'INVALID') return meta.status === 'INVALID';
    return true;
  });

  const isReimportMode = Boolean(commitResultBanner && editableRows.length > 0);

  return (
    <div className="modal-overlay" style={{ zIndex: 1100, padding: '18px' }}>
      <div
        className="modal-content"
        style={{
          maxWidth: '1260px',
          width: '96vw',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden'
        }}
      >
        {/* Header */}
        <div
          className="modal-header"
          style={{
            padding: '15px 22px',
            borderBottom: '1px solid var(--border-subtle)',
            backgroundColor: 'var(--bg-surface)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '10px',
                backgroundColor: 'rgba(99, 102, 241, 0.14)',
                border: '1px solid rgba(99, 102, 241, 0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <FileSpreadsheet size={20} color="var(--accent-indigo)" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: 'var(--text-primary)' }}>
                Bulk Product Import via Excel (.xlsx, .xls) & CSV
              </h2>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Auto-map columns, validate required fields & barcode uniqueness, preview records, and fix failed rows inline.
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ height: '34px', padding: '0 12px', fontSize: '11.5px' }}
              onClick={() => handleDownloadSampleTemplate('xlsx')}
            >
              <Download size={13} />
              <span>Sample Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ height: '34px', padding: '0 12px', fontSize: '11.5px' }}
              onClick={() => handleDownloadSampleTemplate('csv')}
            >
              <Download size={13} />
              <span>Sample CSV (.csv)</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
            >
              <X size={19} />
            </button>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleBrowserFileSelected(f);
          }}
        />

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 22px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Status / Template Saved Notice */}
          {statusNotice && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: '10px',
                fontSize: '12px',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                backgroundColor:
                  statusNotice.type === 'success'
                    ? 'rgba(16, 185, 129, 0.13)'
                    : statusNotice.type === 'error'
                    ? 'rgba(239, 68, 68, 0.13)'
                    : 'rgba(6, 182, 212, 0.12)',
                border: `1px solid ${
                  statusNotice.type === 'success'
                    ? 'rgba(16, 185, 129, 0.35)'
                    : statusNotice.type === 'error'
                    ? 'rgba(239, 68, 68, 0.35)'
                    : 'rgba(6, 182, 212, 0.32)'
                }`,
                color:
                  statusNotice.type === 'success'
                    ? 'var(--accent-emerald)'
                    : statusNotice.type === 'error'
                    ? 'var(--accent-rose)'
                    : 'var(--accent-cyan)'
              }}
            >
              {statusNotice.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
              <span>{statusNotice.text}</span>
            </div>
          )}

          {/* Post-Import Results Banner */}
          {commitResultBanner && (
            <div
              style={{
                padding: '12px 16px',
                borderRadius: '11px',
                backgroundColor: 'var(--bg-surface-elevated)',
                border: '1px solid var(--border-accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '14px',
                flexWrap: 'wrap'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap', fontSize: '12.5px' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--accent-emerald)', fontWeight: 800 }}>
                  <CheckCircle2 size={16} />
                  Successful Imports: {commitResultBanner.succeededCount} ({commitResultBanner.createdCount} new, {commitResultBanner.updatedCount} updated)
                </span>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    color: commitResultBanner.failedCount > 0 ? 'var(--accent-rose)' : 'var(--text-muted)',
                    fontWeight: 700
                  }}
                >
                  <AlertTriangle size={15} />
                  Failed / Pending Correction: {editableRows.length}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {editableRows.length > 0 && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ height: '30px', padding: '0 11px', fontSize: '11px' }}
                    onClick={handleExportFailedCsv}
                  >
                    <Download size={12} />
                    <span>Export Failed Rows (.csv)</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ height: '30px', padding: '0 11px', fontSize: '11px' }}
                  onClick={resetAll}
                >
                  <RotateCcw size={12} />
                  <span>Import Another File</span>
                </button>
              </div>
            </div>
          )}

          {/* Step 1: Upload Dropzone when no file is active */}
          {!loadedFileName ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleBrowserFileSelected(file);
              }}
              style={{
                border: `2px dashed ${isDragging ? 'var(--accent-indigo)' : 'var(--border-subtle)'}`,
                borderRadius: '14px',
                padding: '52px 24px',
                textAlign: 'center',
                backgroundColor: isDragging ? 'rgba(99, 102, 241, 0.07)' : 'var(--bg-card)',
                transition: 'all 0.15s ease'
              }}
            >
              <Upload size={40} color="var(--accent-indigo)" style={{ marginBottom: '12px' }} />
              <div style={{ fontSize: '15.5px', fontWeight: 800, color: 'var(--text-primary)', marginBottom: '6px' }}>
                Drop your Excel (.xlsx, .xls) or CSV (.csv) product sheet here
              </div>
              <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)', maxWidth: '540px', margin: '0 auto 18px', lineHeight: 1.5 }}>
                Columns are matched automatically to Product Name, Barcode, SKU, Category, Purchase Price, Selling Price, and Stock Quantity. You can preview and edit every record before saving.
              </div>
              <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={isBusy}
                  onClick={handleOpenNativeFileDialog}
                  style={{ padding: '10px 20px', fontWeight: 700 }}
                >
                  <FileSpreadsheet size={15} />
                  <span>{isBusy ? 'Reading Spreadsheet...' : 'Choose Excel or CSV File'}</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => handleDownloadSampleTemplate('xlsx')}
                  style={{ padding: '10px 16px' }}
                >
                  <Download size={14} />
                  <span>Download Sample .xlsx</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Active File Toolbar, Duplicate Handling Options & Column Mapper Toggle */}
              <div
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '11px',
                  padding: '12px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <span
                    style={{
                      padding: '4px 10px',
                      borderRadius: '7px',
                      backgroundColor: 'var(--accent-soft)',
                      color: 'var(--accent-text)',
                      border: '1px solid var(--border-accent)',
                      fontSize: '11.5px',
                      fontWeight: 700
                    }}
                  >
                    {loadedFileName} ({detectedFormat || 'SHEET'})
                  </span>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ height: '32px', padding: '0 11px', fontSize: '11.5px' }}
                    onClick={() => setShowColumnMapper((v) => !v)}
                  >
                    <Sliders size={13} />
                    <span>{showColumnMapper ? 'Hide Column Mapping' : `Column Mapping (${Object.values(columnMapping).filter(Boolean).length} matched)`}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ height: '32px', padding: '0 11px', fontSize: '11.5px' }}
                    onClick={handleOpenNativeFileDialog}
                  >
                    <Upload size={13} />
                    <span>Change File</span>
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <select
                    className="form-select"
                    style={{ height: '32px', fontSize: '11.5px', width: '245px' }}
                    value={duplicateStrategy}
                    onChange={async (e) => {
                      const next = e.target.value as 'REJECT_DUPLICATES' | 'UPDATE_EXISTING';
                      setDuplicateStrategy(next);
                      await runPreviewOnEditableRows(editableRows, { dupStrategy: next });
                    }}
                  >
                    <option value="REJECT_DUPLICATES">Existing Barcodes: Flag as Duplicate</option>
                    <option value="UPDATE_EXISTING">Existing Barcodes: Update Product & Stock</option>
                  </select>

                  {duplicateStrategy === 'UPDATE_EXISTING' && (
                    <select
                      className="form-select"
                      style={{ height: '32px', fontSize: '11.5px', width: '175px' }}
                      value={duplicateStockMode}
                      onChange={async (e) => {
                        const next = e.target.value as 'ADD_TO_EXISTING' | 'REPLACE_STOCK';
                        setDuplicateStockMode(next);
                        await runPreviewOnEditableRows(editableRows, { dupStockMode: next });
                      }}
                    >
                      <option value="ADD_TO_EXISTING">Add to Current Stock</option>
                      <option value="REPLACE_STOCK">Overwrite Stock Qty</option>
                    </select>
                  )}

                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      fontSize: '11.5px',
                      color: 'var(--text-secondary)',
                      cursor: 'pointer'
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={autoGenerateMissingBarcode}
                      onChange={async (e) => {
                        const next = e.target.checked;
                        setAutoGenerateMissingBarcode(next);
                        await runPreviewOnEditableRows(editableRows, { autoGenBc: next });
                      }}
                    />
                    <span>Auto-generate blank barcodes</span>
                  </label>
                </div>
              </div>

              {/* Collapsible Column Mapping Grid */}
              {showColumnMapper && fileHeaders.length > 0 && (
                <div
                  style={{
                    backgroundColor: 'var(--bg-surface-elevated)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '11px',
                    padding: '14px 16px'
                  }}
                >
                  <div style={{ fontSize: '12.5px', fontWeight: 800, marginBottom: '10px', color: 'var(--text-primary)' }}>
                    Automatic File Column Mapping (Adjust any column below to re-map spreadsheet data)
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '10px' }}>
                    {MAPPABLE_FIELDS.map((field) => {
                      const mappedCol = columnMapping[field.key] || '';
                      return (
                        <div key={field.key}>
                          <label className="form-label" style={{ fontSize: '10.5px', marginBottom: '3px', display: 'flex', justifyContent: 'space-between' }}>
                            <span>
                              {field.label} {field.required ? '*' : ''}
                            </span>
                            {mappedCol && <span style={{ color: 'var(--accent-emerald)' }}>Matched</span>}
                          </label>
                          <select
                            className="form-select"
                            style={{ height: '32px', fontSize: '11.5px' }}
                            value={mappedCol}
                            onChange={(e) => handleChangeColumnMapping(field.key, e.target.value)}
                          >
                            <option value="">-- Not Mapped --</option>
                            {fileHeaders.map((h) => (
                              <option key={h} value={h}>
                                {h}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Validation Summary Filter Pills + Re-Validate Button */}
              {previewSummary && editableRows.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    {[
                      { id: 'ALL', label: `All Rows (${editableRows.length})`, color: 'var(--text-primary)' },
                      {
                        id: 'READY',
                        label: `Valid & Ready (${previewSummary.readyToCommitCount})`,
                        color: 'var(--accent-emerald)'
                      },
                      {
                        id: 'DUPLICATE',
                        label: `Duplicates (${previewSummary.duplicateCount})`,
                        color: '#f59e0b'
                      },
                      {
                        id: 'INVALID',
                        label: `Invalid / Missing Fields (${previewSummary.invalidCount})`,
                        color: 'var(--accent-rose)'
                      }
                    ].map((tab) => {
                      const active = filterTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setFilterTab(tab.id as any)}
                          style={{
                            height: '32px',
                            padding: '0 13px',
                            borderRadius: '8px',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface-elevated)',
                            color: active ? 'var(--accent-text)' : tab.color,
                            border: active ? '1px solid var(--border-accent)' : '1px solid var(--border-subtle)'
                          }}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    className="btn-secondary"
                    style={{
                      height: '32px',
                      padding: '0 13px',
                      fontSize: '11.5px',
                      borderColor: hasUnvalidatedEdits ? 'var(--accent-cyan)' : undefined,
                      color: hasUnvalidatedEdits ? 'var(--accent-cyan)' : undefined
                    }}
                    disabled={isBusy}
                    onClick={() => runPreviewOnEditableRows(editableRows)}
                  >
                    <RefreshCw size={13} />
                    <span>{hasUnvalidatedEdits ? 'Re-Validate Inline Edits' : 'Re-Validate Preview'}</span>
                  </button>
                </div>
              )}

              {/* Editable Preview Table */}
              {editableRows.length > 0 && (
                <div className="table-container" style={{ maxHeight: '420px', overflowY: 'auto' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th style={{ width: '58px' }}>Row</th>
                        <th style={{ width: '98px' }}>Validation</th>
                        <th style={{ width: '150px' }}>Barcode *</th>
                        <th style={{ width: '120px' }}>SKU</th>
                        <th style={{ minWidth: '200px' }}>Product Name *</th>
                        <th style={{ width: '135px' }}>Category</th>
                        <th style={{ width: '95px' }}>Unit</th>
                        <th style={{ width: '110px' }}>Cost (PKR)</th>
                        <th style={{ width: '115px' }}>Sell (PKR) *</th>
                        <th style={{ width: '95px' }}>Stock Qty</th>
                        <th style={{ width: '44px', textAlign: 'center' }}>Del</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayedRows.map((r) => {
                        const v = validatedById.get(r.rowId);
                        const status = v?.status || 'VALID_NEW';
                        const errors: string[] = v?.errors || [];
                        const warnings: string[] = v?.warnings || [];
                        const isReady = status === 'VALID_NEW' || status === 'VALID_UPDATE';

                        return (
                          <React.Fragment key={r.rowId}>
                            <tr
                              style={{
                                backgroundColor:
                                  status === 'INVALID'
                                    ? 'rgba(239, 68, 68, 0.06)'
                                    : status === 'DUPLICATE'
                                    ? 'rgba(245, 158, 11, 0.07)'
                                    : undefined
                              }}
                            >
                              <td className="mono" style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                                #{r.rowNumber}
                              </td>
                              <td>
                                <span
                                  style={{
                                    fontSize: '10px',
                                    fontWeight: 800,
                                    padding: '3px 7px',
                                    borderRadius: '6px',
                                    whiteSpace: 'nowrap',
                                    backgroundColor:
                                      status === 'VALID_NEW'
                                        ? 'rgba(16, 185, 129, 0.14)'
                                        : status === 'VALID_UPDATE'
                                        ? 'rgba(6, 182, 212, 0.14)'
                                        : status === 'DUPLICATE'
                                        ? 'rgba(245, 158, 11, 0.16)'
                                        : 'rgba(239, 68, 68, 0.15)',
                                    color:
                                      status === 'VALID_NEW'
                                        ? 'var(--accent-emerald)'
                                        : status === 'VALID_UPDATE'
                                        ? 'var(--accent-cyan)'
                                        : status === 'DUPLICATE'
                                        ? '#f59e0b'
                                        : 'var(--accent-rose)'
                                  }}
                                >
                                  {status === 'VALID_NEW'
                                    ? 'READY (NEW)'
                                    : status === 'VALID_UPDATE'
                                    ? 'READY (UPD)'
                                    : status === 'DUPLICATE'
                                    ? 'DUPLICATE'
                                    : 'INVALID'}
                                </span>
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="form-input mono"
                                  style={{ height: '30px', fontSize: '11.5px', padding: '0 7px' }}
                                  value={r.barcode}
                                  onChange={(e) => handleInlineCellEdit(r.rowId, 'barcode', e.target.value)}
                                />
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="form-input mono"
                                  style={{ height: '30px', fontSize: '11.5px', padding: '0 7px' }}
                                  value={r.sku}
                                  onChange={(e) => handleInlineCellEdit(r.rowId, 'sku', e.target.value)}
                                />
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="form-input"
                                  style={{ height: '30px', fontSize: '12px', padding: '0 7px' }}
                                  value={r.name}
                                  onChange={(e) => handleInlineCellEdit(r.rowId, 'name', e.target.value)}
                                />
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="form-input"
                                  style={{ height: '30px', fontSize: '12px', padding: '0 7px' }}
                                  value={r.categoryName}
                                  onChange={(e) => handleInlineCellEdit(r.rowId, 'categoryName', e.target.value)}
                                />
                              </td>
                              <td>
                                <select
                                  className="form-select"
                                  style={{ height: '30px', fontSize: '11px', padding: '0 5px' }}
                                  value={UNIT_OPTIONS.includes((r.unit || '').toUpperCase()) ? r.unit.toUpperCase() : 'PIECE'}
                                  onChange={(e) => handleInlineCellEdit(r.rowId, 'unit', e.target.value)}
                                >
                                  {UNIT_OPTIONS.map((u) => (
                                    <option key={u} value={u}>
                                      {u}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="form-input mono"
                                  style={{ height: '30px', fontSize: '11.5px', padding: '0 7px', textAlign: 'right' }}
                                  value={r.costPrice}
                                  onChange={(e) => handleInlineCellEdit(r.rowId, 'costPrice', e.target.value)}
                                />
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="form-input mono"
                                  style={{ height: '30px', fontSize: '11.5px', padding: '0 7px', textAlign: 'right' }}
                                  value={r.sellingPrice}
                                  onChange={(e) => handleInlineCellEdit(r.rowId, 'sellingPrice', e.target.value)}
                                />
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="form-input mono"
                                  style={{ height: '30px', fontSize: '11.5px', padding: '0 7px', textAlign: 'right' }}
                                  value={r.stockQty}
                                  onChange={(e) => handleInlineCellEdit(r.rowId, 'stockQty', e.target.value)}
                                />
                              </td>
                              <td style={{ textAlign: 'center' }}>
                                <button
                                  type="button"
                                  onClick={() => handleRemovePreviewRow(r.rowId)}
                                  style={{ background: 'none', border: 'none', color: 'var(--accent-rose)', cursor: 'pointer', padding: '3px' }}
                                  title="Remove row from import"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </td>
                            </tr>
                            {(!isReady || warnings.length > 0) && (errors.length > 0 || warnings.length > 0) && (
                              <tr
                                style={{
                                  backgroundColor:
                                    errors.length > 0 ? 'rgba(239, 68, 68, 0.05)' : 'rgba(6, 182, 212, 0.04)'
                                }}
                              >
                                <td
                                  colSpan={11}
                                  style={{
                                    padding: '3px 14px 7px',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    color:
                                      status === 'DUPLICATE'
                                        ? '#f59e0b'
                                        : errors.length > 0
                                        ? 'var(--accent-rose)'
                                        : 'var(--accent-cyan)'
                                  }}
                                >
                                  {[...errors, ...warnings].join(' • ')}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '14px 22px',
            borderTop: '1px solid var(--border-subtle)',
            backgroundColor: 'var(--bg-surface)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap'
          }}
        >
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
            {previewSummary && editableRows.length > 0 ? (
              <span>
                Ready to Save: <strong style={{ color: 'var(--accent-emerald)' }}>{previewSummary.readyToCommitCount}</strong>
                {' • '}
                Duplicates: <strong style={{ color: '#f59e0b' }}>{previewSummary.duplicateCount}</strong>
                {' • '}
                Invalid: <strong style={{ color: 'var(--accent-rose)' }}>{previewSummary.invalidCount}</strong>
                {hasUnvalidatedEdits ? ' (Inline edits ready to validate & import)' : ''}
              </span>
            ) : (
              <span>Supported formats: Microsoft Excel (.xlsx, .xls) and CSV (.csv)</span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button type="button" className="btn-secondary" onClick={onClose} disabled={isBusy}>
              Close
            </button>
            {editableRows.length > 0 && (
              <button
                type="button"
                className="btn-primary"
                disabled={isBusy || (!hasUnvalidatedEdits && (previewSummary?.readyToCommitCount || 0) === 0)}
                onClick={handleCommitImport}
                style={{ padding: '9px 20px', fontWeight: 700 }}
              >
                {isBusy ? <RefreshCw size={15} /> : <ArrowRight size={15} />}
                <span>
                  {isBusy
                    ? 'Importing Products...'
                    : isReimportMode
                    ? `Validate & Re-Import Corrected Records (${editableRows.length})`
                    : hasUnvalidatedEdits
                    ? `Validate & Import Products (${editableRows.length})`
                    : `Import Valid Products (${previewSummary?.readyToCommitCount || 0})`}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

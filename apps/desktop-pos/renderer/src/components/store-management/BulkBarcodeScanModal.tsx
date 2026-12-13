import React, { useState, useRef, useEffect } from 'react';
import {
  Scan,
  Barcode,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  X,
  Save,
  RefreshCw,
  Edit3
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import { useBarcodeScannerGun } from '../../hooks/useBarcodeScannerGun.ts';

interface BulkBarcodeScanModalProps {
  isOpen: boolean;
  onClose: () => void;
  storeId?: string;
  categories: any[];
  initialBarcode?: string | null;
  onSaved: () => void;
  onOpenExistingInEditor?: (product: any) => void;
}

interface ScannedDraftRow {
  rowId: string;
  mode: 'NEW' | 'UPDATE_EXISTING';
  barcode: string;
  sku: string;
  name: string;
  urduName: string;
  categoryName: string;
  unit: string;
  costPrice: string;
  sellingPrice: string;
  stockQty: string;
  lowStockThreshold: string;
  existingStock?: number;
  errors: string[];
}

const UNIT_OPTIONS = ['PIECE', 'PACK', 'BOX', 'BOTTLE', 'KG', 'GRAM', 'LITER', 'DOZEN', 'METER'];

export const BulkBarcodeScanModal: React.FC<BulkBarcodeScanModalProps> = ({
  isOpen,
  onClose,
  storeId,
  categories,
  initialBarcode,
  onSaved,
  onOpenExistingInEditor
}) => {
  const [rows, setRows] = useState<ScannedDraftRow[]>([]);
  const [manualBarcodeInput, setManualBarcodeInput] = useState('');
  const [defaultCategoryName, setDefaultCategoryName] = useState<string>(categories[0]?.name || 'General');
  const [defaultUnit, setDefaultUnit] = useState<string>('PIECE');
  const [defaultLowStock, setDefaultLowStock] = useState<string>('10');
  const [existingScanBehavior, setExistingScanBehavior] = useState<'WARN_ONLY' | 'QUEUE_RESTOCK'>('WARN_ONLY');

  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'warning' | 'error' | 'info';
    message: string;
    existingProduct?: any;
  } | null>(null);
  const [isCommitting, setIsCommitting] = useState(false);
  const [totalCommittedInSession, setTotalCommittedInSession] = useState(0);

  const nameInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const consumedInitialBarcodeRef = useRef<string | null>(null);

  useEffect(() => {
    if (categories.length > 0 && (!defaultCategoryName || defaultCategoryName === 'General')) {
      setDefaultCategoryName(categories[0].name);
    }
  }, [categories]);

  const processIncomingBarcode = async (rawCode: string) => {
    const code = (rawCode || '').trim();
    if (!code) return;

    // 1. Check if barcode is already queued in the current bulk scan batch
    let matchedExistingQueueRowId: string | null = null;
    let updatedQueuedQty = 0;

    setRows((prev) => {
      const idx = prev.findIndex((r) => r.barcode.toUpperCase() === code.toUpperCase());
      if (idx >= 0) {
        matchedExistingQueueRowId = prev[idx].rowId;
        const currentQ = Number(prev[idx].stockQty) || 0;
        updatedQueuedQty = currentQ + 1;
        const copy = [...prev];
        copy[idx] = {
          ...copy[idx],
          stockQty: String(updatedQueuedQty)
        };
        return copy;
      }
      return prev;
    });

    if (matchedExistingQueueRowId) {
      setHighlightedRowId(matchedExistingQueueRowId);
      setFeedbackBanner({
        type: 'info',
        message: `Barcode "${code}" is already in this batch — incremented Stock Quantity to ${updatedQueuedQty}.`
      });
      return;
    }

    // 2. Check if barcode already exists in the active store SQLite catalog
    try {
      const existing = await POSBridge.products.lookupBarcode(code, storeId);
      if (existing) {
        if ((existing as any).variantId) {
          setFeedbackBanner({
            type: 'warning',
            message: `Barcode "${code}" already belongs to variant "${existing.name}" (Stock: ${existing.currentStock ?? 0}). Duplicate product creation prevented.`
          });
          return;
        }

        if (existingScanBehavior === 'QUEUE_RESTOCK') {
          const restockRowId = `scan_upd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const newUpdRow: ScannedDraftRow = {
            rowId: restockRowId,
            mode: 'UPDATE_EXISTING',
            barcode: existing.barcode || code,
            sku: existing.sku || '',
            name: existing.name || '',
            urduName: (existing as any).urduName || '',
            categoryName: (existing as any).categoryName || defaultCategoryName,
            unit: existing.unit || defaultUnit,
            costPrice: String(Money.toRupees(existing.costPriceCents || 0)),
            sellingPrice: String(Money.toRupees(existing.sellingPriceCents || 0)),
            stockQty: '1',
            lowStockThreshold: String((existing as any).lowStockThreshold ?? defaultLowStock),
            existingStock: existing.currentStock ?? 0,
            errors: []
          };
          setRows((prev) => [newUpdRow, ...prev]);
          setHighlightedRowId(restockRowId);
          setFeedbackBanner({
            type: 'info',
            message: `Existing product "${existing.name}" (Current Stock: ${existing.currentStock ?? 0}) queued for +1 restock / price update.`
          });
        } else {
          setFeedbackBanner({
            type: 'warning',
            message: `Duplicate prevented: Barcode "${code}" already exists as "${existing.name}" (SKU: ${existing.sku}, Current Stock: ${existing.currentStock ?? 0}).`,
            existingProduct: existing
          });
        }
        return;
      }
    } catch {
      // Proceed as new barcode if lookup unavailable
    }

    // 3. Brand new barcode -> append editable row in continuous scan queue
    const newRowId = `scan_new_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const suffix = code.replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() || String(rows.length + 1).padStart(4, '0');
    const newRow: ScannedDraftRow = {
      rowId: newRowId,
      mode: 'NEW',
      barcode: code,
      sku: `SKU-${suffix}`,
      name: '',
      urduName: '',
      categoryName: defaultCategoryName || 'General',
      unit: defaultUnit || 'PIECE',
      costPrice: '0',
      sellingPrice: '',
      stockQty: '1',
      lowStockThreshold: defaultLowStock || '10',
      errors: []
    };

    setRows((prev) => [newRow, ...prev]);
    setHighlightedRowId(newRowId);
    setFeedbackBanner({
      type: 'success',
      message: `Captured new barcode "${code}". Keep scanning more items or fill product details below.`
    });
  };

  useEffect(() => {
    if (isOpen && initialBarcode && consumedInitialBarcodeRef.current !== initialBarcode) {
      consumedInitialBarcodeRef.current = initialBarcode;
      processIncomingBarcode(initialBarcode);
    }
    if (!isOpen) {
      consumedInitialBarcodeRef.current = null;
    }
  }, [isOpen, initialBarcode]);

  const { isScannerArmed, lastScannedCode, lastScannedAt } = useBarcodeScannerGun({
    enabled: isOpen && !isCommitting,
    interceptHardwareBurstInInputs: true,
    onScan: (code) => {
      processIncomingBarcode(code);
    }
  });

  if (!isOpen) return null;

  const handleManualBarcodeAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualBarcodeInput.trim()) return;
    const code = manualBarcodeInput.trim();
    setManualBarcodeInput('');
    await processIncomingBarcode(code);
  };

  const handleQueueExistingForUpdate = (existing: any) => {
    if (!existing) return;
    const code = existing.barcode;
    if (rows.some((r) => r.barcode.toUpperCase() === String(code).toUpperCase())) {
      setFeedbackBanner({
        type: 'info',
        message: `"${existing.name}" is already in the queue below.`
      });
      return;
    }
    const rowId = `scan_upd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setRows((prev) => [
      {
        rowId,
        mode: 'UPDATE_EXISTING',
        barcode: existing.barcode,
        sku: existing.sku || '',
        name: existing.name || '',
        urduName: existing.urduName || '',
        categoryName: existing.categoryName || defaultCategoryName,
        unit: existing.unit || defaultUnit,
        costPrice: String(Money.toRupees(existing.costPriceCents || 0)),
        sellingPrice: String(Money.toRupees(existing.sellingPriceCents || 0)),
        stockQty: '1',
        lowStockThreshold: String(existing.lowStockThreshold ?? defaultLowStock),
        existingStock: existing.currentStock ?? 0,
        errors: []
      },
      ...prev
    ]);
    setHighlightedRowId(rowId);
    setFeedbackBanner({
      type: 'info',
      message: `Added "${existing.name}" to batch for stock/price update (+1 Stock).`
    });
  };

  const updateRowField = (rowId: string, field: keyof ScannedDraftRow, value: string) => {
    setRows((prev) =>
      prev.map((r) =>
        r.rowId === rowId
          ? {
              ...r,
              [field]: value,
              errors: []
            }
          : r
      )
    );
  };

  const removeRow = (rowId: string) => {
    setRows((prev) => prev.filter((r) => r.rowId !== rowId));
  };

  const handleCommitAll = async () => {
    if (rows.length === 0) return;

    // Client-side quick check before DB commit
    let hasValidationError = false;
    const checkedRows = rows.map((r) => {
      const errs: string[] = [];
      if (!r.barcode.trim()) errs.push('Barcode is required.');
      if (!r.name.trim()) errs.push('Enter Product Name.');
      const sellNum = Number(String(r.sellingPrice).replace(/,/g, ''));
      if (String(r.sellingPrice).trim() === '' || !Number.isFinite(sellNum) || sellNum < 0) {
        errs.push('Enter valid Selling Price (>= 0).');
      }
      const costNum = String(r.costPrice).trim() === '' ? 0 : Number(String(r.costPrice).replace(/,/g, ''));
      if (!Number.isFinite(costNum) || costNum < 0) {
        errs.push('Purchase Price must be >= 0.');
      }
      const qtyNum = String(r.stockQty).trim() === '' ? 0 : Number(String(r.stockQty).replace(/,/g, ''));
      if (!Number.isFinite(qtyNum) || qtyNum < 0) {
        errs.push('Stock Qty must be >= 0.');
      }
      if (errs.length > 0) hasValidationError = true;
      return { ...r, errors: errs };
    });

    setRows(checkedRows);
    if (hasValidationError) {
      const firstFailed = checkedRows.find((r) => r.errors.length > 0);
      if (firstFailed && nameInputRefs.current[firstFailed.rowId]) {
        nameInputRefs.current[firstFailed.rowId]?.focus();
      }
      setFeedbackBanner({
        type: 'error',
        message: 'Please complete the highlighted required fields (Product Name and Selling Price) before saving.'
      });
      return;
    }

    setIsCommitting(true);
    try {
      const newProductRows = checkedRows.filter((r) => r.mode === 'NEW');
      const updateProductRows = checkedRows.filter((r) => r.mode === 'UPDATE_EXISTING');

      let totalSucceeded = 0;
      const failedById = new Map<string, string[]>();

      if (newProductRows.length > 0) {
        const resNew = await POSBridge.products.commitBulkImport({
          rows: newProductRows.map((r, idx) => ({
            rowId: r.rowId,
            rowNumber: idx + 1,
            barcode: r.barcode,
            sku: r.sku,
            name: r.name,
            urduName: r.urduName,
            categoryName: r.categoryName,
            brandName: '',
            unit: r.unit,
            costPrice: r.costPrice || '0',
            sellingPrice: r.sellingPrice,
            wholesalePrice: '',
            stockQty: r.stockQty || '0',
            lowStockThreshold: r.lowStockThreshold || '10',
            rackLocation: '',
            description: '',
            fabric: ''
          })),
          options: {
            storeId,
            duplicateStrategy: 'REJECT_DUPLICATES',
            source: 'BARCODE_SCANNER'
          }
        });

        if (resNew?.success && resNew.result) {
          totalSucceeded += resNew.result.succeededCount;
          for (const f of resNew.result.failed || []) {
            failedById.set(f.rowId, f.errors || ['Failed to save row.']);
          }
        } else {
          setFeedbackBanner({
            type: 'error',
            message: resNew?.error || 'Failed to save scanned products.'
          });
          return;
        }
      }

      if (updateProductRows.length > 0) {
        const resUpd = await POSBridge.products.commitBulkImport({
          rows: updateProductRows.map((r, idx) => ({
            rowId: r.rowId,
            rowNumber: idx + 1,
            barcode: r.barcode,
            sku: r.sku,
            name: r.name,
            urduName: r.urduName,
            categoryName: r.categoryName,
            brandName: '',
            unit: r.unit,
            costPrice: r.costPrice || '0',
            sellingPrice: r.sellingPrice,
            wholesalePrice: '',
            stockQty: r.stockQty || '0',
            lowStockThreshold: r.lowStockThreshold || '10',
            rackLocation: '',
            description: '',
            fabric: ''
          })),
          options: {
            storeId,
            duplicateStrategy: 'UPDATE_EXISTING',
            duplicateStockMode: 'ADD_TO_EXISTING',
            source: 'BARCODE_SCANNER'
          }
        });

        if (resUpd?.success && resUpd.result) {
          totalSucceeded += resUpd.result.succeededCount;
          for (const f of resUpd.result.failed || []) {
            failedById.set(f.rowId, f.errors || ['Failed to update row.']);
          }
        }
      }

      if (totalSucceeded > 0) {
        setTotalCommittedInSession((prev) => prev + totalSucceeded);
        onSaved();
      }

      if (failedById.size === 0) {
        setRows([]);
        setFeedbackBanner({
          type: 'success',
          message: `Saved ${totalSucceeded} scanned product(s) to catalog & POS inventory. Scanner remains armed for your next batch.`
        });
      } else {
        setRows((prev) =>
          prev
            .filter((r) => failedById.has(r.rowId))
            .map((r) => ({
              ...r,
              errors: failedById.get(r.rowId) || ['Validation error']
            }))
        );
        setFeedbackBanner({
          type: 'warning',
          message: `Saved ${totalSucceeded} product(s). ${failedById.size} row(s) require correction below.`
        });
      }
    } finally {
      setIsCommitting(false);
    }
  };

  const datalistId = 'billmate-bulk-scan-categories';

  return (
    <div className="modal-overlay" style={{ zIndex: 1100, padding: '20px' }}>
      <div
        className="modal-content"
        style={{
          maxWidth: '1220px',
          width: '96vw',
          maxHeight: '90vh',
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
            padding: '16px 22px',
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
                backgroundColor: 'rgba(6, 182, 212, 0.14)',
                border: '1px solid rgba(6, 182, 212, 0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Scan size={20} color="var(--accent-cyan)" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: 'var(--text-primary)' }}>
                Bulk Product Entry via Barcode Scanner
              </h2>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Hands-free USB & Bluetooth scan-gun capture — scan multiple barcodes continuously without clicking any input field.
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: '20px',
                fontSize: '11.5px',
                fontWeight: 700,
                backgroundColor: isScannerArmed ? 'rgba(16, 185, 129, 0.14)' : 'var(--bg-surface-elevated)',
                color: isScannerArmed ? 'var(--accent-emerald)' : 'var(--text-muted)',
                border: `1px solid ${isScannerArmed ? 'rgba(16, 185, 129, 0.35)' : 'var(--border-subtle)'}`
              }}
            >
              <Scan size={13} />
              <span>
                {lastScannedCode && Date.now() - lastScannedAt < 4000
                  ? `Captured: ${lastScannedCode}`
                  : 'Scanner Armed (Continuous Mode)'}
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                padding: '4px'
              }}
            >
              <X size={19} />
            </button>
          </div>
        </div>

        {/* Top Controls: Manual Barcode Entry + Quick Defaults */}
        <div
          style={{
            padding: '12px 22px',
            backgroundColor: 'var(--bg-surface-elevated)',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'end',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap'
          }}
        >
          <form onSubmit={handleManualBarcodeAdd} style={{ display: 'flex', alignItems: 'end', gap: '8px', flex: '1 1 300px' }}>
            <div style={{ flex: 1, minWidth: '210px' }}>
              <label className="form-label" style={{ fontSize: '10.5px', marginBottom: '4px' }}>
                Scan with Gun Anywhere OR Type Barcode Manually
              </label>
              <div style={{ position: 'relative' }}>
                <Barcode
                  size={15}
                  color="var(--accent-cyan)"
                  style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
                />
                <input
                  type="text"
                  data-barcode-input="true"
                  placeholder="Pull scanner trigger or type barcode + Enter..."
                  className="form-input mono"
                  style={{ paddingLeft: '32px', height: '36px', fontSize: '12px' }}
                  value={manualBarcodeInput}
                  onChange={(e) => setManualBarcodeInput(e.target.value)}
                />
              </div>
            </div>
            <button type="submit" className="btn-secondary" style={{ height: '36px', padding: '0 14px', fontSize: '12px' }}>
              <Plus size={14} />
              <span>Add Code</span>
            </button>
          </form>

          {/* Defaults applied to newly scanned barcodes */}
          <div style={{ display: 'flex', alignItems: 'end', gap: '10px', flexWrap: 'wrap' }}>
            <div>
              <label className="form-label" style={{ fontSize: '10.5px', marginBottom: '4px' }}>
                Default Category
              </label>
              <input
                list={datalistId}
                type="text"
                className="form-input"
                style={{ width: '150px', height: '36px', fontSize: '12px' }}
                value={defaultCategoryName}
                onChange={(e) => setDefaultCategoryName(e.target.value)}
              />
            </div>

            <div>
              <label className="form-label" style={{ fontSize: '10.5px', marginBottom: '4px' }}>
                Default Unit
              </label>
              <select
                className="form-select"
                style={{ width: '105px', height: '36px', fontSize: '12px' }}
                value={defaultUnit}
                onChange={(e) => setDefaultUnit(e.target.value)}
              >
                {UNIT_OPTIONS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="form-label" style={{ fontSize: '10.5px', marginBottom: '4px' }}>
                When Barcode Exists in DB
              </label>
              <select
                className="form-select"
                style={{ width: '215px', height: '36px', fontSize: '12px' }}
                value={existingScanBehavior}
                onChange={(e) => setExistingScanBehavior(e.target.value as any)}
              >
                <option value="WARN_ONLY">Prevent Duplicate & Alert</option>
                <option value="QUEUE_RESTOCK">Queue Stock (+1) & Price Update</option>
              </select>
            </div>
          </div>
        </div>

        <datalist id={datalistId}>
          {categories.map((c) => (
            <option key={c.id} value={c.name} />
          ))}
        </datalist>

        {/* Live Feedback Banner */}
        {feedbackBanner && (
          <div
            style={{
              margin: '12px 22px 0',
              padding: '10px 14px',
              borderRadius: '10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
              fontSize: '12px',
              fontWeight: 600,
              backgroundColor:
                feedbackBanner.type === 'success'
                  ? 'rgba(16, 185, 129, 0.13)'
                  : feedbackBanner.type === 'warning'
                  ? 'rgba(245, 158, 11, 0.14)'
                  : feedbackBanner.type === 'error'
                  ? 'rgba(239, 68, 68, 0.13)'
                  : 'rgba(6, 182, 212, 0.12)',
              border: `1px solid ${
                feedbackBanner.type === 'success'
                  ? 'rgba(16, 185, 129, 0.35)'
                  : feedbackBanner.type === 'warning'
                  ? 'rgba(245, 158, 11, 0.35)'
                  : feedbackBanner.type === 'error'
                  ? 'rgba(239, 68, 68, 0.35)'
                  : 'rgba(6, 182, 212, 0.32)'
              }`,
              color:
                feedbackBanner.type === 'success'
                  ? 'var(--accent-emerald)'
                  : feedbackBanner.type === 'warning'
                  ? '#f59e0b'
                  : feedbackBanner.type === 'error'
                  ? 'var(--accent-rose)'
                  : 'var(--accent-cyan)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {feedbackBanner.type === 'success' ? (
                <CheckCircle2 size={16} />
              ) : feedbackBanner.type === 'warning' ? (
                <AlertTriangle size={16} />
              ) : (
                <AlertCircle size={16} />
              )}
              <span>{feedbackBanner.message}</span>
            </div>

            {feedbackBanner.existingProduct && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ height: '28px', padding: '0 10px', fontSize: '11px' }}
                  onClick={() => handleQueueExistingForUpdate(feedbackBanner.existingProduct)}
                >
                  <Plus size={12} />
                  <span>Queue +1 Restock / Update</span>
                </button>
                {onOpenExistingInEditor && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ height: '28px', padding: '0 10px', fontSize: '11px' }}
                    onClick={() => {
                      const target = feedbackBanner.existingProduct;
                      onClose();
                      onOpenExistingInEditor(target);
                    }}
                  >
                    <Edit3 size={12} />
                    <span>Open Full Editor</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Scanned Products Editable Queue Table */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '14px 22px' }}>
          {rows.length === 0 ? (
            <div
              style={{
                border: '1.5px dashed var(--border-subtle)',
                borderRadius: '14px',
                padding: '54px 24px',
                textAlign: 'center',
                backgroundColor: 'var(--bg-card)'
              }}
            >
              <Scan size={38} color="var(--accent-cyan)" style={{ marginBottom: '12px', opacity: 0.9 }} />
              <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--text-primary)', marginBottom: '6px' }}>
                Ready for Continuous Barcode Scanning
              </div>
              <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)', maxWidth: '540px', margin: '0 auto', lineHeight: 1.5 }}>
                Scan product barcodes one after another using your USB or Bluetooth barcode scanner. Each scan automatically creates a row below — no need to click any field between scans.
              </div>
              {totalCommittedInSession > 0 && (
                <div style={{ marginTop: '14px', fontSize: '12px', fontWeight: 700, color: 'var(--accent-emerald)' }}>
                  {totalCommittedInSession} product(s) already saved to POS catalog in this session.
                </div>
              )}
            </div>
          ) : (
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: '95px' }}>Status</th>
                    <th style={{ width: '150px' }}>Barcode</th>
                    <th style={{ width: '125px' }}>SKU</th>
                    <th style={{ minWidth: '210px' }}>Product Name *</th>
                    <th style={{ width: '145px' }}>Category</th>
                    <th style={{ width: '95px' }}>Unit</th>
                    <th style={{ width: '115px' }}>Cost (PKR)</th>
                    <th style={{ width: '120px' }}>Sell Price (PKR) *</th>
                    <th style={{ width: '100px' }}>
                      {rows.some((r) => r.mode === 'UPDATE_EXISTING') ? 'Qty / +Add' : 'Stock Qty'}
                    </th>
                    <th style={{ width: '85px' }}>Min Alert</th>
                    <th style={{ width: '48px', textAlign: 'center' }}>Del</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const hasErr = r.errors.length > 0;
                    const isHighlighted = highlightedRowId === r.rowId;
                    return (
                      <React.Fragment key={r.rowId}>
                        <tr
                          style={{
                            backgroundColor: hasErr
                              ? 'rgba(239, 68, 68, 0.07)'
                              : isHighlighted
                              ? 'rgba(6, 182, 212, 0.08)'
                              : undefined
                          }}
                        >
                          <td>
                            <span
                              style={{
                                fontSize: '10px',
                                fontWeight: 800,
                                padding: '3px 7px',
                                borderRadius: '6px',
                                backgroundColor:
                                  r.mode === 'UPDATE_EXISTING'
                                    ? 'rgba(245, 158, 11, 0.15)'
                                    : 'rgba(16, 185, 129, 0.14)',
                                color:
                                  r.mode === 'UPDATE_EXISTING' ? '#f59e0b' : 'var(--accent-emerald)',
                                border: `1px solid ${
                                  r.mode === 'UPDATE_EXISTING'
                                    ? 'rgba(245, 158, 11, 0.32)'
                                    : 'rgba(16, 185, 129, 0.3)'
                                }`,
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {r.mode === 'UPDATE_EXISTING' ? 'RESTOCK / UPD' : 'NEW ITEM'}
                            </span>
                          </td>
                          <td>
                            <input
                              type="text"
                              className="form-input mono"
                              style={{ height: '32px', fontSize: '11.5px', padding: '0 8px' }}
                              value={r.barcode}
                              readOnly={r.mode === 'UPDATE_EXISTING'}
                              onChange={(e) => updateRowField(r.rowId, 'barcode', e.target.value)}
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              className="form-input mono"
                              style={{ height: '32px', fontSize: '11.5px', padding: '0 8px' }}
                              value={r.sku}
                              readOnly={r.mode === 'UPDATE_EXISTING'}
                              onChange={(e) => updateRowField(r.rowId, 'sku', e.target.value)}
                            />
                          </td>
                          <td>
                            <input
                              ref={(el) => {
                                nameInputRefs.current[r.rowId] = el;
                              }}
                              type="text"
                              placeholder="Enter product name..."
                              className="form-input"
                              style={{
                                height: '32px',
                                fontSize: '12px',
                                padding: '0 8px',
                                borderColor: !r.name.trim() && hasErr ? 'var(--accent-rose)' : undefined
                              }}
                              value={r.name}
                              onChange={(e) => updateRowField(r.rowId, 'name', e.target.value)}
                            />
                          </td>
                          <td>
                            <input
                              list={datalistId}
                              type="text"
                              className="form-input"
                              style={{ height: '32px', fontSize: '12px', padding: '0 8px' }}
                              value={r.categoryName}
                              onChange={(e) => updateRowField(r.rowId, 'categoryName', e.target.value)}
                            />
                          </td>
                          <td>
                            <select
                              className="form-select"
                              style={{ height: '32px', fontSize: '11.5px', padding: '0 6px' }}
                              value={r.unit}
                              onChange={(e) => updateRowField(r.rowId, 'unit', e.target.value)}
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
                              type="number"
                              min="0"
                              step="0.01"
                              className="form-input mono"
                              style={{ height: '32px', fontSize: '12px', padding: '0 8px', textAlign: 'right' }}
                              value={r.costPrice}
                              onChange={(e) => updateRowField(r.rowId, 'costPrice', e.target.value)}
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              className="form-input mono"
                              style={{
                                height: '32px',
                                fontSize: '12px',
                                padding: '0 8px',
                                textAlign: 'right',
                                borderColor: r.sellingPrice === '' && hasErr ? 'var(--accent-rose)' : undefined
                              }}
                              value={r.sellingPrice}
                              onChange={(e) => updateRowField(r.rowId, 'sellingPrice', e.target.value)}
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              className="form-input mono"
                              style={{ height: '32px', fontSize: '12px', padding: '0 8px', textAlign: 'right' }}
                              title={
                                r.mode === 'UPDATE_EXISTING'
                                  ? `Current stock: ${r.existingStock ?? 0}. This quantity will be added to existing stock.`
                                  : 'Initial opening stock quantity'
                              }
                              value={r.stockQty}
                              onChange={(e) => updateRowField(r.rowId, 'stockQty', e.target.value)}
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              className="form-input mono"
                              style={{ height: '32px', fontSize: '12px', padding: '0 8px', textAlign: 'right' }}
                              value={r.lowStockThreshold}
                              onChange={(e) => updateRowField(r.rowId, 'lowStockThreshold', e.target.value)}
                            />
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              onClick={() => removeRow(r.rowId)}
                              style={{
                                background: 'none',
                                border: 'none',
                                color: 'var(--accent-rose)',
                                cursor: 'pointer',
                                padding: '4px'
                              }}
                              title="Remove row from batch"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                        {hasErr && (
                          <tr style={{ backgroundColor: 'rgba(239, 68, 68, 0.06)' }}>
                            <td colSpan={11} style={{ padding: '4px 14px 8px', color: 'var(--accent-rose)', fontSize: '11.5px', fontWeight: 600 }}>
                              {r.errors.join(' • ')}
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
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '14px' }}>
            <span>
              Queued in Batch: <strong>{rows.length}</strong> product(s)
            </span>
            {rows.length > 0 && (
              <span>
                Total Batch Units:{' '}
                <strong>
                  {rows.reduce((acc, r) => acc + (Number(r.stockQty) || 0), 0)}
                </strong>
              </span>
            )}
            {totalCommittedInSession > 0 && (
              <span style={{ color: 'var(--accent-emerald)', fontWeight: 700 }}>
                Saved This Session: {totalCommittedInSession}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {rows.length > 0 && (
              <button
                type="button"
                className="btn-secondary"
                disabled={isCommitting}
                onClick={() => {
                  setRows([]);
                  setFeedbackBanner(null);
                }}
              >
                Clear Queue
              </button>
            )}
            <button type="button" className="btn-secondary" onClick={onClose} disabled={isCommitting}>
              Close
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={rows.length === 0 || isCommitting}
              onClick={handleCommitAll}
              style={{ padding: '9px 20px', fontWeight: 700 }}
            >
              {isCommitting ? <RefreshCw size={15} /> : <Save size={15} />}
              <span>
                {isCommitting
                  ? 'Saving Scanned Batch...'
                  : `Save All Scanned Products (${rows.length})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

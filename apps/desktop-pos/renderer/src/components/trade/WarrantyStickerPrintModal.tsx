import React, { useState, useEffect, useMemo } from 'react';
import { Printer, X, ShieldCheck, CheckCircle2, Barcode } from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { renderBarcodeSvgMarkup } from '../../../../../../packages/domain/src/barcode-svg.ts';

export interface WarrantyStickerUnitItem {
  unitId?: string;
  productName: string;
  unitCode?: string | null;
  unitBarcode?: string | null;
  serialNumber?: string | null;
  invoiceNumber?: string | null;
  warrantyDays?: number;
  warrantyExpiresAt?: string | null;
  soldAt?: string | null;
}

type StickerLayoutSize = '58x38_THERMAL' | '50x25_COMPACT' | 'A4_GRID_24';

function escHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatStickerWarrantyLine(item: WarrantyStickerUnitItem): string {
  const days = Number(item.warrantyDays || 0);
  if (days <= 0) {
    return item.invoiceNumber ? `INV: ${item.invoiceNumber} • NO WARRANTY` : 'SOLD AS-IS • NO WARRANTY';
  }
  const dur =
    days % 365 === 0
      ? `${days / 365}YR`
      : days % 30 === 0
        ? `${days / 30}MO`
        : `${days}D`;
  if (item.warrantyExpiresAt) {
    return `WARRANTY: ${dur} • EXP: ${String(item.warrantyExpiresAt).slice(0, 10)}`;
  }
  return `WARRANTY: ${dur} FROM SALE DATE`;
}

export function buildWarrantySealStickersHtml(params: {
  storeName: string;
  storePhone?: string;
  layout: StickerLayoutSize;
  warningHeader: string;
  entries: Array<{ item: WarrantyStickerUnitItem; copies: number }>;
}): string {
  const { storeName, storePhone, layout, warningHeader, entries } = params;
  const expanded: Array<{ item: WarrantyStickerUnitItem; copyIdx: number; totalCopies: number }> = [];
  for (const entry of entries) {
    const count = Math.max(0, Math.min(50, Math.round(entry.copies || 0)));
    for (let c = 1; c <= count; c++) {
      expanded.push({ item: entry.item, copyIdx: c, totalCopies: count });
    }
  }

  const isCompact = layout === '50x25_COMPACT';
  const isA4Grid = layout === 'A4_GRID_24';

  const labelsHtml = expanded
    .map(({ item }) => {
      const primaryScanCode = String(item.unitBarcode || item.unitCode || item.serialNumber || '0000000000000').trim();
      const barcodeSvg = renderBarcodeSvgMarkup(primaryScanCode, {
        height: isCompact ? 28 : 40,
        fontSize: isCompact ? 8 : 9.5
      });
      const metaParts = [
        item.unitCode ? item.unitCode : '',
        item.serialNumber && item.serialNumber !== primaryScanCode ? `S/N: ${item.serialNumber}` : '',
        item.invoiceNumber ? item.invoiceNumber : ''
      ].filter(Boolean);

      return `
        <div class="seal-label">
          <div class="warn-band">${escHtml(warningHeader)}</div>
          <div class="shop-row">
            <span class="shop-name">${escHtml(storeName)}</span>
            ${storePhone && !isCompact ? `<span class="shop-tel">${escHtml(storePhone)}</span>` : ''}
          </div>
          <div class="prod-name">${escHtml(item.productName)}</div>
          <div class="bc-wrap">${barcodeSvg}</div>
          ${metaParts.length > 0 ? `<div class="meta-line">${escHtml(metaParts.join(' • '))}</div>` : ''}
          <div class="exp-line">${escHtml(formatStickerWarrantyLine(item))}</div>
        </div>
      `;
    })
    .join('');

  if (isA4Grid) {
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Warranty Seal Stickers (A4 Sheet)</title>
  <style>
    @page { size: 210mm 297mm; margin: 8mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; padding: 0; font-family: 'Segoe UI', Arial, sans-serif; background: #fff; color: #0f172a; }
    .a4-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 4mm;
    }
    .seal-label {
      border: 1.5px solid #0f172a;
      border-radius: 5px;
      padding: 2.2mm 2.5mm;
      text-align: center;
      page-break-inside: avoid;
      background: #ffffff;
    }
    .warn-band {
      background: #0f172a;
      color: #ffffff;
      font-size: 7.5px;
      font-weight: 900;
      letter-spacing: 0.04em;
      padding: 2px 4px;
      border-radius: 3px;
      text-transform: uppercase;
    }
    .shop-row { display: flex; justify-content: space-between; align-items: center; margin-top: 2px; font-size: 7.5px; font-weight: 800; }
    .shop-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .shop-tel { font-family: Consolas, monospace; color: #334155; }
    .prod-name { font-size: 8.5px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 1px; }
    .bc-wrap { margin: 2px auto 1px; display: flex; justify-content: center; }
    .bc-wrap svg { max-width: 100%; height: auto; }
    .meta-line { font-family: Consolas, monospace; font-size: 7px; font-weight: 700; color: #1e293b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .exp-line { font-size: 7.2px; font-weight: 900; color: #0f172a; border-top: 1px dashed #94a3b8; margin-top: 2px; padding-top: 1.5px; }
  </style>
</head>
<body>
  <div class="a4-grid">${labelsHtml}</div>
</body>
</html>`;
  }

  const wMm = isCompact ? 50 : 58;
  const hMm = isCompact ? 25 : 38;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Warranty Seal Thermal Stickers</title>
  <style>
    @page { size: ${wMm}mm ${hMm}mm; margin: 1.2mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; padding: 0; font-family: 'Segoe UI', Arial, sans-serif; background: #fff; color: #0f172a; }
    .seal-label {
      width: 100%;
      border: 1.5px solid #0f172a;
      border-radius: 4px;
      padding: ${isCompact ? '1mm 1.5mm' : '1.6mm 2mm'};
      text-align: center;
      page-break-after: always;
      page-break-inside: avoid;
      background: #ffffff;
    }
    .seal-label:last-child { page-break-after: auto; }
    .warn-band {
      background: #0f172a;
      color: #ffffff;
      font-size: ${isCompact ? '6.5px' : '7.5px'};
      font-weight: 900;
      letter-spacing: 0.04em;
      padding: 1.5px 3px;
      border-radius: 2px;
      text-transform: uppercase;
    }
    .shop-row { display: flex; justify-content: center; gap: 6px; align-items: center; margin-top: 1.5px; font-size: ${isCompact ? '6.8px' : '7.8px'}; font-weight: 800; }
    .prod-name { font-size: ${isCompact ? '7.5px' : '8.8px'}; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 1px; }
    .bc-wrap { margin: 1.5px auto 1px; display: flex; justify-content: center; }
    .bc-wrap svg { max-width: 100%; height: auto; }
    .meta-line { font-family: Consolas, monospace; font-size: ${isCompact ? '6.4px' : '7.2px'}; font-weight: 700; color: #1e293b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .exp-line { font-size: ${isCompact ? '6.5px' : '7.4px'}; font-weight: 900; color: #0f172a; border-top: 1px dashed #94a3b8; margin-top: 1.5px; padding-top: 1px; }
  </style>
</head>
<body>
  ${labelsHtml}
</body>
</html>`;
}

export const WarrantyStickerPrintModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  storeName: string;
  storePhone?: string;
  units: WarrantyStickerUnitItem[];
}> = ({ isOpen, onClose, storeName, storePhone, units }) => {
  const [layout, setLayout] = useState<StickerLayoutSize>('58x38_THERMAL');
  const [warningHeader, setWarningHeader] = useState('WARRANTY SEAL — DO NOT REMOVE / VOID IF TAMPERED');
  const [copiesByIndex, setCopiesByIndex] = useState<Record<number, number>>({});
  const [isPrinting, setIsPrinting] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      const initial: Record<number, number> = {};
      units.forEach((_, idx) => {
        initial[idx] = 2; // Default 2 copies per device (1 for Laptop Chassis/Screw + 1 for Box/Charger)
      });
      setCopiesByIndex(initial);
      setStatusNotice(null);
    }
  }, [isOpen, units]);

  const setAllCopies = (n: number) => {
    const next: Record<number, number> = {};
    units.forEach((_, idx) => {
      next[idx] = n;
    });
    setCopiesByIndex(next);
  };

  const totalLabelsToPrint = useMemo(
    () => units.reduce((sum, _, idx) => sum + Math.max(0, Number(copiesByIndex[idx] ?? 0)), 0),
    [units, copiesByIndex]
  );

  const previewHtml = useMemo(() => {
    if (!isOpen || units.length === 0) return '';
    return buildWarrantySealStickersHtml({
      storeName: storeName || 'Authorized Computer & Electronics Dealer',
      storePhone,
      layout,
      warningHeader: warningHeader.trim() || 'WARRANTY SEAL — DO NOT REMOVE',
      entries: units.map((item, idx) => ({
        item,
        copies: Math.max(0, Number(copiesByIndex[idx] ?? 0))
      }))
    });
  }, [isOpen, units, storeName, storePhone, layout, warningHeader, copiesByIndex]);

  if (!isOpen) return null;

  const handlePrint = async () => {
    if (totalLabelsToPrint <= 0) return;
    setIsPrinting(true);
    setStatusNotice(null);
    try {
      const res = await POSBridge.trade.printA4Html({ html: previewHtml, silent: false });
      if (res?.success) {
        setStatusNotice(`Sent ${totalLabelsToPrint} scannable warranty seal sticker(s) to printer.`);
      } else if (res?.error) {
        setStatusNotice(res.error);
      }
    } finally {
      setIsPrinting(false);
    }
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 9600 }}>
      <div
        className="modal-content"
        style={{
          maxWidth: '920px',
          width: '95vw',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Barcode size={19} color="var(--accent-indigo)" />
            <div>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>
                Print Tamper-Warning Device Warranty Stickers ({totalLabelsToPrint} total labels)
              </h3>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                Attach sticker to laptop bottom cover / screw &amp; box — scan on Verify Invoice Seal to prove exact same device on return.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
          >
            <X size={18} />
          </button>
        </div>

        {statusNotice && (
          <div
            style={{
              padding: '8px 16px',
              backgroundColor: 'rgba(16, 185, 129, 0.12)',
              borderBottom: '1px solid rgba(16, 185, 129, 0.3)',
              color: 'var(--accent-emerald)',
              fontSize: '12px',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <CheckCircle2 size={14} />
            <span>{statusNotice}</span>
          </div>
        )}

        <div
          className="modal-body"
          style={{
            display: 'grid',
            gridTemplateColumns: '1.15fr 0.95fr',
            gap: '14px',
            overflowY: 'auto',
            flex: 1
          }}
        >
          {/* Left: Sticker Settings & Multi-Copy Selector */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <label className="form-label">Sticker Printer / Roll Format</label>
                <select
                  className="form-select"
                  value={layout}
                  onChange={(e) => setLayout(e.target.value as StickerLayoutSize)}
                >
                  <option value="58x38_THERMAL">58 × 38 mm Standard Barcode Label</option>
                  <option value="50x25_COMPACT">50 × 25 mm Compact Screw / Chassis Seal</option>
                  <option value="A4_GRID_24">A4 Multi-Sticker Sheet (3 Columns)</option>
                </select>
              </div>
              <div>
                <label className="form-label">Quick Set Copies For All Devices</label>
                <div style={{ display: 'flex', gap: '5px' }}>
                  {[
                    { n: 1, label: '1× (Device)' },
                    { n: 2, label: '2× (Device + Box)' },
                    { n: 3, label: '3×' }
                  ].map((preset) => (
                    <button
                      key={preset.n}
                      type="button"
                      className="btn-secondary"
                      style={{ flex: 1, fontSize: '11px', padding: '6px 6px' }}
                      onClick={() => setAllCopies(preset.n)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label className="form-label">Tamper Warning Banner Text on Sticker</label>
              <input
                type="text"
                className="form-input"
                value={warningHeader}
                onChange={(e) => setWarningHeader(e.target.value)}
              />
            </div>

            <div className="table-container" style={{ maxHeight: '320px', overflowY: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Device &amp; Scannable Sticker Barcode</th>
                    <th style={{ width: '96px', textAlign: 'center' }}>Copies</th>
                  </tr>
                </thead>
                <tbody>
                  {units.map((u, idx) => (
                    <tr key={`${u.unitId || u.unitBarcode || u.serialNumber || idx}`}>
                      <td>
                        <div style={{ fontWeight: 800, fontSize: '12px' }}>{u.productName}</div>
                        <div className="mono" style={{ fontSize: '10.5px', color: 'var(--text-secondary)' }}>
                          Sticker: <strong>{u.unitBarcode || u.unitCode || u.serialNumber}</strong>
                          {u.unitCode ? ` • ${u.unitCode}` : ''}
                          {u.serialNumber ? ` • S/N: ${u.serialNumber}` : ''}
                        </div>
                        <div style={{ fontSize: '10px', color: 'var(--accent-emerald)', fontWeight: 700 }}>
                          {formatStickerWarrantyLine(u)}
                        </div>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <input
                          type="number"
                          min="0"
                          max="50"
                          className="form-input mono"
                          style={{ height: '30px', textAlign: 'center', fontWeight: 800 }}
                          value={copiesByIndex[idx] ?? 2}
                          onChange={(e) =>
                            setCopiesByIndex((prev) => ({
                              ...prev,
                              [idx]: Math.max(0, Math.min(50, Number(e.target.value) || 0))
                            }))
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right: Live Print Preview */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <ShieldCheck size={14} color="var(--accent-emerald)" />
              <span>Live Scannable 1D Barcode Label Preview</span>
            </div>
            <div style={{ flex: 1, minHeight: '340px', backgroundColor: '#cbd5e1', borderRadius: '8px', padding: '10px' }}>
              <iframe
                title="Warranty Seal Sticker Preview"
                srcDoc={previewHtml}
                style={{
                  width: '100%',
                  height: '100%',
                  minHeight: '320px',
                  border: 'none',
                  borderRadius: '6px',
                  backgroundColor: '#ffffff'
                }}
              />
            </div>
          </div>
        </div>

        <div style={{ padding: '12px 18px', borderTop: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={isPrinting || totalLabelsToPrint <= 0}
            onClick={handlePrint}
          >
            <Printer size={14} />
            <span>{isPrinting ? 'Sending to Printer...' : `Print ${totalLabelsToPrint} Warranty Sticker(s)`}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

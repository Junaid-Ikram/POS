import React, { useEffect, useMemo, useState } from 'react';
import { Printer, X, Plus, Minus, Trash2, CheckCircle2, AlertCircle, Tag, Zap } from 'lucide-react';
import { renderBarcodeSvgMarkup } from '../../../../../../packages/domain/src/barcode-svg.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import { POSBridge } from '../../api/pos-bridge.ts';

export interface StickerProductInput {
  id: string;
  productId?: string;
  variantId?: string;
  name: string;
  sku: string;
  barcode: string;
  sellingPriceCents: number;
  unit?: string;
  isWeighingScale?: boolean;
  currentStock?: number;
  variantName?: string;
  expiryDate?: string;
  variants?: any[];
}

interface BarcodeStickerPrintModalProps {
  isOpen: boolean;
  products: StickerProductInput[];
  storeId?: string;
  storeName?: string;
  onClose: () => void;
  onProductBarcodeUpdated?: (updatedProduct: any) => void;
}

type LabelPresetId = '50X25_1UP' | '38X25_1UP' | '50X30_1UP' | '38X25_2UP' | 'A4_24UP';

interface LabelPreset {
  id: LabelPresetId;
  label: string;
  description: string;
  stickerWidthMm: number;
  stickerHeightMm: number;
  columns: number;
  pageWidthMm: number;
  pageHeightMm: number;
  barcodeHeightPx: number;
  fontScale: number;
}

const LABEL_PRESETS: LabelPreset[] = [
  {
    id: '50X25_1UP',
    label: '50 × 25 mm (Standard 1-Up Thermal)',
    description: 'Standard Xprinter / Zebra / TSC single-column retail roll',
    stickerWidthMm: 50,
    stickerHeightMm: 25,
    columns: 1,
    pageWidthMm: 50,
    pageHeightMm: 25,
    barcodeHeightPx: 36,
    fontScale: 1
  },
  {
    id: '38X25_1UP',
    label: '38 × 25 mm (Compact 1-Up Thermal)',
    description: 'Compact shelf & small package thermal sticker roll',
    stickerWidthMm: 38,
    stickerHeightMm: 25,
    columns: 1,
    pageWidthMm: 38,
    pageHeightMm: 25,
    barcodeHeightPx: 32,
    fontScale: 0.9
  },
  {
    id: '50X30_1UP',
    label: '50 × 30 mm (Large Retail Thermal)',
    description: 'Taller retail & grocery sticker with extra room for title & price',
    stickerWidthMm: 50,
    stickerHeightMm: 30,
    columns: 1,
    pageWidthMm: 50,
    pageHeightMm: 30,
    barcodeHeightPx: 42,
    fontScale: 1.05
  },
  {
    id: '38X25_2UP',
    label: '38 × 25 mm (2-Across Dual Roll)',
    description: 'Dual-column 2-across thermal label roll (80 mm web width)',
    stickerWidthMm: 38,
    stickerHeightMm: 25,
    columns: 2,
    pageWidthMm: 80,
    pageHeightMm: 25,
    barcodeHeightPx: 32,
    fontScale: 0.88
  },
  {
    id: 'A4_24UP',
    label: 'A4 Sheet (3 × 8 = 24 Stickers)',
    description: 'Standard A4 self-adhesive laser/inkjet label sheet (66 × 33.9 mm)',
    stickerWidthMm: 66,
    stickerHeightMm: 33.9,
    columns: 3,
    pageWidthMm: 210,
    pageHeightMm: 297,
    barcodeHeightPx: 44,
    fontScale: 1.08
  }
];

function formatUnitSuffix(unit?: string, isWeighingScale?: boolean): string {
  const u = (unit || '').toUpperCase();
  if (isWeighingScale) return '/ kg';
  if (u === 'KG' || u === '1KG') return '• 1 kg';
  if (u === '500G') return '• 500 g';
  if (u === '250G') return '• 250 g';
  if (u === 'GRAM' || u === 'G') return '/ g';
  if (u === 'LITER' || u === 'L') return '• 1 L';
  return '';
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const BarcodeStickerPrintModal: React.FC<BarcodeStickerPrintModalProps> = ({
  isOpen,
  products,
  storeId,
  storeName,
  onClose,
  onProductBarcodeUpdated
}) => {
  const [presetId, setPresetId] = useState<LabelPresetId>('50X25_1UP');
  const [copiesById, setCopiesById] = useState<Record<string, number>>({});
  const [localProducts, setLocalProducts] = useState<StickerProductInput[]>([]);
  const [showStoreHeader, setShowStoreHeader] = useState<boolean>(true);
  const [showPrice, setShowPrice] = useState<boolean>(true);
  const [showUnitTag, setShowUnitTag] = useState<boolean>(true);
  const [showSku, setShowSku] = useState<boolean>(false);
  const [printers, setPrinters] = useState<any[]>([]);
  const [selectedPrinterName, setSelectedPrinterName] = useState<string>('');
  const [silentDirectPrint, setSilentDirectPrint] = useState<boolean>(false);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const expandedQueue: StickerProductInput[] = [];
    for (const p of products) {
      if (Array.isArray(p.variants) && p.variants.length > 0 && !p.variantId) {
        for (const v of p.variants) {
          expandedQueue.push({
            id: `${p.id}::${v.id}`,
            productId: p.id,
            variantId: v.id,
            name: p.name,
            variantName: v.variantName,
            sku: v.sku || p.sku,
            barcode: v.barcode || p.barcode,
            sellingPriceCents: v.sellingPriceCents ?? p.sellingPriceCents,
            unit: v.unit || p.unit,
            isWeighingScale: p.isWeighingScale,
            currentStock: v.currentStock ?? 0,
            expiryDate: v.expiryDate || p.expiryDate
          });
        }
      } else {
        expandedQueue.push({
          ...p,
          productId: p.productId || p.id
        });
      }
    }
    setLocalProducts(expandedQueue);
    const initialCopies: Record<string, number> = {};
    for (const item of expandedQueue) {
      initialCopies[item.id] = 1;
    }
    setCopiesById(initialCopies);
    setNotice(null);

    POSBridge.hardware.listPrinters().then((list) => {
      if (Array.isArray(list)) {
        setPrinters(list);
      }
    }).catch(() => {});
  }, [isOpen, products]);

  const activePreset = useMemo(
    () => LABEL_PRESETS.find((p) => p.id === presetId) || LABEL_PRESETS[0],
    [presetId]
  );

  const totalStickers = useMemo(
    () => localProducts.reduce((sum, p) => sum + Math.max(0, Number(copiesById[p.id] ?? 1)), 0),
    [localProducts, copiesById]
  );

  const sampleProduct =
    localProducts.find((p) => (copiesById[p.id] ?? 0) > 0) || localProducts[0] || null;
  const sampleSvg = useMemo(() => {
    if (!sampleProduct) return '';
    const code = (sampleProduct.barcode || sampleProduct.sku || '8964000000005').trim();
    try {
      return renderBarcodeSvgMarkup(code, {
        height: 44,
        moduleWidth: 1.7,
        quietZoneModules: 8,
        showText: true,
        fontSize: 11
      });
    } catch {
      return '';
    }
  }, [sampleProduct]);

  if (!isOpen) return null;

  const setProductCopies = (id: string, qty: number) => {
    const clamped = Math.max(0, Math.min(500, Math.floor(Number(qty) || 0)));
    setCopiesById((prev) => ({ ...prev, [id]: clamped }));
  };

  const handleSetAllCopies = (mode: number | 'MATCH_STOCK') => {
    const next: Record<string, number> = {};
    for (const p of localProducts) {
      if (mode === 'MATCH_STOCK') {
        next[p.id] = Math.max(1, Math.min(200, Math.round(Number(p.currentStock) || 1)));
      } else {
        next[p.id] = mode;
      }
    }
    setCopiesById(next);
  };

  const handleRemoveFromQueue = (id: string) => {
    setLocalProducts((prev) => prev.filter((p) => p.id !== id));
  };

  const handleGenerateMissingBarcode = async (p: StickerProductInput) => {
    setGeneratingId(p.id);
    setNotice(null);
    try {
      if (p.variantId && p.productId) {
        const genRes = await POSBridge.products.generateBarcode(storeId);
        const newCode = genRes?.barcode;
        if (!newCode) {
          setNotice({ type: 'error', text: 'Could not generate unique variant barcode.' });
          return;
        }
        const fullProd = await POSBridge.products.getById(p.productId);
        if (fullProd && Array.isArray(fullProd.variants)) {
          const nextVars = fullProd.variants.map((v: any) =>
            v.id === p.variantId ? { ...v, barcode: newCode } : v
          );
          const updated = await POSBridge.products.update(p.productId, {
            variants: nextVars,
            hasVariants: true
          });
          setLocalProducts((prev) =>
            prev.map((item) => (item.id === p.id ? { ...item, barcode: newCode } : item))
          );
          onProductBarcodeUpdated?.(updated?.data || updated || fullProd);
          setNotice({
            type: 'success',
            text: `Assigned unique EAN-13 barcode ${newCode} to "${p.name} (${p.variantName})".`
          });
          return;
        }
      }

      const targetProdId = p.productId || p.id;
      const res = await POSBridge.products.assignGeneratedBarcode(targetProdId, storeId);
      if (res?.success && res.barcode) {
        setLocalProducts((prev) =>
          prev.map((item) => (item.id === p.id ? { ...item, barcode: res.barcode } : item))
        );
        if (res.product) {
          onProductBarcodeUpdated?.(res.product);
        }
        setNotice({ type: 'success', text: `Assigned unique EAN-13 barcode ${res.barcode} to "${p.name}".` });
      } else {
        setNotice({ type: 'error', text: res?.error || 'Could not generate barcode.' });
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Barcode generation failed.' });
    } finally {
      setGeneratingId(null);
    }
  };

  const buildPrintHtmlDocument = (): string => {
    const expandedItems: StickerProductInput[] = [];
    for (const p of localProducts) {
      const count = Math.max(0, Number(copiesById[p.id] ?? 0));
      const code = (p.barcode || p.sku || '').trim();
      if (!code || count <= 0) continue;
      for (let i = 0; i < count; i++) {
        expandedItems.push(p);
      }
    }

    const isA4 = activePreset.id === 'A4_24UP';
    const isDual = activePreset.columns === 2;
    const fs = activePreset.fontScale;

    const renderSingleStickerHtml = (item: StickerProductInput) => {
      const code = (item.barcode || item.sku).trim();
      const svg = renderBarcodeSvgMarkup(code, {
        height: activePreset.barcodeHeightPx,
        moduleWidth: 1.5,
        quietZoneModules: 7,
        showText: true,
        fontSize: Math.round(10 * fs)
      });
      const unitBadge = showUnitTag ? formatUnitSuffix(item.unit, item.isWeighingScale) : '';
      const displayTitle = `${item.name}${item.variantName ? ` (${item.variantName})` : ''}`;
      const priceStr = Money.formatPKR(item.sellingPriceCents || 0);

      return `
        <div class="sticker">
          ${
            showStoreHeader && storeName
              ? `<div class="store-line">${escapeHtml(storeName)}</div>`
              : ''
          }
          <div class="prod-line">${escapeHtml(displayTitle)}${unitBadge ? ` <span class="unit-tag">${escapeHtml(unitBadge)}</span>` : ''}</div>
          <div class="svg-wrap">${svg}</div>
          <div class="bottom-line">
            ${showSku ? `<span class="sku-tag">${escapeHtml(item.sku)}</span>` : '<span></span>'}
            ${showPrice ? `<span class="price-tag">${escapeHtml(priceStr)}${item.isWeighingScale ? '/kg' : ''}</span>` : ''}
          </div>
        </div>
      `;
    };

    let bodyMarkup = '';
    if (isA4) {
      const perPage = 24;
      for (let i = 0; i < expandedItems.length; i += perPage) {
        const chunk = expandedItems.slice(i, i + perPage);
        bodyMarkup += `<div class="a4-sheet">${chunk.map(renderSingleStickerHtml).join('')}</div>`;
      }
    } else if (isDual) {
      for (let i = 0; i < expandedItems.length; i += 2) {
        const left = expandedItems[i];
        const right = expandedItems[i + 1];
        bodyMarkup += `<div class="dual-row">${renderSingleStickerHtml(left)}${right ? renderSingleStickerHtml(right) : '<div class="sticker empty"></div>'}</div>`;
      }
    } else {
      bodyMarkup = expandedItems.map((it) => `<div class="single-page">${renderSingleStickerHtml(it)}</div>`).join('');
    }

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Billmate Barcode Stickers</title>
<style>
  @page {
    size: ${activePreset.pageWidthMm}mm ${activePreset.pageHeightMm}mm;
    margin: 0;
  }
  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #000000;
    font-family: 'Inter', 'Segoe UI', Arial, sans-serif;
  }
  .single-page {
    width: ${activePreset.stickerWidthMm}mm;
    height: ${activePreset.stickerHeightMm}mm;
    page-break-after: always;
    break-after: page;
    overflow: hidden;
  }
  .single-page:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .dual-row {
    width: ${activePreset.pageWidthMm}mm;
    height: ${activePreset.stickerHeightMm}mm;
    display: flex;
    justify-content: space-between;
    align-items: stretch;
    gap: 2mm;
    padding: 0 1mm;
    page-break-after: always;
    break-after: page;
    overflow: hidden;
  }
  .dual-row:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .a4-sheet {
    width: 210mm;
    height: 297mm;
    padding: 12mm 5mm;
    display: grid;
    grid-template-columns: repeat(3, 66mm);
    grid-auto-rows: 33.9mm;
    column-gap: 1mm;
    row-gap: 0mm;
    page-break-after: always;
    break-after: page;
  }
  .a4-sheet:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .sticker {
    width: ${activePreset.stickerWidthMm}mm;
    height: ${activePreset.stickerHeightMm}mm;
    padding: 1.2mm 1.8mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    align-items: center;
    overflow: hidden;
    background: #ffffff;
  }
  .store-line {
    font-size: ${(6.4 * fs).toFixed(1)}pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    max-width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.1;
  }
  .prod-line {
    font-size: ${(7.4 * fs).toFixed(1)}pt;
    font-weight: 700;
    text-align: center;
    max-width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.15;
  }
  .unit-tag {
    font-weight: 800;
  }
  .svg-wrap {
    width: 100%;
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .svg-wrap svg {
    max-width: 100%;
    max-height: 100%;
  }
  .bottom-line {
    width: 100%;
    display: flex;
    justify-content: ${showSku && showPrice ? 'space-between' : 'center'};
    align-items: baseline;
    gap: 4px;
    line-height: 1.1;
  }
  .sku-tag {
    font-family: ui-monospace, Consolas, monospace;
    font-size: ${(6.2 * fs).toFixed(1)}pt;
    font-weight: 600;
  }
  .price-tag {
    font-family: ui-monospace, Consolas, monospace;
    font-size: ${(8.6 * fs).toFixed(1)}pt;
    font-weight: 900;
  }
</style>
</head>
<body>${bodyMarkup}</body>
</html>`;
  };

  const handlePrintNow = async () => {
    if (totalStickers <= 0) {
      setNotice({ type: 'error', text: 'Set at least 1 sticker copy before printing.' });
      return;
    }
    setIsPrinting(true);
    setNotice(null);
    try {
      const htmlDocument = buildPrintHtmlDocument();
      const res = await POSBridge.hardware.printBarcodeStickers({
        htmlDocument,
        silent: silentDirectPrint && Boolean(selectedPrinterName),
        printerName: selectedPrinterName || undefined,
        pageWidthMm: activePreset.pageWidthMm,
        pageHeightMm: activePreset.pageHeightMm
      });
      if (res?.success === false && !(res as any)?.canceled) {
        setNotice({ type: 'error', text: res.error || 'Sticker printing failed.' });
      } else if (!(res as any)?.canceled) {
        setNotice({
          type: 'success',
          text: `Dispatched ${totalStickers} barcode sticker(s) (${activePreset.label}) to printer.`
        });
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Could not dispatch sticker print job.' });
    } finally {
      setIsPrinting(false);
    }
  };

  return (
    <div className="modal-backdrop" style={{ zIndex: 9700 }}>
      <div
        className="modal-container"
        style={{
          maxWidth: '940px',
          width: '95vw',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '9px',
                backgroundColor: 'var(--accent-soft)',
                border: '1px solid var(--border-accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--accent-indigo)'
              }}
            >
              <Printer size={18} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: 'var(--text-primary)' }}>
                Print Barcode Stickers ({localProducts.length} Product{localProducts.length === 1 ? '' : 's'} • {totalStickers} Sticker{totalStickers === 1 ? '' : 's'})
              </h3>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                Vector EAN-13 &amp; Code-128B label generator for standard thermal label printers &amp; A4 sticker sheets
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {notice && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: '9px',
                backgroundColor: notice.type === 'success' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                border: `1px solid ${notice.type === 'success' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)'}`,
                color: notice.type === 'success' ? 'var(--accent-emerald)' : 'var(--accent-rose)',
                fontSize: '12px',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: '8px'
              }}
            >
              {notice.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
              <span>{notice.text}</span>
            </div>
          )}

          {/* Top Grid: Left = Label Format & Content Options | Right = Live Sticker Preview */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: '14px', alignItems: 'stretch' }}>
            <div
              style={{
                padding: '14px',
                borderRadius: '11px',
                backgroundColor: 'var(--bg-surface-elevated)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '10px' }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Sticker / Roll Size Preset</label>
                  <select
                    className="form-select"
                    value={presetId}
                    onChange={(e) => setPresetId(e.target.value as LabelPresetId)}
                  >
                    {LABEL_PRESETS.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Target Label Printer</label>
                  <select
                    className="form-select"
                    value={selectedPrinterName}
                    onChange={(e) => setSelectedPrinterName(e.target.value)}
                  >
                    <option value="">System Print Dialog / Choose Printer...</option>
                    {printers.map((pr: any) => (
                      <option key={pr.name} value={pr.name}>
                        {pr.displayName || pr.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                {activePreset.description}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', paddingTop: '4px' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', fontWeight: 600 }}>
                  <input type="checkbox" checked={showStoreHeader} onChange={(e) => setShowStoreHeader(e.target.checked)} />
                  <span>Store Name</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', fontWeight: 600 }}>
                  <input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} />
                  <span>Selling Price</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', fontWeight: 600 }}>
                  <input type="checkbox" checked={showUnitTag} onChange={(e) => setShowUnitTag(e.target.checked)} />
                  <span>Weight / Unit (1 kg, 500 g)</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', fontWeight: 600 }}>
                  <input type="checkbox" checked={showSku} onChange={(e) => setShowSku(e.target.checked)} />
                  <span>SKU Code</span>
                </label>
                {selectedPrinterName && (
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', fontWeight: 700, color: 'var(--accent-indigo)' }}>
                    <input type="checkbox" checked={silentDirectPrint} onChange={(e) => setSilentDirectPrint(e.target.checked)} />
                    <span>Direct Silent Print</span>
                  </label>
                )}
              </div>
            </div>

            {/* Live Vector Sticker Preview */}
            <div
              style={{
                padding: '14px',
                borderRadius: '11px',
                backgroundColor: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px'
              }}
            >
              <div style={{ fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <Tag size={12} /> Live Thermal Sticker Preview ({activePreset.stickerWidthMm} × {activePreset.stickerHeightMm} mm)
              </div>

              {sampleProduct ? (
                <div
                  style={{
                    width: '250px',
                    minHeight: '126px',
                    backgroundColor: '#ffffff',
                    color: '#000000',
                    borderRadius: '6px',
                    padding: '8px 12px',
                    boxShadow: '0 6px 20px rgba(0, 0, 0, 0.25)',
                    border: '1px solid #cbd5e1',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    alignItems: 'center'
                  }}
                >
                  {showStoreHeader && (
                    <div style={{ fontSize: '9px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#111827' }}>
                      {storeName || 'Billmate Store'}
                    </div>
                  )}
                  <div
                    style={{
                      fontSize: '11px',
                      fontWeight: 800,
                      color: '#000000',
                      maxWidth: '100%',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis'
                    }}
                  >
                    {sampleProduct.name}
                    {showUnitTag && formatUnitSuffix(sampleProduct.unit, sampleProduct.isWeighingScale)
                      ? ` ${formatUnitSuffix(sampleProduct.unit, sampleProduct.isWeighingScale)}`
                      : ''}
                  </div>
                  <div
                    style={{ width: '100%', height: '58px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    dangerouslySetInnerHTML={{ __html: sampleSvg }}
                  />
                  <div
                    style={{
                      width: '100%',
                      display: 'flex',
                      justifyContent: showSku && showPrice ? 'space-between' : 'center',
                      alignItems: 'baseline',
                      fontSize: '11px'
                    }}
                  >
                    {showSku && (
                      <span className="mono" style={{ fontSize: '9.5px', fontWeight: 700, color: '#374151' }}>
                        {sampleProduct.sku}
                      </span>
                    )}
                    {showPrice && (
                      <span className="mono" style={{ fontSize: '12.5px', fontWeight: 900, color: '#000000' }}>
                        {Money.formatPKR(sampleProduct.sellingPriceCents || 0)}
                        {sampleProduct.isWeighingScale ? '/kg' : ''}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>No products in sticker queue.</div>
              )}
            </div>
          </div>

          {/* Bulk Copy Presets Bar */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px',
              padding: '8px 12px',
              borderRadius: '9px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)'
            }}
          >
            <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)' }}>
              Sticker Print Queue ({localProducts.length} items)
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Quick Set All Copies:</span>
              {[1, 5, 10, 20].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '4px 10px', fontSize: '11px' }}
                  onClick={() => handleSetAllCopies(cnt)}
                >
                  {cnt} each
                </button>
              ))}
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: '4px 10px', fontSize: '11px', color: 'var(--accent-indigo)', fontWeight: 700 }}
                onClick={() => handleSetAllCopies('MATCH_STOCK')}
              >
                Match Stock Qty
              </button>
            </div>
          </div>

          {/* Product Sticker Queue Table */}
          <div className="table-container" style={{ maxHeight: '280px', overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Barcode</th>
                  <th style={{ textAlign: 'right' }}>Price</th>
                  <th style={{ textAlign: 'center' }}>In Stock</th>
                  <th style={{ textAlign: 'center' }}>Sticker Copies</th>
                  <th style={{ textAlign: 'right' }}>Remove</th>
                </tr>
              </thead>
              <tbody>
                {localProducts.map((p) => {
                  const copies = copiesById[p.id] ?? 1;
                  const needsProperBarcode = !p.barcode || p.barcode === p.sku || p.barcode.startsWith('SKU-');
                  return (
                    <tr key={p.id}>
                      <td>
                        <div style={{ fontWeight: 700, fontSize: '12.5px' }}>
                          {p.name}
                          {p.variantName ? (
                            <span style={{ color: 'var(--accent-indigo)', fontWeight: 800 }}> ({p.variantName})</span>
                          ) : null}
                        </div>
                        <div className="mono" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                          {p.sku} {formatUnitSuffix(p.unit, p.isWeighingScale)}
                          {p.expiryDate ? ` • Exp: ${String(p.expiryDate).slice(0, 10)}` : ''}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span className="mono" style={{ fontSize: '12px', fontWeight: 700 }}>
                            {p.barcode || p.sku}
                          </span>
                          {needsProperBarcode && (
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={generatingId === p.id}
                              style={{ padding: '3px 8px', fontSize: '10.5px', color: 'var(--accent-indigo)', fontWeight: 700 }}
                              onClick={() => handleGenerateMissingBarcode(p)}
                              title="Generate & link a unique 13-digit EAN-13 barcode to this product"
                            >
                              <Zap size={11} />
                              <span>{generatingId === p.id ? 'Linking...' : 'Generate EAN-13'}</span>
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>
                        {Money.formatPKR(p.sellingPriceCents || 0)}
                      </td>
                      <td className="mono" style={{ textAlign: 'center', fontSize: '12px', color: 'var(--text-secondary)' }}>
                        {p.currentStock ?? 0}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: '4px 7px' }}
                            onClick={() => setProductCopies(p.id, copies - 1)}
                          >
                            <Minus size={12} />
                          </button>
                          <input
                            type="number"
                            min="0"
                            max="500"
                            className="form-input mono"
                            style={{ width: '68px', height: '30px', textAlign: 'center', fontWeight: 700, padding: '2px 6px' }}
                            value={copies}
                            onChange={(e) => setProductCopies(p.id, Number(e.target.value))}
                          />
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: '4px 7px' }}
                            onClick={() => setProductCopies(p.id, copies + 1)}
                          >
                            <Plus size={12} />
                          </button>
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {localProducts.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveFromQueue(p.id)}
                            style={{ background: 'none', border: 'none', color: 'var(--accent-rose)', cursor: 'pointer', padding: '4px' }}
                            title="Remove from print queue"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div
          style={{
            padding: '14px 20px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px'
          }}
        >
          <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
            Total output: <strong>{totalStickers}</strong> barcode sticker{totalStickers === 1 ? '' : 's'} ({activePreset.stickerWidthMm} × {activePreset.stickerHeightMm} mm)
          </span>
          <div style={{ display: 'flex', gap: '10px' }}>
            <button type="button" className="btn-secondary" onClick={onClose}>
              Close
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={isPrinting || totalStickers <= 0}
              onClick={handlePrintNow}
              style={{ padding: '9px 20px', fontWeight: 700 }}
            >
              <Printer size={15} />
              <span>{isPrinting ? 'Sending to Printer...' : `Print ${totalStickers} Sticker${totalStickers === 1 ? '' : 's'}`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

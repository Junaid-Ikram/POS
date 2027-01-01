import React, { useEffect, useMemo, useState } from 'react';
import { Receipt, Printer, Plus, X, CheckCircle2, ArrowRightLeft, Sliders } from 'lucide-react';
import { Money } from '../../../../../packages/domain/src/money.ts';
import { POSBridge } from '../api/pos-bridge.ts';
import { ReceiptPaperView } from './ReceiptPaperView.tsx';
import {
  DEFAULT_RECEIPT_TEMPLATE_CONFIG,
  getLicenseDefaultReceiptConfig,
  normalizeBusinessVertical,
  resolveReceiptPaperWidthMm,
  resolveReceiptPaperWidthPx,
  type AppliedPosCharge,
  type BusinessBillVertical,
  type ReceiptPaperSize,
  type ReceiptTemplateConfig
} from '../../../../../packages/shared-types/src/index.ts';

interface ReceiptModalProps {
  sale: any;
  storeSettings?: any;
  licensePayload?: any;
  changeDueCents: number;
  onClose: () => void;
  onNewSale: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  sale,
  storeSettings,
  licensePayload,
  changeDueCents,
  onClose,
  onNewSale
}) => {
  const [settings, setSettings] = useState<any>(storeSettings || null);
  const [printStatus, setPrintStatus] = useState<string | null>(null);
  const [overridePaperSize, setOverridePaperSize] = useState<ReceiptPaperSize | null>(null);
  const [overrideWidthMm, setOverrideWidthMm] = useState<number | null>(null);
  const [showQuickSizeBar, setShowQuickSizeBar] = useState<boolean>(false);

  useEffect(() => {
    // Always fetch latest persisted store settings so newly saved business bill formats take effect immediately
    POSBridge.settings
      .get(sale?.storeId || storeSettings?.storeId)
      .then((fresh) => {
        if (fresh) setSettings(fresh);
      })
      .catch(() => {
        if (storeSettings) setSettings(storeSettings);
      });
  }, [sale?.storeId, storeSettings]);

  const activeVertical: BusinessBillVertical = useMemo(
    () =>
      normalizeBusinessVertical(
        licensePayload?.business_type || settings?.receiptConfig?.businessVertical || settings?.vertical,
        Array.isArray(licensePayload?.features) ? licensePayload.features : undefined
      ),
    [licensePayload, settings]
  );

  const cfg: ReceiptTemplateConfig = useMemo(() => {
    const licDefault = getLicenseDefaultReceiptConfig(
      licensePayload?.business_type || settings?.vertical,
      Array.isArray(licensePayload?.features) ? licensePayload.features : undefined
    );
    const saved = settings?.receiptConfig || {};
    const merged: ReceiptTemplateConfig = saved.isCustomizedByBusiness
      ? {
          ...DEFAULT_RECEIPT_TEMPLATE_CONFIG,
          ...licDefault,
          ...saved,
          businessVertical: activeVertical
        }
      : {
          ...DEFAULT_RECEIPT_TEMPLATE_CONFIG,
          ...saved,
          ...licDefault,
          enableBarcodePrinting:
            saved.enableBarcodePrinting !== undefined
              ? Boolean(saved.enableBarcodePrinting)
              : Boolean(settings?.enableBarcodePrinting ?? licDefault.enableBarcodePrinting)
        };

    if (overridePaperSize) {
      merged.paperSize = overridePaperSize;
    }
    if (overrideWidthMm !== null) {
      merged.paperSize = 'CUSTOM';
      merged.customPaperWidthMm = overrideWidthMm;
    }
    return merged;
  }, [settings, licensePayload, activeVertical, overridePaperSize, overrideWidthMm]);

  const subtotalCents = Number(sale.subtotalCents ?? sale.subtotal_cents ?? sale.totalCents ?? 0);
  const discountCents = Number(sale.discountCents ?? sale.discount_cents ?? 0);
  const taxCents = Number(sale.taxCents ?? sale.tax_cents ?? 0);
  const posChargesCents = Number(sale.posChargesCents ?? sale.pos_charges_cents ?? 0);
  const roundedCents = Number(sale.roundedCents ?? sale.rounded_cents ?? 0);
  const totalCents = Number(sale.totalCents ?? sale.total_cents ?? 0);

  const appliedCharges: AppliedPosCharge[] = useMemo(() => {
    if (Array.isArray(sale.appliedCharges)) return sale.appliedCharges;
    if (typeof sale.charges_json === 'string') {
      try {
        const parsed = JSON.parse(sale.charges_json);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // ignore
      }
    }
    return [];
  }, [sale]);

  const paymentsList: Array<{ method: string; amountCents: number }> = useMemo(() => {
    if (Array.isArray(sale.payments) && sale.payments.length > 0) {
      return sale.payments.map((p: any) => ({
        method: p.method || 'CASH',
        amountCents: Number(p.amountCents ?? p.amount_cents ?? 0)
      }));
    }
    const fallbackPaid = Number(sale.paidCents ?? sale.paid_cents ?? totalCents);
    return [{ method: sale.paymentMethod || 'CASH', amountCents: fallbackPaid }];
  }, [sale, totalCents]);

  const totalPaidCents = useMemo(() => {
    const explicitPaid = Number(sale.paidCents ?? sale.paid_cents ?? 0);
    if (explicitPaid > 0) return explicitPaid;
    return paymentsList.reduce((sum, p) => sum + p.amountCents, 0);
  }, [sale, paymentsList]);

  const effectiveChangeCents = useMemo(() => {
    if (changeDueCents > 0) return changeDueCents;
    const fromSale = Number(sale.changeCents ?? sale.change_cents ?? 0);
    if (fromSale > 0) return fromSale;
    const fromPayment = Array.isArray(sale.payments)
      ? sale.payments.reduce((s: number, p: any) => s + Number(p.changeCents ?? p.change_cents ?? 0), 0)
      : 0;
    if (fromPayment > 0) return fromPayment;
    return Math.max(0, totalPaidCents - totalCents);
  }, [changeDueCents, sale, totalPaidCents, totalCents]);

  const normalizedItems = useMemo(
    () =>
      (sale.items || []).map((it: any) => {
        const unitPrice = Number(it.unitPriceCents ?? it.unit_price_cents ?? 0);
        const disc = Number(it.discountCents ?? it.discount_cents ?? 0);
        const qty = Number(it.quantity || 1);
        const netAmt = it.netAmountCents ?? Math.max(0, Math.round(unitPrice * qty) - disc);
        return {
          name: it.name || it.product_name || 'Item',
          sku: it.sku || it.product_sku,
          barcode: it.barcode || it.product_barcode,
          quantity: qty,
          unit: it.unit || it.product_unit || 'PIECE',
          unitPriceCents: unitPrice,
          discountCents: disc,
          netAmountCents: netAmt,
          totalCents: Number(it.totalCents ?? it.total_cents ?? netAmt),
          size: it.size || it.variant_size,
          color: it.color || it.variant_color,
          variantName: it.variantName || it.variant_label,
          fabric: it.fabric || it.product_fabric,
          genericFormula: it.genericFormula || it.product_generic_formula,
          strength: it.strength || it.product_strength,
          dosageForm: it.dosageForm || it.product_dosage_form,
          batchNumber: it.batchNumber || it.batch_number,
          expiryDate: it.expiryDate || it.batch_expiry_date,
          notes: it.notes,
          serialNumber: it.serialNumber || it.serial_number,
          warrantyDays: Number(it.warrantyDays ?? it.warranty_days ?? 0)
        };
      }),
    [sale.items]
  );

  const activePaperMm = resolveReceiptPaperWidthMm(cfg);
  const activePaperPx = resolveReceiptPaperWidthPx(cfg);

  const handlePrint = async () => {
    try {
      const res = await POSBridge.hardware.printReceipt({
        storeName: settings?.receiptHeader || settings?.name || 'Billmate POS',
        headerTagline: cfg.headerTagline || '',
        address: [settings?.address, settings?.city].filter(Boolean).join(', '),
        phone: settings?.phone || '',
        ntn: settings?.taxRegistrationNumber || '',
        footerNote: settings?.receiptFooter || 'Thank you for shopping with us!',
        invoiceNumber: sale.invoiceNumber,
        registerId: sale.registerId || 'REG-01',
        orderMode: sale.orderMode || 'WALK_IN',
        tableLabel: sale.tableNumber || sale.tableLabel,
        waiterName: sale.waiterName,
        fbrInvoiceNumber: sale.fbrInvoiceNumber || sale.fbr_invoice_number,
        fbrQrData: sale.fbrQrData || sale.fbr_qr_data,
        createdAt: sale.createdAt,
        cashierName: sale.cashierName || sale.userName || 'Cashier',
        customerName: sale.customerName,
        customerPhone: sale.customerPhone,
        rxReference: sale.rxReference,
        items: normalizedItems,
        subtotalCents,
        discountCents,
        taxCents,
        posChargesCents,
        appliedCharges,
        roundedCents,
        totalCents,
        paidCents: totalPaidCents,
        changeCents: effectiveChangeCents,
        payments: paymentsList,
        paperSize: activePaperMm <= 62 ? '58MM' : '80MM',
        receiptConfig: cfg,
        kickDrawer: false
      });

      if (res?.simulated) {
        window.print();
      } else {
        setPrintStatus('Receipt sent to thermal printer');
        setTimeout(() => setPrintStatus(null), 3500);
      }
    } catch {
      window.print();
    }
  };

  const modalMaxWidthPx = Math.min(880, Math.max(480, activePaperPx + 96));

  return (
    <div className="modal-overlay">
      <style>{`
        @media print {
          @page {
            size: ${activePaperMm}mm auto;
            margin: 0;
          }
          html, body {
            height: auto !important;
            overflow: visible !important;
            background: #ffffff !important;
          }
          body * {
            visibility: hidden !important;
          }
          #billmate-printable-receipt, #billmate-printable-receipt * {
            visibility: visible !important;
          }
          #billmate-printable-receipt {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: ${activePaperMm}mm !important;
            max-width: none !important;
            height: auto !important;
            overflow: visible !important;
            box-shadow: none !important;
            border: none !important;
            margin: 0 !important;
            padding: 3mm !important;
          }
        }
      `}</style>

      <div
        className="modal-content"
        style={{
          maxWidth: `${modalMaxWidthPx}px`,
          width: '96%',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
      >
        {/* Header */}
        <div className="modal-header" style={{ flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Receipt size={18} color="var(--accent-cyan)" />
            <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
              Receipt Confirmation
            </h2>
            <span className="badge badge-info" style={{ fontSize: '10px' }}>
              {activePaperMm}mm • {normalizedItems.length} {normalizedItems.length === 1 ? 'Item' : 'Items'}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '4px 10px', fontSize: '11px' }}
              onClick={() => setShowQuickSizeBar((prev) => !prev)}
              title="Adjust variable receipt width"
            >
              <Sliders size={12} />
              <span>Size ({activePaperMm}mm)</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px', display: 'flex' }}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Optional On-the-Fly Variable Bill Width Adjuster */}
        {showQuickSizeBar && (
          <div
            style={{
              flexShrink: 0,
              padding: '8px 18px',
              backgroundColor: 'var(--bg-surface-elevated)',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
              fontSize: '11px'
            }}
          >
            <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
              {(['58MM', '72MM', '80MM', '112MM', 'A5', 'A4'] as ReceiptPaperSize[]).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  className="btn-secondary"
                  style={{
                    padding: '3px 8px',
                    fontSize: '10.5px',
                    borderColor: cfg.paperSize === sz && overrideWidthMm === null ? 'var(--accent-indigo)' : undefined
                  }}
                  onClick={() => {
                    setOverrideWidthMm(null);
                    setOverridePaperSize(sz);
                  }}
                >
                  {sz}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span className="mono" style={{ color: 'var(--text-muted)', fontWeight: 700 }}>
                Width: {activePaperMm}mm
              </span>
              <input
                type="range"
                min={48}
                max={210}
                step={2}
                value={activePaperMm}
                onChange={(e) => setOverrideWidthMm(Number(e.target.value))}
                style={{ width: '110px', cursor: 'pointer', accentColor: 'var(--accent-indigo)' }}
              />
            </div>
          </div>
        )}

        {/* High-Visibility Cash Change Banner */}
        {effectiveChangeCents > 0 && (
          <div
            style={{
              flexShrink: 0,
              padding: '10px 18px',
              backgroundColor: 'rgba(16, 185, 129, 0.14)',
              borderBottom: '1px solid rgba(16, 185, 129, 0.35)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '10px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--accent-emerald)', fontWeight: 800, fontSize: '12px' }}>
              <ArrowRightLeft size={15} />
              <span>Return Cash Change to Customer:</span>
            </div>
            <span className="mono" style={{ fontSize: '18px', fontWeight: 900, color: 'var(--accent-emerald)' }}>
              {Money.formatPKR(effectiveChangeCents)}
            </span>
          </div>
        )}

        {printStatus && (
          <div
            style={{
              flexShrink: 0,
              padding: '8px 16px',
              backgroundColor: 'rgba(16, 185, 129, 0.12)',
              borderBottom: '1px solid rgba(16, 185, 129, 0.25)',
              color: 'var(--accent-emerald)',
              fontSize: '11.5px',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '7px'
            }}
          >
            <CheckCircle2 size={14} />
            <span>{printStatus}</span>
          </div>
        )}

        {/* Pure Block Scroll Container — Guarantees Zero Top/Bottom Clipping Regardless of Item Count! */}
        <div
          className="modal-body"
          style={{
            display: 'block',
            flex: '1 1 auto',
            minHeight: 0,
            maxHeight: 'none',
            overflowY: 'auto',
            overflowX: 'auto',
            padding: '20px 24px 28px 24px'
          }}
        >
          <ReceiptPaperView
            id="billmate-printable-receipt"
            config={cfg}
            businessVertical={activeVertical}
            storeInfo={{
              name: settings?.name,
              receiptHeader: settings?.receiptHeader,
              receiptFooter: settings?.receiptFooter,
              address: settings?.address,
              city: settings?.city,
              phone: settings?.phone,
              taxRegistrationNumber: settings?.taxRegistrationNumber
            }}
            sale={{
              invoiceNumber: sale.invoiceNumber,
              createdAt: sale.createdAt,
              registerId: sale.registerId || 'REG-01',
              cashierName: sale.cashierName || sale.userName,
              orderMode: sale.orderMode,
              tableLabel: sale.tableNumber || sale.tableLabel,
              waiterName: sale.waiterName,
              customerName: sale.customerName,
              customerPhone: sale.customerPhone,
              customerLoyaltyPoints: sale.customerLoyaltyPoints,
              rxReference: sale.rxReference,
              deliveryInfo: sale.deliveryInfo,
              notes: sale.notes,
              fbrInvoiceNumber: sale.fbrInvoiceNumber || sale.fbr_invoice_number,
              items: normalizedItems,
              subtotalCents,
              discountCents,
              taxCents,
              posChargesCents,
              appliedCharges,
              roundedCents,
              totalCents,
              payments: paymentsList,
              changeCents: effectiveChangeCents
            }}
          />
        </div>

        <div className="modal-footer" style={{ flexShrink: 0 }}>
          <button type="button" className="btn-secondary" onClick={handlePrint}>
            <Printer size={14} /> Print Receipt
          </button>
          <button type="button" className="btn-primary" onClick={onNewSale}>
            <Plus size={14} /> Next Transaction
          </button>
        </div>
      </div>
    </div>
  );
};

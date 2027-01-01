import React from 'react';
import { QrCode } from 'lucide-react';
import { Money } from '../../../../../packages/domain/src/money.ts';
import { BillmateLogo } from './BillmateLogo.tsx';
import {
  DEFAULT_RECEIPT_TEMPLATE_CONFIG,
  normalizeBusinessVertical,
  resolveReceiptPaperWidthMm,
  resolveReceiptPaperWidthPx,
  type AppliedPosCharge,
  type BusinessBillVertical,
  type ReceiptTemplateConfig
} from '../../../../../packages/shared-types/src/index.ts';

export function formatReceiptPaymentLabel(method: string, customCashLabel?: string): string {
  const upper = String(method || 'CASH').toUpperCase();
  switch (upper) {
    case 'CASH':
      return customCashLabel?.trim() || 'CASH RECEIVED';
    case 'CARD_1LINK':
      return 'CARD (1LINK)';
    case 'JAZZCASH_QR':
      return 'JAZZCASH QR';
    case 'EASYPAISA_QR':
      return 'EASYPAISA QR';
    case 'RAAST':
      return 'RAAST INSTANT';
    case 'BANK_TRANSFER':
      return 'BANK TRANSFER';
    case 'STORE_CREDIT':
      return 'STORE CREDIT';
    case 'UDHAAR_CREDIT':
      return 'UDHAAR / KHATA';
    default:
      return upper.replace(/_/g, ' ');
  }
}

export interface ReceiptPaperViewProps {
  id?: string;
  config: ReceiptTemplateConfig;
  businessVertical?: BusinessBillVertical;
  storeInfo: {
    name?: string;
    receiptHeader?: string;
    receiptFooter?: string;
    address?: string;
    city?: string;
    phone?: string;
    taxRegistrationNumber?: string;
  };
  sale: {
    invoiceNumber: string;
    createdAt: string;
    registerId?: string;
    cashierName?: string;
    orderMode?: string;
    tableLabel?: string;
    waiterName?: string;
    customerName?: string;
    customerPhone?: string;
    customerLoyaltyPoints?: number;
    rxReference?: string;
    deliveryInfo?: { customerPhone?: string; address?: string };
    notes?: string;
    fbrInvoiceNumber?: string;
    items: Array<{
      name: string;
      sku?: string;
      barcode?: string;
      quantity: number;
      unit?: string;
      unitPriceCents: number;
      discountCents?: number;
      netAmountCents?: number;
      size?: string;
      color?: string;
      variantName?: string;
      fabric?: string;
      genericFormula?: string;
      strength?: string;
      dosageForm?: string;
      batchNumber?: string;
      expiryDate?: string;
      serialNumber?: string;
      warrantyDays?: number;
      notes?: string;
    }>;
    subtotalCents: number;
    discountCents: number;
    taxCents: number;
    isInclusiveTax?: boolean;
    posChargesCents?: number;
    appliedCharges?: AppliedPosCharge[];
    roundedCents?: number;
    totalCents: number;
    payments: Array<{ method: string; amountCents: number }>;
    changeCents: number;
  };
}

export const ReceiptPaperView: React.FC<ReceiptPaperViewProps> = ({
  id,
  config,
  businessVertical,
  storeInfo,
  sale
}) => {
  const cfg: ReceiptTemplateConfig = {
    ...DEFAULT_RECEIPT_TEMPLATE_CONFIG,
    ...config
  };

  const vertical = normalizeBusinessVertical(businessVertical || cfg.businessVertical);
  const paperWidthMm = resolveReceiptPaperWidthMm(cfg);
  const paperWidthPx = resolveReceiptPaperWidthPx(cfg);
  const isWideInvoice = paperWidthMm >= 135;
  const baseFontPx = Math.max(9, Math.min(16, Number(cfg.fontSizePx || 12)));
  const smallFontPx = Math.max(8.5, baseFontPx - 1.5);
  const titleFontPx = Math.round(baseFontPx * (isWideInvoice ? 1.5 : 1.32));

  const fontStack =
    cfg.fontFamily === 'SANS'
      ? '"Plus Jakarta Sans", "Inter", "Segoe UI", system-ui, sans-serif'
      : cfg.fontFamily === 'SERIF'
      ? '"Georgia", "Cambria", "Times New Roman", serif'
      : '"JetBrains Mono", "Courier New", Courier, monospace';

  const padMap = {
    COMPACT: isWideInvoice ? '16px 18px' : '12px 12px',
    STANDARD: isWideInvoice ? '24px 28px' : '18px 16px',
    SPACIOUS: isWideInvoice ? '30px 34px' : '24px 20px'
  };
  const paperPadding = padMap[cfg.contentDensity || 'STANDARD'];

  const borderCss =
    cfg.dividerStyle === 'SOLID'
      ? '1px solid #1e293b'
      : cfg.dividerStyle === 'DOTTED'
      ? '1px dotted #475569'
      : cfg.dividerStyle === 'DOUBLE'
      ? '3px double #1e293b'
      : '1px dashed #475569';

  const customFields = Array.isArray(cfg.customFields) ? cfg.customFields.filter((f) => f.enabled && (f.label || f.value)) : [];
  const headerCustomFields = customFields.filter((f) => f.position === 'HEADER');
  const footerCustomFields = customFields.filter((f) => f.position === 'FOOTER');

  const totalUnitsQty = (sale.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0);
  const headerTextAlign = cfg.headerAlignment === 'LEFT' ? 'left' : 'center';

  return (
    <div
      id={id}
      style={{
        width: `${paperWidthPx}px`,
        maxWidth: '100%',
        height: 'auto',
        minHeight: 'fit-content',
        backgroundColor: '#ffffff',
        color: '#0f172a',
        fontFamily: fontStack,
        fontSize: `${baseFontPx}px`,
        lineHeight: cfg.contentDensity === 'COMPACT' ? 1.32 : cfg.contentDensity === 'SPACIOUS' ? 1.55 : 1.44,
        padding: paperPadding,
        borderRadius: '6px',
        boxShadow: '0 8px 26px rgba(0, 0, 0, 0.28)',
        border: '1px solid #cbd5e1',
        boxSizing: 'border-box',
        margin: '0 auto',
        overflow: 'visible',
        flexShrink: 0
      }}
    >
      {/* 1. Store Header & Custom Logo */}
      <div
        style={{
          textAlign: headerTextAlign,
          marginBottom: '10px',
          display: isWideInvoice && cfg.headerAlignment === 'LEFT' ? 'flex' : 'block',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: '16px'
        }}
      >
        <div>
          {cfg.showStoreLogo && (
            <div
              style={{
                display: 'flex',
                justifyContent: cfg.headerAlignment === 'LEFT' ? 'flex-start' : 'center',
                marginBottom: '6px'
              }}
            >
              {cfg.customLogoDataUrl ? (
                <img
                  src={cfg.customLogoDataUrl}
                  alt="Business Logo"
                  style={{
                    maxHeight: `${Math.max(20, Math.min(110, cfg.logoSizePx || 36))}px`,
                    maxWidth: '180px',
                    objectFit: 'contain'
                  }}
                />
              ) : (
                <BillmateLogo size={Math.max(20, Math.min(90, cfg.logoSizePx || 32))} />
              )}
            </div>
          )}

          <div
            style={{
              fontWeight: 900,
              fontSize: `${titleFontPx}px`,
              textTransform: 'uppercase',
              letterSpacing: vertical === 'BOUTIQUE' ? '0.08em' : '0.02em',
              color: '#0f172a'
            }}
          >
            {storeInfo.receiptHeader || storeInfo.name || 'BILLMATE POS'}
          </div>

          {cfg.headerTagline && (
            <div style={{ fontSize: `${smallFontPx}px`, fontWeight: 600, color: '#334155', marginTop: '2px' }}>
              {cfg.headerTagline}
            </div>
          )}

          {cfg.showStoreAddress && (storeInfo.address || storeInfo.city) && (
            <div style={{ fontSize: `${smallFontPx}px`, color: '#334155', marginTop: '2px' }}>
              {[storeInfo.address, storeInfo.city].filter(Boolean).join(', ')}
            </div>
          )}

          {cfg.showStorePhone && storeInfo.phone && (
            <div style={{ fontSize: `${smallFontPx}px`, color: '#334155' }}>
              Tel: {storeInfo.phone}
            </div>
          )}

          {cfg.showTaxRegistration && storeInfo.taxRegistrationNumber && (
            <div style={{ fontSize: `${smallFontPx}px`, fontWeight: 700, marginTop: '2px' }}>
              NTN/STRN: {storeInfo.taxRegistrationNumber}
            </div>
          )}

          {/* Pharmacy-Specific Header Field: Drug Sale License # */}
          {vertical === 'PHARMACY' && cfg.showPharmacyDrugLicense && cfg.pharmacyDrugLicenseNumber && (
            <div style={{ fontSize: `${smallFontPx}px`, fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>
              Drug Sale Lic: {cfg.pharmacyDrugLicenseNumber}
            </div>
          )}

          {/* Custom Header Fields */}
          {headerCustomFields.map((cf) => (
            <div key={cf.id} style={{ fontSize: `${smallFontPx}px`, color: '#334155', marginTop: '1px' }}>
              {cf.label ? <><strong>{cf.label}:</strong> {cf.value}</> : cf.value}
            </div>
          ))}
        </div>

        {cfg.receiptTitle && (
          <div style={{ marginTop: isWideInvoice && cfg.headerAlignment === 'LEFT' ? '0' : '7px' }}>
            <span
              style={{
                display: 'inline-block',
                padding: vertical === 'BOUTIQUE' ? '2px 12px' : '2px 9px',
                border: vertical === 'BOUTIQUE' ? '1.5px solid #0f172a' : '1px solid #0f172a',
                borderRadius: vertical === 'BOUTIQUE' ? '2px' : '0px',
                fontSize: `${Math.max(9, smallFontPx - 0.5)}px`,
                fontWeight: 800,
                letterSpacing: '0.07em',
                textTransform: 'uppercase'
              }}
            >
              {cfg.receiptTitle}
            </span>
          </div>
        )}
      </div>

      {/* Restaurant Prominent Order Banner */}
      {vertical === 'RESTAURANT' && cfg.showRestaurantOrderBanner && sale.orderMode && (
        <div
          style={{
            margin: '6px 0',
            padding: '4px 8px',
            backgroundColor: '#0f172a',
            color: '#ffffff',
            textAlign: 'center',
            fontWeight: 800,
            fontSize: `${smallFontPx}px`,
            letterSpacing: '0.08em',
            textTransform: 'uppercase'
          }}
        >
          {sale.orderMode.replace(/_/g, ' ')}
          {cfg.showRestaurantTableServer && sale.tableLabel ? ` • ${sale.tableLabel}` : ''}
        </div>
      )}

      {/* 2. Metadata Block */}
      {(cfg.showInvoiceNumber ||
        cfg.showDateTime ||
        cfg.showRegisterId ||
        cfg.showCashierName ||
        cfg.showOrderType ||
        cfg.showCustomerInfo ||
        (vertical === 'PHARMACY' && cfg.showPharmacyDoctorRx && sale.rxReference)) && (
        <div
          style={{
            borderTop: borderCss,
            borderBottom: borderCss,
            padding: '6px 0',
            margin: '8px 0',
            fontSize: `${smallFontPx}px`,
            display: 'flex',
            flexDirection: 'column',
            gap: '2px'
          }}
        >
          {(cfg.showInvoiceNumber || cfg.showDateTime) && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
              {cfg.showInvoiceNumber ? (
                <span>
                  {cfg.invoiceLabel || 'Invoice'}: <strong>{sale.invoiceNumber}</strong>
                </span>
              ) : (
                <span />
              )}
              {cfg.showDateTime && (
                <span>{new Date(sale.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              )}
            </div>
          )}

          {(cfg.showDateTime || cfg.showRegisterId) && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
              {cfg.showDateTime ? <span>Date: {new Date(sale.createdAt).toLocaleDateString()}</span> : <span />}
              {cfg.showRegisterId && <span>Reg: {sale.registerId || 'REG-01'}</span>}
            </div>
          )}

          {cfg.showCashierName && sale.cashierName && (
            <div>
              {cfg.cashierLabel || 'Cashier'}: <strong>{sale.cashierName}</strong>
            </div>
          )}

          {sale.tableLabel && !(vertical === 'RESTAURANT' && cfg.showRestaurantOrderBanner && cfg.showRestaurantTableServer) && (
            <div>
              Table: <strong>{sale.tableLabel}</strong>
            </div>
          )}

          {sale.waiterName && (
            <div>
              Waiter: <strong>{sale.waiterName}</strong>
            </div>
          )}

          {cfg.showOrderType && sale.orderMode && !(vertical === 'RESTAURANT' && cfg.showRestaurantOrderBanner) && (
            <div>
              Order Type: <strong>{sale.orderMode.replace(/_/g, ' ')}</strong>
            </div>
          )}

          {cfg.showCustomerInfo && sale.customerName && sale.customerName !== 'Walk-in Customer' && (
            <div>
              {cfg.customerLabel || 'Customer'}: <strong>{sale.customerName}</strong>
              {sale.customerPhone ? ` (${sale.customerPhone})` : ''}
            </div>
          )}

          {/* Pharmacy Prescribing Doctor / Rx Reference */}
          {vertical === 'PHARMACY' && cfg.showPharmacyDoctorRx && sale.rxReference && (
            <div>
              Rx / Prescriber: <strong>{sale.rxReference}</strong>
            </div>
          )}

          {/* Restaurant Delivery Address Box */}
          {vertical === 'RESTAURANT' &&
            cfg.showRestaurantDeliveryBox &&
            sale.deliveryInfo &&
            (sale.deliveryInfo.address || sale.deliveryInfo.customerPhone) && (
              <div style={{ marginTop: '3px', padding: '4px 6px', border: '1px solid #94a3b8', borderRadius: '3px' }}>
                <div style={{ fontWeight: 800 }}>Delivery Details:</div>
                {sale.deliveryInfo.customerPhone && <div>Tel: {sale.deliveryInfo.customerPhone}</div>}
                {sale.deliveryInfo.address && <div>Addr: {sale.deliveryInfo.address}</div>}
              </div>
            )}
        </div>
      )}

      {/* 3. Line Items Table */}
      <div style={{ marginBottom: '8px' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: isWideInvoice ? '2.4fr 0.7fr 1fr' : '1.95fr 0.55fr 1.15fr',
            fontWeight: 800,
            fontSize: `${smallFontPx}px`,
            borderBottom: '1.5px solid #0f172a',
            paddingBottom: '4px',
            marginBottom: '5px',
            letterSpacing: '0.03em'
          }}
        >
          <span>{cfg.itemColumnLabel || 'ITEM'}</span>
          <span style={{ textAlign: 'center' }}>{cfg.qtyColumnLabel || 'QTY'}</span>
          <span style={{ textAlign: 'right' }}>{cfg.amountColumnLabel || 'AMOUNT'}</span>
        </div>

        {(sale.items || []).map((item, idx) => {
          const unitPrice = Number(item.unitPriceCents || 0);
          const lineDisc = Number(item.discountCents || 0);
          const qty = Number(item.quantity || 1);
          const lineMerchandiseCents =
            item.netAmountCents ?? Math.max(0, Math.round(unitPrice * qty) - lineDisc);
          const unitLabel = item.unit && item.unit !== 'PIECE' ? ` ${item.unit}` : '';

          return (
            <div
              key={idx}
              style={{
                padding: cfg.contentDensity === 'COMPACT' ? '2px 0' : '4px 0',
                borderBottom: idx < sale.items.length - 1 ? '1px dotted #e2e8f0' : 'none'
              }}
            >
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: isWideInvoice ? '2.4fr 0.7fr 1fr' : '1.95fr 0.55fr 1.15fr',
                  alignItems: 'baseline',
                  gap: '4px'
                }}
              >
                <span style={{ fontWeight: 700, wordBreak: 'break-word' }}>
                  {cfg.showLineNumbers ? `${idx + 1}. ` : ''}
                  {item.name}
                </span>
                <span style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                  {qty}
                  {vertical === 'GROCERY' && unitLabel ? unitLabel : ''}
                </span>
                <span style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>
                  {Money.formatPKR(lineMerchandiseCents)}
                </span>
              </div>

              {/* SKU / Barcode / Unit Price Subline */}
              {((cfg.showItemSku && item.sku) ||
                (cfg.showItemBarcode && item.barcode) ||
                (cfg.showUnitPrice && unitPrice > 0) ||
                (vertical === 'GROCERY' && cfg.showGroceryWeightDetails && item.unit === 'KG')) && (
                <div style={{ fontSize: `${Math.max(8.5, smallFontPx - 0.5)}px`, color: '#475569', marginTop: '1px' }}>
                  {cfg.showItemSku && item.sku ? `SKU: ${item.sku}  ` : ''}
                  {cfg.showItemBarcode && item.barcode ? `EAN: ${item.barcode}  ` : ''}
                  {cfg.showUnitPrice && unitPrice > 0
                    ? `(${qty}${unitLabel} × ${Money.formatPKR(unitPrice)}${unitLabel ? `/${item.unit}` : ''})`
                    : ''}
                </div>
              )}

              {/* Boutique Vertical Metadata: Size, Colour & Fabric */}
              {vertical === 'BOUTIQUE' &&
                ((cfg.showBoutiqueSizeColor && (item.size || item.color)) ||
                  (cfg.showBoutiqueFabric && item.fabric)) && (
                  <div style={{ fontSize: `${Math.max(8.5, smallFontPx - 0.5)}px`, color: '#334155', marginTop: '1px' }}>
                    {cfg.showBoutiqueSizeColor && (item.size || item.color) && (
                      <span>
                        {[item.size ? `Size: ${item.size}` : '', item.color ? `Colour: ${item.color}` : '']
                          .filter(Boolean)
                          .join(' • ')}
                      </span>
                    )}
                    {cfg.showBoutiqueSizeColor && (item.size || item.color) && cfg.showBoutiqueFabric && item.fabric
                      ? ' | '
                      : ''}
                    {cfg.showBoutiqueFabric && item.fabric && <span>Fabric: {item.fabric}</span>}
                  </div>
                )}

              {/* Pharmacy Vertical Metadata: Generic Formula & Batch/Expiry */}
              {vertical === 'PHARMACY' &&
                ((cfg.showPharmacyGenericFormula && (item.genericFormula || item.strength)) ||
                  (cfg.showPharmacyBatchExpiry && (item.batchNumber || item.expiryDate))) && (
                  <div style={{ fontSize: `${Math.max(8.5, smallFontPx - 0.5)}px`, color: '#334155', marginTop: '1px' }}>
                    {cfg.showPharmacyGenericFormula && (item.genericFormula || item.strength) && (
                      <div>
                        Formula: {[item.genericFormula, item.strength, item.dosageForm].filter(Boolean).join(' ')}
                      </div>
                    )}
                    {cfg.showPharmacyBatchExpiry && (item.batchNumber || item.expiryDate) && (
                      <div>
                        {item.batchNumber ? `Batch: ${item.batchNumber}` : ''}
                        {item.batchNumber && item.expiryDate ? ' • ' : ''}
                        {item.expiryDate ? `Exp: ${new Date(item.expiryDate).toLocaleDateString()}` : ''}
                      </div>
                    )}
                  </div>
                )}

              {/* Line Discounts */}
              {cfg.showLineDiscounts && lineDisc > 0 && (
                <div style={{ fontSize: `${Math.max(8.5, smallFontPx - 0.5)}px`, color: '#0f172a', fontWeight: 600 }}>
                  Item Discount: -{Money.formatPKR(lineDisc)}
                </div>
              )}

              {/* Retail Serial/IMEI & Warranty */}
              {cfg.showItemNotesAndWarranty &&
                (vertical !== 'GENERAL_RETAIL' || cfg.showRetailSerialImei) &&
                item.serialNumber && (
                  <div style={{ fontSize: `${Math.max(8.5, smallFontPx - 0.5)}px`, color: '#1e293b', fontWeight: 600 }}>
                    SN / IMEI: {item.serialNumber}
                  </div>
                )}

              {cfg.showItemNotesAndWarranty &&
                (vertical !== 'GENERAL_RETAIL' || cfg.showRetailWarrantyCard) &&
                Boolean(item.warrantyDays && item.warrantyDays > 0) && (
                  <div style={{ fontSize: `${Math.max(8.5, smallFontPx - 0.5)}px`, color: '#1e293b' }}>
                    Warranty: {item.warrantyDays} Days Valid
                  </div>
                )}

              {/* Item Notes (Boutique Alteration / Restaurant Prep / General Note) */}
              {cfg.showItemNotesAndWarranty &&
                item.notes &&
                (vertical !== 'BOUTIQUE' || cfg.showBoutiqueAlterationNotes) &&
                (vertical !== 'RESTAURANT' || cfg.showRestaurantPrepNotes) && (
                  <div style={{ fontSize: `${Math.max(8.5, smallFontPx - 0.5)}px`, color: '#334155', fontStyle: 'italic' }}>
                    * {vertical === 'BOUTIQUE' ? 'Alteration: ' : vertical === 'RESTAURANT' ? 'Kitchen: ' : ''}
                    {item.notes}
                  </div>
                )}
            </div>
          );
        })}
      </div>

      {cfg.showTotalItemsCount && (
        <div style={{ fontSize: `${smallFontPx}px`, color: '#334155', marginBottom: '6px' }}>
          Items: {(sale.items || []).length} | Total Qty: {Number(totalUnitsQty.toFixed(3))}
        </div>
      )}

      {sale.notes && (
        <div style={{ borderTop: '1px dotted #64748b', padding: '4px 0', fontSize: `${smallFontPx}px` }}>
          Notes: {sale.notes}
        </div>
      )}

      {/* 4. Totals, Taxes, POS Charges & Cash Change */}
      <div
        style={{
          borderTop: borderCss,
          paddingTop: '6px',
          fontSize: `${baseFontPx}px`,
          display: 'flex',
          flexDirection: 'column',
          gap: '2px'
        }}
      >
        {cfg.showSubtotal && (
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>{cfg.subtotalLabel || 'Subtotal'}:</span>
            <span>{Money.formatPKR(sale.subtotalCents)}</span>
          </div>
        )}

        {cfg.showDiscountRow && sale.discountCents > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
            <span>{cfg.discountLabel || 'Discount'}:</span>
            <span>- {Money.formatPKR(sale.discountCents)}</span>
          </div>
        )}

        {cfg.showTaxRow && (sale.taxCents > 0 || !cfg.hideZeroTax) && (
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>
              {cfg.taxLabel || 'Tax'}
              {sale.isInclusiveTax ? ' (Incl.)' : ''}:
            </span>
            <span>{Money.formatPKR(sale.taxCents)}</span>
          </div>
        )}

        {cfg.showPosChargesRow &&
          (Array.isArray(sale.appliedCharges) && sale.appliedCharges.length > 0 ? (
            sale.appliedCharges.map((chg) => (
              <div key={chg.id} style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>{chg.name}:</span>
                <span>{Money.formatPKR(chg.amountCents)}</span>
              </div>
            ))
          ) : (sale.posChargesCents || 0) > 0 ? (
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>POS Charges:</span>
              <span>{Money.formatPKR(sale.posChargesCents || 0)}</span>
            </div>
          ) : null)}

        {Boolean(sale.roundedCents && sale.roundedCents !== 0) && (
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: `${smallFontPx}px` }}>
            <span>Rounding:</span>
            <span>
              {(sale.roundedCents || 0) > 0 ? '+' : ''}
              {Money.formatPKR(sale.roundedCents || 0)}
            </span>
          </div>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            fontWeight: 900,
            fontSize: `${Math.round(baseFontPx * 1.18)}px`,
            marginTop: '4px',
            borderTop: '1.5px solid #0f172a',
            borderBottom: '1px solid #0f172a',
            padding: '5px 0'
          }}
        >
          <span>{cfg.totalLabel || 'TOTAL'}:</span>
          <span>{Money.formatPKR(sale.totalCents)}</span>
        </div>

        {/* Payment Tender Breakdown */}
        {cfg.showPaymentBreakdown &&
          (sale.payments || []).map((p, idx) => (
            <div
              key={idx}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontWeight: 700,
                fontSize: `${smallFontPx + 0.5}px`,
                marginTop: idx === 0 ? '4px' : 0
              }}
            >
              <span>{formatReceiptPaymentLabel(p.method, cfg.paidLabel)}:</span>
              <span>{Money.formatPKR(p.amountCents)}</span>
            </div>
          ))}

        {/* Cash Change Returned */}
        {cfg.showChangeReturned && (sale.changeCents > 0 || cfg.alwaysShowChangeRow) && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontWeight: 900,
              fontSize: `${baseFontPx}px`,
              marginTop: '3px',
              paddingTop: '3px',
              borderTop: '1px dashed #64748b'
            }}
          >
            <span>{cfg.changeLabel || 'CHANGE RETURNED'}:</span>
            <span>{Money.formatPKR(sale.changeCents)}</span>
          </div>
        )}
      </div>

      {/* Savings Banner (Grocery / Universal) */}
      {(cfg.showSavingsBanner || (vertical === 'GROCERY' && cfg.showGrocerySavingsBox)) && sale.discountCents > 0 && (
        <div
          style={{
            marginTop: '8px',
            padding: '5px 8px',
            border: '1px solid #0f172a',
            textAlign: 'center',
            fontWeight: 800,
            fontSize: `${smallFontPx}px`
          }}
        >
          TOTAL SAVINGS ON THIS BILL: {Money.formatPKR(sale.discountCents)}
        </div>
      )}

      {/* Grocery Loyalty Points */}
      {vertical === 'GROCERY' &&
        cfg.showGroceryLoyaltySummary &&
        typeof sale.customerLoyaltyPoints === 'number' && (
          <div style={{ marginTop: '6px', textAlign: 'center', fontSize: `${smallFontPx}px`, fontWeight: 700 }}>
            Member Loyalty Balance: {sale.customerLoyaltyPoints} Pts
          </div>
        )}

      {/* Boutique Exchange & Tag Policy Box */}
      {vertical === 'BOUTIQUE' && cfg.showBoutiqueTrialPolicy && cfg.boutiqueExchangePolicyText && (
        <div
          style={{
            marginTop: '10px',
            padding: '6px 8px',
            border: '1px solid #334155',
            fontSize: `${Math.max(8.5, smallFontPx - 0.5)}px`,
            textAlign: 'center',
            lineHeight: 1.35
          }}
        >
          {cfg.boutiqueExchangePolicyText}
        </div>
      )}

      {/* Pharmacy Safety / Non-Returnable Advisory */}
      {vertical === 'PHARMACY' && cfg.showPharmacySafetyNotice && cfg.pharmacySafetyNoticeText && (
        <div
          style={{
            marginTop: '10px',
            padding: '6px 8px',
            border: '1px dashed #334155',
            fontSize: `${Math.max(8.5, smallFontPx - 0.5)}px`,
            textAlign: 'center',
            lineHeight: 1.35
          }}
        >
          {cfg.pharmacySafetyNoticeText}
        </div>
      )}

      {/* Restaurant Hospitality Note */}
      {vertical === 'RESTAURANT' && cfg.restaurantHospitalityNote && (
        <div style={{ marginTop: '8px', textAlign: 'center', fontSize: `${smallFontPx}px`, fontStyle: 'italic' }}>
          {cfg.restaurantHospitalityNote}
        </div>
      )}

      {/* Signature / Stamp Box */}
      {cfg.showSignatureBox && (
        <div
          style={{
            marginTop: '14px',
            paddingTop: '18px',
            display: 'flex',
            justifyContent: 'space-between',
            gap: '16px',
            fontSize: `${Math.max(8.5, smallFontPx - 0.5)}px`
          }}
        >
          <div style={{ flex: 1, borderTop: '1px solid #334155', textAlign: 'center', paddingTop: '3px' }}>
            {cfg.customerLabel || 'Customer'} Signature
          </div>
          <div style={{ flex: 1, borderTop: '1px solid #334155', textAlign: 'center', paddingTop: '3px' }}>
            Authorized Stamp
          </div>
        </div>
      )}

      {/* FBR Fiscal Stamp */}
      {sale.fbrInvoiceNumber && (
        <div
          style={{
            marginTop: '10px',
            padding: '8px',
            border: '1px solid #0f172a',
            textAlign: 'center',
            fontSize: `${smallFontPx}px`
          }}
        >
          <div style={{ fontWeight: 800 }}>FBR POS FISCAL INVOICE</div>
          <div>USIN: {sale.fbrInvoiceNumber}</div>
          <div style={{ marginTop: '4px', display: 'flex', justifyContent: 'center' }}>
            <QrCode size={38} color="#0f172a" />
          </div>
        </div>
      )}

      {/* Custom or Verification QR Code */}
      {!sale.fbrInvoiceNumber && cfg.showQrCode && (
        <div
          style={{
            marginTop: '10px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            fontSize: `${Math.max(8.5, smallFontPx - 1)}px`
          }}
        >
          <QrCode size={40} color="#0f172a" />
          <span style={{ marginTop: '2px', color: '#334155' }}>
            {cfg.qrCustomText?.trim() || sale.invoiceNumber}
          </span>
        </div>
      )}

      {/* Scannable Invoice Barcode */}
      {cfg.enableBarcodePrinting && sale.invoiceNumber && (
        <div style={{ textAlign: 'center', marginTop: '12px' }}>
          <div
            style={{
              height: '28px',
              width: isWideInvoice ? '220px' : '84%',
              margin: '0 auto',
              backgroundImage:
                'repeating-linear-gradient(90deg, #0f172a 0px, #0f172a 2px, transparent 2px, transparent 4px, #0f172a 4px, #0f172a 5px, transparent 5px, transparent 8px)'
            }}
          />
          <div style={{ fontSize: `${Math.max(8.5, smallFontPx - 1)}px`, letterSpacing: '0.14em', marginTop: '2px' }}>
            {sale.invoiceNumber}
          </div>
        </div>
      )}

      {/* Custom Footer Dynamic Lines */}
      {footerCustomFields.length > 0 && (
        <div style={{ marginTop: '10px', textAlign: 'center', fontSize: `${smallFontPx}px`, color: '#334155' }}>
          {footerCustomFields.map((cf) => (
            <div key={cf.id}>
              {cf.label ? <><strong>{cf.label}:</strong> {cf.value}</> : cf.value}
            </div>
          ))}
        </div>
      )}

      {/* Footer Return Policy */}
      {cfg.showFooterNote && (storeInfo.receiptFooter || '').trim() && (
        <div
          style={{
            textAlign: 'center',
            marginTop: '10px',
            fontSize: `${smallFontPx}px`,
            whiteSpace: 'pre-line',
            color: '#1e293b'
          }}
        >
          {storeInfo.receiptFooter}
        </div>
      )}

      {cfg.showPoweredBy && (
        <div
          style={{
            textAlign: 'center',
            marginTop: '6px',
            fontSize: `${Math.max(8, smallFontPx - 1.5)}px`,
            color: '#64748b'
          }}
        >
          Software by Billmate POS
        </div>
      )}
    </div>
  );
};

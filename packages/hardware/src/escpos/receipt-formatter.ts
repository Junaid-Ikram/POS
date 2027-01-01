import { EscPosBuilder, EscPosAlign, EscPosCutMode } from './command-builder.ts';
import { Money } from '../../../domain/src/money.ts';
import {
  DEFAULT_RECEIPT_TEMPLATE_CONFIG,
  normalizeBusinessVertical,
  resolveReceiptPaperWidthMm,
  type AppliedPosCharge,
  type ReceiptPaperSize,
  type ReceiptTemplateConfig
} from '../../../shared-types/src/index.ts';

export interface ReceiptSaleItem {
  name: string;
  sku?: string;
  barcode?: string;
  quantity: number;
  unitPriceCents: number;
  discountCents?: number;
  netAmountCents?: number;
  taxCents?: number;
  totalCents: number;
  unit?: string;
  size?: string;
  color?: string;
  fabric?: string;
  genericFormula?: string;
  strength?: string;
  dosageForm?: string;
  batchNumber?: string;
  expiryDate?: string;
  notes?: string;
  serialNumber?: string;
  warrantyDays?: number;
}

export interface ReceiptPayment {
  method: string;
  amountCents: number;
  referenceNumber?: string;
}

export interface ReceiptTaxItem {
  name: string;
  rateBasisPoints: number;
  taxCents: number;
}

export interface ReceiptData {
  storeName: string;
  branchName?: string;
  headerTagline?: string;
  address?: string;
  phone?: string;
  ntn?: string;
  headerNote?: string;
  footerNote?: string;
  invoiceNumber: string;
  registerId?: string;
  fbrInvoiceNumber?: string;
  fbrQrData?: string;
  orderMode?: string;
  tableLabel?: string;
  waiterName?: string;
  rxReference?: string;
  createdAt: string;
  cashierName: string;
  customerName?: string;
  customerPhone?: string;
  customerBalanceCents?: number;
  items: ReceiptSaleItem[];
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  taxes?: ReceiptTaxItem[];
  posChargesCents?: number;
  appliedCharges?: AppliedPosCharge[];
  totalCents: number;
  roundedCents?: number;
  paidCents: number;
  changeCents: number;
  payments: ReceiptPayment[];
  paperSize?: ReceiptPaperSize;
  printBarcode?: boolean;
  printQrCode?: boolean;
  receiptConfig?: Partial<ReceiptTemplateConfig>;
  kickDrawer?: boolean;
}

function formatThermalPaymentLabel(method: string, customCashLabel?: string): string {
  const upper = String(method || 'CASH').toUpperCase();
  switch (upper) {
    case 'CASH':
      return customCashLabel && customCashLabel !== 'CASH RECEIVED' ? `${customCashLabel}:` : 'Cash Tendered:';
    case 'CARD_1LINK':
      return '1Link / Card:';
    case 'JAZZCASH_QR':
      return 'JazzCash QR:';
    case 'EASYPAISA_QR':
      return 'Easypaisa QR:';
    case 'RAAST':
      return 'Raast Instant:';
    case 'BANK_TRANSFER':
      return 'Bank Transfer:';
    case 'STORE_CREDIT':
      return 'Store Credit:';
    case 'UDHAAR_CREDIT':
      return 'Udhaar / Khata:';
    default:
      return `${upper.replace(/_/g, ' ')}:`;
  }
}

export class ReceiptFormatter {
  /**
   * Format receipt into ESC/POS binary buffer honoring variable paper widths & license-specific ReceiptTemplateConfig
   */
  public static format(data: ReceiptData): Buffer {
    const cfg: ReceiptTemplateConfig = {
      ...DEFAULT_RECEIPT_TEMPLATE_CONFIG,
      ...(data.receiptConfig || {}),
      paperSize: data.receiptConfig?.paperSize || data.paperSize || '80MM',
      enableBarcodePrinting:
        data.receiptConfig?.enableBarcodePrinting !== undefined
          ? Boolean(data.receiptConfig.enableBarcodePrinting)
          : data.printBarcode !== false,
      showQrCode:
        data.receiptConfig?.showQrCode !== undefined
          ? Boolean(data.receiptConfig.showQrCode)
          : Boolean(data.printQrCode)
    };

    const vertical = normalizeBusinessVertical(cfg.businessVertical);
    const widthMm = resolveReceiptPaperWidthMm(cfg);
    const isNarrow = widthMm <= 62;
    const cols = widthMm <= 62 ? 32 : widthMm <= 75 ? 42 : widthMm >= 105 ? 64 : 48;
    const hrChar = cfg.dividerStyle === 'DOTTED' ? '.' : cfg.dividerStyle === 'DOUBLE' ? '=' : '-';

    const customFields = Array.isArray(cfg.customFields)
      ? cfg.customFields.filter((f) => f.enabled && (f.label || f.value))
      : [];
    const headerCustomFields = customFields.filter((f) => f.position === 'HEADER');
    const footerCustomFields = customFields.filter((f) => f.position === 'FOOTER');

    const builder = new EscPosBuilder();

    // 1. Kick Cash Drawer if requested
    if (data.kickDrawer) {
      builder.pulseDrawer(0, 50, 500);
    }

    // 2. Header
    builder.align(cfg.headerAlignment === 'LEFT' ? EscPosAlign.LEFT : EscPosAlign.CENTER);

    if (data.headerNote) {
      builder.textLine(data.headerNote);
    }

    builder.bold(true).textSize(true, true);
    builder.textLine(data.storeName);
    builder.textSize(false, false).bold(false);

    if (cfg.headerTagline || data.headerTagline) {
      builder.textLine(cfg.headerTagline || data.headerTagline || '');
    }
    if (data.branchName) {
      builder.textLine(`(${data.branchName})`);
    }
    if (cfg.showStoreAddress && data.address) {
      builder.textLine(data.address);
    }
    if (cfg.showStorePhone && data.phone) {
      builder.textLine(`Tel: ${data.phone}`);
    }
    if (cfg.showTaxRegistration && data.ntn) {
      builder.textLine(`NTN/STRN: ${data.ntn}`);
    }
    if (vertical === 'PHARMACY' && cfg.showPharmacyDrugLicense && cfg.pharmacyDrugLicenseNumber) {
      builder.textLine(`Drug Lic: ${cfg.pharmacyDrugLicenseNumber}`);
    }
    for (const cf of headerCustomFields) {
      builder.textLine(cf.label ? `${cf.label}: ${cf.value}` : cf.value);
    }
    if (cfg.receiptTitle) {
      builder.bold(true).textLine(cfg.receiptTitle).bold(false);
    }

    builder.hr('=', cols);

    // 3. Invoice Metadata
    builder.align(EscPosAlign.LEFT);
    const invLabel = cfg.invoiceLabel && cfg.invoiceLabel !== 'Invoice' ? cfg.invoiceLabel : 'Inv';
    if (cfg.showInvoiceNumber || cfg.showDateTime) {
      builder.twoColumns(
        cfg.showInvoiceNumber ? `${invLabel}: ${data.invoiceNumber}` : '',
        cfg.showDateTime ? new Date(data.createdAt).toLocaleDateString() : '',
        cols
      );
    }
    if (cfg.showCashierName || cfg.showDateTime) {
      builder.twoColumns(
        cfg.showCashierName
          ? `${cfg.cashierLabel || 'Cashier'}: ${data.cashierName}`
          : cfg.showRegisterId && data.registerId
          ? `Reg: ${data.registerId}`
          : '',
        cfg.showDateTime ? new Date(data.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
        cols
      );
    }
    if (cfg.showRegisterId && data.registerId && cfg.showCashierName) {
      builder.twoColumns(
        `Register: ${data.registerId}`,
        cfg.showOrderType && data.orderMode ? `Type: ${data.orderMode}` : '',
        cols
      );
    } else if (cfg.showOrderType && data.orderMode) {
      builder.textLine(`Order Type: ${data.orderMode}`);
    }

    if (data.tableLabel || data.waiterName) {
      builder.twoColumns(
        data.tableLabel ? `Table: ${data.tableLabel}` : '',
        data.waiterName ? `Waiter: ${data.waiterName}` : '',
        cols
      );
    }

    if (cfg.showCustomerInfo && data.customerName && data.customerName !== 'Walk-in Customer') {
      builder.twoColumns(`${cfg.customerLabel || 'Cust'}: ${data.customerName}`, data.customerPhone || '', cols);
    }
    if (vertical === 'PHARMACY' && cfg.showPharmacyDoctorRx && data.rxReference) {
      builder.textLine(`Rx / Doctor: ${data.rxReference}`);
    }

    builder.hr(hrChar, cols);

    // 4. Column Headers
    const itemHeading = cfg.itemColumnLabel || 'ITEM DESCRIPTION';
    const col1Width = Math.floor(cols * 0.5);
    const col2Width = Math.floor(cols * 0.25);
    if (isNarrow || !cfg.showUnitPrice) {
      builder.twoColumns(`${itemHeading} / QTY`, 'AMOUNT (PKR)', cols);
    } else {
      builder.threeColumns(itemHeading, 'QTY x RATE', 'AMOUNT (PKR)', col1Width, col2Width, cols);
    }
    builder.hr(hrChar, cols);

    // 5. Line Items
    let totalUnitsQty = 0;
    data.items.forEach((it, idx) => {
      totalUnitsQty += Number(it.quantity || 0);
      const lineMerchandiseCents =
        it.netAmountCents ?? Math.max(0, Math.round(it.unitPriceCents * it.quantity) - (it.discountCents || 0));
      const itemTotal = Money.formatPKR(lineMerchandiseCents).replace('Rs. ', '');
      const displayName = cfg.showLineNumbers ? `${idx + 1}. ${it.name}` : it.name;
      const rateStr = cfg.showUnitPrice
        ? `${it.quantity}${it.unit && it.unit !== 'PIECE' ? it.unit : ''} x ${Money.formatPKR(it.unitPriceCents).replace('Rs. ', '')}`
        : `Qty: ${it.quantity}`;

      if (isNarrow || !cfg.showUnitPrice) {
        builder.textLine(displayName);
        builder.twoColumns(`  ${rateStr}`, itemTotal, cols);
      } else {
        builder.threeColumns(displayName, rateStr, itemTotal, col1Width, col2Width, cols);
      }

      if (cfg.showItemSku && it.sku) {
        builder.textLine(`  SKU: ${it.sku}`);
      }
      if (cfg.showItemBarcode && it.barcode) {
        builder.textLine(`  EAN: ${it.barcode}`);
      }
      if (vertical === 'BOUTIQUE') {
        if (cfg.showBoutiqueSizeColor && (it.size || it.color)) {
          builder.textLine(`  ${[it.size ? `Size: ${it.size}` : '', it.color ? `Colour: ${it.color}` : ''].filter(Boolean).join(' | ')}`);
        }
        if (cfg.showBoutiqueFabric && it.fabric) {
          builder.textLine(`  Fabric: ${it.fabric}`);
        }
      }
      if (vertical === 'PHARMACY') {
        if (cfg.showPharmacyGenericFormula && (it.genericFormula || it.strength)) {
          builder.textLine(`  Formula: ${[it.genericFormula, it.strength, it.dosageForm].filter(Boolean).join(' ')}`);
        }
        if (cfg.showPharmacyBatchExpiry && (it.batchNumber || it.expiryDate)) {
          builder.textLine(
            `  ${[it.batchNumber ? `Batch: ${it.batchNumber}` : '', it.expiryDate ? `Exp: ${it.expiryDate.slice(0, 10)}` : ''].filter(Boolean).join(' | ')}`
          );
        }
      }
      if (cfg.showLineDiscounts && it.discountCents && it.discountCents > 0) {
        builder.twoColumns('  (Line Discount)', `-${Money.formatPKR(it.discountCents).replace('Rs. ', '')}`, cols);
      }
      if (cfg.showItemNotesAndWarranty) {
        if (it.serialNumber && (vertical !== 'GENERAL_RETAIL' || cfg.showRetailSerialImei)) {
          builder.textLine(`  SN/IMEI: ${it.serialNumber}`);
        }
        if (it.warrantyDays && it.warrantyDays > 0 && (vertical !== 'GENERAL_RETAIL' || cfg.showRetailWarrantyCard)) {
          builder.textLine(`  Warranty: ${it.warrantyDays} Days`);
        }
        if (it.notes) {
          builder.textLine(`  Note: ${it.notes}`);
        }
      }
    });

    if (cfg.showTotalItemsCount) {
      builder.textLine(`Items: ${data.items.length} | Total Qty: ${Number(totalUnitsQty.toFixed(3))}`);
    }

    builder.hr(hrChar, cols);

    // 6. Summary Totals
    if (cfg.showSubtotal) {
      builder.twoColumns(`${cfg.subtotalLabel || 'Subtotal'}:`, Money.formatPKR(data.subtotalCents), cols);
    }

    if (cfg.showDiscountRow && data.discountCents > 0) {
      builder.twoColumns(`${cfg.discountLabel || 'Discount'}:`, `-${Money.formatPKR(data.discountCents)}`, cols);
    }

    if (cfg.showTaxRow && (data.taxCents > 0 || !cfg.hideZeroTax)) {
      builder.twoColumns(`${cfg.taxLabel || 'Tax'}:`, Money.formatPKR(data.taxCents || 0), cols);
    }

    if (cfg.showPosChargesRow) {
      if (Array.isArray(data.appliedCharges) && data.appliedCharges.length > 0) {
        for (const chg of data.appliedCharges) {
          builder.twoColumns(`${chg.name}:`, Money.formatPKR(chg.amountCents), cols);
        }
      } else if (data.posChargesCents && data.posChargesCents > 0) {
        builder.twoColumns('POS Charges:', Money.formatPKR(data.posChargesCents), cols);
      }
    }

    if (data.roundedCents && data.roundedCents !== 0) {
      builder.twoColumns('Rounding:', Money.formatPKR(data.roundedCents), cols);
    }

    builder.hr('=', cols);

    // Grand Total (preserve 'NET TOTAL:' unless custom totalLabel was explicitly set to something other than 'TOTAL')
    const effectiveTotalHeading =
      cfg.totalLabel && cfg.totalLabel !== 'TOTAL' ? `${cfg.totalLabel}:` : 'NET TOTAL:';
    builder.bold(true).textSize(!isNarrow, true);
    builder.twoColumns(effectiveTotalHeading, Money.formatPKR(data.totalCents), isNarrow ? cols : Math.floor(cols / 2));
    builder.textSize(false, false).bold(false);

    builder.hr('=', cols);

    // 7. Payment Tender Breakdown & Change Returned
    if (cfg.showPaymentBreakdown) {
      if (Array.isArray(data.payments) && data.payments.length > 0) {
        for (const p of data.payments) {
          builder.twoColumns(formatThermalPaymentLabel(p.method, cfg.paidLabel), Money.formatPKR(p.amountCents), cols);
        }
      } else if (data.paidCents > 0) {
        builder.twoColumns('Amount Received:', Money.formatPKR(data.paidCents), cols);
      }
    }

    if (cfg.showChangeReturned && (data.changeCents > 0 || cfg.alwaysShowChangeRow)) {
      builder.bold(true);
      builder.twoColumns(`${cfg.changeLabel || 'CHANGE RETURNED'}:`, Money.formatPKR(data.changeCents || 0), cols);
      builder.bold(false);
    }

    if (data.customerBalanceCents !== undefined && data.customerBalanceCents > 0) {
      builder.hr(hrChar, cols);
      builder.twoColumns('Current Udhaar Debt:', Money.formatPKR(data.customerBalanceCents), cols);
    }

    builder.hr(hrChar, cols);

    // 8. License-Specific Footer Policies, Custom Lines & Barcode / QR
    builder.align(EscPosAlign.CENTER);

    if (vertical === 'BOUTIQUE' && cfg.showBoutiqueTrialPolicy && cfg.boutiqueExchangePolicyText) {
      builder.textLine(cfg.boutiqueExchangePolicyText);
    }
    if (vertical === 'PHARMACY' && cfg.showPharmacySafetyNotice && cfg.pharmacySafetyNoticeText) {
      builder.textLine(cfg.pharmacySafetyNoticeText);
    }
    if (vertical === 'RESTAURANT' && cfg.restaurantHospitalityNote) {
      builder.textLine(cfg.restaurantHospitalityNote);
    }

    for (const cf of footerCustomFields) {
      builder.textLine(cf.label ? `${cf.label}: ${cf.value}` : cf.value);
    }

    if (cfg.showFooterNote) {
      if (data.footerNote) {
        builder.textLine(data.footerNote);
      } else {
        builder.textLine('Thank you for shopping with us!');
      }
    }

    if (cfg.enableBarcodePrinting) {
      builder.feed(1);
      builder.barcodeCode128(data.invoiceNumber, isNarrow ? 45 : 55);
    }

    if (data.fbrInvoiceNumber) {
      builder.feed(1);
      builder.bold(true).textLine(`FBR USIN: ${data.fbrInvoiceNumber}`).bold(false);
      builder.qrCode(data.fbrQrData || `FBR:${data.fbrInvoiceNumber}:${data.totalCents}`, isNarrow ? 4 : 6);
    } else if (cfg.showQrCode) {
      builder.feed(1);
      builder.qrCode(cfg.qrCustomText?.trim() || `BILLMATE:${data.invoiceNumber}:${data.totalCents}`, isNarrow ? 4 : 6);
    }

    if (cfg.showPoweredBy) {
      builder.textLine('Software by Billmate POS');
    }

    // 9. Cut Paper
    builder.cut(EscPosCutMode.PARTIAL, 3);

    return builder.build();
  }
}

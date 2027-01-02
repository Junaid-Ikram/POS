import {
  BusinessVertical,
  CashMovementType,
  DiscountType,
  InventoryMovementType,
  PaymentMethod,
  SaleStatus,
  ShiftStatus,
  SyncChangeType,
  SyncStatus,
  TaxType,
  UnitOfMeasure,
  UserRole
} from './enums.ts';

export interface Store {
  id: string;
  name: string;
  code: string;
  vertical?: BusinessVertical;
  phone?: string;
  address?: string;
  city: string;
  currency: string;
  taxRegistrationNumber?: string;
  isHeadquarters: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  username: string;
  fullName: string;
  email?: string;
  phone?: string;
  pinHash: string;
  passwordHash?: string;
  salt: string;
  role: UserRole;
  storeId: string;
  isActive: boolean;
  requiresPinChange: boolean;
  isInitialSeed?: boolean;
  permissions: string[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Dynamic Tax Rate Definition (Data-Driven, Non-Hardcoded)
 * Rate represented in basis points (1% = 100 bps, 18% = 1800 bps) or percentage number.
 */
export interface TaxRate {
  id: string;
  name: string; // e.g. "General Sales Tax (GST)", "Punjab Sales Tax (PRA)", "Exempt"
  code: string; // e.g. "GST_STANDARD", "PRA_SERVICES", "ZERO_RATED"
  jurisdiction: string; // e.g. "Federal FBR", "Punjab PRA", "Sindh SRB"
  rateBasisPoints: number; // e.g. 1800 for 18%, 1600 for 16%, 0 for exempt
  taxType: TaxType;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  code: string;
  parentId?: string;
  description?: string;
  defaultTaxRateId?: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Brand {
  id: string;
  name: string;
  code: string;
  manufacturer?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  storeId: string;
  sku: string;
  barcode: string;
  additionalBarcodes?: string[];
  name: string;
  urduName?: string;
  description?: string;
  categoryId?: string;
  brandId?: string;
  taxRateId?: string;
  unit: UnitOfMeasure;
  costPriceCents: number; // in integer paise/cents (e.g. 15000 = Rs. 150.00)
  sellingPriceCents: number; // in integer paise/cents
  minPriceCents?: number; // minimum allowable selling price
  isWeighingScale: boolean;
  isControlledMedicine: boolean;
  requiresPrescription: boolean;
  hasVariants: boolean;
  hasBatches: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductVariant {
  id: string;
  productId: string;
  sku: string;
  barcode: string;
  variantName: string; // e.g. "Small / Maroon / Cotton"
  attributes: Record<string, string>; // { size: "Small", color: "Maroon" }
  costPriceCents: number;
  sellingPriceCents: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductBatch {
  id: string;
  productId: string;
  variantId?: string;
  batchNumber: string;
  mfgDate?: string;
  expiryDate: string;
  costPriceCents: number;
  initialQty: number;
  remainingQty: number;
  isRecalled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryLevel {
  id: string;
  storeId: string;
  productId: string;
  variantId?: string;
  currentStock: number;
  reorderPoint: number;
  reorderQty: number;
  updatedAt: string;
}

export interface InventoryMovement {
  id: string;
  storeId: string;
  productId: string;
  variantId?: string;
  batchId?: string;
  type: InventoryMovementType;
  quantity: number; // positive for additions, negative for reductions
  balanceAfter: number;
  unitCostCents: number;
  referenceId?: string; // e.g. saleId or purchaseId
  reason?: string;
  userId: string;
  createdAt: string;
}

export interface Customer {
  id: string;
  storeId: string;
  name: string;
  phone: string;
  email?: string;
  cnic?: string; // Pakistani CNIC: 42101-XXXXXXX-X
  address?: string;
  city?: string;
  creditLimitCents: number; // max allowed Udhaar (e.g. 5000000 = Rs. 50,000.00)
  currentBalanceCents: number; // outstanding Udhaar balance
  loyaltyPoints: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerLedgerEntry {
  id: string;
  customerId: string;
  storeId: string;
  debitCents: number; // credit sale amount added to balance
  creditCents: number; // payment received reducing balance
  balanceAfterCents: number;
  referenceType: 'SALE' | 'PAYMENT' | 'ADJUSTMENT';
  referenceId?: string;
  notes?: string;
  userId: string;
  createdAt: string;
}

export interface Supplier {
  id: string;
  name: string;
  companyName: string;
  phone: string;
  email?: string;
  taxNumber?: string;
  address?: string;
  city?: string;
  paymentTermsDays: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CashSession {
  id: string;
  storeId: string;
  registerId: string;
  userId: string;
  openedAt: string;
  closedAt?: string;
  status: ShiftStatus;
  openingFloatCents: number;
  totalSalesCents: number;
  totalCashSalesCents: number;
  totalCardSalesCents: number;
  totalDigitalSalesCents: number;
  totalUdhaarSalesCents: number;
  totalCashInCents: number;
  totalCashOutCents: number;
  expectedCashCents: number;
  countedCashCents?: number;
  varianceCents?: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CashMovement {
  id: string;
  sessionId: string;
  userId: string;
  type: CashMovementType;
  amountCents: number;
  reason: string;
  createdAt: string;
}

export interface CustomPosCharge {
  id: string;
  name: string;
  type: 'FIXED' | 'PERCENTAGE';
  /** Integer cents when FIXED (e.g. 100 = Rs. 1.00), percentage when PERCENTAGE (e.g. 2.5 = 2.5%) */
  value: number;
  enabled: boolean;
  orderModes?: Array<'ALL' | 'WALK_IN' | 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY'>;
}

export interface AppliedPosCharge {
  id: string;
  name: string;
  type: 'FIXED' | 'PERCENTAGE';
  value: number;
  amountCents: number;
}

export type ReceiptPaperSize = '58MM' | '72MM' | '80MM' | '112MM' | 'A5' | 'A4' | 'CUSTOM';
export type BusinessBillVertical = 'BOUTIQUE' | 'PHARMACY' | 'RESTAURANT' | 'GROCERY' | 'GENERAL_RETAIL';

export interface ReceiptCustomField {
  id: string;
  label: string;
  value: string;
  position: 'HEADER' | 'FOOTER';
  enabled: boolean;
}

export interface ReceiptTemplateConfig {
  paperSize: ReceiptPaperSize;
  customPaperWidthMm: number;
  fontSizePx: number;
  fontFamily: 'MONOSPACE' | 'SANS' | 'SERIF';
  contentDensity: 'COMPACT' | 'STANDARD' | 'SPACIOUS';
  headerAlignment: 'CENTER' | 'LEFT';
  dividerStyle: 'DASHED' | 'DOTTED' | 'SOLID' | 'DOUBLE';
  logoSizePx: number;
  customLogoDataUrl?: string;

  businessVertical?: BusinessBillVertical;
  isCustomizedByBusiness?: boolean;

  showStoreLogo: boolean;
  receiptTitle: string;
  headerTagline: string;
  showStoreAddress: boolean;
  showStorePhone: boolean;
  showTaxRegistration: boolean;
  showInvoiceNumber: boolean;
  showDateTime: boolean;
  showRegisterId: boolean;
  showCashierName: boolean;
  showOrderType: boolean;
  showCustomerInfo: boolean;

  showLineNumbers: boolean;
  showItemSku: boolean;
  showItemBarcode: boolean;
  showUnitPrice: boolean;
  showLineDiscounts: boolean;
  showItemNotesAndWarranty: boolean;

  showSubtotal: boolean;
  showDiscountRow: boolean;
  showSavingsBanner: boolean;
  showTaxRow: boolean;
  hideZeroTax: boolean;
  taxLabel: string;
  showPosChargesRow: boolean;
  showTotalItemsCount: boolean;
  showPaymentBreakdown: boolean;
  showChangeReturned: boolean;
  alwaysShowChangeRow: boolean;
  showSignatureBox: boolean;

  // Customizable Field Labels
  invoiceLabel: string;
  cashierLabel: string;
  customerLabel: string;
  itemColumnLabel: string;
  qtyColumnLabel: string;
  amountColumnLabel: string;
  subtotalLabel: string;
  discountLabel: string;
  totalLabel: string;
  paidLabel: string;
  changeLabel: string;
  qrCustomText: string;

  // Custom Dynamic Header / Footer Lines
  customFields: ReceiptCustomField[];

  // License-Specific Vertical Fields: Boutique & Apparel
  showBoutiqueSizeColor: boolean;
  showBoutiqueFabric: boolean;
  showBoutiqueAlterationNotes: boolean;
  showBoutiqueTrialPolicy: boolean;
  boutiqueExchangePolicyText: string;

  // License-Specific Vertical Fields: Pharmacy & Medical
  showPharmacyDrugLicense: boolean;
  pharmacyDrugLicenseNumber: string;
  showPharmacyBatchExpiry: boolean;
  showPharmacyGenericFormula: boolean;
  showPharmacyDoctorRx: boolean;
  showPharmacySafetyNotice: boolean;
  pharmacySafetyNoticeText: string;

  // License-Specific Vertical Fields: Restaurant & Cafe
  showRestaurantOrderBanner: boolean;
  showRestaurantTableServer: boolean;
  showRestaurantDeliveryBox: boolean;
  showRestaurantPrepNotes: boolean;
  restaurantHospitalityNote: string;

  // License-Specific Vertical Fields: Grocery & Supermarket
  showGroceryWeightDetails: boolean;
  showGrocerySavingsBox: boolean;
  showGroceryLoyaltySummary: boolean;

  // License-Specific Vertical Fields: General Retail & Electronics
  showRetailSerialImei: boolean;
  showRetailWarrantyCard: boolean;

  showFooterNote: boolean;
  enableBarcodePrinting: boolean;
  showQrCode: boolean;
  showPoweredBy: boolean;
  autoPrintOnCheckout: boolean;
}

export const DEFAULT_RECEIPT_TEMPLATE_CONFIG: ReceiptTemplateConfig = {
  paperSize: '80MM',
  customPaperWidthMm: 80,
  fontSizePx: 12,
  fontFamily: 'MONOSPACE',
  contentDensity: 'STANDARD',
  headerAlignment: 'CENTER',
  dividerStyle: 'DASHED',
  logoSizePx: 32,
  customLogoDataUrl: undefined,

  businessVertical: 'GENERAL_RETAIL',
  isCustomizedByBusiness: false,

  showStoreLogo: true,
  receiptTitle: 'SALES RECEIPT',
  headerTagline: '',
  showStoreAddress: true,
  showStorePhone: true,
  showTaxRegistration: true,
  showInvoiceNumber: true,
  showDateTime: true,
  showRegisterId: true,
  showCashierName: true,
  showOrderType: true,
  showCustomerInfo: true,

  showLineNumbers: false,
  showItemSku: false,
  showItemBarcode: false,
  showUnitPrice: true,
  showLineDiscounts: true,
  showItemNotesAndWarranty: true,

  showSubtotal: true,
  showDiscountRow: true,
  showSavingsBanner: true,
  showTaxRow: true,
  hideZeroTax: true,
  taxLabel: 'Tax / GST',
  showPosChargesRow: true,
  showTotalItemsCount: true,
  showPaymentBreakdown: true,
  showChangeReturned: true,
  alwaysShowChangeRow: false,
  showSignatureBox: false,

  invoiceLabel: 'Invoice',
  cashierLabel: 'Cashier',
  customerLabel: 'Customer',
  itemColumnLabel: 'ITEM',
  qtyColumnLabel: 'QTY',
  amountColumnLabel: 'AMOUNT',
  subtotalLabel: 'Subtotal',
  discountLabel: 'Discount',
  totalLabel: 'TOTAL',
  paidLabel: 'CASH RECEIVED',
  changeLabel: 'CHANGE RETURNED',
  qrCustomText: '',

  customFields: [],

  showBoutiqueSizeColor: true,
  showBoutiqueFabric: true,
  showBoutiqueAlterationNotes: true,
  showBoutiqueTrialPolicy: true,
  boutiqueExchangePolicyText: 'Exchange within 7 days with intact price tag & original bill. Altered garments are non-exchangeable.',

  showPharmacyDrugLicense: true,
  pharmacyDrugLicenseNumber: '',
  showPharmacyBatchExpiry: true,
  showPharmacyGenericFormula: true,
  showPharmacyDoctorRx: true,
  showPharmacySafetyNotice: true,
  pharmacySafetyNoticeText: 'Please check medicines at counter. Refrigerated, liquid & cut-strip medicines are non-returnable.',

  showRestaurantOrderBanner: true,
  showRestaurantTableServer: true,
  showRestaurantDeliveryBox: true,
  showRestaurantPrepNotes: true,
  restaurantHospitalityNote: 'Freshly prepared for you. Thank you for dining with us!',

  showGroceryWeightDetails: true,
  showGrocerySavingsBox: true,
  showGroceryLoyaltySummary: true,

  showRetailSerialImei: true,
  showRetailWarrantyCard: true,

  showFooterNote: true,
  enableBarcodePrinting: true,
  showQrCode: false,
  showPoweredBy: true,
  autoPrintOnCheckout: true
};

export function normalizeBusinessVertical(raw?: string | null, features?: string[]): BusinessBillVertical {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper.includes('BOUTIQUE') || upper.includes('APPAREL') || upper.includes('FASHION')) return 'BOUTIQUE';
  if (upper.includes('PHARMACY') || upper.includes('MEDICAL') || upper.includes('CHEMIST')) return 'PHARMACY';
  if (upper.includes('RESTAURANT') || upper.includes('CAFE') || upper.includes('FOOD')) return 'RESTAURANT';
  if (upper.includes('GROCERY') || upper.includes('MART') || upper.includes('SUPERMARKET')) return 'GROCERY';
  if (Array.isArray(features)) {
    if (features.some((f) => f === 'boutique' || f.startsWith('boutique:'))) return 'BOUTIQUE';
    if (features.some((f) => f === 'pharmacy' || f.startsWith('pharmacy:'))) return 'PHARMACY';
    if (features.some((f) => f === 'restaurant' || f.startsWith('restaurant:'))) return 'RESTAURANT';
    if (features.some((f) => f === 'grocery' || f.startsWith('grocery:'))) return 'GROCERY';
  }
  return 'GENERAL_RETAIL';
}

export function getLicenseDefaultReceiptConfig(
  verticalInput?: string | null,
  features?: string[]
): ReceiptTemplateConfig {
  const vertical = normalizeBusinessVertical(verticalInput, features);
  const base: ReceiptTemplateConfig = {
    ...DEFAULT_RECEIPT_TEMPLATE_CONFIG,
    businessVertical: vertical,
    customFields: []
  };

  switch (vertical) {
    case 'BOUTIQUE':
      return {
        ...base,
        receiptTitle: 'BOUTIQUE CASH MEMO',
        fontFamily: 'SANS',
        dividerStyle: 'SOLID',
        contentDensity: 'SPACIOUS',
        showOrderType: false,
        showItemSku: true,
        invoiceLabel: 'Memo #',
        cashierLabel: 'Style Advisor',
        customerLabel: 'Client',
        itemColumnLabel: 'GARMENT / VARIANT',
        totalLabel: 'NET TOTAL',
        showBoutiqueSizeColor: true,
        showBoutiqueFabric: true,
        showBoutiqueAlterationNotes: true,
        showBoutiqueTrialPolicy: true
      };
    case 'PHARMACY':
      return {
        ...base,
        receiptTitle: 'PHARMACY DISPENSING BILL',
        fontFamily: 'MONOSPACE',
        dividerStyle: 'DASHED',
        showOrderType: false,
        showLineNumbers: true,
        invoiceLabel: 'Rx Bill #',
        cashierLabel: 'Pharmacist',
        customerLabel: 'Patient',
        itemColumnLabel: 'MEDICINE / STRENGTH',
        totalLabel: 'NET PAYABLE',
        showPharmacyDrugLicense: true,
        showPharmacyBatchExpiry: true,
        showPharmacyGenericFormula: true,
        showPharmacyDoctorRx: true,
        showPharmacySafetyNotice: true
      };
    case 'RESTAURANT':
      return {
        ...base,
        receiptTitle: 'GUEST CHECK',
        fontFamily: 'SANS',
        dividerStyle: 'DOUBLE',
        showOrderType: true,
        enableBarcodePrinting: false,
        invoiceLabel: 'Order #',
        cashierLabel: 'Server / Cashier',
        customerLabel: 'Guest',
        itemColumnLabel: 'DISH / ITEM',
        totalLabel: 'GRAND TOTAL',
        showRestaurantOrderBanner: true,
        showRestaurantTableServer: true,
        showRestaurantDeliveryBox: true,
        showRestaurantPrepNotes: true
      };
    case 'GROCERY':
      return {
        ...base,
        receiptTitle: 'MART CASH RECEIPT',
        fontFamily: 'MONOSPACE',
        contentDensity: 'COMPACT',
        dividerStyle: 'DASHED',
        showOrderType: false,
        showLineNumbers: true,
        showSavingsBanner: true,
        invoiceLabel: 'Receipt #',
        cashierLabel: 'Cashier',
        customerLabel: 'Customer',
        itemColumnLabel: 'ITEM DESCRIPTION',
        totalLabel: 'NET TOTAL',
        showGroceryWeightDetails: true,
        showGrocerySavingsBox: true,
        showGroceryLoyaltySummary: true
      };
    case 'GENERAL_RETAIL':
    default:
      return {
        ...base,
        receiptTitle: 'TAX INVOICE / RECEIPT',
        fontFamily: 'MONOSPACE',
        dividerStyle: 'DASHED',
        showOrderType: false,
        showItemSku: true,
        invoiceLabel: 'Invoice #',
        cashierLabel: 'Cashier',
        customerLabel: 'Customer',
        itemColumnLabel: 'ITEM / MODEL',
        totalLabel: 'TOTAL PAYABLE',
        showRetailSerialImei: true,
        showRetailWarrantyCard: true
      };
  }
}

export function resolveReceiptPaperWidthMm(cfg?: Partial<ReceiptTemplateConfig> | null): number {
  const mode = cfg?.paperSize || '80MM';
  switch (mode) {
    case '58MM':
      return 58;
    case '72MM':
      return 72;
    case '80MM':
      return 80;
    case '112MM':
      return 112;
    case 'A5':
      return 148;
    case 'A4':
      return 210;
    case 'CUSTOM':
    default: {
      const raw = Number(cfg?.customPaperWidthMm || 80);
      return Math.max(48, Math.min(210, Number.isFinite(raw) ? raw : 80));
    }
  }
}

export function resolveReceiptPaperWidthPx(cfg?: Partial<ReceiptTemplateConfig> | null): number {
  const mm = resolveReceiptPaperWidthMm(cfg);
  // Crisp ~4.55 px/mm screen ratio so 58mm -> 264px, 72mm -> 328px, 80mm -> 364px, 112mm -> 510px, A5 -> 620px, A4 -> 760px
  if (mm >= 190) return 760;
  if (mm >= 140) return 610;
  return Math.round(mm * 4.55);
}

export interface Sale {
  id: string;
  invoiceNumber: string;
  storeId: string;
  registerId: string;
  sessionId: string;
  userId: string;
  customerId?: string;
  status: SaleStatus;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  posChargesCents?: number;
  appliedCharges?: AppliedPosCharge[];
  totalCents: number;
  roundedCents: number;
  paidCents: number;
  changeCents: number;
  notes?: string;
  itemsCount: number;
  fbrInvoiceNumber?: string;
  fbrQrData?: string;
  orderMode?: string;
  deliveryInfo?: Record<string, any>;
  tableId?: string;
  tableNumber?: string;
  waiterId?: string;
  waiterName?: string;
  kotOrderId?: string;
  salesmanId?: string;
  salesmanName?: string;
  cashierId?: string;
  cashierName?: string;
  draftSaleId?: string;
  draftNumber?: string;
  items?: SaleItem[];
  payments?: SalePayment[];
  syncStatus: SyncStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SaleItem {
  id: string;
  saleId: string;
  productId: string;
  variantId?: string;
  batchId?: string;
  productName: string;
  sku: string;
  barcode: string;
  quantity: number;
  unitCostCents: number;
  unitPriceCents: number;
  discountType?: DiscountType;
  discountValue?: number;
  discountCents: number;
  taxRateId?: string;
  taxRateBasisPoints: number;
  taxCents: number;
  totalCents: number;
  createdAt: string;
}

export interface SalePayment {
  id: string;
  saleId: string;
  method: PaymentMethod;
  amountCents: number;
  referenceNumber?: string;
  changeCents: number;
  createdAt: string;
}

export interface ParkedSale {
  id: string;
  storeId: string;
  registerId: string;
  userId: string;
  label: string; // e.g. "Customer fetching cash" or "Table 4"
  payloadJson: string; // CartState serialization
  createdAt: string;
  updatedAt: string;
}

export interface SyncOutboxRecord {
  id: string;
  entityType: string;
  entityId: string;
  changeType: SyncChangeType;
  payloadJson: string;
  status: SyncStatus;
  attempts: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

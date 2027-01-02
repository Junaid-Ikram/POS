import {
  DiscountType,
  PaymentMethod,
  UnitOfMeasure,
  TaxType
} from './enums.ts';
import type { CustomPosCharge } from './entities.ts';

export interface CreateSaleItemDTO {
  productId: string;
  variantId?: string;
  batchId?: string;
  quantity: number;
  unitPriceCents?: number;
  discountType?: DiscountType;
  discountValue?: number;
  taxRateId?: string;
  notes?: string;
  serialNumber?: string;
  warrantyDays?: number;
}

export interface CreateSalePaymentDTO {
  method: PaymentMethod;
  amountCents: number;
  referenceNumber?: string;
}

export interface CreateSaleDTO {
  storeId: string;
  registerId: string;
  sessionId: string;
  userId: string;
  customerId?: string;
  items: CreateSaleItemDTO[];
  payments: CreateSalePaymentDTO[];
  transactionDiscountType?: DiscountType;
  transactionDiscountValue?: number;
  excludedChargeIds?: string[];
  customChargesOverride?: CustomPosCharge[];
  notes?: string;
  enableFbrFiscal?: boolean;
  orderMode?: 'WALK_IN' | 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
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
  originTerminalId?: string;
  createdOffline?: boolean;
  allowOversellOverride?: boolean;
}

export interface RefundSaleDTO {
  saleId: string;
  storeId: string;
  registerId: string;
  sessionId: string;
  userId: string;
  items: {
    saleItemId: string;
    productId: string;
    variantId?: string;
    batchId?: string;
    quantity: number;
    restock: boolean;
  }[];
  refundMethod: PaymentMethod;
  reason: string;
}

export interface OpenShiftDTO {
  storeId: string;
  registerId: string;
  userId: string;
  openingFloatCents: number;
  notes?: string;
}

export interface CloseShiftDTO {
  sessionId: string;
  userId: string;
  countedCashCents: number;
  notes?: string;
}

export interface CashMovementDTO {
  sessionId: string;
  userId: string;
  type: 'CASH_IN' | 'CASH_OUT';
  amountCents: number;
  reason: string;
}

export interface CustomerPaymentDTO {
  customerId: string;
  storeId: string;
  userId: string;
  amountCents: number;
  method: PaymentMethod;
  referenceNumber?: string;
  notes?: string;
}

export interface CreateCustomerDTO {
  storeId: string;
  name: string;
  phone: string;
  cnic?: string;
  address?: string;
  creditLimitCents: number;
  notes?: string;
}

export interface UpdateCustomerDTO {
  name?: string;
  phone?: string;
  cnic?: string;
  address?: string;
  creditLimitCents?: number;
  notes?: string;
  isActive?: boolean;
}

export interface StockAdjustmentDTO {
  storeId: string;
  productId: string;
  variantId?: string;
  batchId?: string;
  quantityDelta: number; // positive or negative
  reason: string;
  userId: string;
}

export interface RestockPurchaseDTO {
  storeId: string;
  userId: string;
  supplierId?: string;
  invoiceNumber?: string;
  batchOnly?: boolean;
  items: {
    productId: string;
    variantId?: string;
    batchNumber?: string;
    expiryDate?: string;
    quantity: number;
    unitCostCents: number;
  }[];
  notes?: string;
}

export interface CreateProductVariantDTO {
  id?: string;
  sku: string;
  barcode: string;
  variantName: string;
  size?: string;
  color?: string;
  colorHex?: string;
  dosageForm?: string;
  strength?: string;
  packSize?: string;
  unit?: UnitOfMeasure | string;
  batchNumber?: string;
  expiryDate?: string;
  costPriceCents?: number;
  sellingPriceCents: number;
  initialStock?: number;
  currentStock?: number;
  attributes?: Record<string, any>;
}

export interface CreateProductDTO {
  storeId: string;
  categoryId?: string;
  brandId?: string;
  taxRateId?: string;
  sku: string;
  barcode: string;
  name: string;
  urduName?: string;
  unit?: UnitOfMeasure;
  costPriceCents: number;
  sellingPriceCents: number;
  minPriceCents?: number;
  lowStockThreshold?: number;
  hasVariants?: boolean;
  hasBatches?: boolean;
  isWeighingScale?: boolean;
  isControlledMedicine?: boolean;
  requiresPrescription?: boolean;
  description?: string;
  rackLocation?: string;
  wholesalePriceCents?: number;
  serialTrackingEnabled?: boolean;
  warrantyDays?: number;
  bundlePromo?: { buyQty: number; freeQty?: number; bundlePriceCents?: number } | null;
  bulkTier?: { minQty: number; unitPriceCents: number } | null;
  nearExpiryDiscountPct?: number;
  fabric?: string;
  modelNumber?: string;
  technicalSpecs?: string;
  initialStock?: number;
  variants?: CreateProductVariantDTO[];
}

export interface UpdateProductDTO {
  categoryId?: string;
  brandId?: string;
  taxRateId?: string;
  sku?: string;
  barcode?: string;
  name?: string;
  urduName?: string;
  description?: string;
  unit?: UnitOfMeasure;
  costPriceCents?: number;
  sellingPriceCents?: number;
  wholesalePriceCents?: number;
  minPriceCents?: number;
  lowStockThreshold?: number;
  isWeighingScale?: boolean;
  isControlledMedicine?: boolean;
  requiresPrescription?: boolean;
  rackLocation?: string;
  serialTrackingEnabled?: boolean;
  warrantyDays?: number;
  bundlePromo?: { buyQty: number; freeQty?: number; bundlePriceCents?: number } | null;
  bulkTier?: { minQty: number; unitPriceCents: number } | null;
  nearExpiryDiscountPct?: number;
  fabric?: string;
  modelNumber?: string;
  technicalSpecs?: string;
  hasVariants?: boolean;
  variants?: CreateProductVariantDTO[];
  isActive?: boolean;
}

export interface CreateCategoryDTO {
  storeId: string;
  name: string;
  urduName?: string;
  description?: string;
}

export interface CreateBrandDTO {
  storeId: string;
  name: string;
}

export interface CreateTaxRateDTO {
  storeId: string;
  name: string;
  rateBasisPoints: number;
  taxType: TaxType;
  jurisdiction?: string;
}

export interface UpdateTaxRateDTO {
  name?: string;
  rateBasisPoints?: number;
  taxType?: TaxType;
  jurisdiction?: string;
  isActive?: boolean;
}

export interface ProductLookupResult {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  urduName?: string;
  unit: UnitOfMeasure;
  sellingPriceCents: number;
  costPriceCents: number;
  minPriceCents?: number;
  currentStock: number;
  taxRateBasisPoints: number;
  taxType?: TaxType;
  isWeighingScale: boolean;
  isControlledMedicine: boolean;
  requiresPrescription?: boolean;
  description?: string;
  rackLocation?: string;
  wholesalePriceCents?: number;
  serialTrackingEnabled?: boolean;
  warrantyDays?: number;
  bundlePromo?: { buyQty: number; freeQty?: number; bundlePriceCents?: number } | null;
  bulkTier?: { minQty: number; unitPriceCents: number } | null;
  nearExpiryDiscountPct?: number;
  fabric?: string;
  modelNumber?: string;
  technicalSpecs?: string;
  storeId?: string;
  categoryId?: string;
  brandId?: string;
  taxRateId?: string;
  lowStockThreshold?: number;
  batches?: {
    id: string;
    variantId?: string | null;
    batchNumber: string;
    expiryDate: string;
    remainingQty: number;
    costPriceCents: number;
    isRecalled?: boolean;
  }[];
  variants?: {
    id: string;
    sku: string;
    barcode: string;
    variantName: string;
    size?: string;
    color?: string;
    colorHex?: string;
    dosageForm?: string;
    strength?: string;
    packSize?: string;
    unit?: string;
    batchId?: string;
    batchNumber?: string;
    expiryDate?: string;
    daysUntilExpiry?: number;
    expiryStatus?: 'EXPIRED' | 'EXPIRING_CRITICAL' | 'EXPIRING_SOON' | 'HEALTHY';
    isRecalled?: boolean;
    costPriceCents?: number;
    sellingPriceCents: number;
    currentStock: number;
  }[];
}

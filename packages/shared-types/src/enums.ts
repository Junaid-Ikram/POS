export const PaymentMethod = {
  CASH: 'CASH',
  CARD_1LINK: 'CARD_1LINK',
  JAZZCASH_QR: 'JAZZCASH_QR',
  EASYPAISA_QR: 'EASYPAISA_QR',
  RAAST: 'RAAST',
  UDHAAR_CREDIT: 'UDHAAR_CREDIT',
  STORE_CREDIT: 'STORE_CREDIT',
  BANK_TRANSFER: 'BANK_TRANSFER'
} as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];

export const SaleStatus = {
  DRAFT: 'DRAFT',
  HELD: 'HELD',
  COMPLETED: 'COMPLETED',
  VOIDED: 'VOIDED',
  REFUNDED: 'REFUNDED',
  PARTIALLY_REFUNDED: 'PARTIALLY_REFUNDED'
} as const;
export type SaleStatus = (typeof SaleStatus)[keyof typeof SaleStatus];

export const InventoryMovementType = {
  SALE: 'SALE',
  RETURN: 'RETURN',
  PURCHASE: 'PURCHASE',
  ADJUSTMENT: 'ADJUSTMENT',
  TRANSFER_IN: 'TRANSFER_IN',
  TRANSFER_OUT: 'TRANSFER_OUT',
  DAMAGE: 'DAMAGE',
  EXPIRY: 'EXPIRY',
  OPENING_STOCK: 'OPENING_STOCK'
} as const;
export type InventoryMovementType = (typeof InventoryMovementType)[keyof typeof InventoryMovementType];

export const ShiftStatus = {
  OPEN: 'OPEN',
  CLOSED: 'CLOSED'
} as const;
export type ShiftStatus = (typeof ShiftStatus)[keyof typeof ShiftStatus];

export const CashMovementType = {
  CASH_IN: 'CASH_IN',
  CASH_OUT: 'CASH_OUT'
} as const;
export type CashMovementType = (typeof CashMovementType)[keyof typeof CashMovementType];

export const TaxType = {
  TAX_INCLUSIVE: 'TAX_INCLUSIVE',
  TAX_EXCLUSIVE: 'TAX_EXCLUSIVE',
  EXEMPT: 'EXEMPT'
} as const;
export type TaxType = (typeof TaxType)[keyof typeof TaxType];

export const DiscountType = {
  PERCENTAGE: 'PERCENTAGE',
  FIXED_AMOUNT: 'FIXED_AMOUNT'
} as const;
export type DiscountType = (typeof DiscountType)[keyof typeof DiscountType];

export const DiscountScope = {
  LINE_ITEM: 'LINE_ITEM',
  TRANSACTION: 'TRANSACTION'
} as const;
export type DiscountScope = (typeof DiscountScope)[keyof typeof DiscountScope];

export const BusinessVertical = {
  GROCERY: 'GROCERY',
  PHARMACY: 'PHARMACY',
  BOUTIQUE: 'BOUTIQUE',
  RESTAURANT: 'RESTAURANT',
  TRADE_ELECTRONICS: 'TRADE_ELECTRONICS',
  GENERAL_RETAIL: 'GENERAL_RETAIL'
} as const;
export type BusinessVertical = (typeof BusinessVertical)[keyof typeof BusinessVertical];

export const UnitOfMeasure = {
  PIECE: 'PIECE',
  KG: 'KG',
  GRAM: 'GRAM',
  LITRE: 'LITRE',
  METRE: 'METRE',
  FOOT: 'FOOT',
  COIL: 'COIL',
  SET: 'SET',
  KW: 'KW',
  BOX: 'BOX',
  STRIP: 'STRIP',
  CARTON: 'CARTON'
} as const;
export type UnitOfMeasure = (typeof UnitOfMeasure)[keyof typeof UnitOfMeasure];

export const UserRole = {
  ADMIN: 'ADMIN',
  MANAGER: 'MANAGER',
  SENIOR_CASHIER: 'SENIOR_CASHIER',
  CASHIER: 'CASHIER',
  AUDITOR: 'AUDITOR'
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const SyncChangeType = {
  INSERT: 'INSERT',
  UPDATE: 'UPDATE',
  DELETE: 'DELETE'
} as const;
export type SyncChangeType = (typeof SyncChangeType)[keyof typeof SyncChangeType];

export const SyncStatus = {
  PENDING: 'PENDING',
  IN_FLIGHT: 'IN_FLIGHT',
  SYNCED: 'SYNCED',
  FAILED: 'FAILED'
} as const;
export type SyncStatus = (typeof SyncStatus)[keyof typeof SyncStatus];

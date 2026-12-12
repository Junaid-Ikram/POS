import { z } from 'zod';
import { DiscountType, PaymentMethod } from './enums.ts';

export const CreateSaleItemDTOSchema = z.object({
  productId: z.string().min(1),
  variantId: z.string().optional(),
  batchId: z.string().optional(),
  quantity: z.number().positive(),
  unitPriceCents: z.number().int().nonnegative(),
  discountType: z.enum([DiscountType.PERCENTAGE, DiscountType.FIXED_AMOUNT]).optional(),
  discountValue: z.number().nonnegative().optional(),
  taxRateId: z.string().optional(),
  notes: z.string().optional()
});

export const CreateSalePaymentDTOSchema = z.object({
  method: z.enum([
    PaymentMethod.CASH,
    PaymentMethod.CARD_1LINK,
    PaymentMethod.JAZZCASH_QR,
    PaymentMethod.EASYPAISA_QR,
    PaymentMethod.RAAST,
    PaymentMethod.UDHAAR_CREDIT,
    PaymentMethod.STORE_CREDIT,
    PaymentMethod.BANK_TRANSFER
  ]),
  amountCents: z.number().int().positive(),
  referenceNumber: z.string().optional()
});

export const CreateSaleDTOSchema = z.object({
  storeId: z.string().min(1),
  registerId: z.string().min(1),
  sessionId: z.string().min(1),
  userId: z.string().min(1),
  customerId: z.string().optional(),
  items: z.array(CreateSaleItemDTOSchema).min(1),
  payments: z.array(CreateSalePaymentDTOSchema).min(1),
  transactionDiscountType: z.enum([DiscountType.PERCENTAGE, DiscountType.FIXED_AMOUNT]).optional(),
  transactionDiscountValue: z.number().nonnegative().optional(),
  notes: z.string().optional()
});

export const OpenShiftDTOSchema = z.object({
  storeId: z.string().min(1),
  registerId: z.string().min(1),
  userId: z.string().min(1),
  openingFloatCents: z.number().int().nonnegative(),
  notes: z.string().optional()
});

export const CloseShiftDTOSchema = z.object({
  sessionId: z.string().min(1),
  userId: z.string().min(1),
  countedCashCents: z.number().int().nonnegative(),
  notes: z.string().optional()
});

export const CashMovementDTOSchema = z.object({
  sessionId: z.string().min(1),
  userId: z.string().min(1),
  type: z.enum(['CASH_IN', 'CASH_OUT']),
  amountCents: z.number().int().positive(),
  reason: z.string().min(1)
});

export const CustomerPaymentDTOSchema = z.object({
  customerId: z.string().min(1),
  storeId: z.string().min(1),
  userId: z.string().min(1),
  amountCents: z.number().int().positive(),
  method: z.enum([
    PaymentMethod.CASH,
    PaymentMethod.CARD_1LINK,
    PaymentMethod.JAZZCASH_QR,
    PaymentMethod.EASYPAISA_QR,
    PaymentMethod.RAAST,
    PaymentMethod.UDHAAR_CREDIT,
    PaymentMethod.STORE_CREDIT,
    PaymentMethod.BANK_TRANSFER
  ]),
  referenceNumber: z.string().optional(),
  notes: z.string().optional()
});

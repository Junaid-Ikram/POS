import {
  DiscountType,
  TaxType,
  type AppliedPosCharge,
  type CustomPosCharge,
  type TaxRate
} from '../../shared-types/src/index.ts';
import { DiscountEngine } from './discount.ts';
import { Money } from './money.ts';
import { TaxEngine } from './tax.ts';

export interface CartLineItem {
  id: string; // unique item line id in cart
  productId: string;
  variantId?: string;
  batchId?: string;
  name: string;
  sku: string;
  barcode: string;
  quantity: number;
  unitCostCents: number;
  unitPriceCents: number;
  minPriceCents?: number;
  discountType?: DiscountType;
  discountValue?: number;
  taxRate?: TaxRate | { rateBasisPoints: number; taxType: TaxType };

  // Calculated properties
  grossAmountCents: number;
  lineDiscountCents: number;
  transactionDiscountAllocatedCents: number;
  netAmountCents: number;
  taxCents: number;
  totalCents: number;
}

export interface CartTotals {
  itemCount: number;
  grossSubtotalCents: number;
  lineDiscountsCents: number;
  transactionDiscountCents: number;
  totalDiscountCents: number;
  netSubtotalCents: number;
  totalTaxCents: number;
  totalExclusiveTaxCents: number;
  totalInclusiveTaxCents: number;
  totalPosChargesCents: number;
  appliedCharges: AppliedPosCharge[];
  grandTotalCents: number;
  cashRoundingDifferenceCents: number;
  payableCents: number;
}

export interface CartState {
  items: CartLineItem[];
  transactionDiscountType?: DiscountType;
  transactionDiscountValue?: number;
  customerId?: string;
  notes?: string;
  totals: CartTotals;
}

export class CartEngine {
  /**
   * Recomputes all line totals, discount allocations, taxes, custom POS charges, and grand totals for a cart state.
   */
  public static calculateCart(
    items: Omit<CartLineItem, 'grossAmountCents' | 'lineDiscountCents' | 'transactionDiscountAllocatedCents' | 'netAmountCents' | 'taxCents' | 'totalCents'>[],
    transactionDiscountType?: DiscountType,
    transactionDiscountValue?: number,
    roundToNearestRupee: boolean = false,
    customCharges?: CustomPosCharge[],
    orderMode?: string
  ): CartTotals & { calculatedItems: CartLineItem[] } {
    let grossSubtotalCents = 0;
    let lineDiscountsCents = 0;

    // Step 1: Compute gross amounts and line-level discounts
    const preparedItems = items.map((item) => {
      const gross = Money.roundHalfUp(item.unitPriceCents * item.quantity);
      grossSubtotalCents += gross;

      const discountRes = DiscountEngine.calculateLineDiscount(
        item.unitPriceCents,
        item.quantity,
        item.discountType,
        item.discountValue,
        item.minPriceCents
      );
      lineDiscountsCents += discountRes.discountCents;

      return {
        ...item,
        grossAmountCents: gross,
        lineDiscountCents: discountRes.discountCents,
        transactionDiscountAllocatedCents: 0,
        netAmountCents: discountRes.discountedAmountCents,
        taxCents: 0,
        totalCents: 0
      };
    });

    // Step 2: Allocate transaction-level discount proportionally across items
    let transactionDiscountCents = 0;
    if (transactionDiscountType && transactionDiscountValue && transactionDiscountValue > 0) {
      const linePayloads = preparedItems.map((item) => ({
        id: item.id,
        amountCents: item.netAmountCents
      }));

      const allocated = DiscountEngine.allocateTransactionDiscount(
        linePayloads,
        transactionDiscountType,
        transactionDiscountValue
      );

      for (const item of preparedItems) {
        const allocatedDiscount = allocated.get(item.id) || 0;
        item.transactionDiscountAllocatedCents = allocatedDiscount;
        item.netAmountCents = Math.max(0, item.netAmountCents - allocatedDiscount);
        transactionDiscountCents += allocatedDiscount;
      }
    }

    // Step 3: Compute taxes and line totals on net amounts
    let totalTaxCents = 0;
    let totalExclusiveTaxCents = 0;
    let totalInclusiveTaxCents = 0;
    let netSubtotalCents = 0;
    let itemsGrandTotalCents = 0;

    const calculatedItems: CartLineItem[] = preparedItems.map((item) => {
      netSubtotalCents += item.netAmountCents;

      if (!item.taxRate || item.taxRate.taxType === TaxType.EXEMPT || item.taxRate.rateBasisPoints <= 0) {
        item.taxCents = 0;
        item.totalCents = item.netAmountCents;
      } else {
        const taxRes = TaxEngine.calculateLineTax(
          item.netAmountCents / item.quantity,
          item.quantity,
          item.taxRate
        );
        item.taxCents = taxRes.taxCents;
        item.totalCents = taxRes.totalCents;
        totalTaxCents += taxRes.taxCents;
        if (item.taxRate.taxType === TaxType.TAX_INCLUSIVE) {
          totalInclusiveTaxCents += taxRes.taxCents;
        } else {
          totalExclusiveTaxCents += taxRes.taxCents;
        }
      }

      itemsGrandTotalCents += item.totalCents;
      return item;
    });

    // Step 4: Apply Custom POS Charges (only when cart has items)
    const appliedCharges: AppliedPosCharge[] = [];
    let totalPosChargesCents = 0;

    if (calculatedItems.length > 0 && Array.isArray(customCharges)) {
      const normalizedMode = (orderMode || 'WALK_IN').toUpperCase();
      for (const ch of customCharges) {
        if (!ch || !ch.enabled || ch.value <= 0) continue;
        if (
          Array.isArray(ch.orderModes) &&
          ch.orderModes.length > 0 &&
          !ch.orderModes.includes('ALL') &&
          !ch.orderModes.includes(normalizedMode as any)
        ) {
          continue;
        }

        const amountCents = ch.type === 'PERCENTAGE'
          ? Money.roundHalfUp(netSubtotalCents * (ch.value / 100))
          : Money.roundHalfUp(ch.value);

        if (amountCents > 0) {
          appliedCharges.push({
            id: ch.id,
            name: ch.name,
            type: ch.type,
            value: ch.value,
            amountCents
          });
          totalPosChargesCents += amountCents;
        }
      }
    }

    const grandTotalCents = itemsGrandTotalCents + totalPosChargesCents;

    let cashRoundingDifferenceCents = 0;
    let payableCents = grandTotalCents;

    if (roundToNearestRupee) {
      const rounding = Money.roundToNearestRupee(grandTotalCents);
      payableCents = rounding.roundedCents;
      cashRoundingDifferenceCents = rounding.roundingDifferenceCents;
    }

    const totalDiscountCents = lineDiscountsCents + transactionDiscountCents;

    return {
      itemCount: calculatedItems.reduce((sum, it) => sum + it.quantity, 0),
      grossSubtotalCents,
      lineDiscountsCents,
      transactionDiscountCents,
      totalDiscountCents,
      netSubtotalCents,
      totalTaxCents,
      totalExclusiveTaxCents,
      totalInclusiveTaxCents,
      totalPosChargesCents,
      appliedCharges,
      grandTotalCents,
      cashRoundingDifferenceCents,
      payableCents,
      calculatedItems
    };
  }
}

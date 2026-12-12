import { DiscountType } from '../../shared-types/src/index.ts';
import { Money } from './money.ts';

export interface DiscountApplicationResult {
  discountCents: number;
  discountedAmountCents: number;
  isCapped: boolean;
}

export class DiscountEngine {
  /**
   * Calculates a line item discount.
   */
  public static calculateLineDiscount(
    unitPriceCents: number,
    quantity: number,
    discountType?: DiscountType,
    discountValue?: number,
    minPriceCents?: number
  ): DiscountApplicationResult {
    const rawTotalCents = Money.roundHalfUp(unitPriceCents * quantity);

    if (!discountType || !discountValue || discountValue <= 0) {
      return {
        discountCents: 0,
        discountedAmountCents: rawTotalCents,
        isCapped: false
      };
    }

    let calculatedDiscountCents = 0;

    if (discountType === DiscountType.PERCENTAGE) {
      const percentage = Math.min(100, Math.max(0, discountValue));
      calculatedDiscountCents = Money.roundHalfUp(rawTotalCents * (percentage / 100));
    } else if (discountType === DiscountType.FIXED_AMOUNT) {
      // Fixed discount per unit or total line
      calculatedDiscountCents = Money.roundHalfUp(Math.min(rawTotalCents, discountValue * quantity));
    }

    // Minimum price floor check if set
    let isCapped = false;
    if (minPriceCents !== undefined && minPriceCents > 0) {
      const minTotalCents = Money.roundHalfUp(minPriceCents * quantity);
      const maxAllowedDiscount = Math.max(0, rawTotalCents - minTotalCents);
      if (calculatedDiscountCents > maxAllowedDiscount) {
        calculatedDiscountCents = maxAllowedDiscount;
        isCapped = true;
      }
    }

    const discountedAmountCents = Math.max(0, rawTotalCents - calculatedDiscountCents);

    return {
      discountCents: calculatedDiscountCents,
      discountedAmountCents,
      isCapped
    };
  }

  /**
   * Distributes a transaction-level discount proportionally across line items.
   */
  public static allocateTransactionDiscount(
    lineAmounts: { id: string; amountCents: number }[],
    discountType: DiscountType,
    discountValue: number
  ): Map<string, number> {
    const totalAmount = lineAmounts.reduce((sum, item) => sum + item.amountCents, 0);
    const allocation = new Map<string, number>();

    if (totalAmount <= 0 || discountValue <= 0) {
      for (const item of lineAmounts) {
        allocation.set(item.id, 0);
      }
      return allocation;
    }

    let totalDiscountCents = 0;
    if (discountType === DiscountType.PERCENTAGE) {
      const percentage = Math.min(100, Math.max(0, discountValue));
      totalDiscountCents = Money.roundHalfUp(totalAmount * (percentage / 100));
    } else {
      totalDiscountCents = Math.min(totalAmount, discountValue);
    }

    let allocatedSum = 0;
    for (let i = 0; i < lineAmounts.length; i++) {
      const item = lineAmounts[i];
      if (i === lineAmounts.length - 1) {
        // Last item absorbs any rounding difference to ensure exact penny match
        const remainder = totalDiscountCents - allocatedSum;
        allocation.set(item.id, Math.max(0, remainder));
      } else {
        const itemDiscount = Money.roundHalfUp(totalDiscountCents * (item.amountCents / totalAmount));
        allocation.set(item.id, itemDiscount);
        allocatedSum += itemDiscount;
      }
    }

    return allocation;
  }
}

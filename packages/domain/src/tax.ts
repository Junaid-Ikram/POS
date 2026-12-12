import { TaxType, type TaxRate } from '../../shared-types/src/index.ts';
import { Money } from './money.ts';

export interface TaxCalculationResult {
  basePriceCents: number; // Net amount before tax
  taxCents: number; // Tax amount
  totalCents: number; // Final payable amount
  effectiveRateBasisPoints: number;
}

/**
 * Generic, Data-Driven Tax Engine
 * Fully decoupled from specific jurisdictions or fixed percentage rates.
 */
export class TaxEngine {
  /**
   * Calculates tax for a line item based on dynamic tax rate parameters.
   *
   * @param amountCents Amount in integer cents (paise)
   * @param quantity Quantity (can be fractional, e.g. 1.345 kg)
   * @param taxRate Dynamic TaxRate configuration or basis points
   */
  public static calculateLineTax(
    unitAmountCents: number,
    quantity: number,
    taxRate?: TaxRate | { rateBasisPoints: number; taxType: TaxType }
  ): TaxCalculationResult {
    const rawTotalAmount = unitAmountCents * quantity;

    if (!taxRate || taxRate.taxType === TaxType.EXEMPT || taxRate.rateBasisPoints <= 0) {
      const roundedTotal = Money.roundHalfUp(rawTotalAmount);
      return {
        basePriceCents: roundedTotal,
        taxCents: 0,
        totalCents: roundedTotal,
        effectiveRateBasisPoints: 0
      };
    }

    const rateFraction = taxRate.rateBasisPoints / 10000; // e.g. 1800 bps = 0.18

    if (taxRate.taxType === TaxType.TAX_INCLUSIVE) {
      // Amount already contains tax: base = total / (1 + rate)
      const totalCents = Money.roundHalfUp(rawTotalAmount);
      const basePriceCents = Money.roundHalfUp(totalCents / (1 + rateFraction));
      const taxCents = totalCents - basePriceCents;

      return {
        basePriceCents,
        taxCents,
        totalCents,
        effectiveRateBasisPoints: taxRate.rateBasisPoints
      };
    } else {
      // Tax Exclusive: tax = base * rate; total = base + tax
      const basePriceCents = Money.roundHalfUp(rawTotalAmount);
      const taxCents = Money.roundHalfUp(basePriceCents * rateFraction);
      const totalCents = basePriceCents + taxCents;

      return {
        basePriceCents,
        taxCents,
        totalCents,
        effectiveRateBasisPoints: taxRate.rateBasisPoints
      };
    }
  }
}

import { ShiftStatus } from '../../shared-types/src/index.ts';

export interface ShiftSummary {
  openingFloatCents: number;
  totalCashSalesCents: number;
  totalCardSalesCents: number;
  totalDigitalSalesCents: number;
  totalUdhaarSalesCents: number;
  totalCashInCents: number;
  totalCashOutCents: number;
  expectedCashInDrawerCents: number;
  countedCashCents?: number;
  cashVarianceCents?: number;
  isOver: boolean;
  isShort: boolean;
}

export class ShiftEngine {
  /**
   * Computes the real-time expected cash in the drawer and reconciliation variance.
   */
  public static computeShiftReconciliation(
    openingFloatCents: number,
    totalCashSalesCents: number,
    totalCardSalesCents: number,
    totalDigitalSalesCents: number,
    totalUdhaarSalesCents: number,
    totalCashInCents: number,
    totalCashOutCents: number,
    countedCashCents?: number
  ): ShiftSummary {
    // Expected Cash = Opening Float + Cash Sales + Cash In - Cash Out
    const expectedCashInDrawerCents =
      openingFloatCents + totalCashSalesCents + totalCashInCents - totalCashOutCents;

    let cashVarianceCents: number | undefined = undefined;
    let isOver = false;
    let isShort = false;

    if (countedCashCents !== undefined) {
      cashVarianceCents = countedCashCents - expectedCashInDrawerCents;
      if (cashVarianceCents > 0) isOver = true;
      if (cashVarianceCents < 0) isShort = true;
    }

    return {
      openingFloatCents,
      totalCashSalesCents,
      totalCardSalesCents,
      totalDigitalSalesCents,
      totalUdhaarSalesCents,
      totalCashInCents,
      totalCashOutCents,
      expectedCashInDrawerCents,
      countedCashCents,
      cashVarianceCents,
      isOver,
      isShort
    };
  }
}

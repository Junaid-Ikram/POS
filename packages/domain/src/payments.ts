import { PaymentMethod } from '../../shared-types/src/index.ts';

export interface PaymentTender {
  method: PaymentMethod;
  amountCents: number;
  referenceNumber?: string;
}

export interface PaymentReconciliationResult {
  isFullyPaid: boolean;
  totalPaidCents: number;
  payableCents: number;
  remainingDueCents: number;
  changeDueCents: number;
  cashTenderedCents: number;
  nonCashTenderedCents: number;
  udhaarAmountCents: number;
  errors: string[];
}

export class PaymentEngine {
  /**
   * Reconciles multiple split-tender payments against a cart's payable amount.
   */
  public static reconcilePayments(
    payableCents: number,
    payments: PaymentTender[],
    customerCreditProfile?: {
      creditLimitCents: number;
      currentBalanceCents: number;
    }
  ): PaymentReconciliationResult {
    const errors: string[] = [];
    let totalPaidCents = 0;
    let cashTenderedCents = 0;
    let nonCashTenderedCents = 0;
    let udhaarAmountCents = 0;

    for (const payment of payments) {
      if (payment.amountCents <= 0) {
        errors.push(`Payment amount must be greater than zero for ${payment.method}`);
        continue;
      }

      totalPaidCents += payment.amountCents;

      if (payment.method === PaymentMethod.CASH) {
        cashTenderedCents += payment.amountCents;
      } else {
        nonCashTenderedCents += payment.amountCents;

        if (payment.method === PaymentMethod.UDHAAR_CREDIT) {
          udhaarAmountCents += payment.amountCents;

          if (!customerCreditProfile) {
            errors.push('Customer profile required for Udhaar (credit) sales.');
          } else {
            const projectedBalance = customerCreditProfile.currentBalanceCents + payment.amountCents;
            if (projectedBalance > customerCreditProfile.creditLimitCents) {
              errors.push(
                `Credit limit exceeded. Limit: Rs. ${(customerCreditProfile.creditLimitCents / 100).toFixed(2)}, Current: Rs. ${(customerCreditProfile.currentBalanceCents / 100).toFixed(2)}, Requested: Rs. ${(payment.amountCents / 100).toFixed(2)}`
              );
            }
          }
        }
      }
    }

    // Non-cash payments cannot exceed the total payable amount (change is only given on cash)
    if (nonCashTenderedCents > payableCents) {
      errors.push('Non-cash payments (Card/Digital/Credit) cannot exceed the total payable amount.');
    }

    if (totalPaidCents < payableCents) {
      errors.push(`Amount paid (Rs. ${(totalPaidCents / 100).toFixed(2)}) is less than total payable (Rs. ${(payableCents / 100).toFixed(2)})`);
    }

    const isFullyPaid = totalPaidCents >= payableCents && errors.length === 0;
    const remainingDueCents = Math.max(0, payableCents - totalPaidCents);

    let changeDueCents = 0;
    if (totalPaidCents > payableCents) {
      // Overpayment must be backed by cash
      const overpayment = totalPaidCents - payableCents;
      changeDueCents = Math.min(cashTenderedCents, overpayment);
    }

    return {
      isFullyPaid,
      totalPaidCents,
      payableCents,
      remainingDueCents,
      changeDueCents,
      cashTenderedCents,
      nonCashTenderedCents,
      udhaarAmountCents,
      errors
    };
  }
}

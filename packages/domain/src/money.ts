/**
 * BillMate POS — Safe Integer Money & Currency Calculations
 * All currency values are stored and calculated in integer cents/paise (1 PKR = 100 paise).
 */

export class Money {
  /**
   * Converts a decimal Rupee string/number to integer cents/paise safely without float drift.
   * e.g. 14.50 -> 1450, "Rs. 1,250.75" -> 125075
   */
  public static toCents(rupees: number | string): number {
    if (typeof rupees === 'number') {
      return Math.round(rupees * 100);
    }
    const match = String(rupees).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    if (!match) return 0;
    const parsed = parseFloat(match[0]);
    return isNaN(parsed) ? 0 : Math.round(parsed * 100);
  }

  /**
   * Converts integer cents/paise to decimal Rupees.
   * e.g. 1450 -> 14.50
   */
  public static toRupees(cents: number): number {
    return cents / 100;
  }

  /**
   * Rounds a calculation to the nearest integer cent using standard Round-Half-Up.
   */
  public static roundHalfUp(value: number): number {
    return Math.round(value);
  }

  /**
   * Formats integer cents/paise into Pakistani Rupee display format.
   * e.g. 145000 -> "Rs. 1,450.00"
   */
  public static formatPKR(cents: number, includeDecimals: boolean = true): string {
    const rupees = cents / 100;
    const formattedNumber = new Intl.NumberFormat('en-PK', {
      minimumFractionDigits: includeDecimals ? 2 : 0,
      maximumFractionDigits: includeDecimals ? 2 : 0
    }).format(rupees);

    return `Rs. ${formattedNumber}`;
  }

  /**
   * Cash rounding utility for retail transactions in Pakistan.
   * Rounds total cents to the nearest Rupee (100 paise) for physical cash tender if enabled.
   */
  public static roundToNearestRupee(cents: number): { roundedCents: number; roundingDifferenceCents: number } {
    const remainder = cents % 100;
    if (remainder === 0) {
      return { roundedCents: cents, roundingDifferenceCents: 0 };
    }

    let roundedCents: number;
    if (remainder >= 50) {
      roundedCents = cents + (100 - remainder);
    } else {
      roundedCents = cents - remainder;
    }

    return {
      roundedCents,
      roundingDifferenceCents: roundedCents - cents
    };
  }
}

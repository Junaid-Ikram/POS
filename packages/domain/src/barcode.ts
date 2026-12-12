export type BarcodeType = 'STANDARD_EAN13' | 'SCALE_WEIGHT_EMBEDDED' | 'SCALE_PRICE_EMBEDDED' | 'CODE128' | 'UNKNOWN';

export interface ParsedBarcode {
  rawBarcode: string;
  type: BarcodeType;
  itemCode: string; // The primary lookup SKU / code
  embeddedWeightKg?: number; // e.g. 1.345 kg
  embeddedPriceCents?: number; // e.g. 45000 = Rs. 450.00
  isValidChecksum: boolean;
}

export class BarcodeParser {
  /**
   * Evaluates EAN-13 modulo-10 checksum digit.
   */
  public static validateEAN13Checksum(barcode: string): boolean {
    if (!/^\d{13}$/.test(barcode)) return false;

    const digits = barcode.split('').map(Number);
    const checksumDigit = digits[12];

    let sum = 0;
    for (let i = 0; i < 12; i++) {
      sum += i % 2 === 0 ? digits[i] : digits[i] * 3;
    }

    const calculatedChecksum = (10 - (sum % 10)) % 10;
    return calculatedChecksum === checksumDigit;
  }

  /**
   * Parses raw barcode scanner input into item lookup and embedded metadata.
   */
  public static parse(rawInput: string): ParsedBarcode {
    const clean = rawInput.trim();

    // 1. Check for Weighing Scale Variable Barcode (Starts with prefix '20' or '21')
    // Format: 20 + 5-digit item code + 5-digit weight (grams) + 1-digit checksum (Total 13 digits)
    if (/^20\d{11}$/.test(clean)) {
      const itemCode = clean.substring(2, 7); // 5 digits
      const weightGrams = parseInt(clean.substring(7, 12), 10);
      const embeddedWeightKg = weightGrams / 1000;
      const isValidChecksum = this.validateEAN13Checksum(clean);

      return {
        rawBarcode: clean,
        type: 'SCALE_WEIGHT_EMBEDDED',
        itemCode,
        embeddedWeightKg,
        isValidChecksum
      };
    }

    // Format: 21 + 5-digit item code + 5-digit price in cents + 1-digit checksum
    if (/^21\d{11}$/.test(clean)) {
      const itemCode = clean.substring(2, 7);
      const priceCents = parseInt(clean.substring(7, 12), 10);
      const isValidChecksum = this.validateEAN13Checksum(clean);

      return {
        rawBarcode: clean,
        type: 'SCALE_PRICE_EMBEDDED',
        itemCode,
        embeddedPriceCents: priceCents,
        isValidChecksum
      };
    }

    // 2. Standard EAN-13
    if (/^\d{13}$/.test(clean)) {
      return {
        rawBarcode: clean,
        type: 'STANDARD_EAN13',
        itemCode: clean,
        isValidChecksum: this.validateEAN13Checksum(clean)
      };
    }

    // 3. Generic alphanumeric barcode / Code128 / SKU
    return {
      rawBarcode: clean,
      type: 'CODE128',
      itemCode: clean,
      isValidChecksum: true
    };
  }
}

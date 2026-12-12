import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { BarcodeParser } from '../src/barcode.ts';

describe('Domain: Barcode Scanner Parsing Engine', () => {
  it('should parse weight-embedded weighing scale barcode correctly', () => {
    // Prefix '20', Item Code '00123' (Basmati Rice), Weight '01345' (1.345 kg), Checksum '9'
    const parsed = BarcodeParser.parse('2000123013459');
    assert.strictEqual(parsed.type, 'SCALE_WEIGHT_EMBEDDED');
    assert.strictEqual(parsed.itemCode, '00123');
    assert.strictEqual(parsed.embeddedWeightKg, 1.345);
    assert.strictEqual(parsed.isValidChecksum, true);
  });

  it('should parse standard 13-digit EAN barcode', () => {
    const parsed = BarcodeParser.parse('8964000123456');
    assert.strictEqual(parsed.type, 'STANDARD_EAN13');
    assert.strictEqual(parsed.itemCode, '8964000123456');
  });

  it('should parse alphanumeric SKU code', () => {
    const parsed = BarcodeParser.parse('KURTA-MED-BLK');
    assert.strictEqual(parsed.type, 'CODE128');
    assert.strictEqual(parsed.itemCode, 'KURTA-MED-BLK');
  });
});

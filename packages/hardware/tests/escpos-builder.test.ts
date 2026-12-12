import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { EscPosBuilder, EscPosAlign, EscPosCutMode } from '../src/escpos/command-builder.ts';

describe('Hardware: ESC/POS Command Bytecode Generator (TSK-401)', () => {
  it('should generate valid initialization, alignment, bold, and line feed bytecodes', () => {
    const builder = new EscPosBuilder();
    builder
      .align(EscPosAlign.CENTER)
      .bold(true)
      .textLine('AL-MADINA SUPER MART')
      .bold(false)
      .align(EscPosAlign.LEFT)
      .textLine('Invoice: INV-001');

    const buf = builder.build();
    assert.ok(buf.length > 0);

    // Initializer ESC @ = 0x1b 0x40
    assert.strictEqual(buf[0], 0x1b);
    assert.strictEqual(buf[1], 0x40);

    // Center Align ESC a 1 = 0x1b 0x61 0x01
    assert.strictEqual(buf[2], 0x1b);
    assert.strictEqual(buf[3], 0x61);
    assert.strictEqual(buf[4], 0x01);

    // Bold ON ESC E 1 = 0x1b 0x45 0x01
    assert.strictEqual(buf[5], 0x1b);
    assert.strictEqual(buf[6], 0x45);
    assert.strictEqual(buf[7], 0x01);
  });

  it('should generate Code128 barcode and drawer kick pulse bytecodes', () => {
    const builder = new EscPosBuilder();
    builder
      .pulseDrawer(0, 50, 500)
      .barcodeCode128('INV-2026-9988', 50)
      .cut(EscPosCutMode.PARTIAL);

    const buf = builder.build();
    assert.ok(buf.length > 10);

    // Pulse drawer ESC p 0 25 250 (0x1b 0x70 0x00 0x19 0xfa)
    const drawerIdx = buf.indexOf(Buffer.from([0x1b, 0x70, 0x00]));
    assert.ok(drawerIdx >= 0);

    // Cut paper GS V 66 0 (0x1d 0x56 0x42 0x00)
    const cutIdx = buf.indexOf(Buffer.from([0x1d, 0x56, 0x42, 0x00]));
    assert.ok(cutIdx >= 0);
  });
});

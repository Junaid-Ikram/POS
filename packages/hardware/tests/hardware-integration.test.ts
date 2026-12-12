import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { HardwareManager } from '../src/hardware-manager.ts';
import { VirtualPrinterAdapter } from '../src/printers/virtual-printer.ts';
import { ScaleProtocol } from '../src/scale/scale-interface.ts';

describe('Phase 4: Physical Hardware & Receipt Integration — Full E2E Matrix (TSK-407)', () => {
  it('should execute end-to-end sale receipt print, drawer kick, and VFD display update', async () => {
    const hwManager = new HardwareManager({
      printerType: 'VIRTUAL',
      paperSize: '80MM',
      autoKickDrawer: true,
      drawerPin: 0,
      scaleProtocol: ScaleProtocol.GENERIC_ASCII,
      customerDisplayEnabled: true
    });

    // 1. Live Weighing Scale: stream weight for loose chicken
    const scale = hwManager.getScale();
    const reading = scale.handleRawData('ST,GS,+  1.450kg\r\n');
    assert.ok(reading);
    assert.strictEqual(reading.weightKg, 1.45);
    assert.strictEqual(reading.isStable, true);

    // 2. Customer VFD Pole: Show active item scanned
    const vfd = hwManager.getDisplay();
    vfd.showItem('Fresh Broiler Chicken', 'Rs. 870.00');
    assert.strictEqual(vfd.getLastRenderedLines().line1.trim(), 'Fresh Broiler Chicke');

    // 3. Print Sale Thermal Receipt
    const printResult = await hwManager.printReceipt({
      storeName: 'Al-Madina Super Mart & Pharmacy',
      branchName: 'Main Branch Gulberg III',
      address: 'Main Boulevard, Lahore',
      phone: '+92 42 35881234',
      ntn: 'TRN-9988776-5',
      invoiceNumber: 'INV-PK-2026-9901',
      createdAt: new Date().toISOString(),
      cashierName: 'Muhammad Tariq',
      customerName: 'Chaudhry Nisar',
      items: [
        { name: 'Fresh Broiler Chicken (1.450kg)', quantity: 1.45, unitPriceCents: 60000, totalCents: 87000, unit: 'KG' },
        { name: 'Nestle Everyday 1kg Pack', quantity: 1, unitPriceCents: 165000, totalCents: 165000 }
      ],
      subtotalCents: 252000,
      discountCents: 0,
      taxCents: 45360,
      totalCents: 297360,
      paidCents: 300000,
      changeCents: 2640,
      payments: [
        { method: 'CASH', amountCents: 300000 }
      ],
      printBarcode: true,
      kickDrawer: true
    });

    assert.strictEqual(printResult.success, true);
    assert.strictEqual(printResult.simulated, true);
    assert.ok(printResult.bytesWritten > 100);

    // 4. Verify Virtual Printer byte stream contents
    const virtualPrinter = hwManager.getPrinter() as VirtualPrinterAdapter;
    const printedText = virtualPrinter.getLastPrintedText();
    assert.ok(printedText.includes('Al-Madina Super Mart & Pharmacy'));
    assert.ok(printedText.includes('INV-PK-2026-9901'));
    assert.ok(printedText.includes('Fresh Broiler Chicken'));
    assert.ok(printedText.includes('Nestle Everyday 1kg Pack'));
    assert.ok(printedText.includes('Cash Tendered:'));

    // 5. Verify Cash Drawer Pulse byte inside the print job (ESC p 0 25 250)
    const printedBuffer = virtualPrinter.getLastPrintedBuffer()!;
    const drawerPulseIdx = printedBuffer.indexOf(Buffer.from([0x1b, 0x70, 0x00]));
    assert.ok(drawerPulseIdx >= 0, 'Cash drawer pulse must be embedded in receipt job');

    // 6. Verify Customer VFD was updated with Total Due
    const vfdLines = vfd.getLastRenderedLines();
    assert.strictEqual(vfdLines.line1.trim(), 'TOTAL DUE:');
    assert.strictEqual(vfdLines.line2.trim(), 'Rs. 2973.60');

    // 7. Verify diagnostic test prints
    const testPrintRes = await hwManager.testPrint();
    assert.strictEqual(testPrintRes.success, true);

    const testKickRes = await hwManager.testKickDrawer();
    assert.strictEqual(testKickRes.success, true);
  });
});

import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { VfdDisplayService } from '../src/display/vfd-display-service.ts';

describe('Hardware: 2x20 VFD Pole Display Driver (TSK-405)', () => {
  it('should generate valid 2x20 VFD byte stream with clear and cursor position codes', () => {
    const vfd = new VfdDisplayService(true);
    const buf = vfd.showWelcome('Al-Madina Mart');

    assert.ok(buf.length > 20);

    // Initializer ESC @ (0x1b, 0x40)
    assert.strictEqual(buf[0], 0x1b);
    assert.strictEqual(buf[1], 0x40);

    // Clear Screen (0x0c)
    assert.strictEqual(buf[2], 0x0c);

    const lines = vfd.getLastRenderedLines();
    assert.strictEqual(lines.line1.trim(), 'Welcome to');
    assert.strictEqual(lines.line2.trim(), 'Al-Madina Mart');
  });

  it('should truncate lines longer than 20 characters gracefully', () => {
    const vfd = new VfdDisplayService(true);
    vfd.renderLines('National Chicken Biryani Masala Double Pack', 'Rs. 280.00');

    const lines = vfd.getLastRenderedLines();
    assert.strictEqual(lines.line1.length, 20);
    assert.strictEqual(lines.line2.length, 20);
    assert.strictEqual(lines.line1, 'National Chicken Bir');
  });
});

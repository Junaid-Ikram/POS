import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { CashDrawerService } from '../src/drawer/cash-drawer-service.ts';
import { VirtualPrinterAdapter } from '../src/printers/virtual-printer.ts';

describe('Hardware: Cash Drawer Kick Engine (TSK-403)', () => {
  it('should generate and send drawer kick pulse via active printer adapter', async () => {
    const virtualPrinter = new VirtualPrinterAdapter();
    const drawerService = new CashDrawerService(virtualPrinter, true, 0);

    const kickResult = await drawerService.kickDrawer(0);
    assert.strictEqual(kickResult.success, true);
    assert.strictEqual(kickResult.simulated, true);

    const lastBuf = virtualPrinter.getLastPrintedBuffer();
    assert.ok(lastBuf);

    // Verify ESC p 0 25 250 pulse bytes (0x1b, 0x70, 0x00, 0x19, 0xfa)
    const pulseIdx = lastBuf!.indexOf(Buffer.from([0x1b, 0x70, 0x00]));
    assert.ok(pulseIdx >= 0);
  });

  it('should gracefully simulate drawer kick when no physical printer is attached', async () => {
    const drawerService = new CashDrawerService(undefined, true);
    const kickResult = await drawerService.kickDrawer(0);

    assert.strictEqual(kickResult.success, true);
    assert.strictEqual(kickResult.simulated, true);
  });
});

import { EscPosBuilder } from '../escpos/command-builder.ts';
import type { IPrinterAdapter } from '../printers/printer-interface.ts';

export class CashDrawerService {
  private printerAdapter: IPrinterAdapter | null = null;
  private autoKickOnCashSale: boolean = true;
  private defaultPin: 0 | 1 = 0; // 0 = Pin 2, 1 = Pin 5

  constructor(printerAdapter?: IPrinterAdapter, autoKickOnCashSale: boolean = true, defaultPin: 0 | 1 = 0) {
    this.printerAdapter = printerAdapter || null;
    this.autoKickOnCashSale = autoKickOnCashSale;
    this.defaultPin = defaultPin;
  }

  public setPrinterAdapter(adapter: IPrinterAdapter | null): void {
    this.printerAdapter = adapter;
  }

  public setAutoKick(enabled: boolean): void {
    this.autoKickOnCashSale = enabled;
  }

  public shouldAutoKick(): boolean {
    return this.autoKickOnCashSale;
  }

  /**
   * Kick Cash Drawer
   */
  public async kickDrawer(pin: 0 | 1 = this.defaultPin): Promise<{ success: boolean; simulated: boolean; error?: string }> {
    const builder = new EscPosBuilder();
    builder.pulseDrawer(pin, 50, 500);
    const pulseBuffer = builder.build();

    if (this.printerAdapter) {
      const res = await this.printerAdapter.print(pulseBuffer);
      return {
        success: res.success,
        simulated: Boolean(res.simulated),
        error: res.error
      };
    }

    // Graceful fallback when no physical printer is attached
    return {
      success: true,
      simulated: true
    };
  }
}

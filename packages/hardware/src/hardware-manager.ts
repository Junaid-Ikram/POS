import { VirtualPrinterAdapter } from './printers/virtual-printer.ts';
import { TcpPrinterAdapter } from './printers/tcp-printer.ts';
import { UsbSpoolerPrinterAdapter } from './printers/usb-spooler-printer.ts';
import { type IPrinterAdapter, PrinterConnectionType, type PrintResult } from './printers/printer-interface.ts';
import { CashDrawerService } from './drawer/cash-drawer-service.ts';
import { ScaleService } from './scale/scale-service.ts';
import { ScaleProtocol } from './scale/scale-interface.ts';
import { VfdDisplayService } from './display/vfd-display-service.ts';
import { ReceiptFormatter, type ReceiptData } from './escpos/receipt-formatter.ts';

export interface HardwareManagerConfig {
  printerType: PrinterConnectionType;
  printerHost?: string;
  printerPort?: number;
  serialPath?: string;
  spoolerName?: string;
  paperSize?: '58MM' | '80MM';
  autoKickDrawer?: boolean;
  drawerPin?: 0 | 1;
  scaleProtocol?: ScaleProtocol;
  scaleEnabled?: boolean;
  customerDisplayEnabled?: boolean;
}

export class HardwareManager {
  private printerAdapter!: IPrinterAdapter;
  private drawerService!: CashDrawerService;
  private scaleService!: ScaleService;
  private vfdDisplay!: VfdDisplayService;
  private paperSize: '58MM' | '80MM' = '80MM';
  private currentConfig: HardwareManagerConfig;

  constructor(config?: Partial<HardwareManagerConfig>) {
    this.currentConfig = {
      printerType: config?.printerType || PrinterConnectionType.VIRTUAL,
      printerHost: config?.printerHost || '192.168.1.100',
      printerPort: config?.printerPort || 9100,
      serialPath: config?.serialPath || 'COM1',
      spoolerName: config?.spoolerName || '',
      paperSize: config?.paperSize || '80MM',
      autoKickDrawer: config?.autoKickDrawer !== false,
      drawerPin: config?.drawerPin || 0,
      scaleProtocol: config?.scaleProtocol || ScaleProtocol.GENERIC_ASCII,
      scaleEnabled: config?.scaleEnabled !== false,
      customerDisplayEnabled: config?.customerDisplayEnabled !== false
    };
    this.applyConfig(this.currentConfig);
  }

  private applyConfig(cfg: HardwareManagerConfig): void {
    if (cfg.printerType === PrinterConnectionType.NETWORK_TCP && cfg.printerHost) {
      this.printerAdapter = new TcpPrinterAdapter(cfg.printerHost, cfg.printerPort || 9100);
    } else if (cfg.printerType === PrinterConnectionType.SERIAL) {
      this.printerAdapter = new UsbSpoolerPrinterAdapter(PrinterConnectionType.SERIAL, cfg.serialPath || cfg.spoolerName || 'COM1');
    } else if (cfg.printerType === PrinterConnectionType.SPOOLER) {
      this.printerAdapter = new UsbSpoolerPrinterAdapter(PrinterConnectionType.SPOOLER, cfg.spoolerName || '');
    } else {
      this.printerAdapter = new VirtualPrinterAdapter();
    }

    this.paperSize = cfg.paperSize || '80MM';
    this.drawerService = new CashDrawerService(
      this.printerAdapter,
      cfg.autoKickDrawer !== false,
      cfg.drawerPin || 0
    );
    this.scaleService = new ScaleService(cfg.scaleProtocol || ScaleProtocol.GENERIC_ASCII);
    this.vfdDisplay = new VfdDisplayService(cfg.customerDisplayEnabled !== false);
  }

  public reconfigure(partial: Partial<HardwareManagerConfig>): HardwareManagerConfig {
    this.currentConfig = { ...this.currentConfig, ...partial };
    this.applyConfig(this.currentConfig);
    return this.getConfig();
  }

  public getConfig(): HardwareManagerConfig {
    return { ...this.currentConfig };
  }

  public getPrinter(): IPrinterAdapter {
    return this.printerAdapter;
  }

  public getDrawer(): CashDrawerService {
    return this.drawerService;
  }

  public getScale(): ScaleService {
    return this.scaleService;
  }

  public getDisplay(): VfdDisplayService {
    return this.vfdDisplay;
  }

  public setPaperSize(size: '58MM' | '80MM'): void {
    this.paperSize = size;
    this.currentConfig.paperSize = size;
  }

  public getPaperSize(): '58MM' | '80MM' {
    return this.paperSize;
  }

  /**
   * High-Level Print Receipt
   */
  public async printReceipt(data: ReceiptData): Promise<PrintResult> {
    const enrichedData: ReceiptData = {
      ...data,
      paperSize: data.paperSize || this.paperSize,
      kickDrawer: data.kickDrawer !== undefined ? data.kickDrawer : this.drawerService.shouldAutoKick()
    };

    const rawBuffer = ReceiptFormatter.format(enrichedData);
    const result = await this.printerAdapter.print(rawBuffer);

    if (this.vfdDisplay.getEnabled()) {
      this.vfdDisplay.showTotal(`Rs. ${(data.totalCents / 100).toFixed(2)}`);
    }

    return result;
  }

  /**
   * Diagnostic Test Print
   */
  public async testPrint(storeName: string = 'Billmate POS Terminal'): Promise<PrintResult> {
    const testData: ReceiptData = {
      storeName,
      branchName: 'Test Hardware Print',
      invoiceNumber: 'TEST-0001',
      createdAt: new Date().toISOString(),
      cashierName: 'System Admin',
      paperSize: this.paperSize,
      items: [
        { name: 'Hardware Test Item 1', quantity: 1, unitPriceCents: 15000, totalCents: 15000 },
        { name: 'Hardware Test Item 2', quantity: 2, unitPriceCents: 25000, totalCents: 50000 }
      ],
      subtotalCents: 65000,
      discountCents: 0,
      taxCents: 0,
      totalCents: 65000,
      paidCents: 65000,
      changeCents: 0,
      payments: [{ method: 'CASH', amountCents: 65000 }],
      printBarcode: true,
      kickDrawer: false
    };

    return this.printReceipt(testData);
  }

  /**
   * Diagnostic Test Cash Drawer Kick
   */
  public async testKickDrawer(pin: 0 | 1 = 0): Promise<{ success: boolean; simulated: boolean; error?: string }> {
    return this.drawerService.kickDrawer(pin);
  }
}

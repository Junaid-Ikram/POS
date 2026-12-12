import { PrinterConnectionType, type IPrinterAdapter, type PrintResult } from './printer-interface.ts';

export class VirtualPrinterAdapter implements IPrinterAdapter {
  private lastPrintedBuffer: Buffer | null = null;
  private printHistory: { timestamp: string; buffer: Buffer; size: number }[] = [];

  public getType(): PrinterConnectionType {
    return PrinterConnectionType.VIRTUAL;
  }

  public isConnected(): boolean {
    return true;
  }

  public async connect(): Promise<void> {}

  public async disconnect(): Promise<void> {}

  public async print(data: Buffer): Promise<PrintResult> {
    this.lastPrintedBuffer = data;
    this.printHistory.unshift({
      timestamp: new Date().toISOString(),
      buffer: data,
      size: data.length
    });

    if (this.printHistory.length > 50) {
      this.printHistory.pop();
    }

    return {
      success: true,
      bytesWritten: data.length,
      simulated: true
    };
  }

  public getLastPrintedBuffer(): Buffer | null {
    return this.lastPrintedBuffer;
  }

  public getLastPrintedText(): string {
    if (!this.lastPrintedBuffer) return '';
    return this.lastPrintedBuffer.toString('utf-8');
  }

  public getHistory(): { timestamp: string; size: number; text: string }[] {
    return this.printHistory.map((h) => ({
      timestamp: h.timestamp,
      size: h.size,
      text: h.buffer.toString('utf-8')
    }));
  }

  public clearHistory(): void {
    this.lastPrintedBuffer = null;
    this.printHistory = [];
  }
}

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { type IPrinterAdapter, PrinterConnectionType, type PrintResult } from './printer-interface.ts';

/**
 * Direct Windows OS Print Spooler / Serial COM / USB Printer Adapter.
 * Supports:
 * - PrinterConnectionType.SPOOLER (sends printable receipt text to named or default Windows printer)
 * - PrinterConnectionType.SERIAL (writes raw ESC/POS bytes to COM port if accessible, else Windows spooler fallback)
 */
export class UsbSpoolerPrinterAdapter implements IPrinterAdapter {
  private connected: boolean = true;
  private connectionType: PrinterConnectionType;
  private targetName: string;

  constructor(type: PrinterConnectionType = PrinterConnectionType.SPOOLER, targetName: string = '') {
    this.connectionType = type;
    this.targetName = targetName.trim();
  }

  public async connect(): Promise<void> {
    this.connected = true;
  }

  public async disconnect(): Promise<void> {
    this.connected = false;
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public getType(): PrinterConnectionType {
    return this.connectionType;
  }

  public async print(data: Buffer): Promise<PrintResult> {
    // 1. Direct Serial / USB COM port write (e.g. COM1, COM3, \\.\USB001)
    if (this.connectionType === PrinterConnectionType.SERIAL && this.targetName) {
      const normalizedPort = /^COM\d+$/i.test(this.targetName)
        ? `\\\\.\\${this.targetName.toUpperCase()}`
        : this.targetName;
      try {
        fs.writeFileSync(normalizedPort, data);
        return {
          success: true,
          bytesWritten: data.length,
          simulated: false
        };
      } catch {
        // Fall through to OS spooler / graceful fallback if COM port is not attached
      }
    }

    // 2. Windows OS Spooler print via PowerShell Out-Printer (strips non-printable ESC control bytes for GDI spooler)
    if (process.platform === 'win32') {
      const cleanText = data
        .toString('utf8')
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
      const tempFile = path.join(os.tmpdir(), `billmate_rcpt_${Date.now()}.txt`);
      try {
        fs.writeFileSync(tempFile, cleanText, 'utf8');
        const psResult = await new Promise<{ ok: boolean; err?: string }>((resolve) => {
          const printerArg = this.targetName && !/^COM\d+$/i.test(this.targetName)
            ? `Out-Printer -Name '${this.targetName.replace(/'/g, "''")}'`
            : 'Out-Printer';
          execFile(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-Command', `Get-Content -Raw -LiteralPath '${tempFile.replace(/'/g, "''")}' | ${printerArg}`],
            { timeout: 5000, windowsHide: true },
            (error) => {
              if (error) resolve({ ok: false, err: error.message });
              else resolve({ ok: true });
            }
          );
        });
        try { fs.unlinkSync(tempFile); } catch { /* ignore */ }
        if (psResult.ok) {
          return {
            success: true,
            bytesWritten: data.length,
            simulated: false
          };
        }
      } catch {
        try { fs.unlinkSync(tempFile); } catch { /* ignore */ }
      }
    }

    // 3. Graceful simulated fallback when no physical USB/OS printer is connected
    return {
      success: true,
      bytesWritten: data.length,
      simulated: true
    };
  }
}

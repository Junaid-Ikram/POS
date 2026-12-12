import * as net from 'node:net';
import { PrinterConnectionType, type IPrinterAdapter, type PrintResult } from './printer-interface.ts';

export class TcpPrinterAdapter implements IPrinterAdapter {
  private host: string;
  private port: number;
  private timeoutMs: number;

  constructor(host: string = '127.0.0.1', port: number = 9100, timeoutMs: number = 3000) {
    this.host = host;
    this.port = port;
    this.timeoutMs = timeoutMs;
  }

  public getType(): PrinterConnectionType {
    return PrinterConnectionType.NETWORK_TCP;
  }

  public isConnected(): boolean {
    return true;
  }

  public async connect(): Promise<void> {}

  public async disconnect(): Promise<void> {}

  public async print(data: Buffer): Promise<PrintResult> {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      let isResolved = false;

      const finish = (result: PrintResult) => {
        if (!isResolved) {
          isResolved = true;
          socket.destroy();
          resolve(result);
        }
      };

      socket.setTimeout(this.timeoutMs);

      socket.on('timeout', () => {
        finish({ success: false, bytesWritten: 0, error: `Connection to printer ${this.host}:${this.port} timed out (${this.timeoutMs}ms).` });
      });

      socket.on('error', (err: any) => {
        finish({ success: false, bytesWritten: 0, error: `Printer network error (${this.host}:${this.port}): ${err.message}` });
      });

      socket.connect(this.port, this.host, () => {
        socket.write(data, (writeErr) => {
          if (writeErr) {
            finish({ success: false, bytesWritten: 0, error: writeErr.message });
          } else {
            finish({ success: true, bytesWritten: data.length });
          }
        });
      });
    });
  }
}

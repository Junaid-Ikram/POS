export const PrinterConnectionType = {
  NETWORK_TCP: 'NETWORK_TCP',
  SERIAL: 'SERIAL',
  SPOOLER: 'SPOOLER',
  VIRTUAL: 'VIRTUAL'
} as const;

export type PrinterConnectionType = (typeof PrinterConnectionType)[keyof typeof PrinterConnectionType];

export interface PrinterConnectionConfig {
  type: PrinterConnectionType;
  host?: string; // For NETWORK_TCP (e.g. '192.168.1.100')
  port?: number; // For NETWORK_TCP (default: 9100)
  serialPath?: string; // For SERIAL (e.g. 'COM1' or '/dev/ttyS0')
  baudRate?: number; // For SERIAL (default: 9600 or 115200)
  spoolerName?: string; // For Windows OS Print Spooler (e.g. 'POS-80')
}

export interface PrintResult {
  success: boolean;
  bytesWritten: number;
  error?: string;
  simulated?: boolean;
}

export interface IPrinterAdapter {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  print(data: Buffer): Promise<PrintResult>;
  isConnected(): boolean;
  getType(): PrinterConnectionType;
}

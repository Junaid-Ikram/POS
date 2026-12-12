import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import * as net from 'node:net';
import { VirtualPrinterAdapter } from '../src/printers/virtual-printer.ts';
import { TcpPrinterAdapter } from '../src/printers/tcp-printer.ts';

describe('Hardware: Printer Adapters & HAL Drivers (TSK-402)', () => {
  it('should capture raw print data in VirtualPrinterAdapter for UI preview and diagnostics', async () => {
    const virtualPrinter = new VirtualPrinterAdapter();
    const data = Buffer.from('TEST RECEIPT LINE\n');

    const result = await virtualPrinter.print(data);
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.simulated, true);
    assert.strictEqual(result.bytesWritten, data.length);

    assert.strictEqual(virtualPrinter.getLastPrintedText(), 'TEST RECEIPT LINE\n');
    assert.strictEqual(virtualPrinter.getHistory().length, 1);
  });

  it('should send print buffer to local TCP socket printer server and report bytes written', async () => {
    // 1. Create a dummy TCP thermal printer server on loopback
    const server = net.createServer();
    let receivedData = Buffer.alloc(0);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const addr = server.address() as net.AddressInfo;

    server.on('connection', (socket) => {
      socket.on('data', (chunk: Buffer) => {
        receivedData = Buffer.concat([receivedData, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      });
    });

    // 2. Connect TcpPrinterAdapter and send print job
    const tcpPrinter = new TcpPrinterAdapter('127.0.0.1', addr.port, 2000);
    const jobData = Buffer.from('BILLMATE NETWORK RECEIPT 80MM\n');
    const result = await tcpPrinter.print(jobData);

    assert.strictEqual(result.success, true);
    assert.strictEqual(result.bytesWritten, jobData.length);

    // Wait a moment for socket flush
    await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(receivedData.toString('utf-8'), 'BILLMATE NETWORK RECEIPT 80MM\n');

    server.close();
  });
});

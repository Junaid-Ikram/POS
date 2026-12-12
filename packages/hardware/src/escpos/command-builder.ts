export const EscPosAlign = {
  LEFT: 0,
  CENTER: 1,
  RIGHT: 2
} as const;

export type EscPosAlign = (typeof EscPosAlign)[keyof typeof EscPosAlign];

export const EscPosCutMode = {
  FULL: 0,
  PARTIAL: 1
} as const;

export type EscPosCutMode = (typeof EscPosCutMode)[keyof typeof EscPosCutMode];

export class EscPosBuilder {
  private buffer: Buffer[] = [];

  constructor() {
    this.init();
  }

  /**
   * ESC @ - Initialize printer
   */
  public init(): this {
    this.buffer.push(Buffer.from([0x1b, 0x40]));
    return this;
  }

  /**
   * ESC a n - Set text alignment
   */
  public align(alignment: EscPosAlign): this {
    this.buffer.push(Buffer.from([0x1b, 0x61, alignment]));
    return this;
  }

  /**
   * ESC E n - Turn emphasized/bold mode on/off
   */
  public bold(enable: boolean = true): this {
    this.buffer.push(Buffer.from([0x1b, 0x45, enable ? 1 : 0]));
    return this;
  }

  /**
   * ESC - n - Turn underline mode on/off
   */
  public underline(enable: boolean = true): this {
    this.buffer.push(Buffer.from([0x1b, 0x2d, enable ? 1 : 0]));
    return this;
  }

  /**
   * GS ! n - Select character size (double width, double height)
   */
  public textSize(doubleWidth: boolean = false, doubleHeight: boolean = false): this {
    let n = 0;
    if (doubleWidth) n |= 0x20;
    if (doubleHeight) n |= 0x01;
    this.buffer.push(Buffer.from([0x1d, 0x21, n]));
    return this;
  }

  /**
   * GS B n - Turn white/black reverse print mode on/off
   */
  public invert(enable: boolean = true): this {
    this.buffer.push(Buffer.from([0x1d, 0x42, enable ? 1 : 0]));
    return this;
  }

  /**
   * Append raw text string
   */
  public text(str: string): this {
    this.buffer.push(Buffer.from(str, 'utf-8'));
    return this;
  }

  /**
   * Append text followed by newline
   */
  public textLine(str: string = ''): this {
    this.text(str);
    this.buffer.push(Buffer.from([0x0a]));
    return this;
  }

  /**
   * Feed n lines
   */
  public feed(lines: number = 1): this {
    for (let i = 0; i < lines; i++) {
      this.buffer.push(Buffer.from([0x0a]));
    }
    return this;
  }

  /**
   * Print a horizontal divider rule (e.g. "--------------------------------")
   */
  public hr(char: string = '-', width: number = 48): this {
    this.textLine(char.repeat(width));
    return this;
  }

  /**
   * Print two columns (Left aligned text and Right aligned text)
   */
  public twoColumns(left: string, right: string, totalWidth: number = 48): this {
    const space = Math.max(1, totalWidth - left.length - right.length);
    const line = left + ' '.repeat(space) + right;
    this.textLine(line);
    return this;
  }

  /**
   * Print three columns (Item Name, Qty x Price, Total)
   */
  public threeColumns(col1: string, col2: string, col3: string, col1Width: number = 24, col2Width: number = 12, totalWidth: number = 48): this {
    const c1 = col1.padEnd(col1Width).slice(0, col1Width);
    const c2 = col2.padStart(col2Width).slice(0, col2Width);
    const col3Width = Math.max(1, totalWidth - col1Width - col2Width);
    const c3 = col3.padStart(col3Width);
    this.textLine(c1 + c2 + c3);
    return this;
  }

  /**
   * GS k - Print Code128 Barcode
   */
  public barcodeCode128(data: string, height: number = 60): this {
    const cleanData = data.trim();
    this.buffer.push(Buffer.from([0x1d, 0x68, height]));
    this.buffer.push(Buffer.from([0x1d, 0x77, 2]));
    this.buffer.push(Buffer.from([0x1d, 0x48, 2]));
    const header = Buffer.from([0x1d, 0x6b, 0x49, cleanData.length]);
    const payload = Buffer.from(cleanData, 'ascii');
    this.buffer.push(Buffer.concat([header, payload]));
    this.buffer.push(Buffer.from([0x0a]));
    return this;
  }

  /**
   * QR Code Generation via ESC/POS 2D commands
   */
  public qrCode(data: string, moduleSize: number = 6): this {
    const len = data.length + 3;
    const pL = len % 256;
    const pH = Math.floor(len / 256);

    this.buffer.push(Buffer.from([0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]));
    this.buffer.push(Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, moduleSize]));
    this.buffer.push(Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 49]));
    const storeHeader = Buffer.from([0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30]);
    const dataBuf = Buffer.from(data, 'utf-8');
    this.buffer.push(Buffer.concat([storeHeader, dataBuf]));
    this.buffer.push(Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]));
    this.buffer.push(Buffer.from([0x0a]));
    return this;
  }

  /**
   * ESC p m t1 t2 - Kick Cash Drawer pulse
   * pin: 0 for Pin 2, 1 for Pin 5
   */
  public pulseDrawer(pin: 0 | 1 = 0, onTimeMs: number = 50, offTimeMs: number = 500): this {
    const t1 = Math.min(255, Math.max(1, Math.round(onTimeMs / 2)));
    const t2 = Math.min(255, Math.max(1, Math.round(offTimeMs / 2)));
    this.buffer.push(Buffer.from([0x1b, 0x70, pin, t1, t2]));
    return this;
  }

  /**
   * GS V 66 n - Cut paper with n feeds
   */
  public cut(mode: EscPosCutMode = EscPosCutMode.FULL, feedLines: number = 3): this {
    this.feed(feedLines);
    this.buffer.push(Buffer.from([0x1d, 0x56, mode === EscPosCutMode.FULL ? 65 : 66, 0]));
    return this;
  }

  /**
   * Build combined binary buffer
   */
  public build(): Buffer {
    return Buffer.concat(this.buffer);
  }
}

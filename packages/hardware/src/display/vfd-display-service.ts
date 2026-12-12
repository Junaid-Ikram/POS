export class VfdDisplayService {
  private lastRenderedLines: { line1: string; line2: string } = { line1: '', line2: '' };
  private isEnabled: boolean = true;

  constructor(enabled: boolean = true) {
    this.isEnabled = enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.isEnabled = enabled;
  }

  public getEnabled(): boolean {
    return this.isEnabled;
  }

  /**
   * Generates ESC/POS VFD 2x20 bytecode buffer
   */
  public renderLines(line1: string, line2: string): Buffer {
    const l1 = line1.padEnd(20).slice(0, 20);
    const l2 = line2.padEnd(20).slice(0, 20);
    this.lastRenderedLines = { line1: l1, line2: l2 };

    const buf: number[] = [
      0x1b, 0x40, // ESC @ Initialize
      0x0c,       // Form feed / Clear screen
      0x1f, 0x24, 0x01, 0x01 // US $ 1 1 (Move cursor to row 1 col 1)
    ];

    for (let i = 0; i < l1.length; i++) {
      buf.push(l1.charCodeAt(i));
    }

    buf.push(0x1f, 0x24, 0x01, 0x02); // US $ 1 2 (Move cursor to row 2 col 1)
    for (let i = 0; i < l2.length; i++) {
      buf.push(l2.charCodeAt(i));
    }

    return Buffer.from(buf);
  }

  public showWelcome(storeName: string = 'Al-Madina Mart'): Buffer {
    return this.renderLines('Welcome to', storeName);
  }

  public showItem(name: string, priceStr: string): Buffer {
    return this.renderLines(name, priceStr);
  }

  public showTotal(totalStr: string): Buffer {
    return this.renderLines('TOTAL DUE:', totalStr);
  }

  public showChange(changeStr: string): Buffer {
    return this.renderLines('CHANGE DUE:', changeStr);
  }

  public showThankYou(): Buffer {
    return this.renderLines('Thank You!', 'Please Visit Again');
  }

  public getLastRenderedLines(): { line1: string; line2: string } {
    return this.lastRenderedLines;
  }
}

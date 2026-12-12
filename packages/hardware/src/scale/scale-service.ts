import { ScaleProtocol, type IScaleParser, type ScaleReading } from './scale-interface.ts';
import { GenericAsciiScaleParser } from './parsers/generic-ascii-parser.ts';
import { CasScaleParser } from './parsers/cas-parser.ts';
import { ToledoScaleParser } from './parsers/toledo-parser.ts';

export class ScaleService {
  private parser: IScaleParser;
  private currentReading: ScaleReading = { weightKg: 0, isStable: true, unit: 'KG', raw: '0.000' };
  private listeners: ((reading: ScaleReading) => void)[] = [];
  private stableListeners: ((weightKg: number) => void)[] = [];
  private lastStableWeight: number | null = null;
  private consecutiveCount: number = 0;

  constructor(protocol: ScaleProtocol = ScaleProtocol.GENERIC_ASCII) {
    this.parser = this.createParser(protocol);
  }

  public setProtocol(protocol: ScaleProtocol): void {
    this.parser = this.createParser(protocol);
  }

  private createParser(protocol: ScaleProtocol): IScaleParser {
    switch (protocol) {
      case ScaleProtocol.CAS:
        return new CasScaleParser();
      case ScaleProtocol.TOLEDO_8217:
        return new ToledoScaleParser();
      case ScaleProtocol.GENERIC_ASCII:
      default:
        return new GenericAsciiScaleParser();
    }
  }

  /**
   * Process raw serial string chunk from scale
   */
  public handleRawData(chunk: string): ScaleReading | null {
    const reading = this.parser.parse(chunk);
    if (!reading) return null;

    this.currentReading = reading;

    // Check stability
    if (reading.isStable && reading.weightKg > 0) {
      if (this.lastStableWeight === reading.weightKg) {
        this.consecutiveCount++;
        if (this.consecutiveCount >= 2) {
          this.notifyStable(reading.weightKg);
        }
      } else {
        this.lastStableWeight = reading.weightKg;
        this.consecutiveCount = 1;
      }
    } else {
      this.consecutiveCount = 0;
    }

    this.notifyUpdate(reading);
    return reading;
  }

  /**
   * Manual weight injection (for Kiryana/small shops entering weight on screen or virtual test)
   */
  public injectWeight(weightKg: number): ScaleReading {
    const reading: ScaleReading = {
      weightKg: Math.max(0, Math.round(weightKg * 1000) / 1000),
      isStable: true,
      unit: 'KG',
      raw: `${weightKg.toFixed(3)} kg`
    };
    this.currentReading = reading;
    this.notifyUpdate(reading);
    if (reading.weightKg > 0) {
      this.notifyStable(reading.weightKg);
    }
    return reading;
  }

  public getCurrentReading(): ScaleReading {
    return this.currentReading;
  }

  public onWeightUpdate(cb: (reading: ScaleReading) => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== cb);
    };
  }

  public onStableWeight(cb: (weightKg: number) => void): () => void {
    this.stableListeners.push(cb);
    return () => {
      this.stableListeners = this.stableListeners.filter((l) => l !== cb);
    };
  }

  private notifyUpdate(reading: ScaleReading): void {
    for (const cb of this.listeners) {
      try {
        cb(reading);
      } catch {}
    }
  }

  private notifyStable(weightKg: number): void {
    for (const cb of this.stableListeners) {
      try {
        cb(weightKg);
      } catch {}
    }
  }
}

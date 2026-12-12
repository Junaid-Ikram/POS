import { ScaleProtocol, type IScaleParser, type ScaleReading } from '../scale-interface.ts';

export class ToledoScaleParser implements IScaleParser {
  public getProtocol(): ScaleProtocol {
    return ScaleProtocol.TOLEDO_8217;
  }

  /**
   * Mettler Toledo 8217 Continuous Format:
   * Format: <STX><StatusA><StatusB><StatusC><Weight 6 chars><Tare 6 chars><CR><Checksum>
   * Or simple ASCII format: "S   1.250 kg\r\n" ('S' = Stable, 'D' = Dynamic/Moving)
   */
  public parse(rawChunk: string): ScaleReading | null {
    const trimmed = rawChunk.trim();
    if (!trimmed) return null;

    let isStable = true;
    if (trimmed.startsWith('D') || trimmed.includes('MOT') || trimmed.includes('MOVING')) {
      isStable = false;
    }

    const match = trimmed.match(/([-+]?\d+\.?\d*)/);
    if (match) {
      const weightKg = parseFloat(match[1]);
      if (!isNaN(weightKg)) {
        return {
          weightKg: Math.round(weightKg * 1000) / 1000,
          isStable,
          unit: 'KG',
          raw: trimmed
        };
      }
    }

    return null;
  }
}

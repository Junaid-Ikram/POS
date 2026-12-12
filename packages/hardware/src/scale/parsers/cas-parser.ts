import { ScaleProtocol, type IScaleParser, type ScaleReading } from '../scale-interface.ts';

export class CasScaleParser implements IScaleParser {
  public getProtocol(): ScaleProtocol {
    return ScaleProtocol.CAS;
  }

  /**
   * CAS Standard Protocol:
   * Header 1: 'ST' (Stable) or 'US' (Unstable) or 'OL' (Overload)
   * Header 2: 'GS' (Gross) or 'NT' (Net)
   * Data: e.g. "ST,GS,  1.345 kg\r\n"
   */
  public parse(rawChunk: string): ScaleReading | null {
    const trimmed = rawChunk.trim();
    if (!trimmed) return null;

    const parts = trimmed.split(',');
    if (parts.length >= 3) {
      const statusHeader = parts[0].trim().toUpperCase();
      const isStable = statusHeader === 'ST';

      const weightPart = parts[parts.length - 1].trim();
      const match = weightPart.match(/([-+]?\d+\.?\d*)\s*(kg|g|lb)?/i);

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
    }

    // Fallback regex match
    const match = trimmed.match(/([-+]?\d+\.?\d*)/);
    if (match) {
      const weightKg = parseFloat(match[1]);
      if (!isNaN(weightKg)) {
        return {
          weightKg: Math.round(weightKg * 1000) / 1000,
          isStable: !trimmed.toUpperCase().includes('US'),
          unit: 'KG',
          raw: trimmed
        };
      }
    }

    return null;
  }
}

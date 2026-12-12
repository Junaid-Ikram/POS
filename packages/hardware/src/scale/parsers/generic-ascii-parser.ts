import { ScaleProtocol, type IScaleParser, type ScaleReading } from '../scale-interface.ts';

export class GenericAsciiScaleParser implements IScaleParser {
  public getProtocol(): ScaleProtocol {
    return ScaleProtocol.GENERIC_ASCII;
  }

  public parse(rawChunk: string): ScaleReading | null {
    const trimmed = rawChunk.trim();
    if (!trimmed) return null;

    // Matches numbers with optional +/- and optional "kg" / "g" / "lb"
    // e.g. "1.250kg", "ST,+01.250kg", "0.750 KG", "2.500"
    const isStable = trimmed.startsWith('ST') || !trimmed.startsWith('US');
    const match = trimmed.match(/([-+]?\d+\.?\d*)\s*(kg|g|lb)?/i);

    if (!match) return null;

    const num = parseFloat(match[1]);
    if (isNaN(num)) return null;

    const unitStr = (match[2] || 'KG').toUpperCase();
    let weightKg = num;

    if (unitStr === 'G' || unitStr === 'GRAM') {
      weightKg = num / 1000;
    } else if (unitStr === 'LB') {
      weightKg = num * 0.45359237;
    }

    return {
      weightKg: Math.round(weightKg * 1000) / 1000,
      isStable,
      unit: 'KG',
      raw: trimmed
    };
  }
}

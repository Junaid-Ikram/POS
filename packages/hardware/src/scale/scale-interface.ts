export const ScaleProtocol = {
  GENERIC_ASCII: 'GENERIC_ASCII',
  CAS: 'CAS',
  TOLEDO_8217: 'TOLEDO_8217',
  AVERY_BERKEL: 'AVERY_BERKEL'
} as const;

export type ScaleProtocol = (typeof ScaleProtocol)[keyof typeof ScaleProtocol];

export interface ScaleReading {
  weightKg: number;
  isStable: boolean;
  unit: 'KG' | 'GRAM' | 'LB';
  raw: string;
}

export interface IScaleParser {
  parse(rawChunk: string): ScaleReading | null;
  getProtocol(): ScaleProtocol;
}

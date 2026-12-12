/**
 * Pure-TypeScript ISO/IEC 18004 QR Code Matrix & SVG Renderer (Byte Mode, ECC Level L, Versions 1..15).
 * Zero external runtime dependencies — renders smartphone-scannable SVG QR codes 100% offline.
 */

interface VersionSpec {
  version: number;
  totalDataCodewords: number;
  eccCodewordsPerBlock: number;
  group1Blocks: number;
  group1DataCw: number;
  group2Blocks: number;
  group2DataCw: number;
  alignmentCenters: number[];
}

const VERSION_SPECS_L: VersionSpec[] = [
  { version: 1, totalDataCodewords: 19, eccCodewordsPerBlock: 7, group1Blocks: 1, group1DataCw: 19, group2Blocks: 0, group2DataCw: 0, alignmentCenters: [] },
  { version: 2, totalDataCodewords: 34, eccCodewordsPerBlock: 10, group1Blocks: 1, group1DataCw: 34, group2Blocks: 0, group2DataCw: 0, alignmentCenters: [6, 18] },
  { version: 3, totalDataCodewords: 55, eccCodewordsPerBlock: 15, group1Blocks: 1, group1DataCw: 55, group2Blocks: 0, group2DataCw: 0, alignmentCenters: [6, 22] },
  { version: 4, totalDataCodewords: 80, eccCodewordsPerBlock: 20, group1Blocks: 1, group1DataCw: 80, group2Blocks: 0, group2DataCw: 0, alignmentCenters: [6, 26] },
  { version: 5, totalDataCodewords: 108, eccCodewordsPerBlock: 26, group1Blocks: 1, group1DataCw: 108, group2Blocks: 0, group2DataCw: 0, alignmentCenters: [6, 30] },
  { version: 6, totalDataCodewords: 136, eccCodewordsPerBlock: 18, group1Blocks: 2, group1DataCw: 68, group2Blocks: 0, group2DataCw: 0, alignmentCenters: [6, 34] },
  { version: 7, totalDataCodewords: 156, eccCodewordsPerBlock: 20, group1Blocks: 2, group1DataCw: 78, group2Blocks: 0, group2DataCw: 0, alignmentCenters: [6, 22, 38] },
  { version: 8, totalDataCodewords: 194, eccCodewordsPerBlock: 24, group1Blocks: 2, group1DataCw: 97, group2Blocks: 0, group2DataCw: 0, alignmentCenters: [6, 24, 42] },
  { version: 9, totalDataCodewords: 232, eccCodewordsPerBlock: 30, group1Blocks: 2, group1DataCw: 116, group2Blocks: 0, group2DataCw: 0, alignmentCenters: [6, 26, 46] },
  { version: 10, totalDataCodewords: 274, eccCodewordsPerBlock: 18, group1Blocks: 2, group1DataCw: 68, group2Blocks: 2, group2DataCw: 69, alignmentCenters: [6, 28, 50] },
  { version: 11, totalDataCodewords: 324, eccCodewordsPerBlock: 20, group1Blocks: 4, group1DataCw: 81, group2Blocks: 0, group2DataCw: 0, alignmentCenters: [6, 30, 54] },
  { version: 12, totalDataCodewords: 370, eccCodewordsPerBlock: 24, group1Blocks: 2, group1DataCw: 92, group2Blocks: 2, group2DataCw: 93, alignmentCenters: [6, 32, 58] },
  { version: 13, totalDataCodewords: 428, eccCodewordsPerBlock: 26, group1Blocks: 4, group1DataCw: 107, group2Blocks: 0, group2DataCw: 0, alignmentCenters: [6, 34, 62] },
  { version: 14, totalDataCodewords: 461, eccCodewordsPerBlock: 30, group1Blocks: 3, group1DataCw: 115, group2Blocks: 1, group2DataCw: 116, alignmentCenters: [6, 26, 46, 66] },
  { version: 15, totalDataCodewords: 523, eccCodewordsPerBlock: 22, group1Blocks: 5, group1DataCw: 87, group2Blocks: 1, group2DataCw: 88, alignmentCenters: [6, 26, 48, 70] }
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data: Uint8Array, degree: number): Uint8Array {
  const gen = rsGeneratorPoly(degree);
  const rem = new Uint8Array(degree);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[degree - 1] = 0;
    for (let j = 0; j < degree; j++) {
      rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

function selectVersion(byteLen: number): VersionSpec {
  for (const spec of VERSION_SPECS_L) {
    const lenBits = spec.version <= 9 ? 8 : 16;
    const neededBits = 4 + lenBits + byteLen * 8;
    if (neededBits <= spec.totalDataCodewords * 8) {
      return spec;
    }
  }
  throw new Error(`QR payload length (${byteLen} bytes) exceeds supported offline QR capacity (520 bytes).`);
}

function encodeDataCodewords(utf8Bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, count: number) => {
    for (let i = count - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator (0100)
  pushBits(0b0100, 4);
  pushBits(utf8Bytes.length, spec.version <= 9 ? 8 : 16);
  for (let i = 0; i < utf8Bytes.length; i++) {
    pushBits(utf8Bytes[i], 8);
  }

  const maxBits = spec.totalDataCodewords * 8;
  const terminator = Math.min(4, maxBits - bits.length);
  pushBits(0, terminator);

  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(spec.totalDataCodewords);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) {
      b = (b << 1) | bits[i + j];
    }
    codewords[byteIdx++] = b;
  }

  const padBytes = [0xec, 0x11];
  let padToggle = 0;
  while (byteIdx < spec.totalDataCodewords) {
    codewords[byteIdx++] = padBytes[padToggle & 1];
    padToggle++;
  }

  return codewords;
}

function interleaveBlocks(dataCodewords: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.group1Blocks; i++) {
    const blk = dataCodewords.subarray(offset, offset + spec.group1DataCw);
    offset += spec.group1DataCw;
    dataBlocks.push(blk);
    eccBlocks.push(rsComputeRemainder(blk, spec.eccCodewordsPerBlock));
  }
  for (let i = 0; i < spec.group2Blocks; i++) {
    const blk = dataCodewords.subarray(offset, offset + spec.group2DataCw);
    offset += spec.group2DataCw;
    dataBlocks.push(blk);
    eccBlocks.push(rsComputeRemainder(blk, spec.eccCodewordsPerBlock));
  }

  const totalBlocks = dataBlocks.length;
  const maxDataLen = Math.max(spec.group1DataCw, spec.group2DataCw);
  const out: number[] = [];

  for (let col = 0; col < maxDataLen; col++) {
    for (let b = 0; b < totalBlocks; b++) {
      if (col < dataBlocks[b].length) {
        out.push(dataBlocks[b][col]);
      }
    }
  }
  for (let col = 0; col < spec.eccCodewordsPerBlock; col++) {
    for (let b = 0; b < totalBlocks; b++) {
      out.push(eccBlocks[b][col]);
    }
  }

  return new Uint8Array(out);
}

function applyMaskBit(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return false;
  }
}

function computeFormatBitsEccL(mask: number): number {
  // ECC Level L = 01
  const data = (0b01 << 3) | (mask & 0b111);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) {
      rem ^= 0x1f25 << (i - 12);
    }
  }
  return (version << 12) | rem;
}

function scorePenalty(modules: boolean[][], size: number): number {
  let penalty = 0;

  // Rule 1: runs of 5+ same color in row/col
  for (let r = 0; r < size; r++) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  return penalty;
}

/**
 * Encodes a UTF-8 text string into a boolean 2D QR matrix (`true` = dark module, `false` = light module).
 */
export function encodeQrMatrix(text: string): { size: number; version: number; modules: boolean[][] } {
  const utf8Bytes = Buffer.from(text, 'utf-8');
  const spec = selectVersion(utf8Bytes.length);
  const size = spec.version * 4 + 17;

  const baseModules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      baseModules[r][c] = dark;
      isFunction[r][c] = true;
    }
  };

  // Finder patterns + 1-module white separator
  const drawFinder = (topR: number, leftC: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = topR + dr;
        const c = leftC + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, inOuter && (onBorder || inCore));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const centers = spec.alignmentCenters;
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === centers.length - 1) || (i === centers.length - 1 && j === 0)) {
        continue;
      }
      const cr = centers[i];
      const cc = centers[j];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(cr + dr, cc + dc, dist !== 1);
        }
      }
    }
  }

  // Dark module
  setFunc(size - 8, 8, true);

  // Reserve format info regions
  for (let i = 0; i <= 8; i++) {
    if (!isFunction[8][i]) setFunc(8, i, false);
    if (!isFunction[i][8]) setFunc(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    if (!isFunction[8][size - 1 - i]) setFunc(8, size - 1 - i, false);
    if (!isFunction[size - 1 - i][8]) setFunc(size - 1 - i, 8, false);
  }

  // Version info (Versions >= 7)
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(b, a, bit);
      setFunc(a, b, bit);
    }
  }

  // Interleave data + RS ECC codewords
  const dataCw = encodeDataCodewords(utf8Bytes, spec);
  const fullCw = interleaveBlocks(dataCw, spec);

  // Zigzag placement
  let bitIndex = 0;
  const totalBits = fullCw.length * 8;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = rightCol - dc;
        if (!isFunction[r][c]) {
          let dark = false;
          if (bitIndex < totalBits) {
            dark = ((fullCw[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) === 1;
            bitIndex++;
          }
          baseModules[r][c] = dark;
        }
      }
    }
    upward = !upward;
  }

  const writeFormatInfo = (grid: boolean[][], mask: number) => {
    const fBits = computeFormatBitsEccL(mask);
    for (let i = 0; i <= 5; i++) grid[8][i] = ((fBits >>> (14 - i)) & 1) === 1;
    grid[8][7] = ((fBits >>> 8) & 1) === 1;
    grid[8][8] = ((fBits >>> 7) & 1) === 1;
    grid[7][8] = ((fBits >>> 6) & 1) === 1;
    for (let i = 9; i < 15; i++) grid[14 - i][8] = ((fBits >>> (14 - i)) & 1) === 1;

    for (let i = 0; i < 8; i++) grid[8][size - 1 - i] = ((fBits >>> i) & 1) === 1;
    for (let i = 8; i < 15; i++) grid[size - 15 + i][8] = ((fBits >>> i) & 1) === 1;
    grid[size - 8][8] = true;
  };

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestGrid: boolean[][] = baseModules;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row, r) =>
      row.map((val, c) => (!isFunction[r][c] && applyMaskBit(mask, r, c) ? !val : val))
    );
    writeFormatInfo(candidate, mask);
    const sc = scorePenalty(candidate, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = mask;
      bestGrid = candidate;
    }
  }
  void bestMask;

  return { size, version: spec.version, modules: bestGrid };
}

/**
 * Generates a crisp, self-contained SVG string for a QR code with a 4-module quiet zone.
 */
export function renderQrCodeSvg(
  text: string,
  options?: { pixelSize?: number; darkColor?: string; lightColor?: string; marginModules?: number }
): string {
  const { size, modules } = encodeQrMatrix(text);
  const margin = options?.marginModules ?? 4;
  const total = size + margin * 2;
  const px = options?.pixelSize ?? 240;
  const dark = options?.darkColor || '#0f172a';
  const light = options?.lightColor || '#ffffff';

  const pathParts: string[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) {
        pathParts.push(`M${c + margin},${r + margin}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${total}" height="${total}" fill="${light}"/><path d="${pathParts.join('')}" fill="${dark}"/></svg>`;
}

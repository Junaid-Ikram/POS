/**
 * Pure TypeScript 1D Barcode Generator & Vector SVG Renderer (Zero External Dependencies)
 * Supports:
 * 1. Checksum-valid 13-digit EAN-13 generation & L/G/R bar pattern encoding
 * 2. Full ASCII Code-128 Subset B (printable ASCII 32..126) bar pattern encoding
 * 3. Crisp vector SVG generation suitable for thermal label printers (203 / 300 DPI)
 */

const EAN13_L_CODES = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011'
];

const EAN13_G_CODES = [
  '0100111',
  '0110011',
  '0011011',
  '0100001',
  '0011101',
  '0111001',
  '0000101',
  '0010001',
  '0001001',
  '0010111'
];

const EAN13_R_CODES = [
  '1110010',
  '1100110',
  '1101100',
  '1000010',
  '1011100',
  '1001110',
  '1010000',
  '1000100',
  '1001000',
  '1110100'
];

const EAN13_PARITY_PATTERNS = [
  'LLLLLL', // 0
  'LLGLGG', // 1
  'LLGGLG', // 2
  'LLGGGL', // 3
  'LGLLGG', // 4
  'LGGLLG', // 5
  'LGGGLL', // 6
  'LGLGLG', // 7
  'LGLGGL', // 8
  'LGGLGL'  // 9
];

/**
 * ISO/IEC 15417 Code-128 bar-space width patterns for values 0..106.
 * Values 0..94 map directly to ASCII 32..126 in Subset B.
 * Value 104 = Start Code B; Value 106 = Stop Pattern (13 modules).
 */
const CODE128_PATTERNS: string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112'
];

export function computeEan13CheckDigit(twelveDigits: string): string {
  if (!/^\d{12}$/.test(twelveDigits)) {
    throw new Error(`Expected exactly 12 numeric digits for EAN-13 check digit, received "${twelveDigits}".`);
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = parseInt(twelveDigits[i], 10);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return String(check);
}

export function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  return computeEan13CheckDigit(code.slice(0, 12)) === code[12];
}

/**
 * Generates a checksum-valid 13-digit EAN-13 barcode.
 * Uses prefix '8964' (GS1 Pakistan / commercial internal standard) by default,
 * avoiding '20'/'21' scale-embedded prefixes so POS treats it as a standard product barcode.
 */
export function generateValidEan13Barcode(prefix: string = '8964', randomPayload?: string): string {
  const cleanPrefix = (prefix || '8964').replace(/\D/g, '').slice(0, 8) || '8964';
  const safePrefix = cleanPrefix.startsWith('20') || cleanPrefix.startsWith('21') ? '8964' : cleanPrefix;
  const needed = 12 - safePrefix.length;

  let body = (randomPayload || '').replace(/\D/g, '');
  while (body.length < needed) {
    body += String(Math.floor(10000000 + Math.random() * 90000000));
  }
  const twelve = `${safePrefix}${body.slice(0, needed)}`;
  return `${twelve}${computeEan13CheckDigit(twelve)}`;
}

function expandWidthsToBits(widths: string): string {
  let bits = '';
  for (let i = 0; i < widths.length; i++) {
    const w = parseInt(widths[i], 10);
    const bit = i % 2 === 0 ? '1' : '0';
    bits += bit.repeat(w);
  }
  return bits;
}

export interface EncodedBarcodeBars {
  format: 'EAN13' | 'CODE128B';
  modules: string;
  guardMask?: string;
  displayValue: string;
}

export function encodeBarcodeBars(rawCode: string): EncodedBarcodeBars {
  const cleaned = String(rawCode || '').trim();
  if (!cleaned) {
    throw new Error('Cannot encode an empty barcode value.');
  }

  if (isValidEan13(cleaned)) {
    const firstDigit = parseInt(cleaned[0], 10);
    const parity = EAN13_PARITY_PATTERNS[firstDigit];
    let modules = '101';
    let guardMask = '111';

    for (let i = 0; i < 6; i++) {
      const d = parseInt(cleaned[i + 1], 10);
      modules += parity[i] === 'L' ? EAN13_L_CODES[d] : EAN13_G_CODES[d];
      guardMask += '0000000';
    }

    modules += '01010';
    guardMask += '11111';

    for (let i = 0; i < 6; i++) {
      const d = parseInt(cleaned[i + 7], 10);
      modules += EAN13_R_CODES[d];
      guardMask += '0000000';
    }

    modules += '101';
    guardMask += '111';

    return {
      format: 'EAN13',
      modules,
      guardMask,
      displayValue: cleaned
    };
  }

  // Fallback to Code-128 Subset B for SKUs, 12-digit legacy codes, or alphanumeric barcodes
  const sanitized = Array.from(cleaned)
    .map((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code <= 126 ? ch : '-';
    })
    .join('');

  const startCodeB = 104;
  const symbolValues: number[] = [startCodeB];
  let weightedSum = startCodeB;

  for (let i = 0; i < sanitized.length; i++) {
    const val = sanitized.charCodeAt(i) - 32;
    symbolValues.push(val);
    weightedSum += val * (i + 1);
  }

  const checkSymbol = weightedSum % 103;
  symbolValues.push(checkSymbol);
  symbolValues.push(106); // Stop symbol

  let modules = '';
  for (const sym of symbolValues) {
    modules += expandWidthsToBits(CODE128_PATTERNS[sym]);
  }

  return {
    format: 'CODE128B',
    modules,
    displayValue: sanitized
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface BarcodeSvgOptions {
  height?: number;
  moduleWidth?: number;
  quietZoneModules?: number;
  showText?: boolean;
  fontSize?: number;
  background?: string;
  barColor?: string;
}

/**
 * Renders a crisp, print-accurate vector `<svg>` string for thermal label printers & UI previews.
 */
export function renderBarcodeSvgMarkup(rawCode: string, opts: BarcodeSvgOptions = {}): string {
  const encoded = encodeBarcodeBars(rawCode);
  const barHeight = Math.max(20, opts.height ?? 44);
  const moduleWidth = Math.max(1, opts.moduleWidth ?? 1.6);
  const quietModules = Math.max(6, opts.quietZoneModules ?? 9);
  const showText = opts.showText !== false;
  const fontSize = opts.fontSize ?? 11;
  const bg = opts.background ?? '#ffffff';
  const fg = opts.barColor ?? '#000000';

  const totalModules = encoded.modules.length + quietModules * 2;
  const width = Number((totalModules * moduleWidth).toFixed(2));
  const guardExtra = encoded.format === 'EAN13' && showText ? 5 : 0;
  const textAreaHeight = showText ? fontSize + 5 : 0;
  const totalHeight = barHeight + textAreaHeight + 4;

  const rects: string[] = [];
  let i = 0;
  while (i < encoded.modules.length) {
    if (encoded.modules[i] === '1') {
      const isGuard = encoded.guardMask ? encoded.guardMask[i] === '1' : false;
      let runLen = 1;
      while (
        i + runLen < encoded.modules.length &&
        encoded.modules[i + runLen] === '1' &&
        (encoded.guardMask ? (encoded.guardMask[i + runLen] === '1') === isGuard : true)
      ) {
        runLen++;
      }
      const x = Number(((quietModules + i) * moduleWidth).toFixed(3));
      const w = Number((runLen * moduleWidth).toFixed(3));
      const h = isGuard ? barHeight + guardExtra : barHeight;
      rects.push(`<rect x="${x}" y="2" width="${w}" height="${h}" fill="${fg}" />`);
      i += runLen;
    } else {
      i++;
    }
  }

  let textMarkup = '';
  if (showText) {
    const textY = barHeight + fontSize + 2;
    const formattedText =
      encoded.format === 'EAN13'
        ? `${encoded.displayValue[0]}  ${encoded.displayValue.slice(1, 7)}  ${encoded.displayValue.slice(7)}`
        : encoded.displayValue;
    textMarkup = `<text x="${(width / 2).toFixed(2)}" y="${textY}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="${fontSize}" font-weight="700" fill="${fg}" letter-spacing="0.6">${escapeXml(
      formattedText
    )}</text>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${totalHeight}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges"><rect x="0" y="0" width="${width}" height="${totalHeight}" fill="${bg}" />${rects.join(
    ''
  )}${textMarkup}</svg>`;
}

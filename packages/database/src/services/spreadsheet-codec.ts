import * as zlib from 'node:zlib';

export interface ParsedSpreadsheet {
  format: 'XLSX' | 'XLS_BIFF8' | 'XLS_XML' | 'CSV';
  sheetName: string;
  headers: string[];
  rows: Array<{
    sourceRowNumber: number;
    values: Record<string, string>;
  }>;
}

export interface SampleTemplateColumn {
  header: string;
  width: number;
  isText?: boolean;
}

export const PRODUCT_IMPORT_TEMPLATE_COLUMNS: SampleTemplateColumn[] = [
  { header: 'Barcode', width: 20, isText: true },
  { header: 'SKU', width: 16, isText: true },
  { header: 'Product Name', width: 30 },
  { header: 'Urdu Name', width: 22 },
  { header: 'Category', width: 18 },
  { header: 'Brand', width: 18 },
  { header: 'Unit', width: 10 },
  { header: 'Purchase Price', width: 15 },
  { header: 'Selling Price', width: 15 },
  { header: 'Wholesale Price', width: 15 },
  { header: 'Stock Quantity', width: 15 },
  { header: 'Low Stock Alert', width: 15 },
  { header: 'Rack Location', width: 14 },
  { header: 'Description', width: 28 }
];

function getSampleRowsForVertical(vertical?: string): string[][] {
  const v = (vertical || '').toUpperCase();
  if (v.includes('PHARMACY')) {
    return [
      ['8964001100101', 'MED-1001', 'Panadol Extra 500mg Strip', '', 'Analgesics', 'GSK', 'PACK', '42', '55', '48', '120', '25', 'RACK-A1', 'Paracetamol + Caffeine tablets'],
      ['8964001100102', 'MED-1002', 'Brufen Syrup 120ml', '', 'Syrups & Suspensions', 'Abbott', 'BOTTLE', '95', '130', '115', '60', '15', 'RACK-B2', 'Ibuprofen oral suspension'],
      ['8964001100103', 'MED-1003', 'Surgical Face Mask 50s Box', '', 'OTC & Disposables', 'MedCare', 'BOX', '280', '420', '350', '45', '10', 'RACK-C1', '3-ply disposable surgical masks']
    ];
  }
  if (v.includes('BOUTIQUE')) {
    return [
      ['8964002200101', 'BTQ-2001', 'Mens Egyptian Cotton Kurta', '', 'Mens Kurtas', 'Heritage', 'PIECE', '1850', '3200', '2650', '25', '5', 'RAIL-A1', '100% Egyptian Cotton stitched kurta'],
      ['8964002200102', 'BTQ-2002', 'Embroidered Pashmina Shawl', '', 'Shawls & Dupattas', 'Artisan Loom', 'PIECE', '2400', '4500', '3800', '15', '4', 'SHELF-B3', 'Handloom winter shawl'],
      ['8964002200103', 'BTQ-2003', 'Classic Silk Waistcoat', '', 'Waistcoats & Sherwanis', 'Heritage', 'PIECE', '2900', '4950', '4100', '18', '4', 'RAIL-C2', 'Formal tailored waistcoat']
    ];
  }
  if (v.includes('RESTAURANT')) {
    return [
      ['8964003300101', 'RST-3001', 'Mineral Water 1.5L', '', 'Beverages', 'Nestle', 'BOTTLE', '68', '110', '95', '150', '30', 'FRIDGE-1', 'Chilled bottled drinking water'],
      ['8964003300102', 'RST-3002', 'Fresh Mint Margarita 350ml', '', 'Beverages', 'House Kitchen', 'PIECE', '85', '280', '0', '80', '15', 'BAR-01', 'Freshly blended mint lime cooler'],
      ['8964003300103', 'RST-3003', 'Takeaway Family BBQ Box', '', 'BBQ & Karahi', 'House Kitchen', 'PACK', '1150', '2450', '0', '40', '10', 'KITCHEN', 'Assorted charcoal grill platter']
    ];
  }
  // Grocery & General Retail default
  return [
    ['8964000100101', 'GRC-1001', 'Super Kernel Basmati Rice 5kg', '', 'Staples & Grains', 'Guard', 'PACK', '1420', '1750', '1640', '45', '10', 'AISLE-1', 'Aged aromatic long-grain basmati rice'],
    ['8964000100102', 'GRC-1002', 'Full Cream UHT Milk 1L', '', 'Dairy & Milk', 'Olpers', 'PACK', '245', '290', '275', '120', '24', 'AISLE-2', '1 Liter UHT full cream milk carton'],
    ['8964000100103', 'GRC-1003', 'Tapal Danedar Black Tea 430g', '', 'Tea & Beverages', 'Tapal', 'PACK', '640', '780', '735', '60', '12', 'AISLE-3', 'Rich blend black tea pouch']
  ];
}

// ============================================================================
// CRC-32 & Minimal Standards-Compliant ZIP Reader / Writer (Node built-in zlib)
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readZipEntries(zipBytes: Uint8Array): Map<string, Buffer> {
  const buf = Buffer.from(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const entries = new Map<string, Buffer>();

  // Locate End of Central Directory (0x06054b50) searching backwards up to 65KB
  let eocdOffset = -1;
  const minSearch = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= minSearch; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const totalEntries = buf.readUInt16LE(eocdOffset + 10);
    const cdOffset = buf.readUInt32LE(eocdOffset + 16);
    let ptr = cdOffset;
    for (let idx = 0; idx < totalEntries && ptr + 46 <= buf.length; idx++) {
      if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
      const method = buf.readUInt16LE(ptr + 10);
      const compSize = buf.readUInt32LE(ptr + 20);
      const nameLen = buf.readUInt16LE(ptr + 28);
      const extraLen = buf.readUInt16LE(ptr + 30);
      const commentLen = buf.readUInt16LE(ptr + 32);
      const localHeaderOffset = buf.readUInt32LE(ptr + 42);
      const rawName = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8').replace(/\\/g, '/');
      ptr += 46 + nameLen + extraLen + commentLen;

      if (localHeaderOffset + 30 > buf.length) continue;
      if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
      const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const dataEnd = dataStart + compSize;
      if (dataEnd > buf.length) continue;

      const compSlice = buf.subarray(dataStart, dataEnd);
      if (method === 0) {
        entries.set(rawName, Buffer.from(compSlice));
      } else if (method === 8) {
        entries.set(rawName, zlib.inflateRawSync(compSlice));
      }
    }
    return entries;
  }

  // Fallback sequential Local File Header walk if EOCD was truncated
  let pos = 0;
  while (pos + 30 <= buf.length && buf.readUInt32LE(pos) === 0x04034b50) {
    const flags = buf.readUInt16LE(pos + 6);
    const method = buf.readUInt16LE(pos + 8);
    const compSize = buf.readUInt32LE(pos + 18);
    const nameLen = buf.readUInt16LE(pos + 26);
    const extraLen = buf.readUInt16LE(pos + 28);
    const name = buf.subarray(pos + 30, pos + 30 + nameLen).toString('utf8').replace(/\\/g, '/');
    const dataStart = pos + 30 + nameLen + extraLen;
    if ((flags & 0x08) !== 0 && compSize === 0) break;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) break;
    const slice = buf.subarray(dataStart, dataEnd);
    if (method === 0) entries.set(name, Buffer.from(slice));
    else if (method === 8) entries.set(name, zlib.inflateRawSync(slice));
    pos = dataEnd;
  }
  return entries;
}

function buildZipArchive(files: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const uncompressed = file.data;
    const compressed = zlib.deflateRawSync(uncompressed);
    const crc = crc32Bytes(uncompressed);

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // Compression method: DEFLATE
    localHeader.writeUInt16LE(0, 10); // Mod time
    localHeader.writeUInt16LE(0x5821, 12); // Mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory signature
    centralHeader.writeUInt16LE(20, 4); // Version made by
    centralHeader.writeUInt16LE(20, 6); // Version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // DEFLATE
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5821, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    localParts.push(localHeader, compressed);
    centralParts.push(centralHeader);
    offset += localHeader.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

// ============================================================================
// XML Helpers & Excel Column Coordinate Utilities
// ============================================================================

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return code === 0x000d ? '' : String.fromCharCode(code);
    })
    .replace(/&#x([0-9A-Fa-f]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function excelColLettersToIndex(colLetters: string): number {
  let idx = 0;
  const upper = colLetters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    const code = upper.charCodeAt(i);
    if (code < 65 || code > 90) break;
    idx = idx * 26 + (code - 64);
  }
  return idx - 1;
}

function excelIndexToColLetters(colIndex: number): string {
  let n = colIndex + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function formatNumericCellCleanly(val: number): string {
  if (!Number.isFinite(val)) return '';
  if (Number.isInteger(val)) return val.toString();
  // Round floating point noise like 149.99999999999997 -> 150 or 12.5000000001 -> 12.5
  const fixed = Number(val.toPrecision(15));
  return fixed.toString();
}

function cleanCellString(raw: string): string {
  let s = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  // Clean Excel CSV text-forcing wrapper: ="8964000123456" -> 8964000123456
  const eqMatch = /^="([^"]*)"$/.exec(s);
  if (eqMatch) {
    s = eqMatch[1].trim();
  }
  return s;
}

function matrixToParsedSpreadsheet(
  matrix: Array<{ rowNumber: number; cells: string[] }>,
  format: ParsedSpreadsheet['format'],
  sheetName: string
): ParsedSpreadsheet {
  // Find first non-empty row as header row
  let headerRowIdx = -1;
  for (let i = 0; i < matrix.length; i++) {
    if (matrix[i].cells.some((c) => cleanCellString(c) !== '')) {
      headerRowIdx = i;
      break;
    }
  }

  if (headerRowIdx < 0) {
    return { format, sheetName, headers: [], rows: [] };
  }

  const rawHeaders = matrix[headerRowIdx].cells.map((h) => cleanCellString(h));
  let maxCols = rawHeaders.length;
  for (let i = headerRowIdx + 1; i < matrix.length; i++) {
    if (matrix[i].cells.length > maxCols) maxCols = matrix[i].cells.length;
  }

  // Deduplicate / fill blank column headers cleanly
  const seenHeaders = new Map<string, number>();
  const headers: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    const base = rawHeaders[c] || `Column_${c + 1}`;
    const count = seenHeaders.get(base.toLowerCase()) || 0;
    seenHeaders.set(base.toLowerCase(), count + 1);
    headers.push(count === 0 ? base : `${base} (${count + 1})`);
  }

  // Trim trailing completely unreferenced synthetic Column_N headers if no row has data there
  while (headers.length > 0 && /^Column_\d+$/.test(headers[headers.length - 1])) {
    const lastIdx = headers.length - 1;
    const anyValue = matrix.slice(headerRowIdx + 1).some((r) => cleanCellString(r.cells[lastIdx] || '') !== '');
    if (!anyValue) {
      headers.pop();
    } else {
      break;
    }
  }

  const rows: ParsedSpreadsheet['rows'] = [];
  for (let i = headerRowIdx + 1; i < matrix.length; i++) {
    const rowCells = matrix[i].cells;
    let hasNonEmpty = false;
    const values: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const val = cleanCellString(rowCells[c] || '');
      if (val !== '') hasNonEmpty = true;
      values[headers[c]] = val;
    }
    if (hasNonEmpty) {
      rows.push({
        sourceRowNumber: matrix[i].rowNumber,
        values
      });
    }
  }

  return { format, sheetName, headers, rows };
}

// ============================================================================
// 1. OpenXML (.xlsx) Parser
// ============================================================================

function extractXmlTextFromSiOrIs(xmlFragment: string): string {
  const parts: string[] = [];
  const tRegex = /<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g;
  let m: RegExpExecArray | null;
  while ((m = tRegex.exec(xmlFragment)) !== null) {
    parts.push(decodeXmlEntities(m[1]));
  }
  return parts.join('');
}

function parseXlsxBuffer(fileBytes: Uint8Array): ParsedSpreadsheet {
  const entries = readZipEntries(fileBytes);
  if (entries.size === 0) {
    throw new Error('Invalid .xlsx workbook: archive contains no readable OpenXML entries.');
  }

  // 1. Shared Strings Table
  const sharedStrings: string[] = [];
  const sstEntry = entries.get('xl/sharedStrings.xml') || entries.get('xl/SharedStrings.xml');
  if (sstEntry) {
    const sstXml = sstEntry.toString('utf8');
    const siRegex = /<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g;
    let m: RegExpExecArray | null;
    while ((m = siRegex.exec(sstXml)) !== null) {
      sharedStrings.push(extractXmlTextFromSiOrIs(m[1]));
    }
  }

  // 2. Resolve First Worksheet Name & Path
  let sheetName = 'Sheet1';
  let sheetPath = 'xl/worksheets/sheet1.xml';

  const wbBuf = entries.get('xl/workbook.xml');
  if (wbBuf) {
    const wbXml = wbBuf.toString('utf8');
    const sheetTagMatch = /<(?:\w+:)?sheet\b([^>]*)\/?>/i.exec(wbXml);
    if (sheetTagMatch) {
      const attrs = sheetTagMatch[1];
      const nameAttr = /\bname="([^"]*)"/i.exec(attrs);
      if (nameAttr) sheetName = decodeXmlEntities(nameAttr[1]);
      const rIdAttr = /\br:id="([^"]*)"/i.exec(attrs);
      const relsBuf = entries.get('xl/_rels/workbook.xml.rels');
      if (rIdAttr && relsBuf) {
        const relsXml = relsBuf.toString('utf8');
        const relRegex = /<Relationship\b([^>]*)\/?>/gi;
        let rm: RegExpExecArray | null;
        while ((rm = relRegex.exec(relsXml)) !== null) {
          const rAttrs = rm[1];
          const idMatch = /\bId="([^"]*)"/i.exec(rAttrs);
          const targetMatch = /\bTarget="([^"]*)"/i.exec(rAttrs);
          if (idMatch && targetMatch && idMatch[1] === rIdAttr[1]) {
            const rawTarget = targetMatch[1].replace(/^\/+/, '');
            sheetPath = rawTarget.startsWith('xl/') ? rawTarget : `xl/${rawTarget}`;
            break;
          }
        }
      }
    }
  }

  let sheetBuf = entries.get(sheetPath);
  if (!sheetBuf) {
    for (const [entryName, buf] of entries.entries()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(entryName)) {
        sheetBuf = buf;
        break;
      }
    }
  }
  if (!sheetBuf) {
    throw new Error('Invalid .xlsx workbook: no worksheet XML found inside archive.');
  }

  const sheetXml = sheetBuf.toString('utf8');
  const matrix: Array<{ rowNumber: number; cells: string[] }> = [];
  const rowRegex = /<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g;
  let rowMatch: RegExpExecArray | null;
  let sequentialRow = 0;

  while ((rowMatch = rowRegex.exec(sheetXml)) !== null) {
    sequentialRow++;
    const rowAttrs = rowMatch[1];
    const rowBody = rowMatch[2];
    const rNumMatch = /\br="(\d+)"/.exec(rowAttrs);
    const rowNumber = rNumMatch ? parseInt(rNumMatch[1], 10) : sequentialRow;

    const cells: string[] = [];
    let nextColIdx = 0;
    const cellRegex = /<(?:\w+:)?c\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
    let cellMatch: RegExpExecArray | null;

    while ((cellMatch = cellRegex.exec(rowBody)) !== null) {
      const cAttrs = cellMatch[1] || '';
      const cBody = cellMatch[2] || '';

      const refMatch = /\br="([A-Za-z]+)\d+"/.exec(cAttrs);
      const colIdx = refMatch ? excelColLettersToIndex(refMatch[1]) : nextColIdx;
      nextColIdx = colIdx + 1;

      const typeMatch = /\bt="([^"]*)"/.exec(cAttrs);
      const cellType = typeMatch ? typeMatch[1] : 'n';

      let textValue = '';
      if (cellType === 'inlineStr') {
        textValue = extractXmlTextFromSiOrIs(cBody);
      } else {
        const vMatch = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(cBody);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1].trim()) : '';
        if (cellType === 's') {
          const sIdx = parseInt(rawVal, 10);
          textValue = Number.isFinite(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx] : '';
        } else if (cellType === 'b') {
          textValue = rawVal === '1' || rawVal.toLowerCase() === 'true' ? 'TRUE' : 'FALSE';
        } else if (cellType === 'str' || cellType === 'e') {
          textValue = rawVal;
        } else {
          // Numeric cell: preserve exact integer digits if already integer-formatted, else clean floating noise
          if (/^-?\d+$/.test(rawVal)) {
            textValue = rawVal;
          } else if (rawVal !== '' && !isNaN(Number(rawVal))) {
            textValue = formatNumericCellCleanly(Number(rawVal));
          } else {
            textValue = rawVal;
          }
        }
      }

      while (cells.length <= colIdx) cells.push('');
      cells[colIdx] = textValue;
    }

    matrix.push({ rowNumber, cells });
  }

  return matrixToParsedSpreadsheet(matrix, 'XLSX', sheetName);
}

// ============================================================================
// 2. OLE2 Compound Document BIFF8 Binary (.xls) Parser
// ============================================================================

const OLE2_FREESECT = 0xffffffff;
const OLE2_ENDOFCHAIN = 0xfffffffe;
const OLE2_FATSECT = 0xfffffffd;
const OLE2_DIFSECT = 0xfffffffc;

function extractOle2WorkbookStream(fileBytes: Uint8Array): Buffer {
  const buf = Buffer.from(fileBytes.buffer, fileBytes.byteOffset, fileBytes.byteLength);
  if (buf.length < 512) {
    throw new Error('Invalid .xls file: file is smaller than OLE2 compound document header.');
  }

  const sectorShift = buf.readUInt16LE(30);
  const miniSectorShift = buf.readUInt16LE(32);
  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const firstDirSector = buf.readUInt32LE(48);
  const miniStreamCutoff = buf.readUInt32LE(56) || 4096;
  const firstMiniFatSector = buf.readUInt32LE(60);
  const numMiniFatSectors = buf.readUInt32LE(64);
  const firstDifatSector = buf.readUInt32LE(68);
  const numDifatSectors = buf.readUInt32LE(72);

  const sectorOffset = (secId: number) => 512 + secId * sectorSize;

  // Collect FAT sector IDs (109 in header + DIFAT chain)
  const fatSectorIds: number[] = [];
  for (let i = 0; i < 109; i++) {
    const sid = buf.readUInt32LE(76 + i * 4);
    if (sid !== OLE2_FREESECT && sid !== OLE2_ENDOFCHAIN) {
      fatSectorIds.push(sid);
    }
  }

  let difatSec = firstDifatSector;
  for (let d = 0; d < numDifatSectors && difatSec < OLE2_DIFSECT; d++) {
    const off = sectorOffset(difatSec);
    if (off + sectorSize > buf.length) break;
    const entriesPerDifat = (sectorSize >>> 2) - 1;
    for (let i = 0; i < entriesPerDifat; i++) {
      const sid = buf.readUInt32LE(off + i * 4);
      if (sid !== OLE2_FREESECT && sid !== OLE2_ENDOFCHAIN) {
        fatSectorIds.push(sid);
      }
    }
    difatSec = buf.readUInt32LE(off + entriesPerDifat * 4);
  }

  // Build FAT table
  const entriesPerFat = sectorSize >>> 2;
  const fat: number[] = [];
  for (const sid of fatSectorIds) {
    const off = sectorOffset(sid);
    if (off + sectorSize > buf.length) continue;
    for (let i = 0; i < entriesPerFat; i++) {
      fat.push(buf.readUInt32LE(off + i * 4));
    }
  }

  const readChain = (startSec: number, maxBytes?: number): Buffer => {
    const chunks: Buffer[] = [];
    let total = 0;
    let cur = startSec;
    const visited = new Set<number>();
    while (
      cur !== OLE2_ENDOFCHAIN &&
      cur !== OLE2_FREESECT &&
      cur < OLE2_DIFSECT &&
      !visited.has(cur)
    ) {
      visited.add(cur);
      const off = sectorOffset(cur);
      if (off + sectorSize > buf.length) break;
      chunks.push(buf.subarray(off, off + sectorSize));
      total += sectorSize;
      if (maxBytes !== undefined && total >= maxBytes) break;
      cur = fat[cur] !== undefined ? fat[cur] : OLE2_ENDOFCHAIN;
    }
    const merged = Buffer.concat(chunks);
    return maxBytes !== undefined && merged.length > maxBytes ? merged.subarray(0, maxBytes) : merged;
  };

  // Read Directory Stream
  const dirBytes = readChain(firstDirSector);
  interface DirEntry {
    name: string;
    type: number;
    startSec: number;
    size: number;
  }
  const dirEntries: DirEntry[] = [];
  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const nameByteLen = dirBytes.readUInt16LE(off + 64);
    const type = dirBytes.readUInt8(off + 66);
    if (type === 0 || nameByteLen < 2) continue;
    const name = dirBytes.subarray(off, off + Math.max(0, nameByteLen - 2)).toString('utf16le');
    const startSec = dirBytes.readUInt32LE(off + 116);
    const size = dirBytes.readUInt32LE(off + 120);
    dirEntries.push({ name, type, startSec, size });
  }

  const rootEntry = dirEntries.find((e) => e.type === 5);
  const workbookEntry = dirEntries.find(
    (e) => e.type === 2 && (e.name.toLowerCase() === 'workbook' || e.name.toLowerCase() === 'book')
  );
  if (!workbookEntry) {
    throw new Error('Invalid .xls file: no BIFF Workbook/Book stream found inside OLE2 container.');
  }

  if (workbookEntry.size >= miniStreamCutoff || !rootEntry) {
    return readChain(workbookEntry.startSec, workbookEntry.size);
  }

  // Read from MiniStream via MiniFAT
  const miniFatBytes = numMiniFatSectors > 0 ? readChain(firstMiniFatSector) : Buffer.alloc(0);
  const miniFat: number[] = [];
  for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) {
    miniFat.push(miniFatBytes.readUInt32LE(i));
  }
  const miniStream = readChain(rootEntry.startSec, rootEntry.size);
  const miniChunks: Buffer[] = [];
  let curMini = workbookEntry.startSec;
  let gathered = 0;
  const visitedMini = new Set<number>();
  while (
    curMini !== OLE2_ENDOFCHAIN &&
    curMini !== OLE2_FREESECT &&
    curMini < OLE2_DIFSECT &&
    !visitedMini.has(curMini) &&
    gathered < workbookEntry.size
  ) {
    visitedMini.add(curMini);
    const mOff = curMini * miniSectorSize;
    if (mOff >= miniStream.length) break;
    miniChunks.push(miniStream.subarray(mOff, Math.min(miniStream.length, mOff + miniSectorSize)));
    gathered += miniSectorSize;
    curMini = miniFat[curMini] !== undefined ? miniFat[curMini] : OLE2_ENDOFCHAIN;
  }

  const out = Buffer.concat(miniChunks);
  return out.length > workbookEntry.size ? out.subarray(0, workbookEntry.size) : out;
}

function decodeRkValue(rk: number): number {
  const isDiv100 = (rk & 0x01) !== 0;
  const isInt = (rk & 0x02) !== 0;
  let value: number;
  if (isInt) {
    // Signed 30-bit integer
    value = rk >> 2;
  } else {
    // High 30 bits of IEEE-754 float64
    const fBuf = Buffer.alloc(8);
    fBuf.writeInt32LE(0, 0);
    fBuf.writeInt32LE(rk & ~3, 4);
    value = fBuf.readDoubleLE(0);
  }
  return isDiv100 ? value / 100 : value;
}

function parseBiff8Sst(sstFragments: Buffer[]): string[] {
  if (sstFragments.length === 0 || sstFragments[0].length < 8) return [];
  const uniqueStrings = sstFragments[0].readUInt32LE(4);
  const strings: string[] = [];

  let fragIdx = 0;
  let pos = 8;

  const ensureBytes = (needed: number): boolean => {
    while (fragIdx < sstFragments.length && pos >= sstFragments[fragIdx].length) {
      fragIdx++;
      pos = 0;
    }
    return fragIdx < sstFragments.length && sstFragments[fragIdx].length - pos >= needed;
  };

  const readU8 = (): number => {
    ensureBytes(1);
    return sstFragments[fragIdx].readUInt8(pos++);
  };

  const readU16 = (): number => {
    if (ensureBytes(2)) {
      const v = sstFragments[fragIdx].readUInt16LE(pos);
      pos += 2;
      return v;
    }
    const lo = readU8();
    const hi = readU8();
    return lo | (hi << 8);
  };

  const readU32 = (): number => {
    if (ensureBytes(4)) {
      const v = sstFragments[fragIdx].readUInt32LE(pos);
      pos += 4;
      return v;
    }
    const lo = readU16();
    const hi = readU16();
    return (lo + hi * 0x10000) >>> 0;
  };

  const skipBytes = (count: number) => {
    let rem = count;
    while (rem > 0 && fragIdx < sstFragments.length) {
      const avail = sstFragments[fragIdx].length - pos;
      if (avail <= 0) {
        fragIdx++;
        pos = 0;
        continue;
      }
      const step = Math.min(avail, rem);
      pos += step;
      rem -= step;
    }
  };

  for (let s = 0; s < uniqueStrings && ensureBytes(3); s++) {
    const cch = readU16();
    const flags = readU8();
    let is16Bit = (flags & 0x01) !== 0;
    const hasExt = (flags & 0x04) !== 0;
    const isRich = (flags & 0x08) !== 0;

    const richRuns = isRich ? readU16() : 0;
    const extBytes = hasExt ? readU32() : 0;

    let charsRemaining = cch;
    const parts: string[] = [];
    while (charsRemaining > 0 && fragIdx < sstFragments.length) {
      let avail = sstFragments[fragIdx].length - pos;
      if (avail <= 0) {
        fragIdx++;
        pos = 0;
        if (fragIdx >= sstFragments.length) break;
        // First byte of a CONTINUE fragment mid-string carries the new compression flag!
        const contFlags = sstFragments[fragIdx].readUInt8(pos++);
        is16Bit = (contFlags & 0x01) !== 0;
        avail = sstFragments[fragIdx].length - pos;
      }

      const bytesPerChar = is16Bit ? 2 : 1;
      const charsHere = Math.min(charsRemaining, Math.floor(avail / bytesPerChar));
      if (charsHere <= 0) break;
      const slice = sstFragments[fragIdx].subarray(pos, pos + charsHere * bytesPerChar);
      parts.push(is16Bit ? slice.toString('utf16le') : slice.toString('latin1'));
      pos += charsHere * bytesPerChar;
      charsRemaining -= charsHere;
    }

    if (richRuns > 0) skipBytes(richRuns * 4);
    if (extBytes > 0) skipBytes(extBytes);
    strings.push(parts.join(''));
  }

  return strings;
}

function readShortBiffUnicodeString(buf: Buffer, offset: number, charLenSize: 1 | 2): string {
  if (offset + charLenSize >= buf.length) return '';
  const cch = charLenSize === 2 ? buf.readUInt16LE(offset) : buf.readUInt8(offset);
  const flagOff = offset + charLenSize;
  if (flagOff >= buf.length) return '';
  const flags = buf.readUInt8(flagOff);
  const is16Bit = (flags & 0x01) !== 0;
  let dataOff = flagOff + 1;
  if ((flags & 0x08) !== 0) dataOff += 2;
  if ((flags & 0x04) !== 0) dataOff += 4;
  const byteLen = cch * (is16Bit ? 2 : 1);
  const slice = buf.subarray(dataOff, Math.min(buf.length, dataOff + byteLen));
  return is16Bit ? slice.toString('utf16le') : slice.toString('latin1');
}

function parseXlsBiff8Buffer(fileBytes: Uint8Array): ParsedSpreadsheet {
  const wbStream = extractOle2WorkbookStream(fileBytes);
  const records: Array<{ id: number; data: Buffer }> = [];
  let ptr = 0;
  while (ptr + 4 <= wbStream.length) {
    const id = wbStream.readUInt16LE(ptr);
    const len = wbStream.readUInt16LE(ptr + 2);
    const data = wbStream.subarray(ptr + 4, Math.min(wbStream.length, ptr + 4 + len));
    records.push({ id, data });
    ptr += 4 + len;
  }

  // First pass: extract Shared String Table (0x00FC + following 0x003C CONTINUE records) & first BoundSheet name (0x0085)
  let sst: string[] = [];
  let sheetName = 'Sheet1';
  let foundBoundSheet = false;

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (rec.id === 0x0085 && !foundBoundSheet && rec.data.length >= 8) {
      const sheetType = rec.data.readUInt8(5);
      if (sheetType === 0x00) {
        const parsedName = readShortBiffUnicodeString(rec.data, 6, 1);
        if (parsedName) {
          sheetName = parsedName;
          foundBoundSheet = true;
        }
      }
    } else if (rec.id === 0x00fc) {
      const frags: Buffer[] = [rec.data];
      while (i + 1 < records.length && records[i + 1].id === 0x003c) {
        i++;
        frags.push(records[i].data);
      }
      sst = parseBiff8Sst(frags);
    }
  }

  // Second pass: read cells from the FIRST worksheet substream (BOF 0x0809 with substream type 0x0010)
  const rowMap = new Map<number, string[]>();
  const setCell = (r: number, c: number, val: string) => {
    let row = rowMap.get(r);
    if (!row) {
      row = [];
      rowMap.set(r, row);
    }
    while (row.length <= c) row.push('');
    row[c] = val;
  };

  let inFirstWorksheet = false;
  let completedFirstWorksheet = false;
  let pendingStringFormulaCoord: { r: number; c: number } | null = null;

  for (const rec of records) {
    if (rec.id === 0x0809 && rec.data.length >= 4) {
      const substreamType = rec.data.readUInt16LE(2);
      if (substreamType === 0x0010 && !completedFirstWorksheet) {
        inFirstWorksheet = true;
      } else if (inFirstWorksheet) {
        inFirstWorksheet = false;
        completedFirstWorksheet = true;
      }
      continue;
    }
    if (rec.id === 0x000a) {
      if (inFirstWorksheet) {
        inFirstWorksheet = false;
        completedFirstWorksheet = true;
        break;
      }
      continue;
    }
    if (!inFirstWorksheet) continue;

    if (rec.id === 0x0207 && pendingStringFormulaCoord) {
      // STRING record following a string-valued FORMULA
      const strVal = readShortBiffUnicodeString(rec.data, 0, 2);
      setCell(pendingStringFormulaCoord.r, pendingStringFormulaCoord.c, strVal);
      pendingStringFormulaCoord = null;
      continue;
    }
    pendingStringFormulaCoord = null;

    if (rec.id === 0x00fd && rec.data.length >= 10) {
      // LABELSST
      const r = rec.data.readUInt16LE(0);
      const c = rec.data.readUInt16LE(2);
      const sstIdx = rec.data.readUInt32LE(6);
      setCell(r, c, sst[sstIdx] ?? '');
    } else if ((rec.id === 0x0204 || rec.id === 0x00d6) && rec.data.length >= 8) {
      // LABEL / RSTRING
      const r = rec.data.readUInt16LE(0);
      const c = rec.data.readUInt16LE(2);
      // BIFF8 LABEL uses 16-bit char count + flags; BIFF5 uses 16-bit byte length without unicode flags
      const cch = rec.data.readUInt16LE(6);
      if (rec.data.length === 8 + cch) {
        setCell(r, c, rec.data.subarray(8, 8 + cch).toString('latin1'));
      } else {
        setCell(r, c, readShortBiffUnicodeString(rec.data, 6, 2));
      }
    } else if (rec.id === 0x0203 && rec.data.length >= 14) {
      // NUMBER (IEEE-754 double)
      const r = rec.data.readUInt16LE(0);
      const c = rec.data.readUInt16LE(2);
      const val = rec.data.readDoubleLE(6);
      setCell(r, c, formatNumericCellCleanly(val));
    } else if (rec.id === 0x027e && rec.data.length >= 10) {
      // RK
      const r = rec.data.readUInt16LE(0);
      const c = rec.data.readUInt16LE(2);
      const rk = rec.data.readInt32LE(6);
      setCell(r, c, formatNumericCellCleanly(decodeRkValue(rk)));
    } else if (rec.id === 0x00bd && rec.data.length >= 10) {
      // MULRK: [row u16][firstCol u16] ([xf u16][rk i32])* [lastCol u16]
      const r = rec.data.readUInt16LE(0);
      const firstCol = rec.data.readUInt16LE(2);
      const lastCol = rec.data.readUInt16LE(rec.data.length - 2);
      let off = 4;
      for (let c = firstCol; c <= lastCol && off + 6 <= rec.data.length - 2; c++) {
        const rk = rec.data.readInt32LE(off + 2);
        setCell(r, c, formatNumericCellCleanly(decodeRkValue(rk)));
        off += 6;
      }
    } else if (rec.id === 0x0205 && rec.data.length >= 8) {
      // BOOLERR
      const r = rec.data.readUInt16LE(0);
      const c = rec.data.readUInt16LE(2);
      const isErr = rec.data.readUInt8(7) !== 0;
      if (!isErr) {
        setCell(r, c, rec.data.readUInt8(6) !== 0 ? 'TRUE' : 'FALSE');
      }
    } else if (rec.id === 0x0006 && rec.data.length >= 14) {
      // FORMULA cached value
      const r = rec.data.readUInt16LE(0);
      const c = rec.data.readUInt16LE(2);
      const marker = rec.data.readUInt16LE(12);
      if (marker === 0xffff) {
        const kind = rec.data.readUInt8(6);
        if (kind === 0x00) {
          pendingStringFormulaCoord = { r, c };
        } else if (kind === 0x01) {
          setCell(r, c, rec.data.readUInt8(8) !== 0 ? 'TRUE' : 'FALSE');
        }
      } else {
        const val = rec.data.readDoubleLE(6);
        setCell(r, c, formatNumericCellCleanly(val));
      }
    }
  }

  const sortedRowNums = Array.from(rowMap.keys()).sort((a, b) => a - b);
  const matrix = sortedRowNums.map((r) => ({
    rowNumber: r + 1,
    cells: rowMap.get(r) || []
  }));

  return matrixToParsedSpreadsheet(matrix, 'XLS_BIFF8', sheetName);
}

// ============================================================================
// 3. SpreadsheetML XML / HTML Table (.xls) Parser
// ============================================================================

function parseXlsXmlOrHtmlText(text: string): ParsedSpreadsheet {
  if (/<(?:\w+:)?Workbook\b/i.test(text) && /<(?:\w+:)?Row\b/i.test(text)) {
    let sheetName = 'Sheet1';
    const wsMatch = /<(?:\w+:)?Worksheet\b[^>]*?(?:\w+:)?Name="([^"]*)"/i.exec(text);
    if (wsMatch) sheetName = decodeXmlEntities(wsMatch[1]);

    const firstSheetMatch = /<(?:\w+:)?Worksheet\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Worksheet>/i.exec(text);
    const scope = firstSheetMatch ? firstSheetMatch[1] : text;
    const matrix: Array<{ rowNumber: number; cells: string[] }> = [];
    const rowRegex = /<(?:\w+:)?Row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Row>/gi;
    let rm: RegExpExecArray | null;
    let curRowNum = 0;

    while ((rm = rowRegex.exec(scope)) !== null) {
      const idxAttr = /(?:\w+:)?Index="(\d+)"/i.exec(rm[1]);
      curRowNum = idxAttr ? parseInt(idxAttr[1], 10) : curRowNum + 1;
      const cells: string[] = [];
      let curColIdx = 0;
      const cellRegex = /<(?:\w+:)?Cell\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?Cell>)/gi;
      let cm: RegExpExecArray | null;

      while ((cm = cellRegex.exec(rm[2])) !== null) {
        const cAttrs = cm[1] || '';
        const cBody = cm[2] || '';
        const cIdxAttr = /(?:\w+:)?Index="(\d+)"/i.exec(cAttrs);
        if (cIdxAttr) curColIdx = Math.max(0, parseInt(cIdxAttr[1], 10) - 1);

        const dataMatch = /<(?:\w+:)?Data\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Data>/i.exec(cBody);
        const rawText = dataMatch ? dataMatch[1].replace(/<[^>]+>/g, '') : '';
        while (cells.length <= curColIdx) cells.push('');
        cells[curColIdx] = decodeXmlEntities(rawText);
        curColIdx++;
      }
      matrix.push({ rowNumber: curRowNum, cells });
    }

    return matrixToParsedSpreadsheet(matrix, 'XLS_XML', sheetName);
  }

  // HTML <table> .xls export
  const matrix: Array<{ rowNumber: number; cells: string[] }> = [];
  const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;
  let rNum = 0;
  while ((trMatch = trRegex.exec(text)) !== null) {
    rNum++;
    const cells: string[] = [];
    const tdRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let tdMatch: RegExpExecArray | null;
    while ((tdMatch = tdRegex.exec(trMatch[1])) !== null) {
      const stripped = tdMatch[1].replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '');
      cells.push(decodeXmlEntities(stripped));
    }
    if (cells.length > 0) {
      matrix.push({ rowNumber: rNum, cells });
    }
  }

  return matrixToParsedSpreadsheet(matrix, 'XLS_XML', 'Sheet1');
}

// ============================================================================
// 4. RFC-4180 CSV / TSV Parser
// ============================================================================

function detectCsvDelimiter(sampleLine: string): string {
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestCount = -1;
  for (const delim of candidates) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < sampleLine.length; i++) {
      const ch = sampleLine[i];
      if (ch === '"') {
        if (inQuotes && sampleLine[i + 1] === '"') i++;
        else inQuotes = !inQuotes;
      } else if (!inQuotes && ch === delim) {
        count++;
      }
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

export function parseCsvText(rawText: string): ParsedSpreadsheet {
  const text = rawText.replace(/^\uFEFF/, '');
  const firstNonEmptyLine = text.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  const delimiter = detectCsvDelimiter(firstNonEmptyLine);

  const matrix: Array<{ rowNumber: number; cells: string[] }> = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let lineNumber = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') lineNumber++;
        currentField += ch;
      }
    } else {
      if (ch === '"' && currentField.trim() === '') {
        currentField = '';
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(currentField);
        currentField = '';
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') i++;
        currentRow.push(currentField);
        matrix.push({ rowNumber: rowStartLine, cells: currentRow });
        currentRow = [];
        currentField = '';
        lineNumber++;
        rowStartLine = lineNumber;
      } else if (ch === '\n') {
        currentRow.push(currentField);
        matrix.push({ rowNumber: rowStartLine, cells: currentRow });
        currentRow = [];
        currentField = '';
        lineNumber++;
        rowStartLine = lineNumber;
      } else {
        currentField += ch;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    matrix.push({ rowNumber: rowStartLine, cells: currentRow });
  }

  return matrixToParsedSpreadsheet(matrix, 'CSV', 'CSV Import');
}

// ============================================================================
// Unified Auto-Detecting Spreadsheet Parser (.xlsx, .xls BIFF8/XML, .csv)
// ============================================================================

export function parseSpreadsheetBuffer(fileBytes: Uint8Array, fileName: string = 'import.csv'): ParsedSpreadsheet {
  if (!fileBytes || fileBytes.byteLength === 0) {
    throw new Error('The selected file is empty (0 bytes).');
  }

  const ext = (fileName.split('.').pop() || '').toLowerCase();

  // 1. Check ZIP magic bytes: 50 4B 03 04 (.xlsx)
  if (
    fileBytes.byteLength >= 4 &&
    fileBytes[0] === 0x50 &&
    fileBytes[1] === 0x4b &&
    fileBytes[2] === 0x03 &&
    fileBytes[3] === 0x04
  ) {
    return parseXlsxBuffer(fileBytes);
  }

  // 2. Check OLE2 Compound Document magic bytes: D0 CF 11 E0 A1 B1 1A E1 (.xls BIFF8)
  if (
    fileBytes.byteLength >= 8 &&
    fileBytes[0] === 0xd0 &&
    fileBytes[1] === 0xcf &&
    fileBytes[2] === 0x11 &&
    fileBytes[3] === 0xe0 &&
    fileBytes[4] === 0xa1 &&
    fileBytes[5] === 0xb1 &&
    fileBytes[6] === 0x1a &&
    fileBytes[7] === 0xe1
  ) {
    return parseXlsBiff8Buffer(fileBytes);
  }

  // 3. Decode text (UTF-16LE / UTF-16BE BOM aware, default UTF-8)
  let decodedText: string;
  const buf = Buffer.from(fileBytes.buffer, fileBytes.byteOffset, fileBytes.byteLength);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    decodedText = buf.subarray(2).toString('utf16le');
  } else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.alloc(buf.length - 2);
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    decodedText = swapped.toString('utf16le');
  } else {
    decodedText = buf.toString('utf8');
  }

  const trimmedHead = decodedText.replace(/^\uFEFF/, '').trimStart().slice(0, 500);
  if (
    /^<\?xml/i.test(trimmedHead) ||
    /<(?:\w+:)?Workbook\b/i.test(trimmedHead) ||
    /<html\b/i.test(trimmedHead) ||
    /<table\b/i.test(trimmedHead)
  ) {
    return parseXlsXmlOrHtmlText(decodedText);
  }

  if (ext === 'xlsx') {
    throw new Error('The file has a .xlsx extension, but is not a valid Excel OpenXML (.xlsx) workbook.');
  }

  return parseCsvText(decodedText);
}

// ============================================================================
// Sample Template Generators (.xlsx, .xls BIFF8 builder, and .csv)
// ============================================================================

export function buildXlsxWorkbookBuffer(
  sheetName: string,
  columns: SampleTemplateColumn[],
  dataRows: string[][]
): Buffer {
  const safeSheetName = escapeXml((sheetName || 'Products').slice(0, 31));

  const sharedStrings: string[] = [];
  const sstIndexMap = new Map<string, number>();
  const internString = (val: string): number => {
    const existing = sstIndexMap.get(val);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(val);
    sstIndexMap.set(val, idx);
    return idx;
  };

  const colsXml = columns
    .map((col, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${col.width}" customWidth="1"/>`)
    .join('');

  const xmlRows: string[] = [];

  // Header Row (row 1, style s="1" bold header)
  const headerCells = columns
    .map((col, cIdx) => {
      const ref = `${excelIndexToColLetters(cIdx)}1`;
      const sIdx = internString(col.header);
      return `<c r="${ref}" s="1" t="s"><v>${sIdx}</v></c>`;
    })
    .join('');
  xmlRows.push(`<row r="1" ht="22" customHeight="1">${headerCells}</row>`);

  // Data Rows
  for (let rIdx = 0; rIdx < dataRows.length; rIdx++) {
    const rowNum = rIdx + 2;
    const rowVals = dataRows[rIdx];
    const rowCells: string[] = [];
    for (let cIdx = 0; cIdx < columns.length; cIdx++) {
      const val = (rowVals[cIdx] ?? '').toString();
      if (val === '') continue;
      const ref = `${excelIndexToColLetters(cIdx)}${rowNum}`;
      const colSpec = columns[cIdx];
      if (!colSpec.isText && /^-?\d+(\.\d+)?$/.test(val)) {
        rowCells.push(`<c r="${ref}"><v>${val}</v></c>`);
      } else {
        const sIdx = internString(val);
        // Style s="2" forces Excel Text '@' format so 13-digit barcodes never turn into scientific notation
        const styleAttr = colSpec.isText ? ' s="2"' : '';
        rowCells.push(`<c r="${ref}"${styleAttr} t="s"><v>${sIdx}</v></c>`);
      }
    }
    xmlRows.push(`<row r="${rowNum}">${rowCells.join('')}</row>`);
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${safeSheetName}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`;

  const sstItems = sharedStrings
    .map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`)
    .join('');
  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sstItems}</sst>`;

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>${colsXml}</cols>
  <sheetData>${xmlRows.join('')}</sheetData>
</worksheet>`;

  return buildZipArchive([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRelsXml, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRelsXml, 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(stylesXml, 'utf8') },
    { name: 'xl/sharedStrings.xml', data: Buffer.from(sharedStringsXml, 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheetXml, 'utf8') }
  ]);
}

export function generateSampleProductTemplateXlsx(vertical?: string): Buffer {
  return buildXlsxWorkbookBuffer(
    'Billmate Products Import',
    PRODUCT_IMPORT_TEMPLATE_COLUMNS,
    getSampleRowsForVertical(vertical)
  );
}

export function generateSampleProductTemplateCsv(vertical?: string): string {
  const headers = PRODUCT_IMPORT_TEMPLATE_COLUMNS.map((c) => c.header);
  const sampleRows = getSampleRowsForVertical(vertical);
  const escapeCsvField = (v: string): string => {
    if (v.includes(',') || v.includes('"') || v.includes('\n')) {
      return `"${v.replace(/"/g, '""')}"`;
    }
    return v;
  };
  const lines = [
    headers.map(escapeCsvField).join(','),
    ...sampleRows.map((row) => row.map((v) => escapeCsvField(v ?? '')).join(','))
  ];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/**
 * Builds a minimal valid OLE2 Compound Document BIFF8 binary (.xls) buffer from rows.
 * Useful for legacy .xls export and deterministic OLE2 BIFF8 parser testing.
 */
export function buildBiff8XlsBuffer(sheetName: string, headers: string[], dataRows: Array<Array<string | number>>): Buffer {
  const biffRec = (id: number, payload: Buffer): Buffer => {
    const hdr = Buffer.alloc(4);
    hdr.writeUInt16LE(id, 0);
    hdr.writeUInt16LE(payload.length, 2);
    return Buffer.concat([hdr, payload]);
  };

  // Intern all string cells into SST
  const sstStrings: string[] = [];
  const sstMap = new Map<string, number>();
  const intern = (s: string): number => {
    const found = sstMap.get(s);
    if (found !== undefined) return found;
    const idx = sstStrings.length;
    sstStrings.push(s);
    sstMap.set(s, idx);
    return idx;
  };

  for (const h of headers) intern(h);
  for (const r of dataRows) {
    for (const cell of r) {
      if (typeof cell === 'string') intern(cell);
    }
  }

  // BOF Workbook Globals (type 0x0005)
  const bofGlobalsPayload = Buffer.alloc(16);
  bofGlobalsPayload.writeUInt16LE(0x0600, 0); // BIFF8
  bofGlobalsPayload.writeUInt16LE(0x0005, 2); // Workbook globals

  // Placeholder BoundSheet (0x0085) — will fill BOF stream offset once globals size is known
  const cleanName = (sheetName || 'Sheet1').slice(0, 31);
  const nameUtf16 = Buffer.from(cleanName, 'utf16le');
  const boundSheetPayload = Buffer.alloc(8 + nameUtf16.length);
  boundSheetPayload.writeUInt32LE(0, 0); // placeholder for worksheet BOF offset
  boundSheetPayload.writeUInt16LE(0x0000, 4); // visible worksheet
  boundSheetPayload.writeUInt8(cleanName.length, 6);
  boundSheetPayload.writeUInt8(0x01, 7); // UTF-16LE flag
  nameUtf16.copy(boundSheetPayload, 8);

  // SST (0x00FC)
  const sstPayloads: Buffer[] = [];
  const sstHeader = Buffer.alloc(8);
  sstHeader.writeUInt32LE(sstStrings.length, 0);
  sstHeader.writeUInt32LE(sstStrings.length, 4);
  sstPayloads.push(sstHeader);
  for (const str of sstStrings) {
    const strBuf = Buffer.from(str, 'utf16le');
    const meta = Buffer.alloc(3);
    meta.writeUInt16LE(str.length, 0);
    meta.writeUInt8(0x01, 2); // UTF-16LE
    sstPayloads.push(meta, strBuf);
  }

  const recBofGlobals = biffRec(0x0809, bofGlobalsPayload);
  const recBoundSheet = biffRec(0x0085, boundSheetPayload);
  const recSst = biffRec(0x00fc, Buffer.concat(sstPayloads));
  const recEofGlobals = biffRec(0x000a, Buffer.alloc(0));

  const sheetStreamOffset = recBofGlobals.length + recBoundSheet.length + recSst.length + recEofGlobals.length;
  recBoundSheet.writeUInt32LE(sheetStreamOffset, 4);

  // Worksheet Substream (BOF type 0x0010)
  const bofSheetPayload = Buffer.alloc(16);
  bofSheetPayload.writeUInt16LE(0x0600, 0);
  bofSheetPayload.writeUInt16LE(0x0010, 2);
  const sheetRecords: Buffer[] = [biffRec(0x0809, bofSheetPayload)];

  // Row 0: headers
  for (let c = 0; c < headers.length; c++) {
    const p = Buffer.alloc(10);
    p.writeUInt16LE(0, 0);
    p.writeUInt16LE(c, 2);
    p.writeUInt16LE(0, 4);
    p.writeUInt32LE(intern(headers[c]), 6);
    sheetRecords.push(biffRec(0x00fd, p));
  }

  // Data rows
  for (let r = 0; r < dataRows.length; r++) {
    const row = dataRows[r];
    for (let c = 0; c < row.length; c++) {
      const cell = row[c];
      if (typeof cell === 'number' && Number.isFinite(cell)) {
        const p = Buffer.alloc(14);
        p.writeUInt16LE(r + 1, 0);
        p.writeUInt16LE(c, 2);
        p.writeUInt16LE(0, 4);
        p.writeDoubleLE(cell, 6);
        sheetRecords.push(biffRec(0x0203, p));
      } else {
        const sVal = String(cell ?? '');
        if (sVal === '') continue;
        const p = Buffer.alloc(10);
        p.writeUInt16LE(r + 1, 0);
        p.writeUInt16LE(c, 2);
        p.writeUInt16LE(0, 4);
        p.writeUInt32LE(intern(sVal), 6);
        sheetRecords.push(biffRec(0x00fd, p));
      }
    }
  }
  sheetRecords.push(biffRec(0x000a, Buffer.alloc(0)));

  const rawWorkbook = Buffer.concat([recBofGlobals, recBoundSheet, recSst, recEofGlobals, ...sheetRecords]);
  // Pad stream to >= 4096 bytes so it always resides in main FAT sectors (simpler & universally compatible with Excel)
  const minStreamSize = Math.max(4096, rawWorkbook.length);
  const numWbSectors = Math.ceil(minStreamSize / 512);
  const wbPadded = Buffer.alloc(numWbSectors * 512);
  rawWorkbook.copy(wbPadded, 0);

  // Layout OLE2 Compound File:
  // Header (512B) | Sector 0: Directory (512B) | Sector 1: FAT (512B) | Sectors 2..(2+numWbSectors-1): Workbook stream
  const dirSector = Buffer.alloc(512);
  const writeDirEntry = (slot: number, name: string, type: number, startSec: number, size: number, childId: number) => {
    const off = slot * 128;
    const utf16 = Buffer.from(name, 'utf16le');
    utf16.copy(dirSector, off);
    dirSector.writeUInt16LE(utf16.length + 2, off + 64);
    dirSector.writeUInt8(type, off + 66);
    dirSector.writeUInt8(1, off + 67); // black node
    dirSector.writeInt32LE(-1, off + 68);
    dirSector.writeInt32LE(-1, off + 72);
    dirSector.writeInt32LE(childId, off + 76);
    dirSector.writeUInt32LE(startSec >>> 0, off + 116);
    dirSector.writeUInt32LE(size >>> 0, off + 120);
  };
  writeDirEntry(0, 'Root Entry', 5, OLE2_ENDOFCHAIN, 0, 1);
  writeDirEntry(1, 'Workbook', 2, 2, Math.max(4096, rawWorkbook.length), -1);

  const fatSector = Buffer.alloc(512, 0xff); // Initialize to FREESECT (0xFFFFFFFF)
  fatSector.writeUInt32LE(OLE2_ENDOFCHAIN, 0 * 4); // Sector 0: Directory
  fatSector.writeUInt32LE(OLE2_FATSECT, 1 * 4); // Sector 1: FAT
  for (let i = 0; i < numWbSectors; i++) {
    const secIdx = 2 + i;
    const nextSec = i === numWbSectors - 1 ? OLE2_ENDOFCHAIN : secIdx + 1;
    fatSector.writeUInt32LE(nextSec, secIdx * 4);
  }

  const header = Buffer.alloc(512, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x003e, 24); // Minor version
  header.writeUInt16LE(0x0003, 26); // Major version 3 (512-byte sectors)
  header.writeUInt16LE(0xfffe, 28); // Little-endian byte order
  header.writeUInt16LE(9, 30); // Sector shift (2^9 = 512)
  header.writeUInt16LE(6, 32); // Mini sector shift (2^6 = 64)
  header.writeUInt32LE(1, 44); // Number of FAT sectors
  header.writeUInt32LE(0, 48); // First Directory sector = 0
  header.writeUInt32LE(4096, 56); // Mini stream cutoff
  header.writeUInt32LE(OLE2_ENDOFCHAIN, 60); // First MiniFAT sector
  header.writeUInt32LE(0, 64); // Num MiniFAT sectors
  header.writeUInt32LE(OLE2_ENDOFCHAIN, 68); // First DIFAT sector
  header.writeUInt32LE(0, 72); // Num DIFAT sectors
  header.writeUInt32LE(1, 76); // DIFAT[0] = Sector 1 (FAT)
  for (let i = 1; i < 109; i++) {
    header.writeUInt32LE(OLE2_FREESECT, 76 + i * 4);
  }

  return Buffer.concat([header, dirSector, fatSector, wbPadded]);
}

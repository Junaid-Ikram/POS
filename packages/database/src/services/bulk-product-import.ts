import * as crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  SyncChangeType,
  SyncStatus,
  type ProductLookupResult
} from '../../../shared-types/src/index.ts';
import type { ProductRepository } from '../repositories/product.repository.ts';

export type ProductImportFieldKey =
  | 'barcode'
  | 'sku'
  | 'name'
  | 'urduName'
  | 'categoryName'
  | 'brandName'
  | 'unit'
  | 'costPrice'
  | 'sellingPrice'
  | 'wholesalePrice'
  | 'stockQty'
  | 'lowStockThreshold'
  | 'rackLocation'
  | 'description'
  | 'fabric';

export type ProductColumnMapping = Partial<Record<ProductImportFieldKey, string>>;

export type DuplicateHandlingStrategy = 'REJECT_DUPLICATES' | 'UPDATE_EXISTING';
export type DuplicateStockMode = 'ADD_TO_EXISTING' | 'REPLACE_STOCK';

export interface NormalizedImportProductRow {
  rowId: string;
  rowNumber: number;
  barcode: string;
  sku: string;
  name: string;
  urduName: string;
  categoryName: string;
  brandName: string;
  unit: string;
  costPrice: string;
  sellingPrice: string;
  wholesalePrice: string;
  stockQty: string;
  lowStockThreshold: string;
  rackLocation: string;
  description: string;
  fabric: string;
}

export interface ValidatedImportRowResult {
  rowId: string;
  rowNumber: number;
  status: 'VALID_NEW' | 'VALID_UPDATE' | 'DUPLICATE' | 'INVALID';
  row: NormalizedImportProductRow;
  parsedValues: {
    costPriceCents: number;
    sellingPriceCents: number;
    wholesalePriceCents: number;
    stockQty: number;
    lowStockThreshold: number;
    normalizedUnit: string;
    resolvedBarcode: string;
    resolvedSku: string;
  };
  errors: string[];
  warnings: string[];
  existingProduct?: {
    id: string;
    name: string;
    sku: string;
    barcode: string;
    currentStock: number;
    isVariant?: boolean;
  };
}

export interface BulkImportPreviewOptions {
  storeId?: string;
  duplicateStrategy?: DuplicateHandlingStrategy;
  duplicateStockMode?: DuplicateStockMode;
  autoGenerateMissingBarcode?: boolean;
}

export interface BulkImportPreviewSummary {
  totalRows: number;
  validNewCount: number;
  validUpdateCount: number;
  duplicateCount: number;
  invalidCount: number;
  readyToCommitCount: number;
  rows: ValidatedImportRowResult[];
}

export interface BulkImportCommitOptions extends BulkImportPreviewOptions {
  userId?: string;
  source?: 'FILE_IMPORT' | 'BARCODE_SCANNER';
}

export interface BulkImportCommitResult {
  totalSubmitted: number;
  succeededCount: number;
  createdCount: number;
  updatedCount: number;
  failedCount: number;
  succeeded: Array<{
    rowId: string;
    rowNumber: number;
    action: 'CREATED' | 'UPDATED';
    product: ProductLookupResult;
  }>;
  failed: ValidatedImportRowResult[];
}

const FIELD_SYNONYMS: Record<ProductImportFieldKey, string[]> = {
  barcode: [
    'barcode', 'bar code', 'ean', 'ean13', 'ean-13', 'upc', 'upc-a', 'gtin',
    'product barcode', 'item barcode', 'scan code', 'barcode number'
  ],
  sku: [
    'sku', 'item code', 'product code', 'article', 'article code', 'article no',
    'part number', 'part no', 'sku code', 'ref', 'reference code', 'code'
  ],
  name: [
    'product name', 'item name', 'name', 'product', 'title', 'product title',
    'item', 'item title', 'particulars', 'goods name'
  ],
  urduName: [
    'urdu name', 'urdu', 'local name', 'name urdu', 'urdu title', 'name (urdu)'
  ],
  categoryName: [
    'category', 'category name', 'product category', 'department', 'dept',
    'group', 'product group', 'section'
  ],
  brandName: [
    'brand', 'brand name', 'manufacturer', 'company', 'make', 'supplier brand'
  ],
  unit: [
    'unit', 'uom', 'unit of measure', 'measure', 'pack unit', 'selling unit'
  ],
  costPrice: [
    'purchase price', 'cost price', 'cost', 'buying price', 'buy price',
    'unit cost', 'trade price', 'tp', 'purchase rate', 'cost (pkr)', 'purchase price (pkr)'
  ],
  sellingPrice: [
    'selling price', 'sale price', 'retail price', 'price', 'mrp', 'rate',
    'unit price', 'sales price', 'rsp', 'selling rate', 'selling price (pkr)', 'price (pkr)'
  ],
  wholesalePrice: [
    'wholesale price', 'wholesale', 'dealer price', 'bulk price', 'wholesale rate'
  ],
  stockQty: [
    'stock quantity', 'stock', 'quantity', 'qty', 'opening stock', 'initial stock',
    'current stock', 'on hand', 'qty on hand', 'available stock', 'stock level', 'inventory'
  ],
  lowStockThreshold: [
    'low stock alert', 'low stock', 'reorder point', 'reorder level', 'min stock',
    'minimum stock', 'alert qty', 'low stock threshold', 'safety stock'
  ],
  rackLocation: [
    'rack location', 'rack', 'shelf', 'bin', 'aisle', 'location', 'shelf location'
  ],
  description: [
    'description', 'product description', 'notes', 'details', 'remarks', 'specification'
  ],
  fabric: [
    'fabric', 'material', 'cloth', 'fabric type'
  ]
};

function normalizeHeaderToken(header: string): string {
  return header
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/[^\w\s()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function autoMapProductColumns(headers: string[]): ProductColumnMapping {
  const mapping: ProductColumnMapping = {};
  const claimedHeaders = new Set<string>();
  const normalizedHeaders = headers.map((raw) => ({
    raw,
    norm: normalizeHeaderToken(raw),
    stripped: normalizeHeaderToken(raw).replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim()
  }));

  const fieldOrder: ProductImportFieldKey[] = [
    'barcode',
    'name',
    'sellingPrice',
    'costPrice',
    'stockQty',
    'sku',
    'categoryName',
    'brandName',
    'unit',
    'urduName',
    'wholesalePrice',
    'lowStockThreshold',
    'rackLocation',
    'fabric',
    'description'
  ];

  // Pass 1: Exact synonym match
  for (const field of fieldOrder) {
    const synonyms = FIELD_SYNONYMS[field];
    for (const syn of synonyms) {
      const match = normalizedHeaders.find(
        (h) => !claimedHeaders.has(h.raw) && (h.norm === syn || h.stripped === syn)
      );
      if (match) {
        mapping[field] = match.raw;
        claimedHeaders.add(match.raw);
        break;
      }
    }
  }

  // Pass 2: Substring / fuzzy containment match for any still-unmapped fields
  for (const field of fieldOrder) {
    if (mapping[field]) continue;
    const synonyms = FIELD_SYNONYMS[field];
    for (const syn of synonyms) {
      if (syn.length < 3) continue;
      const match = normalizedHeaders.find(
        (h) => !claimedHeaders.has(h.raw) && (h.norm.includes(syn) || h.stripped.includes(syn))
      );
      if (match) {
        mapping[field] = match.raw;
        claimedHeaders.add(match.raw);
        break;
      }
    }
  }

  return mapping;
}

export function mapRawRowsToNormalizedProductRows(
  rawRows: Array<{ sourceRowNumber: number; values: Record<string, string> }>,
  mapping: ProductColumnMapping
): NormalizedImportProductRow[] {
  const pick = (values: Record<string, string>, field: ProductImportFieldKey): string => {
    const col = mapping[field];
    if (!col) return '';
    return (values[col] ?? '').toString().trim();
  };

  return rawRows.map((r, idx) => ({
    rowId: `imp_row_${r.sourceRowNumber}_${idx}`,
    rowNumber: r.sourceRowNumber,
    barcode: pick(r.values, 'barcode'),
    sku: pick(r.values, 'sku'),
    name: pick(r.values, 'name'),
    urduName: pick(r.values, 'urduName'),
    categoryName: pick(r.values, 'categoryName'),
    brandName: pick(r.values, 'brandName'),
    unit: pick(r.values, 'unit'),
    costPrice: pick(r.values, 'costPrice'),
    sellingPrice: pick(r.values, 'sellingPrice'),
    wholesalePrice: pick(r.values, 'wholesalePrice'),
    stockQty: pick(r.values, 'stockQty'),
    lowStockThreshold: pick(r.values, 'lowStockThreshold'),
    rackLocation: pick(r.values, 'rackLocation'),
    description: pick(r.values, 'description'),
    fabric: pick(r.values, 'fabric')
  }));
}

export function normalizeProductUnit(rawUnit: string): string {
  const u = (rawUnit || '').trim().toUpperCase();
  if (!u) return 'PIECE';
  if (['PC', 'PCS', 'PIECE', 'PIECES', 'EA', 'EACH', 'UNIT', 'UNITS', 'NO', 'NOS'].includes(u)) return 'PIECE';
  if (['KG', 'KGS', 'KILO', 'KILOGRAM', 'KILOGRAMS'].includes(u)) return 'KG';
  if (['G', 'GM', 'GRAM', 'GRAMS'].includes(u)) return 'GRAM';
  if (['L', 'LTR', 'LTRS', 'LITER', 'LITERS', 'LITRE'].includes(u)) return 'LITER';
  if (['ML', 'MILLILITER'].includes(u)) return 'ML';
  if (['BOX', 'BOXES', 'BX'].includes(u)) return 'BOX';
  if (['CTN', 'CARTON', 'CARTONS'].includes(u)) return 'CARTON';
  if (['PKT', 'PACK', 'PACKET', 'PACKS'].includes(u)) return 'PACK';
  if (['BTL', 'BOTTLE', 'BOTTLES'].includes(u)) return 'BOTTLE';
  if (['DOZ', 'DOZEN'].includes(u)) return 'DOZEN';
  if (['M', 'MTR', 'METER', 'METERS', 'METRE', 'METRES'].includes(u)) return 'METRE';
  if (['FT', 'FEET', 'FOOT'].includes(u)) return 'FOOT';
  if (['COIL', 'COILS', 'ROLL', 'ROLLS'].includes(u)) return 'COIL';
  if (['SET', 'SETS', 'KIT', 'KITS'].includes(u)) return 'SET';
  if (['KW', 'KILOWATT', 'KILOWATTS'].includes(u)) return 'KW';
  if (['YD', 'YARD', 'YARDS'].includes(u)) return 'YARD';
  return u.slice(0, 16);
}

function parseCleanMoneyNumber(raw: string): { ok: boolean; empty: boolean; value: number } {
  const trimmed = (raw ?? '').toString().trim();
  if (!trimmed) return { ok: true, empty: true, value: 0 };
  const cleaned = trimmed
    .replace(/^(pkr|rs\.?|usd|\$)\s*/i, '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) {
    return { ok: false, empty: false, value: NaN };
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return { ok: false, empty: false, value: NaN };
  return { ok: true, empty: false, value: num };
}

function parseCleanQuantityNumber(raw: string, defaultVal: number): { ok: boolean; empty: boolean; value: number } {
  const trimmed = (raw ?? '').toString().trim();
  if (!trimmed) return { ok: true, empty: true, value: defaultVal };
  const cleaned = trimmed.replace(/,/g, '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
    return { ok: false, empty: false, value: NaN };
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return { ok: false, empty: false, value: NaN };
  return { ok: true, empty: false, value: num };
}

export class BulkProductImportService {
  private db: DatabaseSync;
  private productRepo: ProductRepository;

  constructor(db: DatabaseSync, productRepo: ProductRepository) {
    this.db = db;
    this.productRepo = productRepo;
  }

  private resolveEffectiveStoreId(storeId?: string): string {
    if (storeId) {
      const exists = this.db.prepare('SELECT id FROM stores WHERE id = ?').get(storeId) as any;
      if (exists?.id) return exists.id;
    }
    const latest = this.db.prepare('SELECT id FROM stores ORDER BY created_at DESC LIMIT 1').get() as any;
    return latest?.id || storeId || 'store_default';
  }

  public previewRows(
    inputRows: NormalizedImportProductRow[],
    options: BulkImportPreviewOptions = {}
  ): BulkImportPreviewSummary {
    const effectiveStoreId = this.resolveEffectiveStoreId(options.storeId);
    const duplicateStrategy: DuplicateHandlingStrategy = options.duplicateStrategy || 'REJECT_DUPLICATES';
    const autoGenerateMissingBarcode = Boolean(options.autoGenerateMissingBarcode);

    // Preload existing barcodes & SKUs in this store (and global active SKUs) for O(1) uniqueness checks
    const existingProducts = this.db.prepare(`
      SELECT p.id, p.store_id, p.name, p.sku, p.barcode, COALESCE(il.current_stock, 0) as current_stock
      FROM products p
      LEFT JOIN inventory_levels il ON p.id = il.product_id AND il.variant_id IS NULL AND il.store_id = p.store_id
      WHERE p.is_active = 1
    `).all() as any[];

    const existingVariants = this.db.prepare(`
      SELECT pv.id, pv.product_id, pv.sku, pv.barcode, pv.variant_name, p.name as parent_name, p.store_id,
             COALESCE(il.current_stock, 0) as current_stock
      FROM product_variants pv
      JOIN products p ON pv.product_id = p.id
      LEFT JOIN inventory_levels il ON pv.product_id = il.product_id AND pv.id = il.variant_id AND il.store_id = p.store_id
      WHERE pv.is_active = 1 AND p.is_active = 1
    `).all() as any[];

    const storeBarcodeMap = new Map<string, { id: string; name: string; sku: string; barcode: string; currentStock: number; isVariant?: boolean }>();
    const storeSkuMap = new Map<string, { id: string; name: string; sku: string; barcode: string; currentStock: number; isVariant?: boolean }>();
    const globalSkuSet = new Set<string>();

    for (const p of existingProducts) {
      const skuUpper = String(p.sku || '').trim().toUpperCase();
      if (skuUpper) globalSkuSet.add(skuUpper);
      if (p.store_id === effectiveStoreId) {
        const bc = String(p.barcode || '').trim();
        const entry = {
          id: p.id,
          name: p.name,
          sku: p.sku,
          barcode: bc,
          currentStock: Number(p.current_stock || 0),
          isVariant: false
        };
        if (bc) storeBarcodeMap.set(bc.toUpperCase(), entry);
        if (skuUpper) storeSkuMap.set(skuUpper, entry);
      }
    }

    for (const v of existingVariants) {
      const vSkuUpper = String(v.sku || '').trim().toUpperCase();
      if (vSkuUpper) globalSkuSet.add(vSkuUpper);
      if (v.store_id === effectiveStoreId) {
        const vBc = String(v.barcode || '').trim();
        const entry = {
          id: v.product_id,
          name: `${v.parent_name} (${v.variant_name})`,
          sku: v.sku,
          barcode: vBc,
          currentStock: Number(v.current_stock || 0),
          isVariant: true
        };
        if (vBc && !storeBarcodeMap.has(vBc.toUpperCase())) storeBarcodeMap.set(vBc.toUpperCase(), entry);
        if (vSkuUpper && !storeSkuMap.has(vSkuUpper)) storeSkuMap.set(vSkuUpper, entry);
      }
    }

    const seenBatchBarcodes = new Map<string, number>();
    const seenBatchSkus = new Map<string, number>();

    let validNewCount = 0;
    let validUpdateCount = 0;
    let duplicateCount = 0;
    let invalidCount = 0;

    const results: ValidatedImportRowResult[] = inputRows.map((rawRow, idx) => {
      const rowNumber = rawRow.rowNumber || idx + 2;
      const row: NormalizedImportProductRow = {
        rowId: rawRow.rowId || `imp_row_${rowNumber}_${idx}`,
        rowNumber,
        barcode: (rawRow.barcode ?? '').toString().trim(),
        sku: (rawRow.sku ?? '').toString().trim(),
        name: (rawRow.name ?? '').toString().trim(),
        urduName: (rawRow.urduName ?? '').toString().trim(),
        categoryName: (rawRow.categoryName ?? '').toString().trim(),
        brandName: (rawRow.brandName ?? '').toString().trim(),
        unit: (rawRow.unit ?? '').toString().trim(),
        costPrice: (rawRow.costPrice ?? '').toString().trim(),
        sellingPrice: (rawRow.sellingPrice ?? '').toString().trim(),
        wholesalePrice: (rawRow.wholesalePrice ?? '').toString().trim(),
        stockQty: (rawRow.stockQty ?? '').toString().trim(),
        lowStockThreshold: (rawRow.lowStockThreshold ?? '').toString().trim(),
        rackLocation: (rawRow.rackLocation ?? '').toString().trim(),
        description: (rawRow.description ?? '').toString().trim(),
        fabric: (rawRow.fabric ?? '').toString().trim()
      };

      const errors: string[] = [];
      const warnings: string[] = [];

      // 1. Product Name validation
      if (!row.name) {
        errors.push('Product Name is required.');
      } else if (row.name.length > 180) {
        errors.push('Product Name must be 180 characters or fewer.');
      }

      // 2. Barcode validation
      let resolvedBarcode = row.barcode;
      if (resolvedBarcode) {
        if (/^[-+]?\d+(\.\d+)?e[+-]?\d+$/i.test(resolvedBarcode)) {
          errors.push(`Barcode "${resolvedBarcode}" was truncated by Excel scientific notation. Format column as Text and enter full digits.`);
        } else if (resolvedBarcode.length < 3 || resolvedBarcode.length > 64) {
          errors.push('Barcode must be between 3 and 64 characters.');
        } else if (/[\r\n\t]/.test(resolvedBarcode)) {
          errors.push('Barcode contains invalid whitespace characters.');
        }
      } else if (autoGenerateMissingBarcode) {
        let candidate = '';
        do {
          candidate = `8964${Math.floor(10000000 + Math.random() * 90000000).toString().slice(0, 8)}`;
        } while (storeBarcodeMap.has(candidate) || seenBatchBarcodes.has(candidate));
        resolvedBarcode = candidate;
        warnings.push(`Auto-generated barcode ${resolvedBarcode}.`);
      } else {
        errors.push('Barcode is required.');
      }

      // 3. SKU resolution & validation
      let resolvedSku = row.sku;
      if (!resolvedSku) {
        const suffix = resolvedBarcode ? resolvedBarcode.replace(/[^A-Za-z0-9]/g, '').slice(-6) : `${idx + 1}`.padStart(4, '0');
        let candidateSku = `SKU-${suffix}-${(idx + 1).toString().padStart(2, '0')}`.toUpperCase();
        if (globalSkuSet.has(candidateSku) || seenBatchSkus.has(candidateSku)) {
          candidateSku = `SKU-${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
        }
        resolvedSku = candidateSku;
      }

      // 4. Selling, Purchase & Wholesale Price validation
      const sellParsed = parseCleanMoneyNumber(row.sellingPrice);
      if (sellParsed.empty) {
        errors.push('Selling Price is required.');
      } else if (!sellParsed.ok || sellParsed.value < 0) {
        errors.push(`Invalid Selling Price "${row.sellingPrice}" (must be a non-negative number).`);
      }

      const costParsed = parseCleanMoneyNumber(row.costPrice);
      if (!costParsed.ok || costParsed.value < 0) {
        errors.push(`Invalid Purchase Price "${row.costPrice}" (must be a non-negative number).`);
      }

      const wholesaleParsed = parseCleanMoneyNumber(row.wholesalePrice);
      if (!wholesaleParsed.ok || wholesaleParsed.value < 0) {
        errors.push(`Invalid Wholesale Price "${row.wholesalePrice}" (must be a non-negative number).`);
      }

      if (
        sellParsed.ok &&
        !sellParsed.empty &&
        costParsed.ok &&
        !costParsed.empty &&
        costParsed.value > sellParsed.value &&
        sellParsed.value > 0
      ) {
        warnings.push('Purchase Price is higher than Selling Price (negative margin).');
      }

      // 5. Stock Quantity & Low Stock Alert validation
      const stockParsed = parseCleanQuantityNumber(row.stockQty, 0);
      if (!stockParsed.ok || stockParsed.value < 0) {
        errors.push(`Invalid Stock Quantity "${row.stockQty}" (must be a non-negative number).`);
      }

      const lowStockParsed = parseCleanQuantityNumber(row.lowStockThreshold, 10);
      if (!lowStockParsed.ok || lowStockParsed.value < 0) {
        errors.push(`Invalid Low Stock Alert "${row.lowStockThreshold}" (must be a non-negative number).`);
      }

      const normalizedUnit = normalizeProductUnit(row.unit);
      if (normalizedUnit === 'PIECE' && !Number.isInteger(stockParsed.ok ? stockParsed.value : 0)) {
        warnings.push('Fractional stock quantity provided for PIECE unit.');
      }

      // 6. Intra-file / Intra-batch duplicate checks
      let isDuplicate = false;
      if (resolvedBarcode && !/^[-+]?\d+(\.\d+)?e[+-]?\d+$/i.test(resolvedBarcode)) {
        const bcKey = resolvedBarcode.toUpperCase();
        const prevRow = seenBatchBarcodes.get(bcKey);
        if (prevRow !== undefined) {
          isDuplicate = true;
          errors.push(`Duplicate barcode "${resolvedBarcode}" already appears on Row ${prevRow} in this batch.`);
        } else {
          seenBatchBarcodes.set(bcKey, rowNumber);
        }
      }

      if (row.sku) {
        const skuKey = row.sku.toUpperCase();
        const prevSkuRow = seenBatchSkus.get(skuKey);
        if (prevSkuRow !== undefined) {
          isDuplicate = true;
          errors.push(`Duplicate SKU "${row.sku}" already appears on Row ${prevSkuRow} in this batch.`);
        } else {
          seenBatchSkus.set(skuKey, rowNumber);
        }
      }

      // 7. Existing Database Barcode / SKU uniqueness check
      let existingMatch =
        (resolvedBarcode ? storeBarcodeMap.get(resolvedBarcode.toUpperCase()) : undefined) ||
        (row.sku ? storeSkuMap.get(row.sku.toUpperCase()) : undefined);

      let status: ValidatedImportRowResult['status'] = 'VALID_NEW';

      if (errors.length > 0) {
        status = isDuplicate ? 'DUPLICATE' : 'INVALID';
      } else if (existingMatch) {
        if (duplicateStrategy === 'UPDATE_EXISTING' && !existingMatch.isVariant) {
          status = 'VALID_UPDATE';
          warnings.push(
            `Matches existing product "${existingMatch.name}" (Current Stock: ${existingMatch.currentStock}) — will update details & stock.`
          );
        } else {
          status = 'DUPLICATE';
          isDuplicate = true;
          errors.push(
            `Barcode/SKU already exists in catalog: "${existingMatch.name}" (Barcode: ${existingMatch.barcode}, SKU: ${existingMatch.sku}, Stock: ${existingMatch.currentStock}).`
          );
        }
      }

      if (status === 'VALID_NEW') validNewCount++;
      else if (status === 'VALID_UPDATE') validUpdateCount++;
      else if (status === 'DUPLICATE') duplicateCount++;
      else invalidCount++;

      return {
        rowId: row.rowId,
        rowNumber,
        status,
        row,
        parsedValues: {
          costPriceCents: costParsed.ok ? Math.round(costParsed.value * 100) : 0,
          sellingPriceCents: sellParsed.ok ? Math.round(sellParsed.value * 100) : 0,
          wholesalePriceCents: wholesaleParsed.ok ? Math.round(wholesaleParsed.value * 100) : 0,
          stockQty: stockParsed.ok ? Number(stockParsed.value) : 0,
          lowStockThreshold: lowStockParsed.ok ? Math.round(lowStockParsed.value) : 10,
          normalizedUnit,
          resolvedBarcode,
          resolvedSku
        },
        errors,
        warnings,
        existingProduct: existingMatch
      };
    });

    return {
      totalRows: results.length,
      validNewCount,
      validUpdateCount,
      duplicateCount,
      invalidCount,
      readyToCommitCount: validNewCount + validUpdateCount,
      rows: results
    };
  }

  public commitRows(
    inputRows: NormalizedImportProductRow[],
    options: BulkImportCommitOptions = {}
  ): BulkImportCommitResult {
    const effectiveStoreId = this.resolveEffectiveStoreId(options.storeId);
    const duplicateStockMode: DuplicateStockMode = options.duplicateStockMode || 'ADD_TO_EXISTING';
    const preview = this.previewRows(inputRows, { ...options, storeId: effectiveStoreId });

    // Cache existing categories & brands by lower-cased name for fast auto-resolution/creation
    const categoryByName = new Map<string, string>();
    for (const c of this.productRepo.getCategories(effectiveStoreId)) {
      if (c?.name) categoryByName.set(String(c.name).trim().toLowerCase(), c.id);
    }

    const brandByName = new Map<string, string>();
    for (const b of this.productRepo.getBrands(effectiveStoreId)) {
      if (b?.name) brandByName.set(String(b.name).trim().toLowerCase(), b.id);
    }

    const validUser =
      options.userId ||
      (this.db.prepare('SELECT id FROM users WHERE store_id = ? ORDER BY is_active DESC LIMIT 1').get(effectiveStoreId) as any)?.id ||
      (this.db.prepare('SELECT id FROM users ORDER BY is_active DESC LIMIT 1').get() as any)?.id ||
      null;

    const succeeded: BulkImportCommitResult['succeeded'] = [];
    const failed: ValidatedImportRowResult[] = [];
    let createdCount = 0;
    let updatedCount = 0;

    for (let i = 0; i < preview.rows.length; i++) {
      const item = preview.rows[i];
      if (item.status !== 'VALID_NEW' && item.status !== 'VALID_UPDATE') {
        failed.push(item);
        continue;
      }

      const spName = `sp_bulk_prod_${i}`;
      this.db.exec(`SAVEPOINT ${spName};`);
      try {
        // Resolve or auto-create Category
        let categoryId: string | undefined = undefined;
        if (item.row.categoryName) {
          const catKey = item.row.categoryName.toLowerCase();
          categoryId = categoryByName.get(catKey);
          if (!categoryId) {
            const createdCat = this.productRepo.createCategory({
              storeId: effectiveStoreId,
              name: item.row.categoryName
            });
            categoryId = createdCat.id;
            categoryByName.set(catKey, createdCat.id);
          }
        }

        // Resolve or auto-create Brand
        let brandId: string | undefined = undefined;
        if (item.row.brandName) {
          const brandKey = item.row.brandName.toLowerCase();
          brandId = brandByName.get(brandKey);
          if (!brandId) {
            const createdBrand = this.productRepo.createBrand({
              storeId: effectiveStoreId,
              name: item.row.brandName
            });
            brandId = createdBrand.id;
            brandByName.set(brandKey, createdBrand.id);
          }
        }

        if (item.status === 'VALID_NEW') {
          const createdProduct = this.productRepo.createProduct({
            storeId: effectiveStoreId,
            name: item.row.name,
            urduName: item.row.urduName || undefined,
            sku: item.parsedValues.resolvedSku,
            barcode: item.parsedValues.resolvedBarcode,
            categoryId,
            brandId,
            unit: item.parsedValues.normalizedUnit as any,
            costPriceCents: item.parsedValues.costPriceCents,
            sellingPriceCents: item.parsedValues.sellingPriceCents,
            wholesalePriceCents: item.parsedValues.wholesalePriceCents > 0 ? item.parsedValues.wholesalePriceCents : undefined,
            initialStock: item.parsedValues.stockQty,
            lowStockThreshold: item.parsedValues.lowStockThreshold,
            rackLocation: item.row.rackLocation || undefined,
            description: item.row.description || undefined,
            fabric: item.row.fabric || undefined,
            isWeighingScale: item.parsedValues.normalizedUnit === 'KG'
          });
          this.db.exec(`RELEASE SAVEPOINT ${spName};`);
          createdCount++;
          succeeded.push({
            rowId: item.rowId,
            rowNumber: item.rowNumber,
            action: 'CREATED',
            product: createdProduct
          });
        } else if (item.status === 'VALID_UPDATE' && item.existingProduct) {
          const targetId = item.existingProduct.id;
          const now = new Date().toISOString();

          // Update product metadata & prices
          this.productRepo.updateProduct(targetId, {
            name: item.row.name,
            urduName: item.row.urduName ? item.row.urduName : undefined,
            categoryId,
            brandId,
            unit: item.parsedValues.normalizedUnit as any,
            costPriceCents: item.row.costPrice !== '' ? item.parsedValues.costPriceCents : undefined,
            sellingPriceCents: item.parsedValues.sellingPriceCents,
            wholesalePriceCents: item.row.wholesalePrice !== '' ? item.parsedValues.wholesalePriceCents : undefined,
            lowStockThreshold: item.row.lowStockThreshold !== '' ? item.parsedValues.lowStockThreshold : undefined,
            rackLocation: item.row.rackLocation ? item.row.rackLocation : undefined,
            description: item.row.description ? item.row.description : undefined,
            fabric: item.row.fabric ? item.row.fabric : undefined
          });

          // Apply stock update if stockQty column was provided
          if (item.row.stockQty !== '') {
            const invRow = this.db.prepare(`
              SELECT id, current_stock FROM inventory_levels
              WHERE store_id = ? AND product_id = ? AND variant_id IS NULL
            `).get(effectiveStoreId, targetId) as any;

            const prevStock = invRow ? Number(invRow.current_stock || 0) : 0;
            const nextStock =
              duplicateStockMode === 'ADD_TO_EXISTING'
                ? prevStock + item.parsedValues.stockQty
                : item.parsedValues.stockQty;
            const deltaQty = Number((nextStock - prevStock).toFixed(3));

            if (invRow) {
              this.db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(
                nextStock,
                now,
                invRow.id
              );
            } else {
              this.db.prepare(`
                INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
                VALUES (?, ?, ?, NULL, ?, ?, 20, ?)
              `).run(
                `inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
                effectiveStoreId,
                targetId,
                nextStock,
                item.parsedValues.lowStockThreshold,
                now
              );
            }

            if (deltaQty !== 0) {
              const refId = `bimp_${crypto.randomUUID().replace(/-/g, '').substring(0, 14)}`;
              const reason =
                options.source === 'BARCODE_SCANNER'
                  ? 'Bulk Barcode Scanner Stock Update'
                  : 'Bulk File Import Stock Update';
              if (validUser) {
                this.db.prepare(`
                  INSERT INTO inventory_movements (
                    id, store_id, product_id, variant_id, type, quantity,
                    balance_after, unit_cost_cents, reference_id, reason, user_id, created_at
                  ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
                `).run(
                  `mov_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
                  effectiveStoreId,
                  targetId,
                  deltaQty > 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
                  deltaQty,
                  nextStock,
                  item.parsedValues.costPriceCents,
                  refId,
                  reason,
                  validUser,
                  now
                );
              }

              this.db.prepare(`
                INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
                VALUES (?, 'INVENTORY_DELTA', ?, 'DELTA', ?, ?, 0, NULL, ?, ?)
              `).run(
                `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
                targetId,
                JSON.stringify({
                  storeId: effectiveStoreId,
                  productId: targetId,
                  variantId: null,
                  deltaQty,
                  newStock: nextStock,
                  reason,
                  referenceId: refId
                }),
                SyncStatus.PENDING,
                now,
                now
              );

              // Also emit refreshed PRODUCT snapshot with updated currentStock
              const refreshedForSync = this.productRepo.getById(targetId);
              if (refreshedForSync) {
                this.db.prepare(`
                  INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
                  VALUES (?, 'PRODUCT', ?, ?, ?, ?, 0, NULL, ?, ?)
                `).run(
                  `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
                  targetId,
                  SyncChangeType.UPDATE,
                  JSON.stringify({
                    ...refreshedForSync,
                    id: targetId,
                    storeId: effectiveStoreId,
                    updatedAt: now
                  }),
                  SyncStatus.PENDING,
                  now,
                  now
                );
              }
            }
          }

          const finalUpdated = this.productRepo.getById(targetId)!;
          this.db.exec(`RELEASE SAVEPOINT ${spName};`);
          updatedCount++;
          succeeded.push({
            rowId: item.rowId,
            rowNumber: item.rowNumber,
            action: 'UPDATED',
            product: finalUpdated
          });
        }
      } catch (err: any) {
        try {
          this.db.exec(`ROLLBACK TO SAVEPOINT ${spName};`);
          this.db.exec(`RELEASE SAVEPOINT ${spName};`);
        } catch {
          // ignore
        }
        failed.push({
          ...item,
          status: 'INVALID',
          errors: [...item.errors, err?.message || 'Database error while saving product row.']
        });
      }
    }

    return {
      totalSubmitted: preview.rows.length,
      succeededCount: succeeded.length,
      createdCount,
      updatedCount,
      failedCount: failed.length,
      succeeded,
      failed
    };
  }
}

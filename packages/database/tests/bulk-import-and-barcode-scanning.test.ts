import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DatabaseManager } from '../src/connection.ts';
import { ProductRepository } from '../src/repositories/product.repository.ts';
import { InventoryRepository } from '../src/repositories/inventory.repository.ts';
import { SaleRepository } from '../src/repositories/sale.repository.ts';
import { ShiftRepository } from '../src/repositories/shift.repository.ts';
import { SettingsRepository } from '../src/repositories/settings.repository.ts';
import {
  parseSpreadsheetBuffer,
  generateSampleProductTemplateXlsx,
  generateSampleProductTemplateCsv,
  buildBiff8XlsBuffer
} from '../src/services/spreadsheet-codec.ts';
import {
  autoMapProductColumns,
  mapRawRowsToNormalizedProductRows
} from '../src/services/bulk-product-import.ts';
import { BarcodeParser, CartEngine } from '../../domain/src/index.ts';
import { PaymentMethod } from '../../shared-types/src/index.ts';

describe('Bulk Product Entry, Spreadsheet Import (.xlsx/.xls/.csv) & Barcode Scanning System', () => {
  it('1. Generates & parses standards-compliant .xlsx and .csv sample templates with 13-digit barcodes intact', () => {
    const xlsxBuf = generateSampleProductTemplateXlsx('GROCERY');
    assert.ok(xlsxBuf.length > 500, 'Generated .xlsx workbook should be non-empty');
    assert.strictEqual(xlsxBuf[0], 0x50); // 'P'
    assert.strictEqual(xlsxBuf[1], 0x4b); // 'K'

    const parsedXlsx = parseSpreadsheetBuffer(xlsxBuf, 'Billmate_Product_Import_Sample.xlsx');
    assert.strictEqual(parsedXlsx.format, 'XLSX');
    assert.strictEqual(parsedXlsx.rows.length, 3);
    assert.strictEqual(parsedXlsx.rows[0].values['Barcode'], '8964000100101');
    assert.strictEqual(parsedXlsx.rows[0].values['Product Name'], 'Super Kernel Basmati Rice 5kg');
    assert.strictEqual(parsedXlsx.rows[0].values['Selling Price'], '1750');
    assert.strictEqual(parsedXlsx.rows[0].values['Stock Quantity'], '45');

    const mapping = autoMapProductColumns(parsedXlsx.headers);
    assert.strictEqual(mapping.barcode, 'Barcode');
    assert.strictEqual(mapping.sku, 'SKU');
    assert.strictEqual(mapping.name, 'Product Name');
    assert.strictEqual(mapping.costPrice, 'Purchase Price');
    assert.strictEqual(mapping.sellingPrice, 'Selling Price');
    assert.strictEqual(mapping.stockQty, 'Stock Quantity');

    const csvText = generateSampleProductTemplateCsv('PHARMACY');
    const parsedCsv = parseSpreadsheetBuffer(Buffer.from(csvText, 'utf8'), 'sample.csv');
    assert.strictEqual(parsedCsv.format, 'CSV');
    assert.strictEqual(parsedCsv.rows.length, 3);
    assert.strictEqual(parsedCsv.rows[0].values['Barcode'], '8964001100101');
    assert.strictEqual(parsedCsv.rows[0].values['Product Name'], 'Panadol Extra 500mg Strip');
  });

  it('2. Parses legacy binary OLE2 BIFF8 .xls and SpreadsheetML XML .xls files with fuzzy vendor headers', () => {
    const biff8Buf = buildBiff8XlsBuffer(
      'VendorSheet',
      ['Item Barcode', 'Article Code', 'Item Title', 'Department', 'Trade Price', 'MRP', 'Opening Stock', 'UOM'],
      [
        ['8964555000111', 'ART-501', 'Organic Olive Oil 500ml', 'Cooking Oils', 980, 1350, 32, 'btl'],
        ['8964555000222', 'ART-502', 'Himalayan Pink Salt 1kg', 'Spices', 110, 190, 85, 'pkt']
      ]
    );

    const parsedBiff = parseSpreadsheetBuffer(biff8Buf, 'vendor_catalog.xls');
    assert.strictEqual(parsedBiff.format, 'XLS_BIFF8');
    assert.strictEqual(parsedBiff.sheetName, 'VendorSheet');
    assert.strictEqual(parsedBiff.rows.length, 2);
    assert.strictEqual(parsedBiff.rows[0].values['Item Barcode'], '8964555000111');
    assert.strictEqual(parsedBiff.rows[0].values['MRP'], '1350');

    const autoMap = autoMapProductColumns(parsedBiff.headers);
    assert.strictEqual(autoMap.barcode, 'Item Barcode');
    assert.strictEqual(autoMap.sku, 'Article Code');
    assert.strictEqual(autoMap.name, 'Item Title');
    assert.strictEqual(autoMap.categoryName, 'Department');
    assert.strictEqual(autoMap.costPrice, 'Trade Price');
    assert.strictEqual(autoMap.sellingPrice, 'MRP');
    assert.strictEqual(autoMap.stockQty, 'Opening Stock');
    assert.strictEqual(autoMap.unit, 'UOM');

    // Also test Excel 2003 XML SpreadsheetML (.xls) with sparse ss:Index cells
    const xmlXls = `<?xml version="1.0"?>
      <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
        <Worksheet ss:Name="InventoryExport">
          <Table>
            <Row>
              <Cell><Data ss:Type="String">EAN</Data></Cell>
              <Cell><Data ss:Type="String">Title</Data></Cell>
              <Cell><Data ss:Type="String">Category</Data></Cell>
              <Cell><Data ss:Type="String">Retail Price</Data></Cell>
              <Cell><Data ss:Type="String">Qty</Data></Cell>
            </Row>
            <Row>
              <Cell><Data ss:Type="String">8964777000999</Data></Cell>
              <Cell><Data ss:Type="String">Green Cardamom 100g</Data></Cell>
              <Cell ss:Index="4"><Data ss:Type="Number">890</Data></Cell>
              <Cell><Data ss:Type="Number">18</Data></Cell>
            </Row>
          </Table>
        </Worksheet>
      </Workbook>`;

    const parsedXmlXls = parseSpreadsheetBuffer(Buffer.from(xmlXls, 'utf8'), 'erp_export.xls');
    assert.strictEqual(parsedXmlXls.format, 'XLS_XML');
    assert.strictEqual(parsedXmlXls.rows.length, 1);
    assert.strictEqual(parsedXmlXls.rows[0].values['EAN'], '8964777000999');
    assert.strictEqual(parsedXmlXls.rows[0].values['Category'], '');
    assert.strictEqual(parsedXmlXls.rows[0].values['Retail Price'], '890');
    assert.strictEqual(parsedXmlXls.rows[0].values['Qty'], '18');
  });

  it('3. Validates required fields, intra-file & DB duplicate barcodes, partial import, inline error correction & re-import', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const rawDb = dbManager.getRawDb();
    const productRepo = new ProductRepository(rawDb);
    const storeId = 'store_lahore_main';

    // Pre-create one existing product to test DB barcode duplicate prevention
    const existingProd = productRepo.createProduct({
      storeId,
      name: 'Existing Shan Biryani Masala',
      sku: 'SHAN-BIR-01',
      barcode: '8964000555111',
      costPriceCents: 11000,
      sellingPriceCents: 15000,
      initialStock: 30
    });

    const csvWithMixedValidDuplicateAndInvalid = [
      'Barcode,SKU,Product Name,Category,Unit,Purchase Price,Selling Price,Stock Quantity',
      '="8964888100001",IMP-001,"Imported Honey, Pure 500g",Organic Honey,btl,"PKR 1,100",1550,24',
      '8964888100002,IMP-002,Cold Pressed Almond Oil,Organic Oils,BOTTLE,850,1250,15',
      '8964888100001,IMP-003,Intra-File Duplicate Barcode Item,Organic Honey,PIECE,500,700,10',
      '8964000555111,IMP-004,DB Duplicate Shan Barcode,Spices,PACK,110,160,20',
      '8964888100005,IMP-005,,Spices,PACK,200,-50,10',
      '8.96488E+12,IMP-006,Scientific Notation Corrupted Item,General,PIECE,100,180,12'
    ].join('\r\n');

    const parsed = parseSpreadsheetBuffer(Buffer.from(csvWithMixedValidDuplicateAndInvalid, 'utf8'), 'mixed_import.csv');
    const mapping = autoMapProductColumns(parsed.headers);
    const normalizedRows = mapRawRowsToNormalizedProductRows(parsed.rows, mapping);

    // Step A: Preview validation
    const preview = productRepo.previewBulkImport(normalizedRows, {
      storeId,
      duplicateStrategy: 'REJECT_DUPLICATES'
    });

    assert.strictEqual(preview.totalRows, 6);
    assert.strictEqual(preview.validNewCount, 2);
    assert.strictEqual(preview.duplicateCount, 2);
    assert.strictEqual(preview.invalidCount, 2);
    assert.strictEqual(preview.readyToCommitCount, 2);

    // Check specific error messages
    assert.ok(preview.rows[2].errors.some((e) => e.includes('Duplicate barcode')));
    assert.ok(preview.rows[3].errors.some((e) => e.includes('Existing Shan Biryani Masala')));
    assert.ok(preview.rows[4].errors.some((e) => e.includes('Product Name is required')));
    assert.ok(preview.rows[4].errors.some((e) => e.includes('Invalid Selling Price')));
    assert.ok(preview.rows[5].errors.some((e) => e.includes('scientific notation')));

    // Step B: Commit batch — valid rows save immediately, failed rows are isolated cleanly
    const commit1 = productRepo.commitBulkImport(normalizedRows, {
      storeId,
      duplicateStrategy: 'REJECT_DUPLICATES',
      source: 'FILE_IMPORT'
    });

    assert.strictEqual(commit1.succeededCount, 2);
    assert.strictEqual(commit1.createdCount, 2);
    assert.strictEqual(commit1.failedCount, 4);

    // Verify Honey & Almond Oil exist in catalog with normalized unit & auto-created categories
    const honey = productRepo.findByBarcode('8964888100001', storeId);
    assert.ok(honey);
    assert.strictEqual(honey?.name, 'Imported Honey, Pure 500g');
    assert.strictEqual(honey?.unit, 'BOTTLE');
    assert.strictEqual(honey?.costPriceCents, 110000);
    assert.strictEqual(honey?.sellingPriceCents, 155000);
    assert.strictEqual(honey?.currentStock, 24);
    assert.strictEqual((honey as any).categoryName, 'Organic Honey');

    // Existing DB product must remain untouched in REJECT_DUPLICATES mode
    const untouchedExisting = productRepo.getById(existingProd.id)!;
    assert.strictEqual(untouchedExisting.currentStock, 30);
    assert.strictEqual(untouchedExisting.sellingPriceCents, 15000);

    // Step C: User corrects the 2 invalid rows inline and re-imports ONLY those corrected rows
    const failedInvalidRows = commit1.failed
      .filter((f) => f.row.sku === 'IMP-005' || f.row.sku === 'IMP-006')
      .map((f) => ({ ...f.row }));

    failedInvalidRows[0].name = 'Kashmiri Red Chilli Powder 200g';
    failedInvalidRows[0].sellingPrice = '340';
    failedInvalidRows[1].barcode = '8964888100006';

    const reimportResult = productRepo.commitBulkImport(failedInvalidRows, {
      storeId,
      duplicateStrategy: 'REJECT_DUPLICATES',
      source: 'FILE_IMPORT'
    });

    assert.strictEqual(reimportResult.succeededCount, 2);
    assert.strictEqual(reimportResult.failedCount, 0);
    assert.strictEqual(productRepo.findByBarcode('8964888100005', storeId)?.name, 'Kashmiri Red Chilli Powder 200g');
    assert.strictEqual(productRepo.findByBarcode('8964888100006', storeId)?.currentStock, 12);

    // Step D: Test UPDATE_EXISTING mode (+20 restock & price update on Shan Biryani Masala)
    const updateExistingRes = productRepo.commitBulkImport(
      [
        {
          rowId: 'upd_1',
          rowNumber: 2,
          barcode: '8964000555111',
          sku: 'SHAN-BIR-01',
          name: 'Existing Shan Biryani Masala',
          urduName: '',
          categoryName: 'Spices',
          brandName: 'Shan',
          unit: 'PACK',
          costPrice: '115',
          sellingPrice: '165',
          wholesalePrice: '',
          stockQty: '20',
          lowStockThreshold: '10',
          rackLocation: '',
          description: '',
          fabric: ''
        }
      ],
      {
        storeId,
        duplicateStrategy: 'UPDATE_EXISTING',
        duplicateStockMode: 'ADD_TO_EXISTING',
        source: 'FILE_IMPORT'
      }
    );

    assert.strictEqual(updateExistingRes.succeededCount, 1);
    assert.strictEqual(updateExistingRes.updatedCount, 1);
    const updatedShan = productRepo.findByBarcode('8964000555111', storeId)!;
    assert.strictEqual(updatedShan.currentStock, 50); // 30 + 20 added
    assert.strictEqual(updatedShan.sellingPriceCents, 16500);

    dbManager.close();
  });

  it('4. Verifies end-to-end Barcode Scanner bulk entry -> POS repeated-scan billing -> stock deduction & inventory sync', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const rawDb = dbManager.getRawDb();
    const productRepo = new ProductRepository(rawDb);
    const inventoryRepo = new InventoryRepository(rawDb);
    const shiftRepo = new ShiftRepository(rawDb);
    const settingsRepo = new SettingsRepository(rawDb);
    const saleRepo = new SaleRepository(dbManager);
    const storeId = 'store_lahore_main';
    const storeCfg = settingsRepo.getSettings(storeId);
    const effectiveStoreTax =
      storeCfg?.defaultTaxRateId && Number(storeCfg?.defaultTaxRateBasisPoints || 0) > 0
        ? {
            rateBasisPoints: Number(storeCfg.defaultTaxRateBasisPoints),
            taxType: (storeCfg.defaultTaxType || 'TAX_EXCLUSIVE') as any
          }
        : { rateBasisPoints: 0, taxType: 'EXEMPT' as any };

    // 1. Bulk Barcode Scanner creates 3 products in one continuous scan batch (including 1 weighing-scale PLU item)
    const scannedBatchResult = productRepo.commitBulkImport(
      [
        {
          rowId: 'scan_1',
          rowNumber: 1,
          barcode: '8964999000111',
          sku: 'SCN-111',
          name: 'Nestle Milo Active-Go 400g',
          urduName: '',
          categoryName: 'Beverages',
          brandName: 'Nestle',
          unit: 'PACK',
          costPrice: '580',
          sellingPrice: '720',
          wholesalePrice: '',
          stockQty: '15',
          lowStockThreshold: '5',
          rackLocation: 'A-01',
          description: '',
          fabric: ''
        },
        {
          rowId: 'scan_2',
          rowNumber: 2,
          barcode: '8964999000222',
          sku: 'SCN-222',
          name: 'Colgate Total Charcoal 150g',
          urduName: '',
          categoryName: 'Personal Care',
          brandName: 'Colgate',
          unit: 'PIECE',
          costPrice: '260',
          sellingPrice: '350',
          wholesalePrice: '',
          stockQty: '25',
          lowStockThreshold: '8',
          rackLocation: 'B-04',
          description: '',
          fabric: ''
        },
        {
          rowId: 'scan_3',
          rowNumber: 3,
          barcode: '54321',
          sku: 'PLU-54321',
          name: 'Fresh Pistachios Loose (KG)',
          urduName: '',
          categoryName: 'Dry Fruits',
          brandName: '',
          unit: 'KG',
          costPrice: '3200',
          sellingPrice: '4000',
          wholesalePrice: '',
          stockQty: '10',
          lowStockThreshold: '2',
          rackLocation: 'DF-1',
          description: '',
          fabric: ''
        }
      ],
      {
        storeId,
        duplicateStrategy: 'REJECT_DUPLICATES',
        source: 'BARCODE_SCANNER'
      }
    );

    assert.strictEqual(scannedBatchResult.succeededCount, 3);
    assert.strictEqual(scannedBatchResult.failedCount, 0);

    // 2. Verify duplicate scan detection blocks accidental re-creation of an already-scanned barcode
    const dupCheck = productRepo.previewBulkImport(
      [
        {
          rowId: 'scan_dup',
          rowNumber: 1,
          barcode: '8964999000111',
          sku: 'SCN-DUP',
          name: 'Duplicate Milo',
          urduName: '',
          categoryName: 'Beverages',
          brandName: '',
          unit: 'PACK',
          costPrice: '580',
          sellingPrice: '720',
          wholesalePrice: '',
          stockQty: '5',
          lowStockThreshold: '5',
          rackLocation: '',
          description: '',
          fabric: ''
        }
      ],
      { storeId, duplicateStrategy: 'REJECT_DUPLICATES' }
    );
    assert.strictEqual(dupCheck.duplicateCount, 1);
    assert.strictEqual(dupCheck.readyToCommitCount, 0);

    // 3. Simulate POS Barcode Scanning workflow:
    // Cashier scans '8964999000111' THREE times, '8964999000222' ONCE, and weight-embedded scale label '2054321005009' (0.500 kg of PLU 54321!)
    const posScans = [
      '8964999000111',
      '8964999000111',
      '8964999000222',
      '8964999000111',
      '2054321005009'
    ];

    const posCart: any[] = [];
    for (const rawScan of posScans) {
      const parsed = BarcodeParser.parse(rawScan);
      const t0 = performance.now();
      const lookedUp = productRepo.findByBarcode(parsed.itemCode, storeId);
      const elapsedMs = performance.now() - t0;

      assert.ok(lookedUp, `POS barcode lookup must find product for scan ${rawScan}`);
      assert.ok(elapsedMs < 25, `Barcode lookup took ${elapsedMs.toFixed(2)}ms (expected < 25ms)`);

      const addQty =
        parsed.type === 'SCALE_WEIGHT_EMBEDDED' && parsed.embeddedWeightKg
          ? parsed.embeddedWeightKg
          : 1;

      const existingIdx = posCart.findIndex((line) => line.productId === lookedUp.id);
      if (existingIdx >= 0) {
        posCart[existingIdx].quantity = Number((posCart[existingIdx].quantity + addQty).toFixed(3));
      } else {
        posCart.push({
          id: `line_${posCart.length + 1}`,
          productId: lookedUp.id,
          name: lookedUp.name,
          sku: lookedUp.sku,
          barcode: lookedUp.barcode,
          quantity: addQty,
          unitCostCents: lookedUp.costPriceCents,
          unitPriceCents: lookedUp.sellingPriceCents,
          taxRate: effectiveStoreTax
        });
      }
    }

    // Repeated scans of Milo MUST aggregate into 1 cart line with quantity = 3 (never 3 duplicate lines!)
    assert.strictEqual(posCart.length, 3);
    const miloLine = posCart.find((l) => l.barcode === '8964999000111');
    const colgateLine = posCart.find((l) => l.barcode === '8964999000222');
    const pistachioLine = posCart.find((l) => l.barcode === '54321');
    assert.strictEqual(miloLine.quantity, 3);
    assert.strictEqual(colgateLine.quantity, 1);
    assert.strictEqual(pistachioLine.quantity, 0.5);

    // Verify CartEngine billing calculation matches SaleRepository 100% (Subtotal Rs. 4,510.00 + 18% store GST = Rs. 5,321.80)
    const calc = CartEngine.calculateCart(posCart);
    assert.strictEqual(calc.netSubtotalCents, 451000);
    assert.strictEqual(calc.grandTotalCents, 532180);
    assert.strictEqual(calc.payableCents, 532180);

    // 4. Settle POS Sale and verify stock deduction & movement ledger
    const shift = shiftRepo.openShift({
      storeId,
      registerId: 'REG-01',
      userId: 'user_cashier_01',
      openingFloatCents: 500000
    });

    const saleRes = saleRepo.createSale({
      storeId,
      registerId: 'REG-01',
      sessionId: shift.id,
      userId: 'user_cashier_01',
      items: posCart.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents
      })),
      payments: [{ method: PaymentMethod.CASH, amountCents: 600000 }]
    });

    assert.strictEqual(saleRes.sale.status, 'COMPLETED');
    assert.strictEqual(saleRes.sale.totalCents, 532180);
    assert.strictEqual(saleRes.changeDueCents, 67820); // PKR 6,000 paid - PKR 5,321.80 = PKR 678.20 change

    // Verify immediate inventory deductions
    const miloAfterSale = productRepo.findByBarcode('8964999000111', storeId)!;
    const colgateAfterSale = productRepo.findByBarcode('8964999000222', storeId)!;
    const pistachioAfterSale = productRepo.findByBarcode('54321', storeId)!;
    assert.strictEqual(miloAfterSale.currentStock, 12); // 15 - 3
    assert.strictEqual(colgateAfterSale.currentStock, 24); // 25 - 1
    assert.strictEqual(pistachioAfterSale.currentStock, 9.5); // 10 - 0.5

    // 5. Verify Inventory Adjustment updates reflect immediately in barcode search & catalog
    inventoryRepo.adjustStock({
      storeId,
      productId: miloAfterSale.id,
      quantityDelta: 8,
      reason: 'Shelf restock after audit',
      userId: 'user_admin_01'
    });

    const miloAfterAdjust = productRepo.findByBarcode('8964999000111', storeId)!;
    assert.strictEqual(miloAfterAdjust.currentStock, 20); // 12 + 8

    // 6. Verify Sync Outbox queued all new categories, brands, products, sales & stock deltas for multi-terminal sync
    const outboxCounts = rawDb.prepare(`
      SELECT entity_type, COUNT(*) as cnt
      FROM sync_outbox
      GROUP BY entity_type
    `).all() as Array<{ entity_type: string; cnt: number }>;
    const countByEntity = Object.fromEntries(outboxCounts.map((r) => [r.entity_type, r.cnt]));
    assert.ok((countByEntity['PRODUCT'] || 0) >= 3, 'All bulk-scanned products queued in sync_outbox');
    assert.ok((countByEntity['CATEGORY'] || 0) >= 2, 'Auto-created categories queued in sync_outbox');
    assert.ok((countByEntity['SALE'] || 0) >= 1, 'POS sale queued in sync_outbox');

    dbManager.close();
  });

  it('5. Resolves variant barcodes, 21... price-embedded scale barcodes, and prevents cross-branch stock row duplication', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const rawDb = dbManager.getRawDb();
    const productRepo = new ProductRepository(rawDb);
    const storeA = 'store_lahore_main';

    // Create a second store branch to verify inventory_levels JOIN never duplicates product rows
    rawDb.prepare(`
      INSERT INTO stores (id, name, code, vertical, address, city, created_at, updated_at)
      VALUES ('store_isb_branch', 'Islamabad Branch', 'ISB-02', 'GENERAL_RETAIL', 'F-7 Markaz', 'Islamabad', datetime('now'), datetime('now'))
    `).run();

    const deliMeat = productRepo.createProduct({
      storeId: storeA,
      name: 'Prime Beef Fillet (Scale Price Embedded)',
      sku: 'DELI-77777',
      barcode: '2177777000008',
      unit: 'KG' as any,
      costPriceCents: 18000,
      sellingPriceCents: 24000, // PKR 240.00 / kg (24,000 cents)
      initialStock: 20,
      isWeighingScale: true
    });

    // Insert an inventory_levels row for the same product_id under store_isb_branch to verify store-scoped JOIN
    rawDb.prepare(`
      INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
      VALUES ('inv_other_branch', 'store_isb_branch', ?, NULL, 999, 5, 10, datetime('now'))
    `).run(deliMeat.id);

    const listed = productRepo.listAll({ storeId: storeA, search: 'Prime Beef Fillet' });
    assert.strictEqual(listed.length, 1, 'Multi-branch inventory_levels must not duplicate product rows');
    assert.strictEqual(listed[0].currentStock, 20, 'Must read stock from the product owner store');

    // Scan 21... price-embedded barcode: itemCode = '77777', embeddedPriceCents = 12000 (PKR 120.00 -> 0.500 kg @ PKR 240/kg)
    const parsedPriceLabel = BarcodeParser.parse('2177777120004');
    assert.strictEqual(parsedPriceLabel.type, 'SCALE_PRICE_EMBEDDED');
    assert.strictEqual(parsedPriceLabel.itemCode, '77777');
    assert.strictEqual(parsedPriceLabel.embeddedPriceCents, 12000);

    const foundDeli = productRepo.findByBarcode(parsedPriceLabel.itemCode, storeA);
    assert.ok(foundDeli, '5-digit PLU extracted from 21... barcode must match scale product');
    assert.strictEqual(foundDeli?.id, deliMeat.id);
    const derivedWeightKg = Number(((parsedPriceLabel.embeddedPriceCents || 0) / foundDeli!.sellingPriceCents).toFixed(3));
    assert.strictEqual(derivedWeightKg, 0.5);

    dbManager.close();
  });
});

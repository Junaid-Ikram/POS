import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DatabaseManager } from '../src/connection.ts';
import { ProductRepository } from '../src/repositories/product.repository.ts';
import { UnitOfMeasure, TaxType } from '../../shared-types/src/index.ts';

describe('Database: Product Management & Catalog Operations (TSK-301)', () => {
  it('should create new product with initial stock level and sync outbox record', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const productRepo = new ProductRepository(dbManager.getRawDb());

    const created = productRepo.createProduct({
      storeId: 'store_lahore_main',
      name: 'Rooh Afza 800ml Bottle',
      urduName: 'روح افزاء ۸۰۰ ملی لٹر',
      sku: 'ROOH-AFZA-800',
      barcode: '8964000998877',
      unit: UnitOfMeasure.PIECE,
      costPriceCents: 35000,
      sellingPriceCents: 42000,
      minPriceCents: 40000,
      lowStockThreshold: 15,
      initialStock: 50
    });

    assert.ok(created.id.startsWith('prod_'));
    assert.strictEqual(created.name, 'Rooh Afza 800ml Bottle');
    assert.strictEqual(created.currentStock, 50);
    assert.strictEqual(created.costPriceCents, 35000);
    assert.strictEqual(created.sellingPriceCents, 42000);

    // Verify lookup by barcode
    const found = productRepo.findByBarcode('8964000998877');
    assert.ok(found);
    assert.strictEqual(found?.id, created.id);
    assert.strictEqual(found?.currentStock, 50);

    // Verify sync outbox record was written
    const outboxRow = dbManager.getRawDb().prepare('SELECT * FROM sync_outbox WHERE entity_id = ?').get(created.id) as any;
    assert.ok(outboxRow);
    assert.strictEqual(outboxRow.entity_type, 'PRODUCT');
    assert.strictEqual(outboxRow.change_type, 'INSERT');

    dbManager.close();
  });

  it('should create matrix variants and track independent stock levels', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const productRepo = new ProductRepository(dbManager.getRawDb());

    const created = productRepo.createProduct({
      storeId: 'store_lahore_main',
      name: 'Peshawari Chappal Handcrafted',
      urduName: 'پشاوری چپل',
      sku: 'CHAPPAL-PESH',
      barcode: '8964000112233',
      unit: UnitOfMeasure.PIECE,
      costPriceCents: 200000,
      sellingPriceCents: 350000,
      hasVariants: true,
      variants: [
        { sku: 'CHAPPAL-8-BLK', barcode: '8964000112234', variantName: 'Size 8 / Black', sellingPriceCents: 350000, initialStock: 5 },
        { sku: 'CHAPPAL-9-BRN', barcode: '8964000112235', variantName: 'Size 9 / Brown', sellingPriceCents: 370000, initialStock: 8 }
      ]
    });

    assert.ok(created);
    assert.strictEqual(created.variants?.length, 2);

    // Lookup variant directly by barcode
    const varFound = productRepo.findByBarcode('8964000112235');
    assert.ok(varFound);
    assert.strictEqual(varFound?.name, 'Peshawari Chappal Handcrafted (Size 9 / Brown)');
    assert.strictEqual(varFound?.sellingPriceCents, 370000);
    assert.strictEqual(varFound?.currentStock, 8);

    dbManager.close();
  });

  it('should update product pricing and details, and soft-delete/archive product', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const productRepo = new ProductRepository(dbManager.getRawDb());

    // Update MilkPak price
    const updated = productRepo.updateProduct('prod_milkpak_1l', {
      sellingPriceCents: 29500,
      costPriceCents: 24500,
      lowStockThreshold: 25
    });

    assert.strictEqual(updated.sellingPriceCents, 29500);
    assert.strictEqual(updated.costPriceCents, 24500);
    assert.strictEqual(updated.lowStockThreshold, 25);

    // Soft delete
    productRepo.deleteProduct('prod_milkpak_1l');
    const lookupAfterDelete = productRepo.findByBarcode('8964000123456');
    assert.strictEqual(lookupAfterDelete, null);

    dbManager.close();
  });

  it('should manage categories, brands, taxes, and filter low-stock alerts', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const productRepo = new ProductRepository(dbManager.getRawDb());

    // Add category
    const cat = productRepo.createCategory({
      storeId: 'store_lahore_main',
      name: 'Organic Honey & Herbs',
      urduName: 'خالص شہد اور جڑی بوٹیاں'
    });
    assert.ok(cat.id.startsWith('cat_'));

    // Add brand
    const brand = productRepo.createBrand({
      storeId: 'store_lahore_main',
      name: 'Marhaba Laboratories'
    });
    assert.ok(brand.id.startsWith('brand_'));

    // Add tax rule
    const tax = productRepo.createTaxRate({
      storeId: 'store_lahore_main',
      name: 'Special Sindh Luxury Tax 20%',
      rateBasisPoints: 2000,
      taxType: TaxType.TAX_EXCLUSIVE
    });
    assert.ok(tax.id.startsWith('tax_'));

    // Create a product with low stock (stock = 3, threshold = 10)
    productRepo.createProduct({
      storeId: 'store_lahore_main',
      name: 'Pure Sidr Honey 500g',
      sku: 'HONEY-SIDR-500',
      barcode: '8964000334455',
      unit: UnitOfMeasure.PIECE,
      costPriceCents: 150000,
      sellingPriceCents: 220000,
      lowStockThreshold: 10,
      initialStock: 3
    });

    // Check low stock products
    const lowStock = productRepo.getLowStockAlerts(10);
    assert.ok(Array.isArray(lowStock));
    assert.ok(lowStock.length > 0);
    const honey = lowStock.find((p) => p.sku === 'HONEY-SIDR-500');
    assert.ok(honey);
    assert.strictEqual(honey?.currentStock, 3);

    dbManager.close();
  });
});

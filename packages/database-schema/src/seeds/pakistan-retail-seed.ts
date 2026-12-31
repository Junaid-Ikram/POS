import * as crypto from 'node:crypto';
import type { SqliteDatabaseExecutor } from '../migrations/runner.ts';

function hashPin(pin: string, salt: string): string {
  return crypto.pbkdf2Sync(pin, salt, 10000, 32, 'sha256').toString('hex');
}

export function seedPakistanRetailDatabase(db: SqliteDatabaseExecutor): void {
  const now = new Date().toISOString();

  // 1. Seed Store
  const storeId = 'store_lahore_main';
  db.prepare(`
    INSERT OR IGNORE INTO stores (
      id, name, code, vertical, phone, address, city, currency, tax_registration_number, is_headquarters, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    storeId,
    'Al-Madina Super Mart & Pharmacy (Main Branch)',
    'LHR-MAIN-01',
    'GROCERY',
    '+92 42 35881234',
    'Main Boulevard, Gulberg III',
    'Lahore',
    'PKR',
    'TRN-9988776-5',
    1,
    now,
    now
  );

  // 1b. Seed Store Settings (Configurable Shift Mode: MULTIPLE_CASHIERS / SINGLE_DAILY / DISABLED)
  db.prepare(`
    INSERT OR IGNORE INTO store_settings (
      store_id, shift_mode, receipt_header, receipt_footer, enable_barcode_printing, default_tax_rate_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    storeId,
    'MULTIPLE_CASHIERS',
    'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ\nAl-Madina Super Mart & Pharmacy',
    'Thank you for your visit!\nExchange & Returns allowed within 3 days with receipt.\nSoftware by Billmate POS',
    1,
    'tax_gst_standard',
    now,
    now
  );

  // 2. Seed Dynamic Tax Rates (Federal GST, PRA Punjab, SRB Sindh, Exempt)
  const taxRates = [
    { id: 'tax_gst_standard', name: 'Federal FBR GST (18%)', code: 'GST_18', jurisdiction: 'Federal FBR', bps: 1800, type: 'TAX_EXCLUSIVE' },
    { id: 'tax_pra_services', name: 'Punjab Sales Tax PRA (16%)', code: 'PRA_16', jurisdiction: 'Punjab PRA', bps: 1600, type: 'TAX_INCLUSIVE' },
    { id: 'tax_srb_services', name: 'Sindh Sales Tax SRB (15%)', code: 'SRB_15', jurisdiction: 'Sindh SRB', bps: 1500, type: 'TAX_INCLUSIVE' },
    { id: 'tax_exempt', name: 'Zero-Rated / Tax Exempt (0%)', code: 'EXEMPT_0', jurisdiction: 'Federal / Provincial', bps: 0, type: 'EXEMPT' }
  ];

  for (const t of taxRates) {
    db.prepare(`
      INSERT OR IGNORE INTO tax_rates (id, name, code, jurisdiction, rate_basis_points, tax_type, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(t.id, t.name, t.code, t.jurisdiction, t.bps, t.type, now, now);
  }

  // 3. Seed Users (Development demo seed with random salt and force-pin-change flag)
  const adminSalt = crypto.randomBytes(16).toString('hex');
  const cashierSalt = crypto.randomBytes(16).toString('hex');

  db.prepare(`
    INSERT OR IGNORE INTO users (
      id, store_id, username, full_name, role, pin_hash, salt, requires_pin_change, is_initial_seed, permissions_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'user_admin_01',
    storeId,
    'admin',
    'Store Administrator',
    'ADMIN',
    hashPin('9988', adminSalt),
    adminSalt,
    1, // requires_pin_change
    1, // is_initial_seed
    JSON.stringify(['ALL']),
    now,
    now
  );

  db.prepare(`
    INSERT OR IGNORE INTO users (
      id, store_id, username, full_name, role, pin_hash, salt, requires_pin_change, is_initial_seed, permissions_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'user_cashier_01',
    storeId,
    'cashier1',
    'Hamza Cashier',
    'CASHIER',
    hashPin('1122', cashierSalt),
    cashierSalt,
    1,
    1,
    JSON.stringify(['SALE_CREATE', 'SALE_HOLD', 'CART_READ']),
    now,
    now
  );

  // 4. Seed Categories
  const categories = [
    { id: 'cat_grocery', name: 'Grocery & Staples', code: 'GROCERY' },
    { id: 'cat_beverages', name: 'Beverages & Dairy', code: 'BEVERAGES' },
    { id: 'cat_pharmacy', name: 'Pharmacy & OTC Drugs', code: 'PHARMACY' },
    { id: 'cat_boutique', name: 'Apparel & Clothing', code: 'BOUTIQUE' },
    { id: 'cat_restaurant', name: 'Restaurant & Hot Kitchen', code: 'RESTAURANT' }
  ];

  for (const c of categories) {
    db.prepare(`
      INSERT OR IGNORE INTO categories (id, name, code, sort_order, is_active, created_at, updated_at)
      VALUES (?, ?, ?, 0, 1, ?, ?)
    `).run(c.id, c.name, c.code, now, now);
  }

  // 5. Seed Brands
  const brands = [
    { id: 'brand_nestle', name: 'Nestle Pakistan', code: 'NESTLE' },
    { id: 'brand_shan', name: 'Shan Foods', code: 'SHAN' },
    { id: 'brand_gsk', name: 'GSK Pakistan', code: 'GSK' },
    { id: 'brand_abbott', name: 'Abbott Laboratories', code: 'ABBOTT' },
    { id: 'brand_khaadi', name: 'Khaadi Apparel', code: 'KHAADI' }
  ];

  for (const b of brands) {
    db.prepare(`
      INSERT OR IGNORE INTO brands (id, name, code, is_active, created_at, updated_at)
      VALUES (?, ?, ?, 1, ?, ?)
    `).run(b.id, b.name, b.code, now, now);
  }

  // 6. Seed Products (Grocery FMCG, Weigh Scale, Pharmacy Batches, Boutique Variants, Restaurant)
  const products = [
    // FMCG Grocery
    {
      id: 'prod_milkpak_1l',
      sku: 'MILK-PAK-1L',
      barcode: '8964000123456',
      name: 'Nestle MilkPak 1 Litre',
      urduName: 'نیسلے ملک پیک ۱ لیٹر',
      categoryId: 'cat_beverages',
      brandId: 'brand_nestle',
      taxRateId: 'tax_gst_standard',
      unit: 'PIECE',
      costCents: 23500, // Rs. 235.00
      sellingCents: 28000, // Rs. 280.00
      minCents: 25000,
      isScale: 0,
      isMedicine: 0,
      stock: 120
    },
    {
      id: 'prod_shan_biryani',
      sku: 'SHAN-BIRYANI-50G',
      barcode: '8964000234567',
      name: 'Shan Bombay Biryani Recipe Mix 50g',
      urduName: 'شان بمبئی بریانی مصالحہ',
      categoryId: 'cat_grocery',
      brandId: 'brand_shan',
      taxRateId: 'tax_gst_standard',
      unit: 'PIECE',
      costCents: 10000, // Rs. 100.00
      sellingCents: 13000, // Rs. 130.00
      minCents: 11500,
      isScale: 0,
      isMedicine: 0,
      stock: 250
    },
    // Weigh-Scale Produce (EAN-13 price/weight embedded 20AAAAAWWWWWCD)
    {
      id: 'prod_basmati_rice',
      sku: 'RICE-BASMATI-KG',
      barcode: '2000123000000', // itemCode = 00123
      name: 'Kainat Super Basmati Rice (Loose)',
      urduName: 'کائنات سپر باسمتی چاول',
      categoryId: 'cat_grocery',
      taxRateId: 'tax_exempt',
      unit: 'KG',
      costCents: 31000, // Rs. 310.00 / kg
      sellingCents: 38000, // Rs. 380.00 / kg
      isScale: 1,
      isMedicine: 0,
      stock: 500
    },
    // Pharmacy / Medicine with FIFO Batches
    {
      id: 'prod_panadol_500',
      sku: 'PANADOL-500MG-BOX',
      barcode: '8964000789012',
      name: 'Panadol 500mg Tablets (Box of 200)',
      urduName: 'پیناڈول ۵۰۰ مگ گولیاں',
      categoryId: 'cat_pharmacy',
      brandId: 'brand_gsk',
      taxRateId: 'tax_exempt',
      unit: 'BOX',
      costCents: 38000, // Rs. 380.00
      sellingCents: 45000, // Rs. 450.00
      isScale: 0,
      isMedicine: 1,
      hasBatches: 1,
      stock: 45
    },
    // Boutique Apparel
    {
      id: 'prod_kurta_men',
      sku: 'KURTA-COTTON-MEN',
      barcode: '8964000223344',
      name: "Men's Premium Cotton Kurta",
      urduName: 'مردانہ کاٹن کرتا',
      categoryId: 'cat_boutique',
      taxRateId: 'tax_pra_services',
      unit: 'PIECE',
      costCents: 180000, // Rs. 1,800.00
      sellingCents: 280000, // Rs. 2,800.00
      isScale: 0,
      isMedicine: 0,
      hasVariants: 1,
      stock: 30
    },
    // Restaurant Menu
    {
      id: 'prod_chicken_karahi',
      sku: 'REST-CK-01',
      barcode: 'RESTCK01',
      name: 'Desi Chicken Karahi (Full)',
      urduName: 'دیسی چکن کڑاہی فل',
      categoryId: 'cat_restaurant',
      taxRateId: 'tax_pra_services',
      unit: 'PIECE',
      costCents: 110000, // Rs. 1,100.00
      sellingCents: 180000, // Rs. 1,800.00
      isScale: 0,
      isMedicine: 0,
      stock: 50
    }
  ];

  for (const p of products) {
    db.prepare(`
      INSERT OR IGNORE INTO products (
        id, store_id, sku, barcode, name, urdu_name, category_id, brand_id, tax_rate_id, unit,
        cost_price_cents, selling_price_cents, min_price_cents, is_weighing_scale, is_controlled_medicine,
        has_variants, has_batches, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      p.id,
      storeId,
      p.sku,
      p.barcode,
      p.name,
      p.urduName || null,
      p.categoryId || null,
      p.brandId || null,
      p.taxRateId || null,
      p.unit,
      p.costCents,
      p.sellingCents,
      p.minCents || null,
      p.isScale,
      p.isMedicine,
      p.hasVariants || 0,
      p.hasBatches || 0,
      now,
      now
    );

    // Seed initial inventory level
    db.prepare(`
      INSERT OR IGNORE INTO inventory_levels (id, store_id, product_id, current_stock, reorder_point, reorder_qty, updated_at)
      VALUES (?, ?, ?, ?, 10, 50, ?)
    `).run(`inv_${p.id}`, storeId, p.id, p.stock, now);
  }

  // 7. Seed Batches for Pharmacy Products (Panadol) — use dynamic future dates so demo batches remain healthy across calendar rollovers
  const futureBatch1 = new Date(Date.now() + 180 * 86_400_000).toISOString().slice(0, 10);
  const futureBatch2 = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
  db.prepare(`
    INSERT OR IGNORE INTO product_batches (
      id, product_id, batch_number, expiry_date, cost_price_cents, initial_qty, remaining_qty, is_recalled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run('batch_panadol_01', 'prod_panadol_500', 'LOT-2026-DEC', futureBatch1, 37000, 25, 25, now, now);

  db.prepare(`
    INSERT OR IGNORE INTO product_batches (
      id, product_id, batch_number, expiry_date, cost_price_cents, initial_qty, remaining_qty, is_recalled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run('batch_panadol_02', 'prod_panadol_500', 'LOT-2027-JUN', futureBatch2, 39000, 20, 20, now, now);

  // 8. Seed Variants for Boutique Apparel
  const variants = [
    { id: 'var_kurta_s_maroon', sku: 'KURTA-S-MAROON', barcode: '8964000223345', name: 'Small / Maroon', attr: { size: 'Small', color: 'Maroon' } },
    { id: 'var_kurta_m_black', sku: 'KURTA-M-BLACK', barcode: '8964000223346', name: 'Medium / Black', attr: { size: 'Medium', color: 'Black' } },
    { id: 'var_kurta_l_navy', sku: 'KURTA-L-NAVY', barcode: '8964000223347', name: 'Large / Navy Blue', attr: { size: 'Large', color: 'Navy Blue' } }
  ];

  for (const v of variants) {
    db.prepare(`
      INSERT OR IGNORE INTO product_variants (
        id, product_id, sku, barcode, variant_name, attributes_json, cost_price_cents, selling_price_cents, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 180000, 280000, 1, ?, ?)
    `).run(v.id, 'prod_kurta_men', v.sku, v.barcode, v.name, JSON.stringify(v.attr), now, now);
  }

  // 9. Seed Customers with Pakistani CNIC & Udhaar Credit limits
  db.prepare(`
    INSERT OR IGNORE INTO customers (
      id, store_id, name, phone, cnic, credit_limit_cents, current_balance_cents, loyalty_points, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    'cust_rasheed_01',
    storeId,
    'Haji Abdul Rasheed',
    '0300-1234567',
    '35201-1234567-1',
    5000000, // Rs. 50,000 credit limit
    1250000, // Rs. 12,500 current Udhaar balance
    150,
    now,
    now
  );
}

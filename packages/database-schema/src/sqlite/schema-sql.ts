export const SQLITE_SCHEMA_SQL = `
-- =============================================================
-- BillMate Desktop POS — SQLite Production Schema (WAL Mode)
-- Integer monetary fields in paise/cents (1 PKR = 100 paise)
-- =============================================================

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;

-- 1. Schema Migrations History Table
CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL
);

-- 2. Store / Outlet Profiles
CREATE TABLE IF NOT EXISTS stores (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    vertical TEXT NOT NULL, -- GROCERY, PHARMACY, BOUTIQUE, RESTAURANT, GENERAL_RETAIL
    phone TEXT,
    address TEXT,
    city TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'PKR',
    tax_registration_number TEXT,
    is_headquarters INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 2b. Store Operational Settings & Shift Modes
CREATE TABLE IF NOT EXISTS store_settings (
    store_id TEXT PRIMARY KEY,
    shift_mode TEXT NOT NULL DEFAULT 'MULTIPLE_CASHIERS', -- DISABLED, SINGLE_DAILY, MULTIPLE_CASHIERS
    receipt_header TEXT,
    receipt_footer TEXT,
    enable_barcode_printing INTEGER NOT NULL DEFAULT 1,
    default_tax_rate_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

-- 3. Users / Cashiers / Operators
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    pin_hash TEXT NOT NULL,
    password_hash TEXT,
    salt TEXT NOT NULL,
    role TEXT NOT NULL, -- ADMIN, MANAGER, SENIOR_CASHIER, CASHIER, AUDITOR
    is_active INTEGER NOT NULL DEFAULT 1,
    requires_pin_change INTEGER NOT NULL DEFAULT 0,
    is_initial_seed INTEGER NOT NULL DEFAULT 0,
    permissions_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE RESTRICT
);

-- 4. Dynamic Tax Rates (Jurisdiction-Agnostic & Non-Hardcoded)
CREATE TABLE IF NOT EXISTS tax_rates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    jurisdiction TEXT NOT NULL,
    rate_basis_points INTEGER NOT NULL, -- 1800 for 18%, 1600 for 16%, 0 for exempt
    tax_type TEXT NOT NULL, -- TAX_INCLUSIVE, TAX_EXCLUSIVE, EXEMPT
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 5. Product Categories (Hierarchical)
CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    parent_id TEXT,
    description TEXT,
    default_tax_rate_id TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE SET NULL,
    FOREIGN KEY (default_tax_rate_id) REFERENCES tax_rates(id) ON DELETE SET NULL
);

-- 6. Product Brands / Manufacturers
CREATE TABLE IF NOT EXISTS brands (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    manufacturer TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 7. Master Products Catalog
CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    sku TEXT NOT NULL UNIQUE,
    barcode TEXT NOT NULL,
    additional_barcodes_json TEXT DEFAULT '[]',
    name TEXT NOT NULL,
    urdu_name TEXT,
    description TEXT,
    category_id TEXT,
    brand_id TEXT,
    tax_rate_id TEXT,
    unit TEXT NOT NULL DEFAULT 'PIECE', -- PIECE, KG, GRAM, LITRE, METRE, BOX, STRIP, CARTON
    cost_price_cents INTEGER NOT NULL DEFAULT 0,
    selling_price_cents INTEGER NOT NULL DEFAULT 0,
    min_price_cents INTEGER,
    is_weighing_scale INTEGER NOT NULL DEFAULT 0,
    is_controlled_medicine INTEGER NOT NULL DEFAULT 0,
    requires_prescription INTEGER NOT NULL DEFAULT 0,
    has_variants INTEGER NOT NULL DEFAULT 0,
    has_batches INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE RESTRICT,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
    FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE SET NULL,
    FOREIGN KEY (tax_rate_id) REFERENCES tax_rates(id) ON DELETE SET NULL
);

-- 8. Product Variants (Boutique Matrix / Apparel)
CREATE TABLE IF NOT EXISTS product_variants (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    sku TEXT NOT NULL UNIQUE,
    barcode TEXT NOT NULL UNIQUE,
    variant_name TEXT NOT NULL,
    attributes_json TEXT NOT NULL, -- {"size": "Small", "color": "Maroon"}
    cost_price_cents INTEGER NOT NULL DEFAULT 0,
    selling_price_cents INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

-- 9. Product Batches (Pharmacy / FIFO Expiry Tracking)
CREATE TABLE IF NOT EXISTS product_batches (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    variant_id TEXT,
    batch_number TEXT NOT NULL,
    mfg_date TEXT,
    expiry_date TEXT NOT NULL,
    cost_price_cents INTEGER NOT NULL DEFAULT 0,
    initial_qty REAL NOT NULL,
    remaining_qty REAL NOT NULL,
    is_recalled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
    FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE SET NULL
);

-- 10. Inventory Stock Levels
CREATE TABLE IF NOT EXISTS inventory_levels (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    variant_id TEXT,
    current_stock REAL NOT NULL DEFAULT 0,
    reorder_point REAL NOT NULL DEFAULT 0,
    reorder_qty REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE RESTRICT,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
    FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE SET NULL,
    UNIQUE(store_id, product_id, variant_id)
);

-- 11. Immutable Inventory Movement Ledger
CREATE TABLE IF NOT EXISTS inventory_movements (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    variant_id TEXT,
    batch_id TEXT,
    type TEXT NOT NULL, -- SALE, RETURN, PURCHASE, ADJUSTMENT, TRANSFER_IN, TRANSFER_OUT, DAMAGE, EXPIRY, OPENING_STOCK
    quantity REAL NOT NULL,
    balance_after REAL NOT NULL,
    unit_cost_cents INTEGER NOT NULL DEFAULT 0,
    reference_id TEXT,
    reason TEXT,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE RESTRICT,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE SET NULL,
    FOREIGN KEY (batch_id) REFERENCES product_batches(id) ON DELETE SET NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
);

-- 12. Customers & Udhaar (Credit) Accounts
CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    cnic TEXT,
    address TEXT,
    city TEXT,
    credit_limit_cents INTEGER NOT NULL DEFAULT 0,
    current_balance_cents INTEGER NOT NULL DEFAULT 0,
    loyalty_points INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE RESTRICT
);

-- 13. Customer Udhaar / Credit Ledger
CREATE TABLE IF NOT EXISTS customer_ledger (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL,
    store_id TEXT NOT NULL,
    debit_cents INTEGER NOT NULL DEFAULT 0,
    credit_cents INTEGER NOT NULL DEFAULT 0,
    balance_after_cents INTEGER NOT NULL,
    reference_type TEXT NOT NULL, -- SALE, PAYMENT, ADJUSTMENT
    reference_id TEXT,
    notes TEXT,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE RESTRICT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
);

-- 14. Suppliers / Vendors
CREATE TABLE IF NOT EXISTS suppliers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    company_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    tax_number TEXT,
    address TEXT,
    city TEXT,
    payment_terms_days INTEGER NOT NULL DEFAULT 30,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 15. Cash Sessions / Drawer Shifts
CREATE TABLE IF NOT EXISTS cash_sessions (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    register_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    opened_at TEXT NOT NULL,
    closed_at TEXT,
    status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN, CLOSED
    opening_float_cents INTEGER NOT NULL DEFAULT 0,
    total_sales_cents INTEGER NOT NULL DEFAULT 0,
    total_cash_sales_cents INTEGER NOT NULL DEFAULT 0,
    total_card_sales_cents INTEGER NOT NULL DEFAULT 0,
    total_digital_sales_cents INTEGER NOT NULL DEFAULT 0,
    total_udhaar_sales_cents INTEGER NOT NULL DEFAULT 0,
    total_cash_in_cents INTEGER NOT NULL DEFAULT 0,
    total_cash_out_cents INTEGER NOT NULL DEFAULT 0,
    expected_cash_cents INTEGER NOT NULL DEFAULT 0,
    counted_cash_cents INTEGER,
    variance_cents INTEGER,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE RESTRICT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
);

-- 16. Cash Drawer Movements (Cash In / Cash Out Drops)
CREATE TABLE IF NOT EXISTS cash_movements (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL, -- CASH_IN, CASH_OUT
    amount_cents INTEGER NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (session_id) REFERENCES cash_sessions(id) ON DELETE RESTRICT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
);

-- 17. Sales Transactions
CREATE TABLE IF NOT EXISTS sales (
    id TEXT PRIMARY KEY,
    invoice_number TEXT NOT NULL UNIQUE,
    store_id TEXT NOT NULL,
    register_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    customer_id TEXT,
    status TEXT NOT NULL DEFAULT 'COMPLETED', -- DRAFT, HELD, COMPLETED, VOIDED, REFUNDED, PARTIALLY_REFUNDED
    subtotal_cents INTEGER NOT NULL DEFAULT 0,
    discount_cents INTEGER NOT NULL DEFAULT 0,
    tax_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL DEFAULT 0,
    rounded_cents INTEGER NOT NULL DEFAULT 0,
    paid_cents INTEGER NOT NULL DEFAULT 0,
    change_cents INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    items_count INTEGER NOT NULL DEFAULT 0,
    sync_status TEXT NOT NULL DEFAULT 'PENDING',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE RESTRICT,
    FOREIGN KEY (session_id) REFERENCES cash_sessions(id) ON DELETE RESTRICT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
);

-- 18. Sale Line Items
CREATE TABLE IF NOT EXISTS sale_items (
    id TEXT PRIMARY KEY,
    sale_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    variant_id TEXT,
    batch_id TEXT,
    product_name TEXT NOT NULL,
    sku TEXT NOT NULL,
    barcode TEXT NOT NULL,
    quantity REAL NOT NULL,
    unit_cost_cents INTEGER NOT NULL DEFAULT 0,
    unit_price_cents INTEGER NOT NULL DEFAULT 0,
    discount_type TEXT,
    discount_value REAL,
    discount_cents INTEGER NOT NULL DEFAULT 0,
    tax_rate_id TEXT,
    tax_rate_basis_points INTEGER NOT NULL DEFAULT 0,
    tax_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE SET NULL,
    FOREIGN KEY (batch_id) REFERENCES product_batches(id) ON DELETE SET NULL,
    FOREIGN KEY (tax_rate_id) REFERENCES tax_rates(id) ON DELETE SET NULL
);

-- 19. Split Tender Payments
CREATE TABLE IF NOT EXISTS sale_payments (
    id TEXT PRIMARY KEY,
    sale_id TEXT NOT NULL,
    method TEXT NOT NULL, -- CASH, CARD_1LINK, JAZZCASH_QR, EASYPAISA_QR, RAAST, UDHAAR_CREDIT, STORE_CREDIT, BANK_TRANSFER
    amount_cents INTEGER NOT NULL,
    reference_number TEXT,
    change_cents INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE
);

-- 20. Parked / Held Carts
CREATE TABLE IF NOT EXISTS parked_sales (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    register_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    label TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE RESTRICT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
);

-- 21. Sync Outbox Queue
CREATE TABLE IF NOT EXISTS sync_outbox (
    id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    change_type TEXT NOT NULL, -- INSERT, UPDATE, DELETE
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING',
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 22. Sync Inbox (Inbound Replication Journal & Idempotency Log)
CREATE TABLE IF NOT EXISTS sync_inbox (
    id TEXT PRIMARY KEY,
    origin_terminal_id TEXT NOT NULL,
    origin_store_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    change_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    lamport_timestamp INTEGER NOT NULL DEFAULT 0,
    processed_at TEXT NOT NULL
);

-- 23. Peer Terminals Network Registry
CREATE TABLE IF NOT EXISTS sync_peers (
    terminal_id TEXT PRIMARY KEY,
    device_name TEXT NOT NULL,
    lan_ip TEXT NOT NULL,
    port INTEGER NOT NULL,
    is_master BOOLEAN DEFAULT 0,
    last_heartbeat TEXT NOT NULL,
    sync_status TEXT NOT NULL -- 'ONLINE', 'SYNCING', 'OFFLINE'
);

-- 24. Logical Clock & State Key-Value Tracking
CREATE TABLE IF NOT EXISTS sync_node_state (
    key TEXT PRIMARY KEY,
    val TEXT NOT NULL
);

-- =============================================================
-- PERFORMANCE INDEXES (< 15ms Barcode Search Latency)
-- =============================================================
CREATE INDEX IF NOT EXISTS idx_sync_inbox_origin ON sync_inbox(origin_terminal_id, origin_store_id);
CREATE INDEX IF NOT EXISTS idx_sync_inbox_entity ON sync_inbox(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_sync_peers_status ON sync_peers(sync_status);
CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_variants_barcode ON product_variants(barcode);
CREATE INDEX IF NOT EXISTS idx_variants_sku ON product_variants(sku);
CREATE INDEX IF NOT EXISTS idx_batches_expiry ON product_batches(product_id, expiry_date);
CREATE INDEX IF NOT EXISTS idx_inventory_lookup ON inventory_levels(store_id, product_id);
CREATE INDEX IF NOT EXISTS idx_sales_invoice ON sales(invoice_number);
CREATE INDEX IF NOT EXISTS idx_sales_session ON sales(session_id);
CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_payments_sale ON sale_payments(sale_id);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_customer_ledger_customer ON customer_ledger(customer_id);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_pending ON sync_outbox(status, created_at);
`;

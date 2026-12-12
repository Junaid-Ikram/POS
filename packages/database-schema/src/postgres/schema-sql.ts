export const POSTGRES_SCHEMA_SQL = `
-- =============================================================
-- BillMate Cloud — Multi-Tenant PostgreSQL Schema
-- All monetary columns stored as BIGINT (paise / cents)
-- =============================================================

CREATE TABLE IF NOT EXISTS cloud_tenants (
    id UUID PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    subdomain VARCHAR(100) NOT NULL UNIQUE,
    owner_email VARCHAR(255) NOT NULL,
    phone VARCHAR(50) NOT NULL,
    country VARCHAR(50) NOT NULL DEFAULT 'PK',
    currency VARCHAR(10) NOT NULL DEFAULT 'PKR',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cloud_stores (
    id UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES cloud_tenants(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    code VARCHAR(50) NOT NULL,
    vertical VARCHAR(50) NOT NULL,
    city VARCHAR(100) NOT NULL,
    address TEXT,
    phone VARCHAR(50),
    is_headquarters BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS cloud_users (
    id UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES cloud_tenants(id) ON DELETE CASCADE,
    store_id UUID REFERENCES cloud_stores(id) ON DELETE SET NULL,
    username VARCHAR(100) NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(50),
    role VARCHAR(50) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(tenant_id, username)
);

CREATE TABLE IF NOT EXISTS cloud_tax_rates (
    id UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES cloud_tenants(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    code VARCHAR(50) NOT NULL,
    jurisdiction VARCHAR(100) NOT NULL,
    rate_basis_points INT NOT NULL,
    tax_type VARCHAR(50) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS cloud_categories (
    id UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES cloud_tenants(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    code VARCHAR(100) NOT NULL,
    parent_id UUID REFERENCES cloud_categories(id) ON DELETE SET NULL,
    sort_order INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS cloud_products (
    id UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES cloud_tenants(id) ON DELETE CASCADE,
    sku VARCHAR(100) NOT NULL,
    barcode VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    urdu_name VARCHAR(255),
    category_id UUID REFERENCES cloud_categories(id) ON DELETE SET NULL,
    tax_rate_id UUID REFERENCES cloud_tax_rates(id) ON DELETE SET NULL,
    unit VARCHAR(50) NOT NULL DEFAULT 'PIECE',
    cost_price_cents BIGINT NOT NULL DEFAULT 0,
    selling_price_cents BIGINT NOT NULL DEFAULT 0,
    is_weighing_scale BOOLEAN NOT NULL DEFAULT FALSE,
    is_controlled_medicine BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(tenant_id, sku)
);

CREATE TABLE IF NOT EXISTS cloud_sales (
    id UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES cloud_tenants(id) ON DELETE CASCADE,
    store_id UUID NOT NULL REFERENCES cloud_stores(id) ON DELETE CASCADE,
    invoice_number VARCHAR(100) NOT NULL,
    user_id UUID NOT NULL REFERENCES cloud_users(id),
    status VARCHAR(50) NOT NULL,
    subtotal_cents BIGINT NOT NULL,
    discount_cents BIGINT NOT NULL,
    tax_cents BIGINT NOT NULL,
    total_cents BIGINT NOT NULL,
    paid_cents BIGINT NOT NULL,
    change_cents BIGINT NOT NULL,
    items_count INT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(tenant_id, store_id, invoice_number)
);

CREATE TABLE IF NOT EXISTS cloud_sale_items (
    id UUID PRIMARY KEY,
    sale_id UUID NOT NULL REFERENCES cloud_sales(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES cloud_products(id),
    product_name VARCHAR(255) NOT NULL,
    sku VARCHAR(100) NOT NULL,
    barcode VARCHAR(100) NOT NULL,
    quantity NUMERIC(12, 4) NOT NULL,
    unit_cost_cents BIGINT NOT NULL,
    unit_price_cents BIGINT NOT NULL,
    discount_cents BIGINT NOT NULL DEFAULT 0,
    tax_cents BIGINT NOT NULL DEFAULT 0,
    total_cents BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS cloud_sale_payments (
    id UUID PRIMARY KEY,
    sale_id UUID NOT NULL REFERENCES cloud_sales(id) ON DELETE CASCADE,
    method VARCHAR(50) NOT NULL,
    amount_cents BIGINT NOT NULL,
    reference_number VARCHAR(255),
    change_cents BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cloud_products_barcode ON cloud_products(tenant_id, barcode);
CREATE INDEX IF NOT EXISTS idx_cloud_sales_created ON cloud_sales(tenant_id, store_id, created_at);
`;

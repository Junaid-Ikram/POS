-- ============================================================================
-- BILLMATE LICENSE AUTHORITY — DEDICATED DATABASE SCHEMA (PostgreSQL / SQLite)
-- Isolated owner database for managing licenses, keys, customers, and devices.
-- ============================================================================

-- 1. Administrators
CREATE TABLE IF NOT EXISTS lic_administrators (
    id VARCHAR(36) PRIMARY KEY,
    username VARCHAR(100) NOT NULL UNIQUE,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(50) NOT NULL DEFAULT 'ADMIN', -- SUPER_ADMIN, ADMIN, AUDITOR
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 2. Customers
CREATE TABLE IF NOT EXISTS lic_customers (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL,
    phone VARCHAR(50) NOT NULL,
    city VARCHAR(100) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 3. Businesses
CREATE TABLE IF NOT EXISTS lic_businesses (
    id VARCHAR(36) PRIMARY KEY,
    customer_id VARCHAR(36) NOT NULL REFERENCES lic_customers(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    vertical VARCHAR(50) NOT NULL, -- grocery, general_retail, pharmacy, boutique, restaurant
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 4. Signing Keys (Private Key metadata only; private key stored in KMS / encrypted vault)
CREATE TABLE IF NOT EXISTS lic_signing_keys (
    kid VARCHAR(50) PRIMARY KEY,
    public_key_pem TEXT NOT NULL,
    public_key_base64url VARCHAR(100) NOT NULL,
    private_key_encrypted TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE', -- ACTIVE, RETIRING, RETIRED, COMPROMISED
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    activated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    retired_at TIMESTAMP WITH TIME ZONE
);

-- 5. Licenses
CREATE TABLE IF NOT EXISTS lic_licenses (
    id VARCHAR(36) PRIMARY KEY,
    license_key VARCHAR(50) NOT NULL UNIQUE, -- BMT-XXXX-XXXX-XXXX
    customer_id VARCHAR(36) NOT NULL REFERENCES lic_customers(id),
    business_id VARCHAR(36) NOT NULL REFERENCES lic_businesses(id),
    plan VARCHAR(50) NOT NULL, -- starter, standard, professional, enterprise
    billing_cycle VARCHAR(20) NOT NULL DEFAULT 'YEARLY', -- MONTHLY, YEARLY, LIFETIME
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE', -- ACTIVE, SUSPENDED, REVOKED, EXPIRED
    issued_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    max_devices INTEGER NOT NULL DEFAULT 1,
    max_branches INTEGER NOT NULL DEFAULT 1,
    max_users INTEGER NOT NULL DEFAULT 2,
    features JSONB NOT NULL DEFAULT '[]',
    offline_grace_days INTEGER NOT NULL DEFAULT 30,
    kid VARCHAR(50) NOT NULL REFERENCES lic_signing_keys(kid),
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 6. License Device Registrations (Seats)
CREATE TABLE IF NOT EXISTS lic_devices (
    id VARCHAR(36) PRIMARY KEY,
    license_id VARCHAR(36) NOT NULL REFERENCES lic_licenses(id) ON DELETE CASCADE,
    device_id VARCHAR(100) NOT NULL,
    device_name VARCHAR(100) NOT NULL,
    platform VARCHAR(50),
    app_version VARCHAR(50),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    activated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_license_device UNIQUE (license_id, device_id)
);

-- 7. Immutable Audit Logs
CREATE TABLE IF NOT EXISTS lic_audit_logs (
    id VARCHAR(36) PRIMARY KEY,
    timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    actor VARCHAR(100) NOT NULL,
    event_type VARCHAR(100) NOT NULL,
    license_id VARCHAR(36),
    device_id VARCHAR(100),
    details JSONB
);

-- Indices
CREATE INDEX IF NOT EXISTS idx_lic_license_key ON lic_licenses(license_key);
CREATE INDEX IF NOT EXISTS idx_lic_customer ON lic_licenses(customer_id);
CREATE INDEX IF NOT EXISTS idx_lic_device_lookup ON lic_devices(license_id, device_id);
CREATE INDEX IF NOT EXISTS idx_lic_audit_time ON lic_audit_logs(timestamp DESC);

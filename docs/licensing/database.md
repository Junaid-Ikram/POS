# License Authority Database Schema — Billmate

## 1. Purpose
This document defines the relational database schema in PostgreSQL for the **Billmate License Authority**, tracking customers, businesses, licenses, devices, signing keys, and audit events.

## 2. Relational Entity Model (ERD)

```mermaid
erDiagram
    LIC_CUSTOMER ||--o{ LIC_BUSINESS : owns
    LIC_BUSINESS ||--o{ LICENSE : holds
    LICENSE ||--o{ LICENSE_DEVICE : registers
    LICENSE ||--o{ LICENSE_EVENT : logs
    LICENSE ||--o{ LICENSE_VALIDATION : tracks
    SIGNING_KEY ||--o{ LICENSE : signs
```

## 3. Table Schema Definitions (PostgreSQL)

```sql
-- 1. License Signing Keys Registry
CREATE TABLE signing_keys (
    kid VARCHAR(64) PRIMARY KEY,
    algorithm VARCHAR(32) NOT NULL DEFAULT 'Ed25519',
    public_key TEXT NOT NULL,
    encrypted_private_key TEXT, -- AES-256-GCM ciphertext, NULL for clients
    status VARCHAR(32) NOT NULL CHECK (status IN ('ACTIVE', 'RETIRING', 'RETIRED', 'COMPROMISED')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    activated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    retired_at TIMESTAMP WITH TIME ZONE
);

-- 2. License Customers
CREATE TABLE lic_customers (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    phone VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 3. License Businesses
CREATE TABLE lic_businesses (
    id VARCHAR(64) PRIMARY KEY,
    customer_id VARCHAR(64) REFERENCES lic_customers(id) ON DELETE RESTRICT,
    business_name VARCHAR(255) NOT NULL,
    country_code VARCHAR(8) DEFAULT 'PK',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 4. Cryptographic Licenses
CREATE TABLE licenses (
    id VARCHAR(64) PRIMARY KEY,
    license_key VARCHAR(32) UNIQUE NOT NULL, -- BMT-XXXX-XXXX-XXXX
    customer_id VARCHAR(64) REFERENCES lic_customers(id) ON DELETE RESTRICT,
    business_id VARCHAR(64) REFERENCES lic_businesses(id) ON DELETE RESTRICT,
    product VARCHAR(64) NOT NULL DEFAULT 'billmate',
    plan VARCHAR(32) NOT NULL CHECK (plan IN ('starter', 'standard', 'professional', 'enterprise')),
    billing_cycle VARCHAR(32) NOT NULL DEFAULT 'YEARLY',
    status VARCHAR(32) NOT NULL CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED')),
    issued_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    max_devices INT NOT NULL DEFAULT 1,
    max_branches INT NOT NULL DEFAULT 1,
    max_users INT NOT NULL DEFAULT 2,
    features JSONB NOT NULL DEFAULT '["pos", "inventory"]',
    offline_grace_days INT NOT NULL DEFAULT 30,
    kid VARCHAR(64) REFERENCES signing_keys(kid),
    latest_signed_artifact JSONB,
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 5. Registered Devices (Seats)
CREATE TABLE license_devices (
    id VARCHAR(64) PRIMARY KEY,
    license_id VARCHAR(64) REFERENCES licenses(id) ON DELETE CASCADE,
    device_id VARCHAR(128) NOT NULL,
    device_name VARCHAR(255) NOT NULL,
    platform VARCHAR(32),
    app_version VARCHAR(32),
    is_active BOOLEAN DEFAULT TRUE,
    activated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    last_seen_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deactivated_at TIMESTAMP WITH TIME ZONE,
    UNIQUE(license_id, device_id)
);

-- 6. License Lifecycle & Audit Events
CREATE TABLE license_events (
    id VARCHAR(64) PRIMARY KEY,
    license_id VARCHAR(64) REFERENCES licenses(id) ON DELETE CASCADE,
    event_type VARCHAR(64) NOT NULL, -- CREATED, ACTIVATED, RENEWED, REVOKED, DEVICE_ADDED, CLOCK_ANOMALY
    actor_id VARCHAR(64),
    ip_address VARCHAR(64),
    metadata JSONB,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Indexes for Fast Lookups
CREATE INDEX idx_licenses_key ON licenses(license_key);
CREATE INDEX idx_license_devices_lookup ON license_devices(license_id, is_active);
CREATE INDEX idx_license_events_lic ON license_events(license_id, created_at DESC);
```

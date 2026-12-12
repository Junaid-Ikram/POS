# Database Design & Schema Specification — BillMate POS

## 1. Purpose
This document defines the relational database architecture for both the **embedded local SQLite** engine (Desktop POS) and the **cloud PostgreSQL** database (Web Portal). It details entity relationships, table schemas, constraints, indexes, transaction isolation levels, and synchronization metadata.

## 2. Scope
Covers all entities: Organization, Users & RBAC, Products & Variants, Inventory & Batches, Purchasing & Suppliers, Sales & Payments, Customers & Credit Ledgers, Cash Sessions & Expenses, Audit Trails, and Synchronization Queues.

## 3. Database Requirements & Invariants
- **Relational Integrity**: Foreign keys enforced in SQLite via `PRAGMA foreign_keys = ON;`.
- **Atomic Double-Entry Ledgers**: Stock balance updates require a corresponding `stock_movements` record. Customer credit changes require a corresponding `customer_transactions` record.
- **Immutable Transactions**: Completed `sales`, `sale_items`, `payments`, and `audit_events` records must never be updated or deleted; corrections are handled via `returns` or compensating entries.
- **Monetary Storage**: All currency amounts stored as exact integers in minor units (Pakistani Paisas, where $\text{Rs. } 100.50 = 10050$) or strict numeric decimal types (`DECIMAL(12, 2)`).

## 4. Entity-Relationship Model (ERD)

```mermaid
erDiagram
    BUSINESS ||--o{ BRANCH : contains
    BRANCH ||--o{ TERMINAL : owns
    BRANCH ||--o{ CASH_SESSION : logs
    CASH_SESSION ||--o{ SALE : processes
    CASH_SESSION ||--o{ CASH_MOVEMENT : records

    USER ||--o{ USER_ROLE : assigned
    ROLE ||--o{ USER_ROLE : defines
    ROLE ||--o{ ROLE_PERMISSION : grants
    PERMISSION ||--o{ ROLE_PERMISSION : specifies

    PRODUCT ||--o{ PRODUCT_VARIANT : has
    PRODUCT ||--o{ STOCK_BATCH : batches
    CATEGORY ||--o{ PRODUCT : categorizes
    PRODUCT_VARIANT ||--o{ STOCK_BALANCE : tracks
    PRODUCT_VARIANT ||--o{ STOCK_MOVEMENT : changes

    SALE ||--o{ SALE_ITEM : contains
    SALE_ITEM ||--o{ SALE_ITEM_MODIFIER : modifies
    SALE ||--o{ PAYMENT : tenders
    SALE ||--o{ RETURN_RECORD : returns
    CUSTOMER ||--o{ SALE : purchases
    CUSTOMER ||--o{ CUSTOMER_TRANSACTION : transacts

    SUPPLIER ||--o{ PURCHASE_ORDER : supplies
    PURCHASE_ORDER ||--o{ PURCHASE_ITEM : contains

    TERMINAL ||--o{ SYNC_OUTBOX : queues
    TERMINAL ||--o{ AUDIT_EVENT : audits
```

## 5. Table Definitions & Schema Specifications

### 5.1. Organization & Security Tables
- `businesses`: `id (UUID PK)`, `name`, `ntn_strn`, `currency_code`, `created_at`, `updated_at`.
- `branches`: `id (UUID PK)`, `business_id (FK)`, `code`, `name`, `address`, `phone`, `fbr_pos_id`, `created_at`.
- `terminals`: `id (UUID PK)`, `branch_id (FK)`, `device_code`, `device_fingerprint`, `is_master (BOOL)`, `is_active (BOOL)`.
- `users`: `id (UUID PK)`, `branch_id (FK)`, `username (UNIQUE)`, `full_name`, `password_hash`, `pin_hash`, `is_active (BOOL)`.
- `roles`: `id (UUID PK)`, `name (UNIQUE)`, `description`, `is_system (BOOL)`.
- `permissions`: `id (VARCHAR PK)`, `module`, `description`.
- `role_permissions`: `role_id (FK)`, `permission_id (FK)`, `PRIMARY KEY (role_id, permission_id)`.

### 5.2. Products & Inventory Tables
- `categories`: `id (UUID PK)`, `business_id (FK)`, `name`, `code`, `parent_id (FK NULL)`, `sort_order`.
- `products`: `id (UUID PK)`, `business_id (FK)`, `category_id (FK)`, `name`, `generic_name (NULL)`, `sku (UNIQUE)`, `barcode (INDEX)`, `unit_type (PIECE, KG, GRAM, LITER, BOX, PACK)`, `is_weighted (BOOL)`, `requires_prescription (BOOL)`, `tax_rate (DECIMAL)`, `is_active (BOOL)`, `created_at`, `updated_at`.
- `product_variants`: `id (UUID PK)`, `product_id (FK)`, `sku (UNIQUE)`, `barcode (INDEX)`, `attribute_values (JSON - e.g. {"size":"XL","color":"Blue"})`, `retail_price (INTEGER PAISA)`, `wholesale_price (INTEGER PAISA)`, `cost_price (INTEGER PAISA)`.
- `stock_batches`: `id (UUID PK)`, `product_id (FK)`, `variant_id (FK NULL)`, `batch_number`, `expiry_date (DATE INDEX)`, `cost_price (INTEGER PAISA)`, `sale_price (INTEGER PAISA)`, `initial_quantity (DECIMAL)`, `current_quantity (DECIMAL)`, `is_active (BOOL)`.
- `stock_balances`: `id (UUID PK)`, `branch_id (FK)`, `product_id (FK)`, `variant_id (FK NULL)`, `quantity (DECIMAL)`, `reorder_level (DECIMAL)`, `updated_at`, `UNIQUE(branch_id, product_id, variant_id)`.
- `stock_movements`: `id (UUID PK)`, `branch_id (FK)`, `product_id (FK)`, `variant_id (FK NULL)`, `batch_id (FK NULL)`, `movement_type (SALE, RETURN, PURCHASE, ADJUSTMENT, TRANSFER_IN, TRANSFER_OUT, DAMAGE, EXPIRY, OPENING)`, `quantity (DECIMAL)`, `unit_cost (INTEGER PAISA)`, `reference_id (UUID NULL)`, `notes (TEXT NULL)`, `created_by (FK)`, `created_at (TIMESTAMP INDEX)`.

### 5.3. Sales & Financial Tables
- `cash_sessions`: `id (UUID PK)`, `branch_id (FK)`, `terminal_id (FK)`, `user_id (FK)`, `session_number (INTEGER)`, `opening_cash (INTEGER PAISA)`, `closing_cash (INTEGER PAISA NULL)`, `expected_cash (INTEGER PAISA NULL)`, `variance (INTEGER PAISA NULL)`, `status (OPEN, CLOSED)`, `opened_at (TIMESTAMP)`, `closed_at (TIMESTAMP NULL)`.
- `sales`: `id (UUID PK)`, `receipt_number (VARCHAR UNIQUE INDEX)`, `branch_id (FK)`, `terminal_id (FK)`, `session_id (FK)`, `customer_id (FK NULL)`, `cashier_id (FK)`, `subtotal (INTEGER PAISA)`, `discount_total (INTEGER PAISA)`, `tax_total (INTEGER PAISA)`, `grand_total (INTEGER PAISA)`, `rounding_adjustment (INTEGER PAISA)`, `status (DRAFT, COMPLETED, VOIDED, REFUNDED, PARTIAL_REFUND)`, `fbr_invoice_number (NULL)`, `fbr_qr_data (NULL)`, `notes (NULL)`, `created_at (TIMESTAMP INDEX)`.
- `sale_items`: `id (UUID PK)`, `sale_id (FK)`, `product_id (FK)`, `variant_id (FK NULL)`, `batch_id (FK NULL)`, `item_name`, `quantity (DECIMAL)`, `unit_price (INTEGER PAISA)`, `cost_price (INTEGER PAISA)`, `discount_amount (INTEGER PAISA)`, `tax_amount (INTEGER PAISA)`, `line_total (INTEGER PAISA)`.
- `payments`: `id (UUID PK)`, `sale_id (FK)`, `payment_method (CASH, CARD, JAZZCASH, EASYPAISA, RAAST, BANK_TRANSFER, CUSTOMER_CREDIT, STORE_CREDIT)`, `amount_tendered (INTEGER PAISA)`, `amount_allocated (INTEGER PAISA)`, `change_due (INTEGER PAISA)`, `reference_number (NULL - e.g. JazzCash TID)`, `created_at (TIMESTAMP)`.
- `returns`: `id (UUID PK)`, `return_number (VARCHAR UNIQUE)`, `original_sale_id (FK)`, `branch_id (FK)`, `terminal_id (FK)`, `cashier_id (FK)`, `refund_total (INTEGER PAISA)`, `refund_method (CASH, STORE_CREDIT)`, `reason (TEXT)`, `created_at (TIMESTAMP)`.
- `cash_movements`: `id (UUID PK)`, `session_id (FK)`, `movement_type (CASH_IN, CASH_OUT)`, `amount (INTEGER PAISA)`, `category (PETTY_CASH, EXPENSE, CASH_DROP, FLOAT_ADDITION)`, `notes (TEXT)`, `created_by (FK)`, `created_at (TIMESTAMP)`.

### 5.4. Synchronization & Audit Tables
- `sync_outbox`: `id (UUID PK)`, `entity_type (VARCHAR)`, `entity_id (UUID)`, `action (CREATE, UPDATE, DELETE)`, `payload (JSONB / TEXT)`, `sequence_number (BIGINT AUTOINCREMENT)`, `checksum (VARCHAR)`, `is_synced (BOOL DEFAULT 0)`, `retry_count (INTEGER DEFAULT 0)`, `last_error (TEXT NULL)`, `created_at (TIMESTAMP INDEX)`.
- `audit_events`: `id (UUID PK)`, `user_id (FK NULL)`, `terminal_id (FK)`, `event_type (LOGIN, LOGOUT, SALE_VOID, PRICE_OVERRIDE, DISCOUNT_OVERRIDE, CASH_DRAWER_OPEN, REPRINT, BACKUP_RESTORE)`, `entity_name`, `entity_id`, `before_state (JSON NULL)`, `after_state (JSON NULL)`, `reason (TEXT NULL)`, `created_at (TIMESTAMP INDEX)`.

## 6. Indexing & Optimization Strategy
- **Barcode Lookup**: `CREATE INDEX idx_products_barcode ON products(barcode);`
- **Variant Barcode Lookup**: `CREATE INDEX idx_variants_barcode ON product_variants(barcode);`
- **Stock Batch FIFO**: `CREATE INDEX idx_batches_fifo ON stock_batches(product_id, expiry_date ASC) WHERE current_quantity > 0;`
- **Receipt Search**: `CREATE INDEX idx_sales_receipt ON sales(receipt_number);`
- **Sync Queue**: `CREATE INDEX idx_sync_outbox_unprocessed ON sync_outbox(is_synced, sequence_number ASC) WHERE is_synced = 0;`

## 7. Failure Cases & Concurrency Management
- **SQLite Database Locked (`SQLITE_BUSY`)**: Mitigated by configuring `WAL` mode and setting busy timeout to $5000\text{ms}$ (`PRAGMA busy_timeout = 5000;`).
- **Disk Full**: Before executing `COMMIT`, disk storage check ensures $>50\text{MB}$ free space; otherwise checkout is blocked with an alert to prevent partial writes.

## 8. Security & Data Protection
- Local SQLite database file permissions restricted to the running OS user.
- Passwords and secret tokens excluded from sync payload logs and audit records.

## 9. Testing Requirements
- Migration verification test: applying all migrations up and rolling them down cleanly.
- Transactional rollback test: inducing artificial error during `sale_items` insert to confirm zero orphaned `sales` or `stock_movements`.

## 10. Acceptance Criteria
- Full database schema initialises in $< 150\text{ms}$ on a clean SQLite database.
- Foreign key constraints prevent orphaned records across all entity relationships.
- All amounts accurately balance to zero variance across completed sales and tenders.

## 11. Open Decisions
- *PostgreSQL Partitioning*: Partition `sales` and `stock_movements` by month on the cloud backend after reaching $> 5,000,000$ rows.

## 12. Dependencies
- `better-sqlite3`, `drizzle-orm` / raw SQL migration engine.

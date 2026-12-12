# Task Backlog — BillMate POS

| Task ID | Phase | Title | Dependencies | Acceptance Criteria | Status |
| :--- | :---: | :--- | :--- | :--- | :---: |
| **TSK-P1-001** | Phase 1 | Author `@billmate/shared-types` (DTOs, Enums, Contracts) | TSK-P0-001 | Complete type coverage for Sale, Cart, Shift, Inventory, Sync | PLANNED |
| **TSK-P1-002** | Phase 1 | Author `@billmate/domain` (Money, Tax, Cart, FIFO Math) | TSK-P1-001 | 100% deterministic pure math functions with Vitest suite | PLANNED |
| **TSK-P1-003** | Phase 1 | Author `@billmate/utils` (PKR formatters, Nanoid, Crypto) | TSK-P1-001 | Exact paisa formatting and Argon2 hashing utilities | PLANNED |
| **TSK-P1-004** | Phase 1 | Author `@billmate/design-system` (Tokens, POS Theme) | TSK-P1-001 | CSS tokens, hotkey badges, high-contrast palette | PLANNED |
| **TSK-P2-001** | Phase 2 | Author `@billmate/database-schema` (SQLite DDL & Migrations) | TSK-P1-001 | SQLite tables, triggers, indexes, and migration runner | PLANNED |
| **TSK-P2-002** | Phase 2 | Author PostgreSQL Schema DDL & Seeds | TSK-P1-001 | PostgreSQL tables, constraints, and demo seed scripts | PLANNED |
| **TSK-P3-001** | Phase 3 | Electron Shell Bootstrap & Secure IPC Bridge | TSK-P2-001 | Context isolation, typed preload API, window lifecycle | PLANNED |
| **TSK-P3-002** | Phase 3 | Better-SQLite3 WAL Engine & Transaction Repositories | TSK-P3-001 | Atomic transactions, repository layer for products/sales | PLANNED |
| **TSK-P4-001** | Phase 4 | Product Catalog Search & Variant Matrix Resolution | TSK-P3-002 | Sub-15ms local indexed product/variant lookups | PLANNED |
| **TSK-P4-002** | Phase 4 | Double-Entry Stock Movement Ledger & Batch Tracking | TSK-P4-001 | Immutable stock movement ledger and FIFO batch allocator | PLANNED |
| **TSK-P5-001** | Phase 5 | High-Density POS Workstation React Shell | TSK-P4-001 | Ergonomic cashier layout, sticky cart table, totals display | PLANNED |
| **TSK-P5-002** | Phase 5 | Global Keyboard Hotkey Manager (`F1`-`F12`) | TSK-P5-001 | Zero-mouse hotkey routing across active views and modals | PLANNED |
| **TSK-P5-003** | Phase 5 | Held / Parked Carts Subsystem | TSK-P5-001 | Park active carts, recall by note, clear held tickets | PLANNED |
| **TSK-P6-001** | Phase 6 | USB/HID Barcode Keyboard-Wedge Stream Analyzer | TSK-P5-001 | Inter-keystroke debounce, global window scan interception | PLANNED |
| **TSK-P6-002** | Phase 6 | EAN-13 Embedded Price/Weight Scale Decoder | TSK-P6-001 | Accurate extraction of product code and weight/price | PLANNED |
| **TSK-P7-001** | Phase 7 | Split Payment Tender Modal (Cash, Card, JazzCash, Easypaisa) | TSK-P5-001 | Multi-tender allocation, exact change calculation | PLANNED |
| **TSK-P7-002** | Phase 7 | Shift Open / Close & Z-Report Cash Reconciliation | TSK-P7-001 | Denomination counting, cash variance computation | PLANNED |
| **TSK-P8-001** | Phase 8 | ESC/POS Binary Command Encoder (58mm & 80mm) | TSK-P7-001 | Raw ESC/POS byte generation, thermal layout alignment | PLANNED |
| **TSK-P8-002** | Phase 8 | Background Print Spooler & Cash Drawer Kick | TSK-P8-001 | Non-blocking print queue, retry logic, drawer kick pulse | PLANNED |
| **TSK-P9-001** | Phase 9 | Sales Returns & Exchanges with Receipt Lookup | TSK-P8-001 | Receipt scanning, item returns, store credit issuance | PLANNED |
| **TSK-P9-002** | Phase 9 | Manager Override Modal & Immutable Audit Logging | TSK-P9-001 | Supervisor PIN prompt, hash-chained audit logging | PLANNED |
| **TSK-P10-001**| Phase 10| LAN Multi-Counter UDP Discovery & WebSocket Mesh | TSK-P9-001 | Local register discovery and real-time stock sync | PLANNED |
| **TSK-P11-001**| Phase 11| Cloud Outbox Asynchronous Sync Pipeline | TSK-P10-001| Outbox event batching, HTTPS ingestion, idempotency | PLANNED |
| **TSK-P12-001**| Phase 12| Next.js 14 Web Management Portal & Analytics | TSK-P11-001| Multi-branch dashboard, inventory alerts, staff admin | PLANNED |
| **TSK-P13-001**| Phase 13| Vertical Modules: Grocery, Pharmacy, Boutique, Restaurant | TSK-P12-001| Vertical-specific views, FIFO alerts, table/KDS maps | PLANNED |
| **TSK-P14-001**| Phase 14| Security Hardening, CSP & Role-Based Access Control | TSK-P13-001| Full RBAC enforcement, Argon2id PINs, audit trails | PLANNED |
| **TSK-P15-001**| Phase 15| Automated Failure Injection & Stress Testing Suite | TSK-P14-001| Power loss simulation, network drops, scanner flood | PLANNED |
| **TSK-P16-001**| Phase 16| Production Packaging, NSIS Offline Installer & FBR | TSK-P15-001| Windows 1-click installer, FBR fiscal adapter | PLANNED |

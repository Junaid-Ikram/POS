# Product Overview — BillMate POS Platform

## 1. Purpose
**BillMate POS** is an offline-first, high-throughput commercial Point of Sale (POS) and retail management platform built specifically for Pakistani businesses. It solves the critical operational challenges faced by Pakistani merchants: frequent internet outages, load shedding/power interruptions, multi-counter synchronization across LAN without internet, digital wallet integration (JazzCash, Easypaisa, Raast), dual-language receipts (Urdu & English), strict batch/expiry tracking for pharmaceuticals, matrix variants for apparel, and future-ready FBR fiscal integration.

## 2. Scope
BillMate encompasses two tightly integrated systems:
1. **Desktop Cashier Application (`apps/desktop-pos`)**: A zero-latency Electron desktop POS for cashiers operating on Windows/Linux POS terminals with embedded SQLite WAL database, ESC/POS thermal printing, and USB/HID scanner support.
2. **Cloud Management Portal (`apps/web`)**: A web-based multi-branch management application in Next.js/PostgreSQL for business owners, inventory managers, and accountants.

The platform targets four primary retail sectors:
- **Grocery & Kiryana Stores**: Weight-scale price calculations, fast barcode stream processing, bulk discounts.
- **Pharmacies & Medical Stores**: Batch/lot numbers, expiry date gating, FIFO auto-depletion, controlled medicine flags, generic formula search.
- **Boutiques & Apparel**: Multi-dimensional matrix variants (Size $\times$ Color $\times$ Fit), barcode-per-variant, exchange ledgers.
- **Restaurants & Cafés**: Dine-In floor/table plans, KOT kitchen printing, modifier items, bill splitting, and takeaway/delivery dispatch.

## 3. Requirements
- **Offline Autonomy**: Complete transaction lifecycle (search, scan, cart, discounts, customer credit, split payments, inventory deduction, receipt printing, shift reconciliation) must execute locally with 0ms network dependency.
- **High Throughput**: Barcode scan to cart addition in $< 15\text{ms}$; checkout commit to receipt generation in $< 30\text{ms}$.
- **Pakistani Localization**: Native support for PKR currency formatting (e.g., `Rs. 1,250.00`), JazzCash/Easypaisa reference capture, 1Link Raast QR codes, and 58mm/80mm bilingual receipts.
- **Multi-Counter LAN Mesh**: Automatic synchronization of inventory balances and shift data across multiple cashier terminals on the same local network without cloud connectivity.
- **Financial & Audit Integrity**: Double-entry style stock ledger, atomic SQLite transactions, immutable transaction history, and detailed manager override audit trails.

## 4. Architecture
BillMate adopts a **Local-First Distributed Architecture**:
- Each POS terminal is an autonomous node containing a complete local relational database (SQLite in WAL mode).
- Transactions commit locally to SQLite and emit domain events to a local `sync_outbox` table.
- A local background sync worker negotiates with either a Designated Local Store Master (LAN mode) or the Cloud Sync Gateway (Cloud mode) via an asynchronous outbox/inbox protocol.
- The Cloud Portal connects to PostgreSQL to aggregate multi-branch analytics, manage catalog distribution, and orchestrate remote configuration.

```mermaid
graph LR
    subgraph Store_Environment [Physical Store Terminal]
        Scanner[Barcode Scanner / Scale] --> DesktopPOS[BillMate Desktop App]
        DesktopPOS --> SQLite[(SQLite WAL Local DB)]
        DesktopPOS --> ThermalPrinter[ESC/POS Thermal Printer]
        DesktopPOS --> OutboxWorker[Local Sync Outbox Worker]
    end

    subgraph Cloud_Environment [Cloud Management Layer]
        OutboxWorker -.->|Async HTTPS/WSS| CloudGateway[Sync Ingestion API]
        CloudGateway --> Postgres[(PostgreSQL Cloud DB)]
        NextPortal[Owner Management Portal] --> Postgres
    end
```

## 5. Data Flow
1. **Catalog Sync (Cloud/Master $\rightarrow$ Terminal)**: Products, prices, tax categories, and customer directories replicate down to the local SQLite database.
2. **Transaction Creation (Local)**: Cashier adds items $\rightarrow$ Cart calculates subtotal, discounts, taxes $\rightarrow$ Cashier tenders payment $\rightarrow$ Local atomic transaction writes `sales`, `sale_items`, `payments`, `stock_movements`, `audit_events`, and `sync_outbox`.
3. **Receipt Spooling (Local)**: Print job is enqueued $\rightarrow$ ESC/POS generator formats binary commands $\rightarrow$ Dispatched to USB/Network printer.
4. **Outbox Synchronization (Terminal $\rightarrow$ Cloud/Master)**: Background worker polls `sync_outbox` $\rightarrow$ Batches un-synced events $\rightarrow$ Sends with idempotency keys $\rightarrow$ Marks events synced upon server ACK.

## 6. Interfaces & Contracts
- **Desktop IPC Bridge**: Secure typed Electron `contextBridge` API separating Renderer from Main process (e.g., `window.api.sales.checkout()`, `window.api.printer.printReceipt()`).
- **Domain API**: Pure TypeScript business calculation layer (`calculateCartTotals()`, `allocateFifoBatches()`).
- **Sync Protocol Contract**: JSON event payload containing `eventId`, `deviceId`, `branchId`, `sequenceNumber`, `entityType`, `action`, `payload`, `checksum`.

## 7. Failure Cases & Resilience
- **Power Loss / Sudden Crash**: SQLite WAL mode and atomic transactions ensure no partial sales exist upon restart.
- **Internet Outage**: POS operates normally for days/weeks; `sync_outbox` buffers all events and drains automatically when connection restores.
- **Printer Paper Out / Disconnected**: Print job status marked `FAILED`; sale remains `COMPLETED`. Cashier alerted with non-blocking "Retry Print" or "Reprint Later" options.
- **Duplicate Barcode Scans**: Configurable scanner debounce (default $80\text{ms}$) prevents unintended double-scans from slow human trigger release.

## 8. Security Considerations
- Zero raw Node.js API access in Electron renderer (`nodeIntegration: false`, `contextIsolation: true`).
- Local passwords and manager PINs hashed using Argon2id / PBKDF2 with unique salts.
- Hardware-bound terminal identity verified via cryptographic device signatures on sync payloads.
- Role-based authorization gates all privileged actions (voids, price overrides, refunds, drawer opening).

## 9. Testing Requirements
- Unit tests for all financial math, tax rounding, and FIFO deduction algorithms.
- SQLite transaction rollback tests simulating crash during stock deduction.
- Idempotency tests verifying duplicate event sync causes zero state corruption.
- End-to-end simulated cashier checkout flow under high scanner load ($>10$ items/sec).

## 10. Acceptance Criteria
- Desktop POS boots and completes full sale flow with network cable physically disconnected.
- Local SQLite database passes integrity checks after 1,000 continuous simulated sales.
- Receipt generated matches ESC/POS binary specification for 58mm and 80mm widths.
- All monetary amounts calculate without floating-point errors (exact paisa precision).

## 11. Open Decisions
- *Local Master vs P2P LAN Sync*: Default to single Master terminal with auto-failover to secondary counter if master goes offline.
- *FBR QR Signing*: Implement as pluggable local or cloud-delegated adapter depending on customer FBR tier.

## 12. Dependencies
- `@billmate/shared-types`, `@billmate/domain`, `@billmate/database-schema`, `@billmate/design-system`, `@billmate/utils`.

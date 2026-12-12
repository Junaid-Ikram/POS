# Offline-First Architecture — BillMate POS

## 1. Purpose
This document defines the offline-first engineering principles and execution model for **BillMate POS**. It guarantees that all cashier and retail workflows remain 100% operational without internet connectivity, local network access, or external cloud infrastructure.

## 2. Scope
Applies to the Electron Desktop Cashier application (`apps/desktop-pos`), local embedded SQLite WAL storage engine, device-local cryptographic verification, local stock allocation, and outbox event buffering.

## 3. Core Offline Invariants
1. **Zero Remote Dependencies on Checkout Path**: The cashier checkout path must never emit a remote HTTP/WebSocket request, DNS resolution, or cloud token verification before committing a sale.
2. **Local Authority for Sales**: The local POS terminal is the sole authority for generating receipt numbers, deducting local stock, and recording payments while offline.
3. **Atomic Local Durability**: Transactions are committed to local disk via SQLite Write-Ahead Logging (WAL) before presenting confirmation or printing receipts.

## 4. Local Transaction Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor Cashier
    participant UI as React POS View
    participant IPC as Preload IPC Bridge
    participant Repo as Local SQLite Repository
    participant WAL as Disk (SQLite WAL)
    participant Spooler as ESC/POS Print Spooler
    participant Outbox as Sync Outbox Table

    Cashier->>UI: Scan Items & Press F10 (Checkout)
    UI->>IPC: invoke('sales:checkout', payload)
    IPC->>Repo: BEGIN IMMEDIATE TRANSACTION
    Repo->>Repo: Validate Cart Totals & Payments
    Repo->>Repo: INSERT INTO sales & sale_items
    Repo->>Repo: INSERT INTO payments
    Repo->>Repo: UPDATE stock_balances (Decrement)
    Repo->>Repo: INSERT INTO stock_movements (SALE)
    Repo->>Repo: INSERT INTO audit_events
    Repo->>Outbox: INSERT INTO sync_outbox (Payload Event)
    Repo->>WAL: COMMIT TRANSACTION (Sync to Disk)
    Repo-->>IPC: SaleSuccess (Receipt Data)
    IPC-->>UI: Clear Cart & Show Success Banner (<25ms)
    IPC->>Spooler: Enqueue Print Job (Non-blocking)
    Spooler->>Spooler: Dispatch ESC/POS Bytes to Printer
```

## 5. Local Database Engine Configuration

The local SQLite instance is initialized with parameters tuned for high write durability and multi-thread read concurrency:

```sql
-- SQLite Performance & Durability Pragmas
PRAGMA journal_mode = WAL;            -- Concurrent readers & writers via Write-Ahead Log
PRAGMA synchronous = NORMAL;           -- Safe on crash, zero disk bottlenecks on SSD
PRAGMA foreign_keys = ON;              -- Enforce relational integrity
PRAGMA busy_timeout = 5000;            -- Wait up to 5s on locked tables before error
PRAGMA temp_store = MEMORY;            -- Fast temporary tables and intermediate sorts
PRAGMA cache_size = -64000;            -- 64MB dedicated RAM page cache
PRAGMA mmap_size = 268435456;          -- 256MB memory-mapped I/O for instant reads
```

## 6. Offline Identification & Receipt Sequencing Strategy

To prevent primary key collisions when multiple offline terminals synchronize to the cloud:
1. **Globally Unique Primary Keys**: All records use UUIDv7 (time-ordered 128-bit identifiers) generated locally.
2. **Deterministic Human-Readable Receipt Numbers**: Formatted as:
   $$\text{REC}-\langle\text{BranchCode}\rangle-\langle\text{TerminalCode}\rangle-\langle\text{YYYYMMDD}\rangle-\langle\text{SequenceNumber}\rangle$$
   *Example*: `REC-KHI01-T02-20260831-000142`
   - Sequence number is tracked in a local atomic table (`terminal_sequences`) isolated to that specific terminal hardware.
   - Guaranteed zero collisions across any number of disconnected terminals.

## 7. Failure Cases & Recovery Mechanisms
- **Sudden Power Interruption during Checkout**: SQLite WAL guarantees atomicity. Upon application restart, SQLite automatically runs WAL recovery in $< 50\text{ms}$; either the complete sale exists in the database or the transaction rolled back cleanly.
- **Offline Period Exceeding 30 Days**: The `sync_outbox` is designed to queue over $1,000,000$ events without degradation due to indexing on `(is_synced, sequence_number)`.
- **Negative Stock while Offline**: If enabled by store policy, offline sales can decrement stock balances below zero. When online, subsequent goods receiving or stock adjustments reconcile the balance via the ledger history.

## 8. Security Considerations
- Local database file is encrypted at rest using SQLCipher (AES-256) where required by regulatory compliance.
- Cashier credentials and manager PINs are verified using local Argon2id hashes with unique salts stored in SQLite.

## 9. Testing Requirements
- **Simulated Network Severing**: Test suite executes 500 checkout transactions with `nock` or firewall blocking all outbound connections.
- **Process Termination Test**: Terminate the Electron process during SQLite write execution; restart and assert database consistency.

## 10. Acceptance Criteria
- 100% of cashier features (product lookup, cart, discounts, split payment, receipt printing, shift reconciliation) function identically with or without network access.
- Local checkout execution completes in $< 30\text{ms}$.

## 11. Open Decisions
- *WAL Auto-Checkpoint Threshold*: Set to default $1000$ pages with automatic background checkpoint on shift closure.

## 12. Dependencies
- `better-sqlite3`, `uuidv7` / `@billmate/utils`.

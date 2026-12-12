# Testing Strategy & Quality Assurance Framework — BillMate POS

## 1. Purpose
This document establishes the automated testing architecture, test layers, failure injection protocols, offline simulation matrices, and acceptance validation standards for **BillMate POS**.

## 2. Scope
Applies to Unit Tests, Integration Tests, End-to-End (E2E) POS flows, Hardware Mock testing, Offline network severance testing, and SQLite transactional rollback testing.

## 3. Testing Pyramid & Framework Stack

```mermaid
graph TD
    subgraph Test_Pyramid [BillMate Testing Pyramid]
        E2E[End-to-End Tests: Playwright / Electron Spectron<br/>Complete Checkout Flow, Barcode Scan to Print Output]
        Integ[Integration Tests: Vitest + In-Memory SQLite<br/>Repository Transactions, Outbox Queue, Migration Up/Down]
        Unit[Unit Tests: Vitest<br/>Cart Totals, Tax Rounding, FIFO Allocator, Split Payments, ESC/POS Bytes]
    end
```

- **Unit Testing**: `vitest` (fast, zero external I/O, 100% deterministic pure domain math).
- **Integration Testing**: `vitest` with embedded `:memory:` SQLite instances and fake hardware adapters.
- **E2E UI Testing**: `playwright` automating Electron window workflows.

## 4. Test Categories & Scenarios

### 4.1. Unit Test Coverage Matrix
- **Money & Rounding**: Paisa arithmetic, floating-point trap avoidance, half-up banker's rounding compliance.
- **Cart Engine**: Line discount application, invoice-level percentage discounts, Pakistani Sales Tax (17%, 18%, 0% exempt) calculations.
- **FIFO Batch Allocation (Pharmacy)**: Given multiple batches with varying expiry dates, assert oldest unexpired batch is depleted first.
- **ESC/POS Generator**: Assert exact binary byte sequences generated for given receipt inputs.

### 4.2. Transactional Rollback & Integrity Tests
- **Simulated DB Crash during Multi-Item Checkout**: Inject failure during `INSERT INTO sale_items`; verify SQLite rolls back entire transaction, leaving no orphaned `sales` record and unmodified `stock_balances`.
- **Negative Stock Prevention**: Assert sale transaction rolls back when selling out-of-stock items under strict inventory mode.

### 4.3. Offline & Failure Injection Matrix

| Test Scenario | Injection Method | Expected Behavior |
| :--- | :--- | :--- |
| **Physical Network Severing** | Drop socket connections / toggle offline mock | POS executes sales, prints receipts, and queues events to `sync_outbox` without any UI freeze. |
| **Printer Disconnection / Paper Out** | Mock printer emits error / socket timeout | Sale commits successfully; print job marked `FAILED`; UI displays non-blocking reprint alert. |
| **Rapid Barcode Scanner Flood** | Inject 100 scans within $2000\text{ms}$ | Scanner stream buffer processes all barcodes in order without dropping items or corrupting quantities. |
| **Duplicate Sync Event Replay** | Send identical sync batch twice | Receiving server responds `200 OK` on second batch with zero duplicate sales in database. |
| **Process Crash mid-Shift** | Issue `process.exit(1)` mid-operation | On relaunch, SQLite WAL cleanly recovers database; shift remains open with accurate balances. |

## 5. Continuous Integration (CI) Pipeline
- **Pre-Commit Hook**: Linting (`eslint`), Typecheck (`tsc --noEmit`), and Unit Tests (`vitest run`).
- **CI Build Server**: Runs full unit, integration, and migration test suite on Windows and Linux runners before allowing PR merge.

## 6. Acceptance Criteria
- Code coverage $> 85\%$ across `@billmate/domain` and `@billmate/database-schema`.
- Zero flaky tests tolerated in CI pipeline.
- All offline failure injection tests pass 100% reliably.

## 7. Dependencies
- `vitest`, `@playwright/test`, `better-sqlite3`.

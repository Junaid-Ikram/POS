# Architecture Specification — BillMate POS Platform

## 1. Purpose
This document provides the definitive architectural blueprint for **BillMate POS**, detailing the process boundaries, module dependency graph, inter-process communication (IPC) contracts, data storage layers, hardware subsystem architecture, and distributed synchronization topology.

## 2. Scope
Covers the entire monorepo architecture: Electron Main & Renderer processes, Preload context bridge, SQLite embedded storage, shared domain logic, hardware adapters, LAN synchronization mesh, and the Next.js/PostgreSQL cloud management layer.

## 3. Requirements
- **Strict Process Isolation**: Electron Renderer must be fully sandboxed with `nodeIntegration: false` and `contextIsolation: true`.
- **Zero Business Logic in UI**: React components act solely as view layers; all calculations reside in `@billmate/domain`.
- **Atomic Local Transactions**: All state modifications in Desktop POS must be ACID compliant within SQLite transactions.
- **Pluggable Hardware Abstractions**: Hardware drivers (printers, scanners, scales) must conform to common interfaces.

## 4. System Architecture & Component Diagram

```mermaid
graph TD
    subgraph Monorepo_Root [BillMate Monorepo]
        subgraph Packages [Shared Packages]
            ST[packages/shared-types]
            DOM[packages/domain]
            DBS[packages/database-schema]
            DS[packages/design-system]
            UTL[packages/utils]
        end

        subgraph Desktop_App [apps/desktop-pos (Electron + React)]
            subgraph Electron_Main [Electron Main Process]
                MainBoot[Lifecycle & Window Manager]
                IPCRouter[Typed IPC Router]
                SQLiteEngine[Better-SQLite3 WAL Engine]
                PrintSpooler[ESC/POS Print Spooler]
                BarcodeService[Keyboard Wedge & Raw Scanner Service]
                LANSyncServer[LAN Discovery & Sync Mesh]
                OutboxWorker[Sync Outbox Processor]
            end

            subgraph Preload_Bridge [Preload Layer]
                Bridge[Secure ContextBridge API]
            end

            subgraph React_Renderer [Renderer Process (React 18)]
                POSUI[High-Density POS Shell]
                CheckoutView[Checkout & Cart View]
                ShiftView[Shift & Drawer Management]
                VerticalViews[Grocery / Pharmacy / Boutique / Restaurant Views]
                StateStore[Local UI State Management]
            end
        end

        subgraph Web_Cloud_App [apps/web (Next.js 14 + Postgres)]
            NextApp[Next.js App Router]
            CloudAPI[Cloud REST / Sync Ingestion API]
            CloudDB[(PostgreSQL Cloud Database)]
        end
    end

    %% Dependency Connections
    DOM --> ST
    DBS --> ST
    DS --> ST
    UTL --> ST

    Desktop_App --> Packages
    Web_Cloud_App --> Packages

    React_Renderer --> Bridge
    Bridge --> IPCRouter
    IPCRouter --> SQLiteEngine
    IPCRouter --> PrintSpooler
    IPCRouter --> BarcodeService
    IPCRouter --> LANSyncServer

    OutboxWorker -.->|HTTPS / WSS| CloudAPI
    LANSyncServer <.->|UDP Discovery + TCP Sync| OtherCounters[Other Local LAN POS Counters]
```

## 5. Module Dependency Map & Boundaries

```text
@billmate/shared-types (No internal dependencies)
       ▲
       │
┌──────┴────────────────────────┬────────────────────────┐
│                               │                        │
@billmate/utils          @billmate/database-schema   @billmate/design-system
       ▲                                ▲                │
       │                                │                │
@billmate/domain ───────────────────────┘                │
       ▲                                                 │
       ├─────────────────────────────────────────────────┤
       │                                                 │
apps/desktop-pos                                     apps/web
 (Electron + SQLite)                           (Next.js + PostgreSQL)
```

### Module Boundaries & Invariants:
1. `@billmate/shared-types`: Pure TypeScript interfaces, DTOs, Enums, and Zod schemas. Zero runtime dependencies.
2. `@billmate/domain`: Pure financial math, cart algorithms, tax calculation, FIFO batch depletion, and validation logic. **Must never import React, Electron, or database drivers**.
3. `@billmate/database-schema`: SQLite and PostgreSQL DDL definitions, migration scripts, and seed generators.
4. `@billmate/design-system`: CSS variables, color tokens, high-density typography, thermal receipt templates, and hotkey configurations.
5. `@billmate/utils`: Nanoid generators, crypto hashing (Argon2/PBKDF2), date/time formatters, and Pakistani Rupee (PKR) formatting utilities.

## 6. Process Boundaries & IPC Contracts

Electron security is enforced through strict typed IPC channels:

```typescript
// IPC API Contract Exposed to Renderer (via Preload)
export interface BillMateDesktopAPI {
  sales: {
    createSale(payload: CreateSaleRequest): Promise<SaleResponse>;
    holdSale(payload: HoldSaleRequest): Promise<HeldSaleResponse>;
    recallSale(heldSaleId: string): Promise<CartState>;
    voidSale(saleId: string, reason: string, managerPin?: string): Promise<VoidResult>;
  };
  products: {
    lookupByBarcode(barcode: string): Promise<ProductLookupResult | null>;
    searchProducts(query: string, limit?: number): Promise<ProductLookupResult[]>;
  };
  inventory: {
    getStockLevel(productId: string, variantId?: string): Promise<number>;
    getBatches(productId: string): Promise<StockBatch[]>;
  };
  shifts: {
    getCurrentShift(): Promise<CashSession | null>;
    openShift(openingCash: number, notes?: string): Promise<CashSession>;
    closeShift(countedCash: number, notes?: string): Promise<ShiftCloseResult>;
    addCashMovement(type: 'CASH_IN' | 'CASH_OUT', amount: number, reason: string): Promise<CashMovement>;
  };
  printer: {
    printReceipt(saleId: string): Promise<PrintJobStatus>;
    reprintReceipt(saleId: string, managerPin?: string): Promise<PrintJobStatus>;
    kickDrawer(): Promise<boolean>;
    testPrint(printerId?: string): Promise<boolean>;
  };
  sync: {
    getSyncStatus(): Promise<SyncStatus>;
    triggerSync(): Promise<void>;
  };
  auth: {
    login(pinOrPassword: string, username?: string): Promise<AuthSession>;
    logout(): Promise<void>;
    verifyManagerPin(pin: string): Promise<boolean>;
  };
}
```

## 7. Failure Cases & Resilience Strategies
- **IPC Payload Corruption**: All IPC requests passing through the Preload bridge are validated using Zod schemas; invalid payloads are rejected with descriptive error codes.
- **Main Process Crashing**: Electron crash reporter captures minidumps; SQLite WAL ensures zero corrupt database pages upon relaunch.
- **Renderer Freezing**: Background tasks (printing, sync, scanner processing) run in the Main process and worker threads, keeping hardware responsive regardless of UI load.

## 8. Security Considerations
- **Content Security Policy (CSP)**: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' http://localhost:* ws://localhost:*`.
- **Sandboxing**: `sandbox: true` enabled on Electron BrowserWindow.
- **SQL Injection Prevention**: 100% of SQLite database queries use parameterized prepared statements (`db.prepare('...').run(params)`).

## 9. Testing Requirements
- Unit testing for all IPC handler routing and parameter validation.
- Process isolation tests ensuring `window.require`, `process`, and Node globals are undefined in the Renderer.
- Architectural boundary linting using ESLint `import/no-restricted-paths`.

## 10. Acceptance Criteria
- Desktop application builds and launches with clean context isolation.
- Renderer communicates with Main process exclusively via typed `window.api` IPC bridge.
- Domain calculations compile and run identically in Node, Electron, and Browser runtimes.

## 11. Open Decisions
- *Thread Pooling for Local Sync*: Main process thread vs Dedicated Node Worker thread for high-traffic multi-counter LAN hubs.

## 12. Dependencies
- `electron`, `better-sqlite3`, `zod`, `@billmate/shared-types`, `@billmate/domain`.

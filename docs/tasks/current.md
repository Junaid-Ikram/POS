# Current Active Tasks — BillMate POS

## Active Phase: Phase 1 — Shared Core Packages & Domain Logic

### Task: TSK-P1-001 — Author `@billmate/shared-types`
- **Phase**: Phase 1
- **Status**: READY_TO_START
- **Owner**: Lead Engineer
- **Description**: Implement strictly-typed DTOs, Enums, IPC interfaces, and Zod schemas for Sales, Cart, Shift Sessions, Products, Batches, Inventory Ledgers, and Sync Outbox Events.
- **Dependencies**: `TSK-P0-001` (Complete), `TSK-P0-LIC` (Complete)
- **Target Files**:
  - `packages/shared-types/package.json`
  - `packages/shared-types/src/index.ts`
  - `packages/shared-types/src/sales.ts`
  - `packages/shared-types/src/inventory.ts`
  - `packages/shared-types/src/products.ts`
  - `packages/shared-types/src/shifts.ts`
  - `packages/shared-types/src/sync.ts`
  - `packages/shared-types/src/hardware.ts`
  - `packages/shared-types/src/audit.ts`
- **Acceptance Criteria**:
  - 100% type coverage for core POS domain entities.
  - Zero runtime dependencies aside from `zod`.
  - Compiles cleanly with strict TypeScript checks.

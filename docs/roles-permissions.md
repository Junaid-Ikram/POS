# Roles, Permissions & Access Control (RBAC) — BillMate POS

## 1. Purpose
This document defines the Role-Based Access Control (RBAC) model, system roles, permission hierarchy, and managerial override workflows for **BillMate POS**.

## 2. Scope
Applies to both Desktop POS (offline authorization guards and manager PIN prompts) and Cloud Web Management (multi-branch administrative authorization).

## 3. Standard System Roles

| Role | Target User | Description |
| :--- | :--- | :--- |
| **OWNER / SUPER_ADMIN** | Business Proprietor | Full uncontrolled system authority across all branches, configurations, financial ledgers, and staff settings. |
| **BRANCH_ADMIN** | Store General Manager | Comprehensive management of store inventory, purchasing, pricing, cash reconciliation, and local staff. |
| **SHIFT_MANAGER** | Floor Supervisor | Authority to approve voids, price overrides, excessive discounts, manual drawer kicks, and cash payouts. |
| **CASHIER** | Checkout Operator | High-speed billing, item scanning, payment collection, held cart recall, and shift cash counting. |
| **INVENTORY_CLERK** | Warehouse Operator | Stock counts, batch creation, goods receiving, stock transfers, and damage reporting. |
| **ACCOUNTANT** | Finance Auditor | Read-only financial reporting, tax summaries, supplier ledger auditing, and Z-report review. |

## 4. Granular Permission Catalog

```typescript
export const PERMISSIONS = {
  // Sales & Checkout
  SALE_CREATE: 'sale:create',
  SALE_VOID: 'sale:void',                   // Manager PIN required
  SALE_RETURN: 'sale:return',
  SALE_REPRINT: 'sale:reprint',
  PRICE_OVERRIDE: 'sale:price_override',    // Manager PIN required
  DISCOUNT_APPLY: 'sale:discount_apply',
  DISCOUNT_EXCESS: 'sale:discount_excess',  // Manager PIN required (>10%)

  // Cash & Shifts
  DRAWER_OPEN_MANUAL: 'shift:drawer_manual',// Manager PIN required
  SHIFT_OPEN: 'shift:open',
  SHIFT_CLOSE: 'shift:close',
  CASH_PAYOUT: 'shift:cash_payout',         // Petty cash expense

  // Inventory & Products
  PRODUCT_CREATE: 'product:create',
  PRODUCT_EDIT: 'product:edit',
  PRODUCT_DELETE: 'product:delete',
  STOCK_ADJUST: 'stock:adjust',
  PURCHASE_RECEIVE: 'purchase:receive',

  // Reports & Auditing
  REPORT_VIEW_SALES: 'report:view_sales',
  REPORT_VIEW_PROFIT: 'report:profit_margins',
  REPORT_EXPORT: 'report:export',
  AUDIT_LOG_VIEW: 'audit:view',

  // System & Users
  USER_MANAGE: 'user:manage',
  SETTINGS_EDIT: 'settings:edit'
} as const;

export type PermissionId = typeof PERMISSIONS[keyof typeof PERMISSIONS];
```

## 5. Permission Matrix by Role

| Permission | OWNER | BRANCH_ADMIN | SHIFT_MANAGER | CASHIER | INVENTORY_CLERK | ACCOUNTANT |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `sale:create` | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| `sale:void` | ✅ | ✅ | ✅ | 🔒 (PIN) | ❌ | ❌ |
| `sale:return` | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| `sale:price_override` | ✅ | ✅ | ✅ | 🔒 (PIN) | ❌ | ❌ |
| `sale:discount_excess` | ✅ | ✅ | ✅ | 🔒 (PIN) | ❌ | ❌ |
| `shift:drawer_manual` | ✅ | ✅ | ✅ | 🔒 (PIN) | ❌ | ❌ |
| `shift:close` | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| `shift:cash_payout` | ✅ | ✅ | ✅ | 🔒 (PIN) | ❌ | ❌ |
| `stock:adjust` | ✅ | ✅ | ✅ | ❌ | ✅ | ❌ |
| `report:profit_margins`| ✅ | ✅ | ❌ | ❌ | ❌ | ✅ |
| `user:manage` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |

*(Note: 🔒 (PIN) indicates an inline supervisor authorization prompt allowing cashiers to proceed if a manager approves).*

## 6. Managerial Override Protocol
1. Cashier attempts restricted action (e.g. `PRICE_OVERRIDE`).
2. POS intercepts action and displays a high-contrast modal: `Manager Authorization Required for Price Override`.
3. Shift Manager or Store Admin enters their 4-digit PIN.
4. System validates PIN against local SQLite `users` with `SHIFT_MANAGER` or higher role.
5. Action executes; an `AUDIT_EVENT` is recorded linking both the Cashier ID and the approving Manager ID.

## 7. Security Considerations
- Role assignments and permission checks are strictly validated on the backend/IPC layer; UI button visibility toggles are cosmetic only.

## 8. Testing Requirements
- Unit tests verifying every permission gate accurately blocks unauthorized users and permits valid manager PIN overrides.

## 9. Acceptance Criteria
- Unauthorized actions are rejected at the IPC boundary with a structured `PERMISSION_DENIED` error.
- All managerial overrides are recorded with full metadata in `audit_events`.

## 10. Open Decisions
- *Custom User Roles*: Support dynamic role creation in Cloud Web Portal.

## 11. Dependencies
- `@billmate/shared-types`, `@billmate/domain`.

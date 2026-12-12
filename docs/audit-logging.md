# Audit Logging & Compliance Ledger — BillMate POS

## 1. Purpose
This document specifies the immutable audit logging architecture for **BillMate POS**, guaranteeing non-repudiation, tamper-detection, and forensic traceability for all sensitive retail, inventory, and managerial actions.

## 2. Scope
Applies to local SQLite audit storage on Desktop POS and centralized audit aggregation on the Cloud Management Portal.

## 3. Audit Event Model & Schema

Every audit record captures the full 5W context (Who, What, When, Where, Why) along with state snapshots:

```typescript
export interface AuditEvent {
  id: string;                    // UUIDv7 unique identifier
  branchId: string;              // Branch UUID
  terminalId: string;            // Physical register device ID
  userId: string;                // Primary actor UUID
  supervisorId?: string;         // Authorizing manager UUID (for overrides)
  eventType: AuditEventType;     // Standardized event code
  entityName: string;            // Table / Domain object (e.g. 'sale', 'product')
  entityId: string;              // Primary key of affected entity
  beforeState?: Record<string, unknown>; // JSON state snapshot before modification
  afterState?: Record<string, unknown>;  // JSON state snapshot after modification
  reason?: string;               // Mandatory user-entered reason note
  ipAddress?: string;            // Network address
  timestamp: string;             // ISO-8601 UTC timestamp
}
```

## 4. Mandatory Audited Events

| Event Code | Trigger Description | Mandatory Metadata |
| :--- | :--- | :--- |
| `SALE_VOID` | Entire sale cancelled after items were rung up | Cart item list, total value, cashier ID, supervisor ID, void reason note |
| `ITEM_VOID` | Line item removed after scan | Product SKU, quantity, value, cashier ID |
| `PRICE_OVERRIDE` | Unit price altered during checkout | Original price, new price, product ID, supervisor ID, reason |
| `DISCOUNT_OVERRIDE` | Cart/item discount exceeding cashier threshold | Standard discount, applied discount, supervisor ID |
| `DRAWER_KICK_MANUAL` | Cash drawer opened without an active sale | Cashier ID, supervisor ID, reason (e.g. "Making change") |
| `SHIFT_VARIANCE` | Shift closed with cash over/short $|variance| > 0$ | Expected cash, actual cash, variance, cashier ID, notes |
| `STOCK_ADJUSTMENT` | Manual stock balance modification | Previous qty, new qty, adjustment type (Damage/Lost/Correction) |
| `RECEIPT_REPRINT` | Previous receipt reprinted | Sale ID, receipt number, cashier ID, reprint reason |
| `CONFIG_CHANGE` | System tax rates, business details altered | Old config, new config, user ID |

## 5. Storage & Immutability Guarantees
1. **Local SQLite Immutability**: The `audit_events` table contains zero `UPDATE` or `DELETE` triggers or queries in application code.
2. **Sequential Hashing**: Each audit record stores a SHA-256 hash chaining to the previous audit record's hash (`prev_hash`), creating an immutable hash chain to detect any manual database tampering.

## 6. Audit Trail Data Flow

```mermaid
sequenceDiagram
    autonumber
    actor Cashier
    actor Manager
    participant POS as POS Interface
    participant Domain as Domain Authorization Engine
    participant DB as SQLite Audit Ledger
    participant Cloud as Cloud Sync Outbox

    Cashier->>POS: Attempt Price Override (Rs. 1,000 -> Rs. 850)
    POS->>Manager: Prompt Manager Authorization PIN
    Manager->>POS: Enter 4-Digit PIN & Select Reason ("Customer Loyalty Courtesy")
    POS->>Domain: Verify Supervisor Authority
    Domain->>DB: INSERT INTO audit_events (PRICE_OVERRIDE, before: 1000, after: 850, supervisorId)
    DB->>Cloud: Queue to sync_outbox
    DB-->>POS: Approval Confirmed
    POS-->>Cashier: Apply Price & Continue Checkout
```

## 7. Failure Cases & Tampering Alerts
- **Hash Chain Breach**: If SQLite verification detects a broken `prev_hash` link, an un-dismissable red security alert banner is displayed in the Owner Portal and POS supervisor menu.

## 8. Security Considerations
- Plaintext customer credit card numbers, passwords, and PINs are strictly scrubbed before saving `beforeState` or `afterState` JSON blobs.

## 9. Testing Requirements
- Unit tests validating hash-chain generation and tamper-detection triggers.
- Query test ensuring audit log export generates compliant CSV and PDF reports.

## 10. Acceptance Criteria
- 100% of defined sensitive operations create an audit record with complete metadata in $< 5\text{ms}$.
- Audit logs cannot be deleted through standard application UI or API endpoints.

## 11. Open Decisions
- *Automated SMS Alerts to Owner*: Dispatch instant SMS/WhatsApp on high-value voids ($> \text{Rs. } 10,000$).

## 12. Dependencies
- `@billmate/utils`, `@noble/hashes`.

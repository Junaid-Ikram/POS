# Synchronization Protocol & Multi-Counter Architecture — BillMate POS

## 1. Purpose
This document specifies the synchronization architecture for **BillMate POS**, detailing both the **Local Network (LAN) Multi-Counter Mesh** and the **Asynchronous Cloud Sync Pipeline**. It establishes event outbox/inbox contracts, idempotency rules, conflict resolution policies, and network recovery protocols.

## 2. Scope
Applies to peer-to-peer/master LAN sync across multiple cashier counters within a physical store and asynchronous HTTPS/WebSocket sync between store terminals and the central Cloud Management PostgreSQL database.

## 3. Synchronization Modes & Topology

```mermaid
graph TD
    subgraph Store_Local_LAN [Physical Store Local Network]
        MasterTerm[Master Counter / Terminal 1<br/>SQLite + Local Sync Hub]
        SlaveTerm1[Counter 2 - Terminal<br/>SQLite Local Client]
        SlaveTerm2[Counter 3 - Terminal<br/>SQLite Local Client]

        MasterTerm <-->|UDP Discovery + TCP Sync| SlaveTerm1
        MasterTerm <-->|UDP Discovery + TCP Sync| SlaveTerm2
    end

    subgraph Cloud_Infrastructure [Central Cloud Platform]
        CloudGateway[Next.js / Node Cloud Sync Gateway]
        CloudDB[(PostgreSQL Cloud Database)]
        CloudGateway --> CloudDB
    end

    MasterTerm -.->|Asynchronous HTTPS/WSS Outbox Batch| CloudGateway
    SlaveTerm1 -.->|Direct Cloud Fallback if Master Down| CloudGateway
```

## 4. Outbox & Inbox Event Architecture

### 4.1. Event Envelope Schema
Every entity modification emits a standardized event envelope to `sync_outbox`:

```typescript
export interface SyncEventEnvelope<T = Record<string, unknown>> {
  eventId: string;          // UUIDv7 unique event identifier
  deviceId: string;         // Cryptographic hardware terminal ID
  branchId: string;         // Physical branch UUID
  sequenceNumber: number;   // Monotonically increasing local sequence
  entityType: 'SALE' | 'PAYMENT' | 'STOCK_MOVEMENT' | 'SHIFT' | 'PRODUCT' | 'CUSTOMER';
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'COMPENSATE';
  payload: T;               // Complete serialized entity state or delta
  checksum: string;         // SHA-256 HMAC of payload + sequenceNumber
  timestamp: string;        // ISO-8601 UTC timestamp
}
```

### 4.2. Delivery Guarantees
- **At-Least-Once Delivery**: The client will continuously retry unacknowledged batches using exponential backoff ($1\text{s}, 2\text{s}, 4\text{s}, \dots, \max 60\text{s}$).
- **Idempotency on Ingestion**: The receiving node maintains a `sync_inbox` table indexed by `eventId`. If an event with an existing `eventId` is received, it is recorded as an ACK immediately without re-applying business logic.

## 5. Conflict Resolution Matrix

Financial and ledger entities must never use naive "Last-Write-Wins" (LWW). BillMate classifies data into three synchronization categories:

| Entity Category | Data Types | Sync Conflict Policy | Resolution Mechanism |
| :--- | :--- | :--- | :--- |
| **Immutable Ledgers** | Sales, Payments, Stock Movements, Audit Events, Cash Movements | **Append-Only / No Conflict** | Events are strictly appended to the ledger. If a transaction was created offline on Terminal 2, it is inserted into the cloud ledger without overwriting any Terminal 1 sales. |
| **Master Reference Data** | Product Catalog, Prices, Categories, Tax Rates | **Cloud / Master Authority (LWW with Logical Clocks)** | Central changes from Cloud Portal supersede local drafts. Version counter increments on edit. |
| **Shared Mutable Balances** | Customer Credit Balances, Loyalty Points | **State Re-computation via Ledger** | Instead of syncing raw scalar balances (`balance = 5000`), sync transaction events (`credit_added`, `payment_received`). The final balance is derived by summing verified ledger transactions. |

## 6. LAN Multi-Counter Protocol (Offline Store Mesh)
1. **Discovery**: On boot, the terminal broadcasts a UDP beacon on port `48765` (`BILLMATE_DISCOVER_V1`).
2. **Master Election / Handshake**:
   - The designated Store Master (Terminal 1) responds with its local IP and session token.
   - Secondary terminals establish a persistent WebSocket connection to `ws://<master-ip>:48765/sync`.
3. **Live Stock Broadcast**:
   - When Terminal 2 completes a sale, it emits the `STOCK_MOVEMENT` event over WebSocket to Master.
   - Master updates its local cache and broadcasts the updated stock balance to all connected terminals within $< 50\text{ms}$.
4. **Master Fallback**: If the Store Master goes offline, secondary terminals continue standalone offline sales, buffering events in `sync_outbox` until Master or Cloud reconnects.

## 7. Failure Cases & Edge Scenarios
- **Duplicate Event Flooding**: If a network hiccup causes the client to resend a batch before receiving an ACK, the server uses the `sync_inbox` table with a `PRIMARY KEY(event_id)` constraint; duplicates return HTTP `200 OK` without duplicate processing.
- **Out-of-Order Delivery**: If an item creation event arrives after an item movement event, the movement event is placed in a temporary holding queue (`sync_quarantine`) and processed once the parent entity arrives.
- **Clock Drift**: All timestamps use local hardware clocks plus server time-offset tracking. Ordering is strictly determined by `(deviceId, sequenceNumber)` logical streams rather than absolute wall-clock time.

## 8. Security Considerations
- LAN sync traffic is encrypted using AES-GCM-256 with a pre-shared Store Secret Key configured during branch onboarding.
- Cloud sync authenticates via mutual TLS or short-lived rotating JWT bearer tokens signed by the Cloud Gateway.

## 9. Testing Requirements
- **Simulated Split-Brain Test**: Disconnect two terminals, execute 10 sales on Counter 1 and 10 sales on Counter 2 for the same product, reconnect, and verify ledger consistency without lost sales.
- **Idempotency Benchmark**: Replay 1,000 previously synced events and verify zero database state change.

## 10. Acceptance Criteria
- Multi-counter LAN sync propagates stock changes across local registers in $< 100\text{ms}$.
- Cloud sync drains 10,000 queued offline transactions within $< 15\text{s}$ of network restoration.

## 11. Open Decisions
- *WebRTC DataChannels vs WebSocket for LAN*: WebSockets selected for simplicity and stability on local subnets.

## 12. Dependencies
- `@billmate/shared-types`, `@billmate/utils`, `ws`.

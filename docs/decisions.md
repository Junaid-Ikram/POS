# Architectural Decision Records (ADR) — BillMate POS

## 1. Purpose
This document records key architectural, technological, and design decisions made for the **BillMate POS Platform**, documenting the context, alternatives evaluated, rationale, and consequences.

---

### ADR-001: Local-First Embedded SQLite WAL for Desktop Cashiering

- **Status**: ACCEPTED
- **Context**: Pakistani retail stores face frequent internet outages and power instability. Cashier checkout operations must never block on remote network latency or server downtime.
- **Alternatives Evaluated**:
  1. *Web-First with IndexedDB / PWA Cache*: High browser storage volatility, arbitrary storage evictions by OS, limited direct hardware driver control.
  2. *Local Client-Server (PostgreSQL / MySQL on each PC)*: Heavy memory footprint, complex Windows service maintenance, high installation friction.
  3. *Embedded SQLite with WAL Mode*: Extremely lightweight ($< 1\text{MB}$), zero external service dependencies, ACID transactional guarantees, sub-millisecond local reads/writes.
- **Decision**: Adopt embedded **SQLite with Write-Ahead Logging (WAL)** and `Better-SQLite3` in Electron Main process.
- **Consequences**: Cashier operations have zero network latency and 100% offline uptime.

---

### ADR-002: Direct Binary ESC/POS Printing Engine vs HTML/Browser Print

- **Status**: ACCEPTED
- **Context**: 58mm and 80mm thermal receipt printers require exact character width alignment, paper cutting, cash drawer kicking, and instantaneous output without modal popup interruptions.
- **Alternatives Evaluated**:
  1. *Browser `window.print()`*: Slow rendering ($1-3\text{s}$ delay), unaligned paper margins, intrusive OS print preview dialogs.
  2. *PDF Generation + Ghostscript*: Heavy CPU usage, slow startup time on low-end POS hardware.
  3. *Direct Binary ESC/POS Encoder*: Generates raw byte buffers dispatched directly to USB or network port 9100.
- **Decision**: Implement a custom **TypeScript ESC/POS binary command encoder** running in a background Electron print spooler.
- **Consequences**: Instantaneous print jobs ($< 5\text{ms}$), margin-accurate text, native drawer kick and paper cut commands.

---

### ADR-003: Integer Minor Unit (Paisa) Currency Representation

- **Status**: ACCEPTED
- **Context**: JavaScript floating-point numbers (`0.1 + 0.2 !== 0.3`) introduce rounding anomalies in multi-item carts, tax calculations, and split payments.
- **Alternatives Evaluated**:
  1. *Standard IEEE-754 Floats*: Vulnerable to precision bugs and reconciliation mismatches.
  2. *Arbitrary-Precision Decimal Libraries (Decimal.js)*: Adds runtime overhead to performance-critical cart recalculations.
  3. *Integer Minor Units (Paisas)*: Represent all currency as integer paisas ($\text{Rs. } 10.50 = 1050$).
- **Decision**: Represent all monetary values internally as **integer paisas**, with pure utility formatters converting to PKR display strings.
- **Consequences**: 100% exact math, zero rounding errors across all discount, tax, and split-tender calculations.

---

### ADR-004: Decoupled Outbox Event Synchronization for Multi-Counter & Cloud

- **Status**: ACCEPTED
- **Context**: Synchronizing multi-counter lane data and cloud databases without risking duplicate sales, lost updates, or split-brain overwrites.
- **Alternatives Evaluated**:
  1. *Raw Database Table Replication (SymmetricDS / SQLite Session)*: Fragile schema coupling between SQLite and PostgreSQL, opaque conflict resolution.
  2. *Synchronous 2-Phase Commit*: Requires constant network connectivity, violating offline-first requirement.
  3. *Event Outbox / Inbox Pattern with Idempotency Keys*: Transactions write domain event payloads to a local `sync_outbox` in the same atomic commit. An asynchronous worker drains the outbox to LAN Master or Cloud.
- **Decision**: Adopt the **Event Outbox / Inbox Pattern** with UUIDv7 identifiers, device sequence numbers, and immutable ledger appending.
- **Consequences**: Guaranteed delivery, zero duplicate sales, clean decoupled schemas between SQLite and PostgreSQL.

---

### ADR-005: Decoupled FBR Fiscal Gateway Adapter

- **Status**: ACCEPTED
- **Context**: Pakistani tax regulations mandate FBR integration for Tier-1 retailers, but official FBR APIs experience periodic downtime and network timeouts.
- **Decision**: Design an asynchronous **FBR Integration Boundary** that generates local compliant invoice numbers and QR payloads offline, queueing remote submissions to a background retry worker.
- **Consequences**: Sales proceed seamlessly during FBR outages while maintaining strict fiscal compliance upon reconnection.

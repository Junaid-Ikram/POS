# Requirements Specification — BillMate POS

## 1. Purpose
This document establishes the definitive functional, non-functional, and domain-specific requirements for the **BillMate POS Platform**. It serves as the baseline for implementation, QA validation, and acceptance sign-off.

## 2. Scope
Covers requirements across the Desktop Cashier Application, Cloud Management Portal, Shared Domain Logic, Hardware Abstraction Layer, and Synchronization Subsystems for Grocery, Pharmacy, Boutique, and Restaurant verticals in Pakistan.

## 3. Requirements Catalog

### 3.1. Functional Requirements (FR)

#### FR-1: Cashier & Checkout Operations
- **FR-1.1**: The system must support item lookup via USB/HID barcode scan, SKU, manual alphanumeric code, and full-text name search.
- **FR-1.2**: Cart operations must allow quantity increments, fractional quantities (e.g., $1.345\text{ kg}$ for vegetables/meat), price overrides (permission-gated), item-level discounts, and cart-level discounts.
- **FR-1.3**: The system must support Parked / Held Carts (minimum 10 concurrent held carts per register) with custom reference notes (e.g., "Customer fetching wallet").
- **FR-1.4**: The system must support Split Payments across multiple tenders in a single transaction (e.g., Rs. 2,000 Cash + Rs. 3,500 JazzCash + Rs. 1,000 Card).
- **FR-1.5**: Supported payment methods: Cash, Debit/Credit Card (1Link/Visa/Mastercard), JazzCash, Easypaisa, Raast Direct, Bank Transfer, Customer Ledger Credit (Udhaar/Khaata), and Store Credit.
- **FR-1.6**: Automatic exact change calculation upon entering tender amount.

#### FR-2: Shift & Cash Drawer Management
- **FR-2.1**: Shift Open requires entering opening cash float (with denomination breakdown).
- **FR-2.2**: Mid-shift cash operations must allow "Cash In" (Float additions) and "Cash Out" (Petty cash expenses) with mandatory category and reason notes.
- **FR-2.3**: Shift Close requires blind cash count entry, comparing expected cash against counted cash, computing variance (Over/Short), and generating an End-of-Shift Z-Report.

#### FR-3: Inventory & Ledger Accounting
- **FR-3.1**: Every change in inventory must write an immutable stock movement record (`SALE`, `RETURN`, `PURCHASE`, `ADJUSTMENT`, `TRANSFER_IN`, `TRANSFER_OUT`, `DAMAGE`, `EXPIRY`, `OPENING_STOCK`).
- **FR-3.2**: Stock balance must never be updated without an associated movement ledger entry.
- **FR-3.3**: Low stock alerts triggered when stock balance falls below reorder threshold.

#### FR-4: Vertical Business Modes
- **FR-4.1 (Grocery)**: Weight-scale barcode decoding (EAN-13 price/weight embedded formats: `20AAAAAWWWWWCD`), bulk tier pricing (e.g., 1 for Rs. 100, 3 for Rs. 270).
- **FR-4.2 (Pharmacy)**: Batch/Lot tracking, manufacturing and expiry dates, FIFO automatic batch depletion during checkout, near-expiry warnings ($< 90$ days), controlled medicine flag requiring doctor/patient reference.
- **FR-4.3 (Boutique)**: Matrix variant generation (Size $\times$ Color $\times$ Fabric), individual barcode and SKU per SKU-variant combination, garment return/exchange policy enforcement.
- **FR-4.4 (Restaurant)**: Table management with visual floor plan, Dine-In / Takeaway / Delivery modes, Kitchen Order Ticket (KOT) routing to kitchen thermal printers, item modifier groups (e.g., spice level, extra cheese).

#### FR-5: Customer & Credit (Udhaar / Khaata) Management
- **FR-5.1**: Customer profile management: Name, Phone (Pakistani format `03XXXXXXXXX`), CNIC, Credit Limit, Loyalty Points balance, Address.
- **FR-5.2**: Customer ledger tracking for Udhaar (credit) sales with automated credit limit enforcement and partial balance payments.

#### FR-6: Hardware & Receipt Printing
- **FR-6.1**: ESC/POS binary printing support for standard 58mm (32 cols) and 80mm (48 cols) thermal receipt printers via USB, Network (TCP/IP), and Windows Spooler.
- **FR-6.2**: Support for Cash Drawer kick pulse via printer RJ11 port (`ESC p 0 25 250`).
- **FR-6.3**: Thermal receipt reprint capability with explicit "DUPLICATE / REPRINT" banner and audit trail.

#### FR-7: Security & Access Control
- **FR-7.1**: Offline local authentication via Username/Password and 4-6 digit Cashier PIN.
- **FR-7.2**: Role-Based Access Control (RBAC) with granular permissions (`SALE_CREATE`, `SALE_VOID`, `DISCOUNT_APPLY`, `PRICE_OVERRIDE`, `DRAWER_OPEN`, `SHIFT_CLOSE`, `REPORT_VIEW`, etc.).
- **FR-7.3**: Manager PIN popup prompt for restricted actions attempted by cashiers.

### 3.2. Non-Functional Requirements (NFR)

| Requirement ID | Metric | Target SLA |
| :--- | :--- | :--- |
| **NFR-1** | Barcode Scan Latency | $< 15\text{ ms}$ from scanner input to cart update |
| **NFR-2** | Local Transaction Commit | $< 30\text{ ms}$ for atomic SQLite write of 50-item cart |
| **NFR-3** | Offline Availability | $100\%$ operational uptime with zero active network connection |
| **NFR-4** | Local DB Storage | $< 100\text{ MB}$ footprint for 100,000 products and 1 year of sales |
| **NFR-5** | Cold Start Time | $< 2.5\text{ s}$ from executable launch to ready-to-scan POS screen |
| **NFR-6** | Data Integrity | $0\%$ uncommitted or corrupted sales during ungraceful process kill |
| **NFR-7** | Screen Compatibility | Responsive without scrollbar clipping at $1024\times768$, $1366\times768$, and $1920\times1080$ |

## 4. Architecture
Requirements are satisfied through a decoupled architecture where all cashier-facing features reside inside pure local modules in `apps/desktop-pos` and `packages/domain`, completely isolated from network I/O.

## 5. Data Flow
Refer to [Architecture Specification](docs/architecture.md) for sequence flows corresponding to FR-1 through FR-7.

## 6. Interfaces & Contracts
All data structures, request DTOs, and event envelopes are strictly typed in `packages/shared-types`.

## 7. Failure Cases & Exceptions
- **Cashier attempts to exceed customer credit limit**: Transaction blocked unless approved by Manager PIN.
- **Selling out-of-stock item**: Allowed if store setting `ALLOW_NEGATIVE_STOCK` is enabled; otherwise blocked with audible error beep and visual toast.
- **Expired medicine batch scan in Pharmacy mode**: Hard block preventing expired batch sale with prompt to adjust batch inventory.

## 8. Security Considerations
- PINs and passwords must never be stored in plain text; Argon2id hashing with unique salt is mandatory.
- Electron IPC channels must validate argument payloads against Zod schemas before database queries.

## 9. Testing Requirements
- Automated test suite covering 100% of domain pricing, discount stacking, and tax calculations.
- Concurrency test validating multi-register shift closing without race conditions.

## 10. Acceptance Criteria
- All FR-1 through FR-7 criteria validated against physical hardware (ESC/POS printer and USB scanner).
- All NFR-1 through NFR-7 latency benchmarks verified on standard POS hardware (Intel Core i3, 4GB RAM, SSD).

## 11. Open Decisions
- *WhatsApp Receipt Dispatch*: Planned for Phase 11 via Cloud API webhook when online.

## 12. Dependencies
- `@billmate/shared-types`, `@billmate/domain`, Better-SQLite3, Electron.

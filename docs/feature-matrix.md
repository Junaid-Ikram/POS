# Feature Matrix — BillMate POS Platform

## 1. Purpose
This document provides a comprehensive feature matrix mapping business capabilities across retail verticals (General Retail, Grocery, Pharmacy, Boutique, Restaurant) and operational deployment modes (Offline Desktop vs Online Cloud Portal).

## 2. Scope
Covers all system features, operational modes, role access levels, and hardware support across the BillMate platform.

## 3. Core Capability Matrix

| Feature Area | General Retail | Grocery / Kiryana | Pharmacy / Medical | Boutique / Apparel | Restaurant / Café | Desktop (Offline) | Web Portal (Cloud) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **High-Speed Checkout (Barcode / Hotkeys)** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Keyboard-Only Workflow (`F1`-`F12`)** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Split Payments (Cash/Card/JazzCash/Easypaisa)** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Customer Udhaar (Credit) Ledger** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Held / Parked Tickets** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Sales Returns & Exchanges** | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | ✅ |
| **Shift Management & Z-Reports** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **58mm / 80mm ESC/POS Thermal Printing** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Weight-Scale Barcode Decoding (EAN-13)** | ❌ | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ |
| **Loose Item Weighing & Fractional Qty** | ❌ | ✅ | ❌ | ❌ | ✅ | ✅ | ❌ |
| **Batch & Expiry Date Management** | ❌ | ❌ | ✅ | ❌ | ❌ | ✅ | ✅ |
| **FIFO Automated Inventory Depletion** | ❌ | ❌ | ✅ | ❌ | ❌ | ✅ | ✅ |
| **Controlled Drug / Rx Gating** | ❌ | ❌ | ✅ | ❌ | ❌ | ✅ | ✅ |
| **Generic Formula & Chemical Search** | ❌ | ❌ | ✅ | ❌ | ❌ | ✅ | ✅ |
| **Matrix Variants (Size $\times$ Color $\times$ Fit)** | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ | ✅ |
| **Variant-Level Barcode & Stock Tracking** | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ | ✅ |
| **Visual Floor Plan & Table Management** | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ❌ |
| **Kitchen Order Tickets (KOT) Spooling** | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ❌ |
| **Item Modifiers, Notes & Combos** | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ |
| **Bill Split / Merge / Transfer** | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ❌ |
| **Multi-Counter LAN Synchronization** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Cloud Outbox Auto-Sync** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Multi-Branch Central Analytics** | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| **Purchase Orders & Goods Receiving** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Supplier Balances & Invoices** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **FBR Digital Fiscal Integration** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

## 4. Architectural Separation
- **Offline Desktop Application (`apps/desktop-pos`)**: Owns real-time cashiering, peripheral hardware access, local SQLite storage, LAN counter sync, and receipt printing.
- **Web Application (`apps/web`)**: Owns aggregated reporting, multi-branch configuration, catalog master editing, supplier procurement, and centralized user management.

## 5. Data Flow
Capabilities on the Desktop POS operate strictly against the local SQLite WAL database. Updates replicate asynchronously to the Cloud Portal via the Sync Outbox.

## 6. Interfaces & Contracts
All vertical modules share common core types (`Sale`, `SaleItem`, `Payment`, `Customer`, `StockMovement`) extended with vertical metadata payloads (`PharmacyMetadata`, `BoutiqueMetadata`, `RestaurantMetadata`).

## 7. Failure Cases & Degradation
- If a restaurant KOT printer fails, the POS logs a print failure and alerts the cashier with a reprint prompt without cancelling the order.
- If a pharmacy batch has zero stock, the POS alerts the cashier with available alternative batches ordered by FIFO.

## 8. Security Considerations
- Features requiring manager override (`PRICE_OVERRIDE`, `VOID_SALE`, `EXCESS_DISCOUNT`) trigger a modal prompting for Manager PIN authorization, creating an audit log.

## 9. Testing Requirements
- Test coverage ensuring each vertical mode properly activates its dedicated UI components and domain validation rules without cross-contamination.

## 10. Acceptance Criteria
- Activating a business mode dynamically adjusts product entry fields, cart calculations, and receipt formatting to that vertical's specifications.

## 11. Open Decisions
- *Mobile Waiter App*: Future extension for restaurant table ordering.

## 12. Dependencies
- `@billmate/shared-types`, `@billmate/domain`.

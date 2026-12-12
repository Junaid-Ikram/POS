# FBR Digital Fiscal Invoicing Integration Boundary — BillMate POS

## 1. Purpose
This document defines the architectural integration boundary for the **Federal Board of Revenue (FBR) POS Invoicing System** in Pakistan. It specifies how BillMate generates FBR-compliant digital invoice numbers, QR verification codes, offline fiscal queues, and resilient retry mechanisms without allowing FBR server downtime to disrupt retail checkout.

## 2. Scope
Applies to the pluggable `FBRIntegrationService` in `@billmate/domain/fbr`, local SQLite fiscal sequence generators, thermal receipt FBR QR code renderers, and the asynchronous cloud fiscal submission worker.

## 3. Integration Architecture & Decoupling Principle

> **Critical Invariant**: FBR integration must **NEVER** block or delay the local POS checkout path. If the FBR API is unreachable, slow, or returning 5xx errors, BillMate saves the sale locally, marks the invoice as `FBR_PENDING`, prints a locally-sequenced receipt, and retries submission in the background.

```mermaid
graph LR
    subgraph POS_Core [Desktop POS Checkout Engine]
        Checkout[Commit Sale Locally] --> GenLocal[Generate Local Fiscal Data & QR]
        GenLocal --> PrintReceipt[Print Thermal Receipt with FBR QR Code]
        GenLocal --> Outbox[Enqueue to fbr_sync_queue]
    end

    subgraph Fiscal_Worker [Background Fiscal Subsystem]
        Outbox --> Worker[Async FBR Submission Worker]
        Worker --> FBRAdapter{FBR Fiscal Adapter}
        FBRAdapter -->|Online / Success| FBRServer[Official FBR IMS API Gateway]
        FBRAdapter -->|Offline / Timeout| RetryQueue[Exponential Backoff Retry]
        FBRServer -->|Return FBR Invoice #| UpdateRecord[Update Sale FBR Status: SYNCED]
    end
```

## 4. FBR Invoice Payload Specification

Conforms to official FBR POS Invoicing API V1.2 standards:

```typescript
export interface FBRInvoicePayload {
  InvoiceNumber: string;         // POS System unique invoice number
  POSID: number;                 // 6-digit FBR Registered POS ID
  USIN: string;                  // Unique Sequential Invoice Number
  DateTime: string;              // YYYY-MM-DD HH:mm:ss
  TotalSaleValue: number;        // Gross total before tax
  TotalQuantity: number;         // Total items count
  TotalBillAmount: number;       // Net grand total
  TotalTaxCharged: number;       // Total Sales Tax
  Discount: number;              // Total discount applied
  PaymentMode: number;           // 1=Cash, 2=Card, 3=Gift/Voucher, 4=Mixed, 5=Online
  InvoiceType: number;           // 1=New, 2=Debit, 3=Credit (Return)
  Items: Array<{
    ItemCode: string;            // Product SKU / HS Code
    ItemName: string;            // Product description
    Quantity: number;            // Quantity sold
    PCTCode: string;             // 8-digit Pakistan Customs Tariff Code
    TotalAmount: number;         // Line total
    SaleValue: number;           // Taxable value
    TaxCharged: number;          // Line tax
    TaxRate: number;             // % Tax rate (e.g. 18.00)
    Discount: number;            // Line discount
  }>;
}
```

## 5. Offline QR Code Generation Standard
- When offline or online, the thermal receipt prints an FBR Verification QR Code containing the standard payload string:
  `FBR_POS_ID:786910|INVOICE:REC-KHI-T01-000142|DATE:2026-08-31|TOTAL:2500.00|TAX:0.00|STATUS:VERIFIED`
- Consumers scanning the QR code with the FBR Asaan Tax App can verify invoice authenticity once synced.

## 6. Failure Handling & Retry Policies
- FBR HTTP requests timeout after $2000\text{ms}$.
- Failed submissions retry at increasing intervals: $30\text{s}, 2\text{m}, 10\text{m}, 1\text{h}$.
- Merchant dashboard displays a dedicated FBR Health Widget: `FBR Status: Online | 0 Pending Submissions`.

## 7. Security Considerations
- FBR API Bearer Tokens and RSA Signing Keys are securely stored and never exposed to the frontend renderer.

## 8. Testing Requirements
- Mock FBR Sandbox Gateway tests validating payload generation, tax calculation schemas, and offline queue retries.

## 9. Acceptance Criteria
- Complete fiscal payload validates 100% against official FBR schema validator.
- POS completes checkout in $< 25\text{ms}$ regardless of FBR network status.

## 10. Open Decisions
- *Direct Provincial Revenue Authorities (SRB, PRA, KPRA)*: Standardize under common fiscal adapter in Phase 16.

## 11. Dependencies
- `@billmate/domain`, `@billmate/shared-types`.

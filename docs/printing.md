# Thermal Receipt Printing Architecture — BillMate POS

## 1. Purpose
This document specifies the direct **ESC/POS Binary Printing Engine** for **BillMate POS**. It guarantees rapid, pixel-perfect, margin-accurate thermal receipt generation for 58mm and 80mm printers across USB, Network (TCP/IP), and Windows Spooler connections without reliance on browser print dialogs or HTML rendering.

## 2. Scope
Applies to the Electron Main process print spooler, binary ESC/POS command encoder, bilingual (Urdu/English) thermal receipt templates, cash drawer RJ11 kick pulses, and reprint audit management.

## 3. Printing Pipeline & Architecture

```mermaid
graph LR
    subgraph POS_Application [Desktop POS Layer]
        SaleCommit[Completed Sale Record] --> ReceiptDTO[Generate Receipt Data DTO]
        ReceiptDTO --> TemplateEngine[Receipt Layout Engine (58mm / 80mm)]
    end

    subgraph Print_Subsystem [Electron Main Process Spooler]
        TemplateEngine --> ESCPOSEncoder[ESC/POS Binary Command Encoder]
        ESCPOSEncoder --> PrintJobQueue[Threaded Print Job Queue]
        PrintJobQueue --> AdapterRouter{Printer Adapter}
        AdapterRouter -->|Direct USB / HID| USBAdapter[Direct USB Adapter]
        AdapterRouter -->|TCP / Port 9100| NetAdapter[Raw Network Socket Adapter]
        AdapterRouter -->|Win32 Raw Spooler| WinAdapter[Windows Native Spooler]
    end

    subgraph Physical_Hardware [Point of Sale Peripherals]
        USBAdapter --> ThermalPrinter[Thermal Receipt Printer]
        NetAdapter --> KitchenPrinter[Kitchen KOT Printer]
        ThermalPrinter --> CashDrawer[RJ11 Cash Drawer]
    end
```

## 4. ESC/POS Binary Command Encoder Specification

BillMate generates raw ESC/POS byte streams directly using standard hex opcodes:

```typescript
export const ESC_POS_COMMANDS = {
  // Initialization & Hardware
  INIT: [0x1B, 0x40],                     // ESC @  (Initialize printer)
  DRAWER_KICK: [0x1B, 0x70, 0x00, 0x19, 0xFA], // ESC p 0 25 250 (Kick drawer pin 2)
  FULL_CUT: [0x1D, 0x56, 0x00],           // GS V 0 (Full paper cut)
  PARTIAL_CUT: [0x1D, 0x56, 0x01],        // GS V 1 (Partial paper cut)

  // Text Alignment
  ALIGN_LEFT: [0x1B, 0x61, 0x00],         // ESC a 0
  ALIGN_CENTER: [0x1B, 0x61, 0x01],       // ESC a 1
  ALIGN_RIGHT: [0x1B, 0x61, 0x02],        // ESC a 2

  // Text Styles & Sizing
  BOLD_ON: [0x1B, 0x45, 0x01],            // ESC E 1
  BOLD_OFF: [0x1B, 0x45, 0x00],           // ESC E 0
  DOUBLE_HEIGHT: [0x1D, 0x21, 0x01],      // GS ! 1
  DOUBLE_WIDTH: [0x1D, 0x21, 0x10],       // GS ! 16
  DOUBLE_SIZE: [0x1D, 0x21, 0x11],        // GS ! 17 (Double width & height)
  NORMAL_SIZE: [0x1D, 0x21, 0x00],        // GS ! 0

  // Line Feed & Spacing
  LINE_FEED: [0x0A],                      // LF
  FEED_LINES: (n: number) => [0x1B, 0x64, n], // ESC d n

  // QR Code (Model 2)
  QR_INIT: [0x1D, 0x28, 0x6B, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00],
  QR_SIZE: (size: number) => [0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x43, size],
  QR_ERROR_CORRECT: [0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x45, 0x31],
  QR_STORE: (dataLen: number) => [0x1D, 0x28, 0x6B, (dataLen + 3) & 0xFF, ((dataLen + 3) >> 8) & 0xFF, 0x31, 0x50, 0x30],
  QR_PRINT: [0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x51, 0x30]
};
```

## 5. Thermal Receipt Formatting & Column Layouts

### 5.1. 58mm Receipt Specification (32 Column Width)
```text
          BILLMATE MART
     Clifton Block 5, Karachi
       Phone: 0300-1234567
--------------------------------
Receipt: REC-KHI-T01-000142
Date: 31-Aug-2026 19:15  Cashier: Ali
--------------------------------
ITEM             QTY  RATE   AMT
--------------------------------
Olpers Milk 1L     2   290   580
National Tea 950g  1  1650  1650
Shan Biryani Mas   3   110   330
--------------------------------
Subtotal:              Rs. 2,560
Discount:                 Rs. 60
Tax (0%):                  Rs. 0
--------------------------------
TOTAL:                 Rs. 2,500
--------------------------------
Cash Paid:             Rs. 3,000
Change Due:              Rs. 500
--------------------------------
Tenders: Cash (Rs. 3,000)
--------------------------------
   Thank You for Shopping!
 Software: BillMate (021-111-POS)
```

### 5.2. 80mm Receipt Specification (48 Column Width)
Provides additional space for SKU codes, item discounts, batch/expiry info (Pharmacy mode), and FBR verification QR codes.

## 6. Print Job Spooler & Retry Architecture
1. **Decoupled Asynchronous Spooling**: When checkout completes, the sale response returns immediately ($< 25\text{ms}$). The print job is placed onto an internal FIFO spool queue.
2. **Job Lifecycle**:
   - `QUEUED`: Enqueued in memory and persistent SQLite print queue table.
   - `PRINTING`: Dispatched to hardware socket/driver.
   - `SUCCESS`: Printer acknowledged write completion.
   - `FAILED`: Communication error, timeout ($> 3000\text{ms}$), or paper-out signal.
3. **Non-Blocking Cashier Experience**: If a print job fails, the cashier sees a small status bar indicator: `[!] Printer Offline — Click to Retry [F9]`. Subsequent sales can proceed without interruption.

## 7. Receipt Reprint & Duplicate Policy
- Any reprinted receipt must include a large centered header:
  `*** DUPLICATE / REPRINT ***`
  along with the original print timestamp, reprint timestamp, and reprinting cashier ID.
- Every reprint triggers an immutable entry in `audit_events`.

## 8. Security Considerations
- Receipt templates sanitize business metadata to prevent ESC/POS command injection attacks.
- Cash drawer open command (`DRAWER_KICK`) is permission-gated; opening the drawer without a sale creates a mandatory audit log.

## 9. Testing Requirements
- Snapshot testing of binary command output buffers against golden hex fixtures for both 58mm and 80mm templates.
- Mock printer socket tests verifying automatic reconnect and job retry after simulated disconnection.

## 10. Acceptance Criteria
- Complete receipt binary buffer generates in $< 5\text{ms}$.
- Direct USB/network printing completes without invoking OS print dialogs.
- Cash drawer kicks reliably on configured cash sales.

## 11. Open Decisions
- *Urdu Font Rasterization*: Render Urdu text lines as 1-bit monochrome ESC/POS bitmaps (`ESC *`) for native Nastaliq receipt headers.

## 12. Dependencies
- `@billmate/shared-types`, `@billmate/domain`, `@billmate/design-system`.

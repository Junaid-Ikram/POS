# Barcode Scanning Subsystem — BillMate POS

## 1. Purpose
This document specifies the barcode ingestion, stream buffering, debounce filtering, normalization, and lookup architecture for **BillMate POS**. It defines how USB/HID keyboard-wedge scanners, serial scanners, and manual keystrokes are processed with sub-15ms latency without requiring manual input field focus.

## 2. Scope
Applies to the Electron Main process global keyboard event interceptor, Renderer barcode stream listener, EAN-13 price/weight embedded barcode decoders, and local indexed SQLite lookup queries.

## 3. Scanner Operating Principles
- **USB / HID Keyboard-Wedge Protocol**: 95% of retail barcode scanners in Pakistan emulate a high-speed USB keyboard, transmitting the scanned characters followed by an `Enter` (CR/LF) or `Tab` terminator.
- **Inter-Keystroke Timing Distinction**:
  - *Human Typing*: Average inter-keystroke interval is $80\text{ms} - 250\text{ms}$.
  - *Hardware Barcode Scanner*: Average inter-keystroke interval is $5\text{ms} - 20\text{ms}$.
- **Focus-Independent Interception**: The POS window intercepts scanner streams globally within the application window so cashiers never need to click into a search box before scanning.

## 4. Barcode Stream Buffer & State Machine

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Buffering: Keystroke Received
    Buffering --> Buffering: Subsequent Keystroke (Interval < 40ms)
    Buffering --> FlushManual: Interval > 80ms (Human Typing)
    Buffering --> ProcessBarcode: Terminator Received (Enter/Tab) && CharCount >= 3
    ProcessBarcode --> LookupProduct: Normalize Barcode
    LookupProduct --> AddToCart: Product Match Found
    LookupProduct --> DecodeWeightBarcode: Check if EAN-13 Embedded
    DecodeWeightBarcode --> AddToCart: Price/Weight Extracted
    LookupProduct --> AlertNotFound: No Match
    AddToCart --> Idle
    AlertNotFound --> Idle
    FlushManual --> Idle
```

## 5. Embedded Price & Weight Barcode Decoding (Grocery Mode)

In Pakistani grocery and supermarket environments, meat, dairy, and produce scales generate EAN-13 barcodes containing embedded weight or price data:

### 5.1. EAN-13 Weight-Embedded Format (`20 AAAAA WWWWW CD`)
- Prefix `20` or `21`: Indicates in-store weighed item.
- `AAAAA` (5 Digits): Product PLU / Item code.
- `WWWWW` (5 Digits): Net weight in grams (e.g., `01250` = $1.250\text{ kg}$).
- `CD` (1 Digit): Modulo-10 checksum digit.

### 5.2. EAN-13 Price-Embedded Format (`22 AAAAA PPPPP CD`)
- Prefix `22`: Indicates in-store price-embedded item.
- `AAAAA` (5 Digits): Product PLU / Item code.
- `PPPPP` (5 Digits): Total price in Pakistani Paisas (e.g., `045000` = $\text{Rs. } 450.00$).

```typescript
export interface DecodedBarcode {
  rawBarcode: string;
  normalizedCode: string;
  isWeighedItem: boolean;
  itemCode: string;
  extractedWeightKg?: number;
  extractedPricePaisa?: number;
}
```

## 6. Scanner Configuration & Normalization Pipeline
1. **Preamble / Suffix Stripping**: Strips configured scanner prefixes (e.g., `]C1` for GS1-128) and suffix characters (`\r`, `\n`, `\t`).
2. **Leading Zero Normalization**: Standardizes UPC-A (12 digits) to EAN-13 (13 digits) with leading zeros where configured.
3. **Debounce Buffer**: Discards duplicate scans of the exact same barcode occurring within $< 100\text{ms}$ to prevent double-charging on jittery trigger switches.

## 7. Failure Cases & Exceptions
- **Unrecognized Barcode**: System emits an audible error tone (`beep-error.wav`), flashes a temporary red highlight on the cart header, and displays a modal: `Barcode "896400012345" not found. [Quick Create Product] or [Search by Name]`.
- **Garbled / Incomplete Scans**: If the scanner buffer receives a terminator with $< 3$ characters, it is discarded without interrupting cashier operations.

## 8. Security Considerations
- Barcode input is strictly sanitized and parameterized before execution against SQLite to eliminate barcode-based SQL injection attacks.

## 9. Testing Requirements
- **Simulated Hardware Scanner Flood**: Automated test injects 50 realistic barcode strings with $8\text{ms}$ inter-keystroke delays; verify 100% accurate product identification and cart additions.
- **Embedded Scale Parser Tests**: Unit tests covering 20 test cases of EAN-13 weight and price barcode permutations.

## 10. Acceptance Criteria
- Barcode scan to cart addition takes $< 15\text{ms}$ on a local database of 100,000 SKUs.
- Cashier can scan products continuously without touching the mouse or manually clearing input boxes.

## 11. Open Decisions
- *Direct Serial Port (COM / RS-232) Scale Support*: Added to Phase 13 for automated live scale weight readout.

## 12. Dependencies
- `@billmate/domain`, `@billmate/utils`.

# UX & Cashier Interaction Guidelines — BillMate POS

## 1. Purpose
This document establishes the user experience (UX) and ergonomics guidelines for **BillMate POS**, optimizing the interface for high-speed checkout, zero-click keyboard fluency, minimal visual cognitive load, and error-proof cash handling.

## 2. Scope
Applies to the cashier workstation interface, quick search overlays, payment modal dialogues, shift management screens, and error recovery banners.

## 3. Ergonomic Keyboard Shortcut Map

BillMate provides a uniform, standard keyboard layout across all modules:

| Key | Action | Context |
| :--- | :--- | :--- |
| **`F1`** | **Quick Search** (Focus search input / overlay) | Global POS View |
| **`F2`** | **Select / Create Customer** (Attach phone/name to sale) | Global POS View |
| **`F3`** | **Edit Line Quantity** (Prompts for new qty or $+/-$) | Active Cart Row |
| **`F4`** | **Apply Discount** (Line item or bill-level % / fixed) | Global POS View |
| **`F5`** | **Hold / Park Sale** (Stores cart with reference note) | Global POS View |
| **`F6`** | **Recall Held Sale** (Displays held tickets list) | Global POS View |
| **`F7`** | **Open Payment Dialog** (Tender selection) | Global POS View |
| **`F8`** | **Return / Exchange Mode** (Scan receipt to return items)| Global POS View |
| **`F9`** | **Reprint Last Receipt** | Global POS View |
| **`F10`** | **Quick Pay Exact Cash & Print** (Instant 1-key finish) | Global POS View |
| **`F11`** | **Toggle Business Mode Views** | Global POS View |
| **`F12`** | **Lock Register** (Fast switch to PIN screen) | Global POS View |
| **`ESC`** | **Cancel / Close Modal / Clear Input** | Any Modal / Overlay |
| **`Delete` / `Backspace`** | **Remove Selected Item from Cart** | Active Cart Row |
| **`Up` / `Down`** | **Navigate Items in Cart** | Cart Table |

## 4. High-Speed Checkout Screen Layout

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ BillMate POS | Terminal: T-01 | Cashier: Ali Raza | Shift #14 | [F12] LOCK             │
├────────────────────────────────────────────────────────┬───────────────────────────────┤
│ [F1] BARCODE / PRODUCT SEARCH (Scan or Type SKU/Name)  │ ACTIVE CART (Items: 4)        │
├───────────────────────────────┬────────────────────────┼───────────────────────────────┤
│ QUICK PICK / CATEGORY GRID    │ PRODUCT SEARCH RESULTS │ ITEM       QTY   RATE   TOTAL │
│ [Beverages] [Dairy] [Bakery]  │ 1. Olpers Milk 1L      │ Olpers 1L    2    290     580 │
│ [Spices]    [Meat]  [Produce] │    SKU: OLP-1L (Rs290) │ Bread Lrg    1    180     180 │
│                               │ 2. Olpers Milk 500ml   │ Tea 950g     1   1650    1650 │
│ [Olpers 1L]   [Tapal Tea 450] │    SKU: OLP-500(Rs150) │ Eggs (Doz)   2    320     640 │
│ [National Salt][Dawn Bread L] │                        │                               │
│ [Shan Biryani][Coca Cola 1.5] │                        │ Subtotal:           Rs. 3,050 │
│                               │                        │ Discount:             Rs.  50 │
│                               │                        │ Tax (0%):             Rs.   0 │
├───────────────────────────────┴────────────────────────┼───────────────────────────────┤
│ CUSTOMER: Walk-in Customer [F2]                        │ GRAND TOTAL:        Rs. 3,000 │
├────────────────────────────────────────────────────────┴───────────────────────────────┤
│ [F5] HOLD | [F6] RECALL | [F4] DISCOUNT | [F8] RETURN | [F10] EXACT CASH | [F7] PAY    │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

## 5. Payment Modal Interaction Flow
1. Cashier hits `F7` (Pay) or `F10` (Exact Cash).
2. If `F10`: Immediately commits sale as Cash with tendered = grand total, prints receipt, and resets cart in $< 25\text{ms}$.
3. If `F7`: High-density payment modal opens:
   - Dedicated tender buttons: `[1] Cash`, `[2] Card`, `[3] JazzCash`, `[4] Easypaisa`, `[5] Customer Credit`.
   - Numeric keypad shortcuts for fast cash denomination buttons: `[Rs. 500]`, `[Rs. 1,000]`, `[Rs. 5,000]`.
   - Instant calculation of `Change Due` in giant green numbers.
   - Pressing `Enter` commits and triggers printer.

## 6. Audible & Visual Ergonomics
- **Scan Success**: Subtle high-pitch chirp ($1800\text{Hz}, 30\text{ms}$).
- **Scan Error / Unknown Barcode**: Distinct low-pitch double buzz ($400\text{Hz}, 120\text{ms}$) with temporary red border flash.
- **Cashier Success Toast**: Non-blocking unobtrusive toast anchored at bottom-right disappearing after $1.5\text{s}$.

## 7. Acceptance Criteria
- A skilled cashier can execute a 5-item sale with split payment in $< 8\text{ seconds}$ without once reaching for the mouse.

## 8. Dependencies
- `@billmate/design-system`.

# Industrial POS Design System — BillMate POS

## 1. Purpose
This document defines the visual language, design tokens, high-density component standards, and typography for **BillMate POS**. It establishes an uncompromising standard: **BillMate is a professional, high-throughput retail workstation tool, NOT a generic SaaS dashboard or AI-generated demo.**

## 2. Scope
Applies to the Desktop Cashier UI (`apps/desktop-pos`), Cloud Web Management Portal (`apps/web`), and the shared `@billmate/design-system` package.

## 3. Design Philosophy & Anti-Patterns

### ❌ What BillMate NEVER Uses:
- **No Fluffy SaaS Aesthetics**: No giant rounded cards (`rounded-3xl`), no excessive whitespace, no decorative gradient blobs, no floating cards with blurry shadows (`shadow-2xl`).
- **No Slow Animations**: Zero micro-animations that delay input response. Transitions are instantaneous ($\le 50\text{ms}$).
- **No Mouse-First Dependencies**: The entire cashier checkout experience must be executable using only a keyboard and barcode scanner.
- **No Low-Contrast Faded Text**: No light-gray text on white backgrounds (`text-gray-400` on white). High visual contrast is mandatory for poorly-lit retail counters.

### ✅ What BillMate ALWAYS Prioritizes:
- **Maximum Information Density**: Compact table rows, high data-per-pixel ratio, immediate visibility of line items and grand totals.
- **Industrial Contrast & Visual Hierarchy**: High-contrast dark charcoal / slate theme and clean bright mode engineered for glare-heavy store environments.
- **Large Actionable Totals**: Grand total, change due, and tendered amounts rendered in bold, oversized monospace digits visible from 6 feet away.
- **Keyboard Hotkey Affordance**: Every button, input, and modal clearly displays its mapped shortcut key badge (e.g. `[F10] PAY`, `[F1] SEARCH`, `[ESC] CANCEL`).

## 4. Design Tokens & Color Palette

```css
:root {
  /* Industrial Color Palette (Dark Theme / Default POS) */
  --pos-bg-primary: #0F172A;       /* Slate 900 - Deep workstation backdrop */
  --pos-bg-surface: #1E293B;       /* Slate 800 - Container & card surface */
  --pos-bg-elevated: #334155;      /* Slate 700 - Active / Focused row */
  --pos-bg-input: #020617;         /* Slate 950 - High-contrast input field */

  /* Borders & Dividers */
  --pos-border-subtle: #334155;    /* 1px clean workstation divider */
  --pos-border-focus: #38BDF8;     /* Sky 400 - High-visibility focus ring */

  /* Text & Contrast */
  --pos-text-primary: #F8FAFC;     /* Slate 50 - Crisp white primary labels */
  --pos-text-secondary: #94A3B8;   /* Slate 400 - Clear secondary metadata */
  --pos-text-muted: #64748B;       /* Slate 500 - Auxiliary notes */

  /* Action & Status Accents */
  --pos-accent-primary: #0284C7;   /* Sky 600 - Primary actions (Checkout, Pay) */
  --pos-accent-hover: #0369A1;     /* Sky 700 */
  --pos-success: #16A34A;          /* Green 600 - Paid, In Stock, Change Due */
  --pos-warning: #D97706;          /* Amber 600 - Low Stock, Near Expiry, Hold */
  --pos-danger: #DC2626;           /* Red 600 - Voids, Returns, Overdue Credit */

  /* Pakistani Tender Accents */
  --pos-tender-cash: #16A34A;      /* Green */
  --pos-tender-card: #2563EB;      /* Blue */
  --pos-tender-jazzcash: #DC2626;  /* Red / Orange */
  --pos-tender-easypaisa: #059669; /* Emerald Green */

  /* Typography */
  --pos-font-sans: 'Inter', system-ui, -apple-system, sans-serif;
  --pos-font-mono: 'JetBrains Mono', 'Roboto Mono', monospace;

  /* Density & Radii */
  --pos-radius-sm: 2px;
  --pos-radius-md: 4px;
  --pos-radius-lg: 6px;
  --pos-spacing-dense: 4px;
  --pos-spacing-standard: 8px;
}
```

## 5. Typography Scale & Hierarchy

| Usage | Font | Size | Weight | Line Height |
| :--- | :--- | :--- | :--- | :--- |
| **Grand Total Display** | Monospace | $36\text{px} / 2.25\text{rem}$ | Bold (700) | $1.1$ |
| **Cart Line Price** | Monospace | $16\text{px} / 1.0\text{rem}$ | Semi-Bold (600) | $1.2$ |
| **Product Line Name** | Sans-Serif | $14\text{px} / 0.875\text{rem}$ | Medium (500) | $1.3$ |
| **Hotkey Badges** | Monospace | $11\text{px} / 0.6875\text{rem}$ | Bold (700) | $1.0$ |
| **Table Header** | Sans-Serif | $12\text{px} / 0.75\text{rem}$ | Bold (700) | $1.0$ |

## 6. High-Density UI Components

### 6.1. Action Button with Integrated Hotkey
```tsx
export function POSButton({ label, hotkey, variant = 'primary', onClick }: POSButtonProps) {
  return (
    <button className={`pos-btn pos-btn-${variant}`} onClick={onClick}>
      <span className="pos-btn-label">{label}</span>
      {hotkey && <kbd className="pos-hotkey-badge">[{hotkey}]</kbd>}
    </button>
  );
}
```

### 6.2. High-Density Cart Table
- Fixed headers with sticky alignment.
- Row height strictly bounded to $36\text{px}$ to display $12-15$ cart items simultaneously without scrolling on $768\text{px}$ vertical screens.
- Active item row highlighted with high-contrast accent border.

## 7. Testing Requirements
- Visual regression testing at $1024\times768$ and $1366\times768$ screen resolutions.

## 8. Acceptance Criteria
- Full checkout interface fits cleanly on a standard $1366\times768$ POS monitor with zero vertical scrollbars on the main checkout layout.

## 9. Dependencies
- `@billmate/design-system`.

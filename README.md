# BillMate POS — Enterprise Point of Sale Platform for Pakistan

**BillMate** is an offline-first, high-throughput commercial Point of Sale (POS) and retail management platform built for Pakistani businesses. It delivers sub-10ms cashier operations, robust local SQLite transaction durability, hardware integrations (ESC/POS thermal printers, USB/HID barcode scanners, cash drawers), multi-counter LAN mesh sync, and an online management cloud.

**Maintained by**: [@Junaid-Ikram](https://github.com/Junaid-Ikram)

---

## 🏛️ System Architecture

BillMate is organized as a unified TypeScript monorepo containing two primary applications and modular shared packages:

```text
pos-platform/
├── apps/
│   ├── desktop-pos/           # Electron + React + SQLite WAL Desktop Cashier App
│   └── web/                   # Next.js 14+ Cloud Owner Portal & Sync Gateway
│
├── packages/
│   ├── shared-types/          # Domain DTOs, Enums, IPC & API Contracts
│   ├── domain/                # Pure Business Math (Taxes, Discounts, FIFO, Ledgers)
│   ├── database-schema/       # Unified SQLite & PostgreSQL DDL + Migrations
│   ├── design-system/         # High-density POS UI Tokens & ESC/POS Templates
│   └── utils/                 # Cryptography, Nanoids, Pakistani Currency Helpers
│
├── database/
│   ├── sqlite/                # Local embedded DB migrations & seeds
│   └── postgres/              # Cloud relational DB migrations & seeds
│
└── docs/                      # Comprehensive Architecture & Engineering Specs
```

---

## 🚀 Key Capabilities

- **Offline-First Checkout**: 100% of sales, returns, inventory deductions, and receipt print jobs execute locally on embedded SQLite WAL with zero network latency.
- **Pakistani Market Specialization**: Native support for **JazzCash**, **Easypaisa**, **1Link PayPak / Raast**, dual Urdu/English thermal receipts, and FBR fiscalization hooks.
- **Four Vertical Business Modules**:
  - 🛒 **Grocery / Kiryana**: Fast scanner stream buffer, weigh-scale pricing ($kg \times rate$), bulk deals, quick pick grid.
  - 💊 **Pharmacy / Medical Store**: Batch tracking, FIFO inventory depletion, drug expiry alerts, narcotic/prescription gating, generic formula search.
  - 👗 **Boutique / Apparel**: 2D Matrix variants (Size $\times$ Color), variant-level barcodes, exchange ledgers.
  - 🍽️ **Restaurant / Café**: Dine-In floor maps, KOT (Kitchen Order Tickets), modifiers/addons, bill splitting/merging.
- **Hardware Integration**: Pure TypeScript ESC/POS binary command encoder for 58mm & 80mm printers, USB/HID barcode keyboard-wedge analyzer with typing debounce.
- **LAN Multi-Counter & Cloud Sync**: Outbox-based reliable event stream synchronization across local store registers with zero cloud dependency, bridging to PostgreSQL when internet is available.

---

## 📖 Architecture & Engineering Documentation

Full technical specifications are documented in [`docs/`](docs/):

| Specification | Description |
| :--- | :--- |
| [Product Overview](docs/product-overview.md) | Vision, market context, core capabilities, and value proposition |
| [Requirements](docs/requirements.md) | Functional and non-functional requirements with acceptance criteria |
| [Competitive Analysis](docs/competitive-analysis.md) | Pakistani market benchmark analysis (Posify, etc.) and original improvements |
| [Feature Matrix](docs/feature-matrix.md) | Multi-vertical capabilities vs deployment tiers |
| [Architecture](docs/architecture.md) | Comprehensive system design, process boundaries, and module dependency map |
| [Database Design](docs/database-design.md) | Relational ERD, table definitions, constraints, indexes, and normalization |
| [Offline-First](docs/offline-first.md) | Local-first transaction lifecycle, WAL configuration, and crash resilience |
| [Synchronization](docs/synchronization.md) | Event outbox/inbox protocol, LAN multi-counter mesh, and conflict policies |
| [Barcode Scanning](docs/barcode-scanning.md) | USB/HID stream buffer, inter-keystroke timing, normalization, and lookups |
| [Thermal Printing](docs/printing.md) | ESC/POS binary pipeline, 58mm/80mm layouts, print spooler, and retry logic |
| [Hardware Integration](docs/hardware.md) | Device abstraction layer for scales, printers, scanners, and cash drawers |
| [Security Model](docs/security.md) | Electron context isolation, CSP, credential hashing, and secure storage |
| [Authentication](docs/authentication.md) | Offline PIN/password validation, lock screens, and session management |
| [Roles & Permissions](docs/roles-permissions.md) | Granular RBAC matrix, managerial overrides, and authorization guards |
| [Audit Logging](docs/audit-logging.md) | Immutable audit trails for voids, refunds, overrides, and discounts |
| [Backup & Recovery](docs/backup-restore.md) | Automated SQLite snapshotting, verification, checksums, and point-in-time recovery |
| [API Design](docs/api-design.md) | Typed REST/IPC contracts for desktop and cloud sync |
| [Testing Strategy](docs/testing-strategy.md) | Unit, integration, failure-injection, and offline stress test protocols |
| [Deployment Guide](docs/deployment.md) | Electron distribution packaging, auto-updates, and cloud server provisioning |
| [Design System](docs/design-system.md) | Industrial high-density POS theme, color tokens, and keyboard accessibility |
| [UX Guidelines](docs/ux-guidelines.md) | High-speed ergonomic checkout flows, touch/keyboard hotkey standards |
| [FBR Integration](docs/fbr-integration.md) | FBR digital invoicing architecture, offline queueing, and QR code standards |
| [Roadmap](docs/roadmap.md) | Phased engineering execution milestones |
| [Decisions (ADR)](docs/decisions.md) | Architectural Decision Records (ADRs) |

---

## 🛠️ Tech Stack

- **Desktop Cashier App**: Electron, React 18, TypeScript, TailwindCSS (configured for high-density POS tokens), Better-SQLite3 / SQLite WAL.
- **Cloud / Web App**: Next.js 14 (App Router), TypeScript, PostgreSQL, Drizzle ORM / Prisma, TailwindCSS.
- **Shared Packages**: Pure TypeScript (`pnpm` workspace + Turborepo).
- **Tooling**: Vitest, Playwright, ESLint, Prettier.

---

## 🚦 Task & Execution Status

See live tracking in [`docs/tasks/`](docs/tasks/):
- [`docs/tasks/backlog.md`](docs/tasks/backlog.md) — Future phase backlogs
- [`docs/tasks/current.md`](docs/tasks/current.md) — Current active tasks
- [`docs/tasks/completed.md`](docs/tasks/completed.md) — Verified complete tasks
- [`docs/tasks/blocked.md`](docs/tasks/blocked.md) — Blocked items
- [`docs/tasks/verification.md`](docs/tasks/verification.md) — Verification checklists & evidence

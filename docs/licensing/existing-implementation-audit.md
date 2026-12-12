# Existing Licensing Implementation Audit — Migration to 3-System Decoupled Architecture

## 1. Executive Summary
This document provides a comprehensive inventory and security audit of all licensing-related components currently in the repository. It defines the migration mapping from the previous single-package model into the **3-System Decoupled Architecture**:
1. **System A: Billmate License Authority** (`apps/license-authority/` — Owner-operated native control center + private signing server + authority DB).
2. **System B: Billmate Desktop POS** (`apps/desktop-pos/` — Customer Electron POS with verification-only capabilities).
3. **System C: Billmate Cloud** (`apps/web/` — Customer Next.js portal with server-side entitlement checks).

---

## 2. Component Inventory & Migration Mapping

| Component / Module | Current Path | Current Responsibility | Security Risk Assessment | Target System | Target Package / Path | Action |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **Ed25519 Signer & Key Generator** | `packages/licensing/src/signing/signer.ts` | Generates Ed25519 keypairs and produces digital signatures over JCS JSON | **Critical Risk if in Client Build**: Private keys must never be shipped to customers or bundled in Electron/web. | **System A (Authority)** | `packages/licensing-core/src/signing/signer.ts` | **MOVE + REFACTOR** (Private authority package only) |
| **Authority Service & Lifecycle** | `packages/licensing/src/server/license-service.ts` | License creation, device seat limits, signing key rotation, revocation | **Critical Risk if in Client Build**: Contains administrative authority logic. | **System A (Authority)** | `packages/licensing-core/src/server/license-service.ts` | **MOVE + REFACTOR** (Private authority package only) |
| **Activation Code Generator** | `packages/licensing/src/format/activation-code.ts` (`generateActivationCode`) | Generates 60-bit Crockford Base32 activation keys with Modulo-32 checksums | **Medium Risk if in Client**: Customers shouldn't be generating activation codes. | **System A (Authority)** | `packages/licensing-core/src/format/generator.ts` | **MOVE** (Authority only) |
| **Activation Code Validator & Normalizer** | `packages/licensing/src/format/activation-code.ts` (`validateActivationCode`, `normalizeActivationCode`) | Validates checksum and normalizes user input typos on POS screen | **Zero Risk**: Safe for client distribution (typo-detection only). | **System B & C (Clients)** | `packages/licensing-client/src/format/validator.ts` | **MOVE** (Client package) |
| **RFC 8785 JCS Canonicalizer** | `packages/licensing/src/canonicalization/jcs.ts` | Deterministic JSON canonicalization before hashing/signing | **Zero Risk**: Pure serialization math. Needed by both authority (to sign) and client (to verify). | **Shared by Core & Client** | `packages/licensing-client/src/canonicalization/jcs.ts` | **MOVE** (Client package & re-exported in Core) |
| **Ed25519 Offline Verifier** | `packages/licensing/src/verification/verifier.ts` | Verifies Ed25519 signatures against embedded public keys, checks device ID, clock rollback, and expiry | **Zero Risk**: Contains only public verification keys and math checks. Essential for offline POS. | **System B (Desktop POS)** | `packages/licensing-client/src/verification/verifier.ts` | **MOVE + REFACTOR** (Client package) |
| **Resilient Device Identity** | `packages/licensing/src/fingerprint/device.ts` | Generates installation UUID + stable system profile hash | **Zero Risk**: Privacy-conscious hardware abstraction. Needed on POS to register seat. | **System B (Desktop POS)** | `packages/licensing-client/src/fingerprint/device.ts` | **MOVE** (Client package) |
| **Entitlement Evaluator** | `packages/licensing/src/entitlements/checker.ts` | Checks feature flags (`pos`, `inventory`, `pharmacy`) and resource quotas | **Zero Risk**: Pure evaluation logic. | **System B & C (Clients)** | `packages/licensing-client/src/entitlements/checker.ts` | **MOVE** (Client package) |
| **Clock Anomaly Detector** | `packages/licensing/src/clock/anomaly.ts` | Detects backward time shifts and manages 72-hour grace period | **Zero Risk**: Offline defense against clock tampering. | **System B (Desktop POS)** | `packages/licensing-client/src/clock/anomaly.ts` | **MOVE** (Client package) |
| **Zod License Schemas** | `packages/licensing/src/schema/license.ts` | Validates license payload, header, and artifact structures | **Zero Risk**: Safe schema definitions. | **System B & C (Clients)** | `packages/licensing-client/src/schema/license.ts` | **MOVE** (Client package) |
| **Licensing Error Classes** | `packages/licensing/src/errors/index.ts` | Typed error hierarchy (`InvalidLicenseSignatureError`, `DeviceSeatLimitExceededError`, etc.) | **Zero Risk**: Error types. | **Shared by Core & Client** | `packages/licensing-client/src/errors/index.ts` | **MOVE** (Client package & re-exported in Core) |
| **Core Type Definitions** | `packages/licensing/src/types.ts` | Common DTOs, Enums, and Interfaces | **Zero Risk**: TypeScript type definitions. | **Shared by Core & Client** | `packages/licensing-client/src/types.ts` | **MOVE** (Client package & re-exported in Core) |

---

## 3. Redundant / Monolithic Package Elimination
- The monolithic `packages/licensing` is dismantled and replaced with:
  1. `packages/licensing-client`: Distributed with Desktop POS and Cloud applications. Contains **zero private key logic or signing capabilities**.
  2. `packages/licensing-core`: Private authority library used exclusively by `apps/license-authority`.

---

## 4. Architectural Boundary Enforcement Rules
1. `apps/desktop-pos` and `apps/web` **must NEVER** add `@billmate/licensing-core` to `dependencies` or `devDependencies`.
2. `packages/licensing-client` **must NEVER** import `node:crypto.sign` or export private key interfaces.
3. Automated architecture tests in CI/CD will fail the build if `@billmate/licensing-core` or any private key references appear inside customer distribution bundles.

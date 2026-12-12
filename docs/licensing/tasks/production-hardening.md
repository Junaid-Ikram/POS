# Production Hardening & Remediation Task Plan — Billmate Licensing

## 1. Overview
This task plan details the ordered engineering tasks required to resolve all findings identified in [`docs/licensing/production-readiness-audit.md`](file:///c:/Users/junai/Desktop/clone/docs/licensing/production-readiness-audit.md) to achieve full commercial production readiness.

---

## 2. Hardening Task Backlog

### TSK-HARD-001: Decouple Private Key from Native Admin App (Admin UI Proxying)
- **Task ID**: `TSK-HARD-001`
- **Objective**: Prevent the native desktop Control Center from instantiating `LicenseAuthorityService` or holding Ed25519 private signing keys in local process RAM.
- **Files Affected**:
  - `apps/license-authority/admin-app/electron/main.ts`
  - `apps/license-authority/admin-app/package.json`
- **Implementation Requirement**: Refactor `admin-app/electron/main.ts` IPC handlers to execute authenticated HTTPS requests to the License Authority Server API rather than calling local core methods. Remove `@billmate/licensing-core` from `admin-app/package.json`.
- **Security Requirement**: The native admin application must contain zero private keys and zero signing capabilities.
- **Verification Method**: Memory dump inspection and unit test verifying `admin-app` cannot sign without server API availability.

---

### TSK-HARD-002: Implement Admin Authentication & RBAC on Authority API
- **Task ID**: `TSK-HARD-002`
- **Objective**: Restrict all `/api/v1/licensing/admin/*` endpoints to authenticated Billmate operators with timing-safe token verification.
- **Files Affected**:
  - `apps/license-authority/server/src/server.ts`
  - `apps/license-authority/server/src/auth/guard.ts`
- **Implementation Requirement**: Add Bearer token / API Key authentication middleware. Verify tokens using `crypto.timingSafeEqual`. Return `401 Unauthorized` for invalid/missing tokens.
- **Security Requirement**: Prevent unauthenticated license generation, key rotation, and status alterations.
- **Verification Method**: Automated tests sending valid, invalid, expired, and absent tokens to admin routes.

---

### TSK-HARD-003: Implement Rate Limiting & Anti-Brute-Force on Activation Endpoint
- **Task ID**: `TSK-HARD-003`
- **Objective**: Protect `/api/v1/licensing/activate` from automated dictionary and brute-force key guessing attacks.
- **Files Affected**:
  - `apps/license-authority/server/src/server.ts`
  - `apps/license-authority/server/src/security/rate-limiter.ts`
- **Implementation Requirement**: Implement an in-memory / Redis token bucket sliding window rate limiter. Allow maximum 5 failed activation attempts per IP/Device per 10 minutes before applying exponential backoff.
- **Security Requirement**: Defense against online token enumeration.
- **Verification Method**: Automated load test simulating 20 rapid invalid activation attempts and verifying `429 Too Many Requests`.

---

### TSK-HARD-004: Implement On-Disk SQLite / DPAPI License Persistence in Desktop POS
- **Task ID**: `TSK-HARD-004`
- **Objective**: Persist verified `.billmate-license` artifacts and monotonic clock timestamps to local disk so POS remains activated across restarts.
- **Files Affected**:
  - `apps/desktop-pos/electron/main.ts`
  - `apps/desktop-pos/electron/storage/license-cache.ts`
- **Implementation Requirement**: Create local storage helper that saves the verified artifact in SQLite / secure OS user data folder with strict filesystem permissions (`0600`).
- **Security Requirement**: Tamper-evident storage; modifying the cached file causes signature validation failure and locks POS safely.
- **Verification Method**: Test saving license, restarting Electron process, modifying file bytes on disk, and verifying automatic tamper rejection on reboot.

---

### TSK-HARD-005: Implement Dynamic Public Key Trust-Store Sync in Desktop POS
- **Task ID**: `TSK-HARD-005`
- **Objective**: Allow Desktop POS to automatically discover newly rotated Ed25519 public keys during online heartbeats while maintaining offline operation.
- **Files Affected**:
  - `apps/desktop-pos/electron/main.ts`
  - `packages/licensing-client/src/verification/trust-store.ts`
- **Implementation Requirement**: Background fetch of `/api/v1/licensing/public-keys` during validation checks, persisting trusted public keys to the local store.
- **Security Requirement**: Only store public keys signed or delivered over verified TLS; never accept keys with invalid algorithm identifiers.
- **Verification Method**: Trigger key rotation on authority server and verify Desktop POS seamlessly validates licenses signed with the new key.

---

### TSK-HARD-006: Implement Real Cloud Entitlement Validation in Next.js Middleware
- **Task ID**: `TSK-HARD-006`
- **Objective**: Replace mock validation payload in Next.js Cloud middleware with real server-to-server validation.
- **Files Affected**:
  - `apps/web/src/middleware/entitlement-guard.ts`
- **Implementation Requirement**: Parse real response from Authority `/api/v1/licensing/validate`, verify against cached authority public key, and instantiate `EntitlementChecker`.
- **Security Requirement**: Never trust client/browser-supplied session claims.
- **Verification Method**: Integration test with mock authority server returning varying feature sets and verifying Cloud routes allow/block access accordingly.

---

### TSK-HARD-007: Implement TLS/HTTPS Transport & Restricted CORS on Authority API
- **Task ID**: `TSK-HARD-007`
- **Objective**: Secure all network communications with TLS 1.3 and lock down cross-origin request headers.
- **Files Affected**:
  - `apps/license-authority/server/src/server.ts`
  - `.env.example`
- **Implementation Requirement**: Add HTTPS certificate loading (`node:https`) or documented reverse-proxy configuration. Restrict CORS `Access-Control-Allow-Origin` to configured admin/cloud origins.
- **Security Requirement**: Prevent man-in-the-middle attacks and cross-site scripting exploitation.
- **Verification Method**: Verify TLS handshake and reject unauthorized CORS origins.

---

### TSK-HARD-008: Implement PostgreSQL Persistent Storage Driver in Authority Core
- **Task ID**: `TSK-HARD-008`
- **Objective**: Wire `LicenseAuthorityService` to execute SQL queries against PostgreSQL `apps/license-authority/database/schema.sql`.
- **Files Affected**:
  - `packages/licensing-core/src/server/license-service.ts`
  - `packages/licensing-core/src/database/postgres-adapter.ts`
- **Implementation Requirement**: Create database repository interface and PostgreSQL driver implementation with connection pooling and parameterized SQL queries.
- **Security Requirement**: Zero SQL injection vulnerabilities; parameterized queries exclusively.
- **Verification Method**: Integration test verifying data persists across service restarts against a real PostgreSQL instance.

---

### TSK-HARD-009: Implement End-to-End Real HTTP Integration & Recovery Test Suite
- **Task ID**: `TSK-HARD-009`
- **Objective**: Verify full lifecycle over real TCP network sockets.
- **Files Affected**:
  - `packages/licensing-core/tests/e2e-http-lifecycle.test.ts`
- **Implementation Requirement**: Test spinning up HTTP server on ephemeral port $\rightarrow$ Admin creates license $\rightarrow$ Desktop activates via HTTP $\rightarrow$ Server rotated key $\rightarrow$ Offline verifier verifies cached artifact.
- **Security Requirement**: Proof of real-world network operational reliability.
- **Verification Method**: Automated Node.js test execution.

---

### TSK-HARD-010: Electron Packaging & ASAR Security Configuration
- **Task ID**: `TSK-HARD-010`
- **Objective**: Define production build and packaging configurations for both Electron applications.
- **Files Affected**:
  - `apps/desktop-pos/electron-builder.yml`
  - `apps/license-authority/admin-app/electron-builder.yml`
- **Implementation Requirement**: Configure `asar: true`, `asarUnpack`, Windows code signing certificate placeholders, and CSP meta tags in `index.html`.
- **Security Requirement**: Prevent trivial tampering with distributed app assets.
- **Verification Method**: Build dry-run inspecting packaged ASAR contents.

# Security Architecture & Threat Model — BillMate POS

## 1. Purpose
This document specifies the security architecture, threat model, cryptographic standards, and hardening controls for **BillMate POS**. It guarantees the confidentiality of retail and financial data, integrity of sales and inventory ledgers, and protection against unauthorized local or remote tampering.

## 2. Scope
Applies to Electron runtime configuration, secure IPC bridge, local database encryption, credential hashing, API gateway authentication, and network communication encryption.

## 3. Threat Model & Mitigation Matrix

| Threat / Attack Vector | Impact Level | Mitigation Mechanism |
| :--- | :---: | :--- |
| **Renderer Code Injection / XSS** | Critical | Strict Content Security Policy (CSP), `nodeIntegration: false`, `contextIsolation: true`, sandboxed renderer. |
| **Local Database Tampering** | High | SQLite WAL file permissions, checksum validation on sync payloads, immutable audit trails. |
| **Cashier PIN Brute-Force** | High | Exponential rate limiting on PIN entry (3 failed attempts = 60s lockout) and supervisor alert. |
| **Man-In-The-Middle (MITM) on LAN Sync** | High | AES-GCM-256 encrypted payload envelopes with pre-shared store secret keys. |
| **Unauthorized Manager Override** | High | Cryptographic signing of manager override tokens with unique ephemeral nonces and audit logging. |
| **SQL Injection** | Critical | 100% parameterized SQL prepared statements; zero dynamic string concatenation in queries. |
| **Replay Attacks on Cloud Sync** | High | UUIDv7 nonces, sequence numbers, and HMAC-SHA256 checksum validation on all sync events. |

## 4. Electron Hardening & Process Isolation

```typescript
// Secure Electron Window Configuration
const mainWindow = new BrowserWindow({
  width: 1366,
  height: 768,
  minWidth: 1024,
  minHeight: 768,
  webPreferences: {
    nodeIntegration: false,          // Prohibit Node runtime in Renderer
    nodeIntegrationInWorker: false,  // Prohibit Node in Web Workers
    contextIsolation: true,          // Isolate preload scripts from Renderer
    sandbox: true,                   // Enable Chromium security sandbox
    webSecurity: true,               // Enforce Same-Origin Policy
    allowRunningInsecureContent: false,
    preload: path.join(__dirname, 'preload.js')
  }
});
```

## 5. Cryptographic Standards & Key Management
- **Password & PIN Hashing**: Argon2id ($\text{memory}=64\text{MB}, \text{iterations}=3, \text{parallelism}=1$) with 16-byte cryptographically secure random salt.
- **Local Secret Storage**: Device encryption keys stored in OS-level credential vaults (Windows Credential Manager / DPAPI).
- **Transport Security**: TLS 1.3 enforced for cloud communication with strict certificate pinning.

## 6. Granular Permission Enforcement
Permissions are evaluated centrally inside `@billmate/domain/auth`:
```typescript
export function authorize(user: UserSession, permission: PermissionId): boolean {
  if (user.roles.includes('SUPER_ADMIN') || user.roles.includes('OWNER')) return true;
  return user.permissions.includes(permission);
}
```

Privileged actions (e.g. `VOID_SALE`, `PRICE_OVERRIDE`, `APPLY_BULK_DISCOUNT`, `DRAWER_KICK`) prompt for an ephemeral Manager PIN authorization modal that issues a single-use token tied to that specific transaction.

## 7. Failure Cases & Security Responses
- **Tampered SQLite Database**: On startup, BillMate runs `PRAGMA integrity_check`. If corruption or manual tampering is detected, the app locks into Recovery Mode, alerts the store manager, and prompts for backup restoration.
- **Invalid Sync Checksum**: Cloud gateway drops sync batches failing SHA-256 HMAC verification, marking the terminal as quarantined.

## 8. Security Auditing & Compliance
- System logs all security-relevant events (`LOGIN_FAIL`, `PERMISSION_DENIED`, `MANUAL_DRAWER_KICK`, `PRICE_OVERRIDE`) to the immutable `audit_events` table with machine IP and MAC fingerprint.

## 9. Testing Requirements
- Automated security test suite checking for exposed Node globals in renderer context.
- SQL injection fuzzing on all repository query handlers.

## 10. Acceptance Criteria
- Zero critical or high vulnerabilities identified in security audits.
- No plain-text passwords or secret keys present in source code, logs, or local storage.

## 11. Open Decisions
- *Hardware Security Module (HSM) / Smartcard Authentication*: Planned for enterprise retail chains in Phase 16.

## 12. Dependencies
- `@billmate/utils`, `@noble/hashes`, `better-sqlite3`.

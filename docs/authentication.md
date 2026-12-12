# Authentication & Session Management — BillMate POS

## 1. Purpose
This document specifies the authentication, offline credential verification, fast-switching cashier PIN sessions, lock screens, and cloud JWT token lifecycles for **BillMate POS**.

## 2. Scope
Applies to local offline cashier sign-in, fast PIN unlock, supervisor manager overrides on Desktop POS, and cloud multi-factor authentication on the Web Management Portal.

## 3. Authentication Modes

### 3.1. Desktop POS (Offline Local Authentication)
- **Primary Sign-In**: Username & Master Password for initial shift or device onboarding.
- **Fast Cashier PIN Unlock**: 4 to 6 digit numeric PIN for instantaneous lane unlocking during high-volume cashier handovers ($< 10\text{ms}$ authentication).
- **Auto-Lock Screen**: Configurable inactivity timeout ($1\text{ min} - 15\text{ min}$) locks the register to prevent unauthorized access while the cashier steps away.
- **Manager Override PIN**: Ephemeral authorization modal for restricted operations without switching the active cashier session.

### 3.2. Web Cloud Portal (Online Authentication)
- Email & Secure Password with Argon2id hash verification.
- Short-lived JWT Access Tokens ($15\text{ min}$) with rotating HTTP-only Refresh Tokens ($7\text{ days}$).
- Role-based session claims embedded in signed JWT payloads.

## 4. Authentication Data Flow & State Transitions

```mermaid
stateDiagram-v2
    [*] --> Locked: App Launch / Boot
    Locked --> Authenticated: Enter 4-Digit Cashier PIN
    Authenticated --> Locked: Manual Lock (F12) or Inactivity Timeout
    Authenticated --> ManagerModal: Restricted Action Triggered
    ManagerModal --> Authenticated: Manager PIN Verified & Audit Logged
    ManagerModal --> Authenticated: Cancelled / Denied
    Authenticated --> ShiftClose: End of Shift
    ShiftClose --> Locked: Shift Finalized
```

## 5. Offline Credential Storage & Verification

```typescript
export interface LocalUserRecord {
  id: string;
  username: string;
  fullName: string;
  passwordHash: string; // Argon2id hash
  pinHash: string;      // Argon2id hash
  salt: string;         // 16-byte random hex
  roleId: string;
  branchId: string;
  isActive: boolean;
  failedPinAttempts: number;
  lockedUntil: string | null;
}
```

Authentication function in `@billmate/domain/auth`:
```typescript
export function verifyPin(enteredPin: string, user: LocalUserRecord): boolean {
  if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
    throw new Error('Account temporarily locked due to failed attempts.');
  }
  const isMatch = verifyArgon2(enteredPin, user.pinHash, user.salt);
  return isMatch;
}
```

## 6. Failure Cases & Lockout Protection
- **Repeated Incorrect PINs**: After 3 failed PIN attempts on Desktop POS, register locks for 60 seconds with a countdown timer and logs an `AUTH_FAILED` audit event.
- **Lost Master Password**: Cloud-provisioned recovery key or Branch Owner master unlock PIN can reset the local user's PIN offline.

## 7. Security Considerations
- PINs must never be logged in plain text.
- Renderer state stores only the active `UserSession` object (`{ id, name, role, permissions }`) with zero password or PIN hashes.

## 8. Testing Requirements
- Unit tests verifying Argon2 hash generation, constant-time comparison, and salt validation.
- Concurrency test ensuring fast PIN switching preserves active cart session state safely.

## 9. Acceptance Criteria
- Cashier PIN unlock completes and renders POS checkout in $< 15\text{ms}$.
- Register locks automatically upon configured inactivity timeout.

## 10. Open Decisions
- *Biometric Fingerprint / RFID Badge Login*: Supported via USB reader in Phase 14.

## 11. Dependencies
- `@billmate/utils`, `@noble/hashes`.

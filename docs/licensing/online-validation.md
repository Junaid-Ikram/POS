# Online Validation & Heartbeat Synchronization — Billmate Licensing

## 1. Purpose
This document specifies the background online validation heartbeat protocol, entitlement synchronization, and network fault tolerance for **Billmate Desktop POS**.

## 2. Validation Heartbeat Architecture

When internet connectivity is available, the Desktop POS periodically executes a non-blocking background check-in:

```mermaid
sequenceDiagram
    autonumber
    participant Desktop as Desktop POS (Background Worker)
    participant AuthAPI as License Authority API
    participant LicDB as PostgreSQL DB

    Note over Desktop: Triggered every 24 hours (or on boot if online)
    Desktop->>AuthAPI: POST /api/v1/licensing/validate { licenseId, deviceId, lastValidationHash }
    AuthAPI->>LicDB: Check License Status & Entitlements
    alt License is Active & Entitlements Unchanged
        AuthAPI-->>Desktop: 200 OK { status: 'ACTIVE', validatedUntil: '+30 days' }
        Desktop->>Desktop: Update local last_trusted_timestamp & validation checkpoint
    else Entitlements Updated or Plan Changed
        AuthAPI->>AuthAPI: Generate New Signed License Artifact
        AuthAPI-->>Desktop: 200 OK { status: 'UPDATED', newArtifact: {...} }
        Desktop->>Desktop: Verify Signature & Update local SQLite license_cache
    else License Revoked / Suspended
        AuthAPI-->>Desktop: 403 Forbidden { status: 'REVOKED', reason: 'Non-payment' }
        Desktop->>Desktop: Update local state to REVOKED & lock POS gracefully on shift close
    end
```

## 3. Network Fault Tolerance & Offline Continuity
1. **Zero Cashier Interruption**: Online validation runs entirely on a background thread. If the server is slow, DNS fails, or internet is absent, the validation worker fails silently without alerting cashiers or interrupting active transactions.
2. **Offline Grace Period**: If the terminal remains completely disconnected from the internet, it continues normal operation for up to `offline_grace_days` (default 30 days) from the last verified server timestamp.
3. **Expiring Soon Warning**: At 7 days before offline grace expiration, the POS status bar displays a non-blocking amber badge: `License Check-in Required in X Days (Connect to Internet)`.

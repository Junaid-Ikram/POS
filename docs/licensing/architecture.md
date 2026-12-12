# Licensing Architecture & Trust Model — Billmate

## 1. Purpose
This document specifies the system architecture, trust boundaries, process isolation, and component interactions for the **Billmate Licensing & Activation Subsystem**.

## 2. System Architecture & Boundaries

```mermaid
graph TD
    subgraph Authority_Plane [Billmate License Authority (Server Infrastructure)]
        SecVault[(Key Vault / HSM)] -->|Private Key (NEVER LEAVES)| SignEngine[Ed25519 Signing Engine]
        LicDB[(PostgreSQL License DB)] <--> AuthAPI[License Authority API]
        AuthAPI --> SignEngine
        AdminUI[Billmate License Control Center] --> AuthAPI
    end

    subgraph Desktop_Client [Billmate Desktop POS (Electron Workstation)]
        MainProc[Electron Main Process]
        Renderer[Electron Renderer UI]
        LocalCache[(SQLite License Cache)]
        PubKeyStore[Embedded Public Keys Registry]
        DeviceEngine[Installation Identity Engine]

        Renderer -->|IPC (No secrets)| MainProc
        MainProc --> LocalCache
        MainProc --> PubKeyStore
        MainProc --> DeviceEngine
    end

    subgraph Cloud_Client [Billmate Cloud (Next.js Application)]
        ServerGuard[Server-Side Entitlement Middleware]
        WebUI[Customer Web Portal]

        WebUI --> ServerGuard
        ServerGuard --> LicDB
    end

    MainProc -.->|1. Activation Request (Key + DeviceID)| AuthAPI
    AuthAPI -.->|2. Ed25519 Signed License Artifact| MainProc
    MainProc -->|3. Offline Verification on Boot| PubKeyStore
```

## 3. Trust Boundaries & Invariants
1. **The Server is Authoritative**: The License Authority server is the only entity permitted to sign, renew, modify, or revoke licenses.
2. **Zero Private Key Exposure**: Private keys are stored in environment-isolated HSM / secret managers, accessible only by the signing engine. Private keys never touch client code, Git, or browser memory.
3. **Electron Main Process Isolation**: All desktop cryptographic verification, device identity generation, and license validation occur exclusively in the Electron Main process. The Renderer receives only sanitized, read-only entitlement states via typed IPC.
4. **Cloud Server-Side Enforcement**: Next.js cloud endpoints enforce feature entitlements and device quotas inside server middleware and database transactions, never relying on client-supplied claims.

## 4. Separation of Concerns
- **Activation Layer**: Handles human-entered alphanumeric keys (`BMT-XXXX-...`), customer business binding, and seat availability checks.
- **Cryptographic Layer**: Handles canonicalization, Ed25519 signature generation, key ID tagging, and public key verification.
- **Entitlement Layer**: Evaluates whether specific capabilities (e.g. `pos`, `inventory`, `pharmacy`, `max_devices`) are permitted based on verified license claims.

## 5. Offline Operation Principle
- Once activated, the Desktop POS caches the signed license artifact in its local SQLite database.
- At startup, the Main process reads the cached artifact, verifies the Ed25519 signature against embedded public keys, checks the expiration date and local device binding, and unlocks the application with 0ms network latency.

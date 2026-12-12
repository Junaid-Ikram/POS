# Licensing Migration Plan & System Boundary Definitions — Billmate

## 1. Purpose
This document details the concrete migration path for restructuring the licensing code into the **3-System Architecture**.

## 2. Target Directory & Package Map

```text
pos-platform/
│
├── apps/
│   ├── license-authority/               # [SYSTEM A: PRIVATE OWNER SYSTEM]
│   │   ├── admin-app/                   # Native Windows Desktop License Control Center (Electron + React)
│   │   │   ├── electron/                # Main process, local window management
│   │   │   ├── renderer/                # High-density License Control Center UI
│   │   │   └── package.json
│   │   ├── server/                      # Private License Authority API (Node/Fastify)
│   │   │   ├── src/
│   │   │   │   ├── routes/              # /api/v1/licensing/activate, /validate, /admin/*
│   │   │   │   ├── services/            # Signing & database adapters
│   │   │   │   └── index.ts
│   │   │   └── package.json
│   │   └── database/                    # Authority PostgreSQL DDL & Migrations
│   │
│   ├── desktop-pos/                     # [SYSTEM B: CUSTOMER POS]
│   │   ├── electron/                    # Main process with offline verifier
│   │   ├── renderer/                    # POS billing + Customer Activation Screen
│   │   ├── database/                    # SQLite POS database
│   │   └── package.json                 # Depends on @billmate/licensing-client ONLY
│   │
│   └── web/                             # [SYSTEM C: CUSTOMER CLOUD]
│       ├── app/                         # Customer multi-branch portal
│       ├── api/                         # Cloud POS sync API
│       └── package.json                 # Depends on @billmate/licensing-client ONLY
│
└── packages/
    ├── licensing-client/                # [PUBLIC: Safe for Customer Distribution]
    │   ├── src/
    │   │   ├── canonicalization/        # RFC 8785 JCS serializer
    │   │   ├── verification/            # Ed25519 public key verifier & trust registry
    │   │   ├── fingerprint/             # Resilient device identity
    │   │   ├── format/                  # Activation code validator & normalizer
    │   │   ├── entitlements/            # Entitlement checker
    │   │   ├── clock/                   # Clock anomaly detector
    │   │   ├── schema/                  # Zod schemas
    │   │   ├── errors/                  # Error hierarchy
    │   │   ├── types.ts                 # Client types
    │   │   └── index.ts
    │   └── package.json
    │
    └── licensing-core/                  # [PRIVATE: Authority Only]
        ├── src/
        │   ├── signing/                 # Ed25519 key generator & private key signer
        │   ├── format/                  # Activation code generator
        │   ├── server/                  # License Authority Service & seat management
        │   └── index.ts
        └── package.json
```

## 3. Migration Sequence
1. **Scaffold `packages/licensing-client`**: Create verification-only package without any private keys.
2. **Scaffold `packages/licensing-core`**: Create private authority engine consuming `licensing-client` types and adding signing/generation.
3. **Migrate existing implementations**: Move files from `packages/licensing` to `packages/licensing-client` and `packages/licensing-core`.
4. **Remove monolithic `packages/licensing`**: Eliminate the ambiguous single package.
5. **Implement System A (`apps/license-authority`)**:
   - `server`: Dedicated License Authority API endpoints.
   - `admin-app`: Native Windows License Control Center desktop application.
   - `database`: PostgreSQL authority schema.
6. **Implement System B (`apps/desktop-pos`)**:
   - Customer Activation Screen & IPC offline verifier in Electron Main process.
7. **Implement System C (`apps/web`)**:
   - Customer Cloud entitlement middleware.
8. **Run Security Boundary Verification**: Automated architecture tests proving zero private keys in client packages.

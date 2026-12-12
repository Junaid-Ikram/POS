# Billmate Licensing & Activation Subsystem

## 1. Overview
The **Billmate Licensing Subsystem** is an enterprise-grade, asymmetric-cryptography licensing and activation authority that protects and manages entitlements for both **Billmate Desktop POS** (Electron + SQLite) and **Billmate Cloud** (Next.js + PostgreSQL).

## 2. Core Architectural Principles
1. **Asymmetric Cryptography (Ed25519)**: The private signing key resides exclusively in the hardened **Billmate License Authority** server and is never shipped in desktop builds, web frontends, or client databases. Clients verify licenses offline using embedded public keys.
2. **Deterministic Canonicalization (RFC 8785 JCS)**: License payloads are serialized into canonical JSON before cryptographic hashing and signing, ensuring 100% byte-for-byte reproducibility across Node.js, Electron, and browser environments.
3. **Separation of Activation Code vs Cryptographic License**:
   - **Activation Code (`BMT-XXXX-XXXX-XXXX`)**: A human-friendly, high-entropy alphanumeric retrieval token used solely to claim a license seat during initial device registration.
   - **Signed License Artifact (`.billmate-license`)**: The actual cryptographic bearer artifact containing the canonical JSON payload, Key ID (`kid`), and 64-byte Ed25519 signature.
4. **Resilient Device Identity**: Stable application-generated installation identity with controlled re-activation, avoiding brittle hardware fingerprints that break upon OS or BIOS updates.
5. **Offline Autonomy with Grace Periods**: Activated Desktop POS terminals verify cached signed licenses locally without internet access. Online reconnects validate revocation and refresh authorization.

## 3. Documentation Map

| Specification | Description |
| :--- | :--- |
| [Architecture](architecture.md) | High-level trust boundaries, subsystem components, and process separation |
| [License Format](license-format.md) | Versioned JSON schema, headers, payload definitions, and artifact envelope |
| [Cryptography](cryptography.md) | Ed25519 signing, verification parameters, and signature encoding |
| [Key Management](key-management.md) | Key registry, KMS/HSM isolation, and private key lifecycle |
| [Key Rotation](key-rotation.md) | Zero-downtime key rotation protocol (`ACTIVE`, `RETIRING`, `RETIRED`, `COMPROMISED`) |
| [Activation Protocol](activation.md) | Device activation handshake, seat allocation, and token issuance |
| [Device Identity](device-identity.md) | Resilient installation ID generation and stable machine characteristics |
| [Offline Verification](offline-verification.md) | Local signature verification, clock rollback detection, and grace policies |
| [Online Validation](online-validation.md) | Periodic background heartbeat, entitlement refresh, and network recovery |
| [Revocation](revocation.md) | Real-time cloud revocation and offline grace enforcement |
| [Entitlements](entitlements.md) | Feature flags, numerical seat limits, and vertical module gating |
| [Canonicalization](canonicalization.md) | RFC 8785 JSON Canonicalization Scheme (JCS) implementation spec |
| [Security Model](security-model.md) | Trust hierarchy, defense-in-depth, and attack surface analysis |
| [Threat Model](threat-model.md) | Comprehensive STRIDE threat matrix and countermeasure catalog |
| [Code Signing](code-signing.md) | Binary code signing for Windows/Linux installers and auto-updates |
| [API Contracts](api.md) | Typed REST endpoints for License Authority and activation gateways |
| [Database Schema](database.md) | PostgreSQL relational schema for licenses, devices, keys, and audit logs |
| [Testing Strategy](testing.md) | Cryptographic test vectors, tamper tests, and automated attack simulations |
| [Incident Response](incident-response.md) | Protocol for signing key compromise, re-issuance, and emergency patches |

# Threat Model & Attack Countermeasures — Billmate Licensing

## 1. Purpose
This document provides a comprehensive threat model for the **Billmate Licensing Subsystem** using the STRIDE methodology, identifying attack vectors, impact levels, likelihoods, mitigations, and residual risks.

## 2. STRIDE Threat Matrix

| Threat Vector | STRIDE Category | Impact | Likelihood | Mitigation Mechanism | Residual Risk & Detection |
| :--- | :--- | :---: | :---: | :--- | :--- |
| **Attacker modifies expiration date in license file** | Tampering | Critical | High | Ed25519 signature over canonical JSON payload fails immediately; app locks on boot. | None. Cryptographically prevented. |
| **Attacker modifies plan from Starter to Enterprise** | Tampering | Critical | High | Ed25519 signature over canonical JSON payload fails immediately; app locks on boot. | None. Cryptographically prevented. |
| **Attacker forges new license file** | Spoofing | Critical | Low | Requires private Ed25519 key; private key isolated in server KMS vault. | Key compromise handled via emergency key rotation. |
| **Attacker copies valid license file to second PC** | Elevation of Privilege | High | High | `device_binding.device_id` mismatch rejects license locally on non-registered machine. | Machine cloning detected during online validation. |
| **Attacker rolls back system clock to avoid expiration** | Repudiation / Tampering | High | Medium | Clock anomaly detector compares local time vs `last_trusted_timestamp` and transactions. | 72-hour clock grace period prompts online sync. |
| **Attacker intercepts and modifies activation response** | Tampering (MITM) | Critical | Low | TLS 1.3 encryption with certificate pinning; response is Ed25519 signed. | Signature verification fails if payload modified in transit. |
| **Attacker brute-forces activation code** | Information Disclosure | High | Low | Crockford Base32 (60 bits entropy) + strict IP & account rate limiting (5 attempts/min). | Brute-forcing is statistically infeasible ($> 10^{18}$ combinations). |
| **Attacker modifies local SQLite database directly** | Tampering | High | Medium | Local SQLite WAL permissions; license signature verified in-memory upon read. | Direct DB edits cannot forge valid signature bytes. |
| **Attacker decompiles and patches Electron binary** | Tampering | Critical | Low | Code signing, context isolation, binary obfuscation, and server-side cloud sync checks. | Cloud services refuse sync if server license record is invalid. |

## 3. Residual Risk Summary
The primary residual risk in any desktop software is binary reverse-engineering. Billmate mitigates this through **asymmetric verification**, **cloud synchronization validation**, and **server-side entitlement authorization for all cloud features**.

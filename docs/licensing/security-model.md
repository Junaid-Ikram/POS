# Security Model & Defense-in-Depth — Billmate Licensing

## 1. Purpose
This document defines the security boundaries, trust hierarchy, defense-in-depth principles, and realistic limitations of the **Billmate Licensing Subsystem**.

## 2. Realistic Security Axioms

> **Axiom**: Client-side licensing is a **tamper-resistance mechanism**, NOT an unbreakable mathematical wall. A determined attacker with root/kernel privileges and a debugger on physical hardware they own can theoretically patch memory or bypass binary instructions.

Billmate's security objective is:
1. **Make unauthorized modification and license forging cryptographically impossible** without possessing the private signing key.
2. **Prevent casual license sharing, cloning, and seat over-allocation**.
3. **Ensure legitimate customer reliability and 100% offline uptime**.

## 3. Defense-in-Depth Layers

```mermaid
graph TD
    Layer1[Layer 1: Ed25519 Asymmetric Cryptography<br/>Math-level protection against forgery & tampering]
    Layer2[Layer 2: Server Authority & Hardware Isolation<br/>Private signing keys stored in hardened vault]
    Layer3[Layer 3: Electron Process Isolation<br/>Licensing decisions in Main Process; zero secrets in Renderer]
    Layer4[Layer 4: Anti-Cloning & Installation Binding<br/>Installation UUID + Stable hardware hash]
    Layer5[Layer 5: Server-Side Cloud Enforcement<br/>Next.js backend enforces quotas independent of browser]
    Layer6[Layer 6: Tamper Detection & Audit Ledgers<br/>Clock rollback alerts & immutable security audit trails]

    Layer1 --> Layer2 --> Layer3 --> Layer4 --> Layer5 --> Layer6
```

## 4. What Security Guarantees & What It Cannot

### What Cryptography Guarantees:
- **Forgery Prevention**: An attacker cannot generate a valid `.billmate-license` file without the private Ed25519 signing key.
- **Integrity**: Any modification to `expires_at`, `plan`, `max_devices`, or `features` invalidates the signature immediately.
- **Authenticity**: The client can prove with 100% mathematical certainty that the license was issued by the genuine Billmate License Authority.

### What Cannot Be Guaranteed by Math Alone:
- An attacker using binary disassemblers (Ghidra, IDA Pro) to patch the Electron bytecode in memory to skip the `if (!isValid)` check.
- Mitigated via: Code obfuscation, code signing, ASLR, anti-debugging hooks, and cloud synchronization validation when connected.

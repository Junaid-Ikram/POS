# Security Incident Response & Key Compromise Plan — Billmate

## 1. Purpose
This document establishes the emergency incident response protocol in the event of an Ed25519 signing key compromise, database breach, or cryptographic token vulnerability.

## 2. Emergency Escalation Severity Levels
- **P0 (Catastrophic)**: Ed25519 root private signing key leaked or extracted.
- **P1 (High)**: License Authority database compromised / unauthorized license creation detected.
- **P2 (Medium)**: Targeted binary patch / crack circulating for specific desktop release.

## 3. P0 Signing Key Compromise Execution Checklist

```mermaid
graph TD
    Alert[P0 Alert: Private Key Leaked] --> Step1[Step 1: Isolate & Revoke Key in Authority DB]
    Step1 --> Step2[Step 2: Provision Fresh Ed25519 Keypair K_EMERGENCY]
    Step2 --> Step3[Step 3: Re-sign All Active Customer Licenses]
    Step3 --> Step4[Step 4: Push Expedited Desktop POS Hotfix Update]
    Step4 --> Step5[Step 5: Broadcast Revocation Notice via Cloud Sync]
    Step5 --> Step6[Step 6: Post-Mortem Audit & Forensic Review]
```

### Execution Steps:
1. **Immediate Server-Side Revocation**: Set status of compromised `kid` to `COMPROMISED` in `signing_keys`. Authority immediately ceases signing with this key.
2. **Provision Clean Keypair**: Generate `bmt_key_emergency_01` in KMS vault.
3. **Automated Re-Signing**: Background job queries all active licenses, generates new canonical signatures using the emergency key, and prepares distribution payloads.
4. **Expedited Client Patch**: Release minor patch (e.g. `v1.0.1`) updating `TRUSTED_PUBLIC_KEYS` registry in Electron Main process.
5. **Customer Communications**: Issue transparent security update notice to merchants advising them to keep devices connected to sync the new trust certificate.

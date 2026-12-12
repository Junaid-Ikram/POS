# Key Rotation & Lifecycle Protocols — Billmate Licensing

## 1. Purpose
This document specifies the protocols for zero-downtime signing key rotation, gradual phase-out, and emergency key revocation in the event of signing key compromise.

## 2. Key Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: Generate & Activate Key (e.g. K2)
    ACTIVE --> RETIRING: New Key (K3) Generated & Activated
    RETIRING --> RETIRED: All K2 Licenses Expired / Re-issued
    ACTIVE --> COMPROMISED: Emergency Compromise Incident
    RETIRING --> COMPROMISED: Emergency Compromise Incident
    RETIRED --> [*]
    COMPROMISED --> [*]
```

## 3. Key Status Definitions
- `ACTIVE`: The current default signing key. All newly generated or renewed licenses are signed using this key.
- `RETIRING`: The key is no longer used to sign new licenses, but client applications continue to accept and verify existing licenses signed by this key until their expiration date.
- `RETIRED`: The key has passed its operational lifecycle. Client applications no longer trust this key.
- `COMPROMISED`: The key's private material has been exposed or compromised. All client applications immediately reject any license bearing this `kid`.

## 4. Planned Zero-Downtime Key Rotation Procedure
1. **Generate Replacement Key (`K2`)**: The License Authority generates a new Ed25519 keypair (`kid: bmt_key_2027_01`).
2. **Deploy Public Key to Clients**: The new public key `K2` is distributed in the next Billmate Desktop POS and Cloud application release.
3. **Transition `K1` to `RETIRING`**:
   - `K1` status updated to `RETIRING`.
   - `K2` status updated to `ACTIVE`.
   - All newly generated licenses now use `K2`.
4. **Natural Transition Period**: Over the next 12 months, existing customer licenses signed with `K1` are gradually renewed and re-signed using `K2`.
5. **Retire `K1`**: Once all `K1` licenses have expired or migrated, `K1` status is transitioned to `RETIRED`.

## 5. Emergency Key Compromise Response Protocol
1. **Immediate Revocation**: Mark the compromised key as `COMPROMISED` in the License Authority database.
2. **Generate Emergency Replacement (`K_EMERGENCY`)**: Provision a new secure signing keypair.
3. **Emergency Client Patch**: Push an expedited application update updating the trusted public key registry (marking the old `kid` invalid and trusting `K_EMERGENCY`).
4. **Automated License Re-Issuance**: Re-sign all active customer licenses using `K_EMERGENCY` and dispatch update notifications to connected terminals.

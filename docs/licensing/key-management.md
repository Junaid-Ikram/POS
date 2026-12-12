# Signing Key Management & Secret Protection — Billmate

## 1. Purpose
This document defines the key generation, storage, protection, access control, and isolation policies for Ed25519 signing keys within the **Billmate License Authority**.

## 2. Root Key Protection & Storage Architecture

The Ed25519 private signing key is the single most sensitive cryptographic asset in the Billmate ecosystem:

```mermaid
graph TD
    subgraph Secret_Management_Plane [Hardened Infrastructure]
        KMS[Cloud KMS / Hardware Security Module]
        KMS -->|Envelope Decryption| AuthorityService[License Authority Backend Service]
        AuthorityService -->|Sign Payload (In-Memory Only)| SignedArtifact[Signed License]
    end

    subgraph Prohibited_Zones [Zones Where Private Key Must NEVER Exist]
        Git[Git Repositories]
        Desktop[Desktop POS Binaries]
        Renderer[Electron Renderer]
        WebClient[Browser Next.js Client]
        SQLite[Local Customer SQLite DB]
        DotEnv[Frontend .env files]
    end
```

### Strict Storage Rules:
1. **Never Ship to Customers**: The private key must never be compiled into Electron packages, Next.js client bundles, mobile apps, or local customer databases.
2. **Encrypted at Rest**: On the License Authority server, private keys are stored in encrypted format using AES-256-GCM, unlocked only via environment-injected KMS master secrets during service bootstrap.
3. **Memory Isolation**: Private key bytes are held in secure memory buffers and scrubbed after use (`buffer.fill(0)`).

## 3. Key Registry Structure

The License Authority maintains a structured key registry:

```typescript
export interface SigningKeyRecord {
  kid: string;                 // e.g. "bmt_key_2026_01"
  algorithm: 'Ed25519';
  publicKey: string;           // Base64URL-encoded 32-byte public key
  encryptedPrivateKey?: string;// AES-256-GCM ciphertext (Authority only)
  status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED';
  createdAt: string;           // ISO-8601 UTC
  activatedAt: string;         // ISO-8601 UTC
  retiredAt?: string | null;   // ISO-8601 UTC
}
```

## 4. Client Public Key Store

Desktop POS and Cloud applications ship with an embedded trusted public key registry:

```typescript
export const TRUSTED_PUBLIC_KEYS: Record<string, { publicKey: string; status: 'ACTIVE' | 'RETIRING' }> = {
  'bmt_key_2026_01': {
    publicKey: 'wT1Z...32ByteEd25519PublicKeyBase64Url...',
    status: 'ACTIVE'
  }
};
```

Clients reject any license signed with an unknown `kid` or a key marked `COMPROMISED`.

## 5. Development vs Production Separation
- **Development Keypairs**: Generated automatically for local testing and CI/CD unit tests. Distinct prefix `bmt_dev_key_*`.
- **Production Keypairs**: Stored only in production infrastructure with strict access controls. Production Desktop POS builds reject all `bmt_dev_key_*` licenses.

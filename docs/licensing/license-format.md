# License Format & Schema Specification — Billmate

## 1. Purpose
This document defines the schema, data types, versioning rules, and artifact encoding for Billmate cryptographic licenses.

## 2. License Artifact Envelope

The signed license artifact (file extension `.billmate-license` or string token) uses a compact, structured JSON envelope:

```json
{
  "header": {
    "alg": "Ed25519",
    "kid": "bmt_key_2026_01",
    "typ": "BILLMATE-LICENSE-V1"
  },
  "payload": {
    "schema_version": 1,
    "license_id": "lic_01J6A1B2C3D4E5F6G7H8J9K0L1",
    "license_key": "BMT-7K4P-92XM-Q8TR",
    "product": "billmate",
    "customer_id": "cust_01J6A1B2C3D4E5",
    "business_id": "biz_01J6A1B2C3D4E5",
    "plan": "professional",
    "status": "ACTIVE",
    "issued_at": "2026-08-31T19:00:00.000Z",
    "expires_at": "2027-08-31T19:00:00.000Z",
    "max_devices": 5,
    "max_branches": 2,
    "max_users": 10,
    "features": [
      "pos",
      "inventory",
      "purchasing",
      "reports",
      "multi_counter",
      "grocery",
      "pharmacy"
    ],
    "offline_grace_days": 30,
    "device_binding": {
      "device_id": "dev_01J6A1B2C3D4E5F6G7H8",
      "device_name": "Counter 1 - Main Till",
      "activated_at": "2026-08-31T19:15:00.000Z"
    }
  },
  "signature": "z8Xv...Base64UrlEncoded64ByteEd25519Signature..."
}
```

## 3. Schema Fields Definition

### 3.1. Header Fields
- `alg` (string, constant `"Ed25519"`): Cryptographic signing algorithm.
- `kid` (string, required): Key Identifier referencing the specific public key required for verification.
- `typ` (string, constant `"BILLMATE-LICENSE-V1"`): Token format identifier.

### 3.2. Payload Fields
- `schema_version` (integer, required): Schema revision number (currently `1`).
- `license_id` (string, UUIDv7 / Nanoid): Unique global license identifier.
- `license_key` (string, required): Human-readable activation code associated with the license.
- `product` (string, constant `"billmate"`): Product family identifier.
- `customer_id` (string, required): Customer identifier.
- `business_id` (string, required): Registered business entity identifier.
- `plan` (string, enum: `"starter" | "standard" | "professional" | "enterprise"`).
- `status` (string, enum: `"ACTIVE" | "SUSPENDED" | "REVOKED" | "EXPIRED"`).
- `issued_at` (string, ISO-8601 UTC timestamp): Timestamp when signature was created.
- `expires_at` (string, ISO-8601 UTC timestamp): Expiration date of the entitlement.
- `max_devices` (integer, $\ge 1$): Maximum permitted concurrent active device seats.
- `max_branches` (integer, $\ge 1$): Maximum permitted retail branches.
- `max_users` (integer, $\ge 1$): Maximum permitted cashier/staff user profiles.
- `features` (array of strings): Enabled feature entitlements (e.g., `pos`, `inventory`, `reports`, `pharmacy`, `restaurant`, `boutique`, `multi_counter`, `cloud_sync`).
- `offline_grace_days` (integer, default `30`): Maximum permitted duration for uninterrupted offline operation without online validation check-in.
- `device_binding` (object, optional for generic licenses, required for node-locked activations):
  - `device_id` (string): Unique device installation identifier.
  - `device_name` (string): Human-readable device label.
  - `activated_at` (string, ISO-8601 UTC timestamp).

### 3.3. Signature Field
- `signature` (string, Base64URL): Raw 64-byte Ed25519 signature computed over the RFC 8785 canonical JSON bytes of the `payload` object.

## 4. Human Activation Code Format
- Format: `BMT-XXXX-XXXX-XXXX`
- Alphabet: Crockford's Base32 (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`, excluding `I`, `L`, `O`, `U`).
- Length: 3 groups of 4 characters (12 characters total, 60 bits of entropy).
- Final character in group 3 is a Modulo-37 checksum character for client-side typo detection.

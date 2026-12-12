# Device Activation & Seat Management Protocol — Billmate

## 1. Purpose
This document specifies the activation handshake between the Billmate Desktop POS application and the License Authority API, detailing seat allocation, token exchange, and local caching.

## 2. Activation Sequence Flow

```mermaid
sequenceDiagram
    autonumber
    actor Merchant as Store Merchant
    participant Desktop as Desktop POS (Electron)
    participant AuthAPI as License Authority API
    participant LicDB as License PostgreSQL DB
    participant Signer as Ed25519 Signing Engine

    Merchant->>Desktop: Launch App & Enter Code (BMT-7K4P-92XM-Q8TR)
    Desktop->>Desktop: Obtain Installation Device ID & Device Name
    Desktop->>AuthAPI: POST /api/v1/licensing/activate { licenseKey, deviceId, deviceName }
    AuthAPI->>LicDB: Lookup License by Key & Check Status == ACTIVE
    AuthAPI->>LicDB: Query Active Devices Count vs max_devices
    alt Max Devices Exceeded
        AuthAPI-->>Desktop: 409 Conflict: SEAT_LIMIT_EXCEEDED (Active: 5/5)
        Desktop-->>Merchant: Display "Seat limit reached. Deactivate an old device in portal."
    else Seat Available
        AuthAPI->>LicDB: INSERT INTO license_devices (license_id, device_id, device_name)
        AuthAPI->>Signer: Sign License Payload with device_binding
        Signer-->>AuthAPI: Ed25519 Signed License Artifact (.billmate-license)
        AuthAPI-->>Desktop: 200 OK { licenseArtifact, entitlements }
        Desktop->>Desktop: Verify Signature locally with embedded Public Key
        Desktop->>Desktop: Store Signed License in local SQLite license_cache
        Desktop-->>Merchant: Display "License Activated ✓ [Continue to POS]"
    end
```

## 3. Activation Request & Response Contracts

### 3.1. Activation Request (`POST /api/v1/licensing/activate`)
```json
{
  "licenseKey": "BMT-7K4P-92XM-Q8TR",
  "deviceId": "dev_01J6A1B2C3D4E5F6G7H8",
  "deviceName": "Main Checkout Till 1",
  "appVersion": "1.0.0",
  "platform": "win32",
  "clientTimestamp": "2026-08-31T19:15:00.000Z"
}
```

### 3.2. Activation Success Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "licenseArtifact": {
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
        "customer_id": "cust_01J6...",
        "business_id": "biz_01J6...",
        "plan": "professional",
        "status": "ACTIVE",
        "issued_at": "2026-08-31T19:15:00.000Z",
        "expires_at": "2027-08-31T19:15:00.000Z",
        "max_devices": 5,
        "max_branches": 2,
        "features": ["pos", "inventory", "reports", "multi_counter"],
        "offline_grace_days": 30,
        "device_binding": {
          "device_id": "dev_01J6A1B2C3D4E5F6G7H8",
          "device_name": "Main Checkout Till 1",
          "activated_at": "2026-08-31T19:15:00.000Z"
        }
      },
      "signature": "z8Xv...Base64UrlEncodedSignature..."
    }
  },
  "timestamp": "2026-08-31T19:15:01.000Z"
}
```

## 4. Manual / Offline Activation File Import
For environments with zero direct internet access:
1. Merchant accesses the Billmate Customer Portal on any internet-connected device.
2. Merchant inputs the Device ID shown on the offline POS screen.
3. Portal generates and downloads the `.billmate-license` file.
4. Merchant copies the file to a USB drive and clicks **[Import License File]** in Desktop POS.
5. Desktop POS verifies the Ed25519 signature locally and activates without requiring internet access.

# License Authority API Contracts — Billmate

## 1. Purpose
This document specifies the REST API endpoints provided by the **Billmate License Authority** for license generation, activation, validation, revocation, and key rotation.

## 2. API Endpoints Catalog

### 2.1. Generate License (`POST /api/v1/licensing/admin/licenses`)
*Access*: Internal Admin Only (Requires Super Admin Session).

- **Request Body**:
```json
{
  "customerId": "cust_01J6A1B2C3D4E5",
  "businessId": "biz_01J6A1B2C3D4E5",
  "plan": "professional",
  "billingCycle": "YEARLY",
  "expiresAt": "2027-08-31T19:00:00.000Z",
  "maxDevices": 5,
  "maxBranches": 2,
  "maxUsers": 10,
  "features": ["pos", "inventory", "purchasing", "reports", "multi_counter"],
  "offlineGraceDays": 30,
  "notes": "Annual contract with ABC Grocers"
}
```

- **Response Body (`201 Created`)**:
```json
{
  "success": true,
  "data": {
    "licenseId": "lic_01J6A1B2C3D4E5F6G7H8J9K0L1",
    "licenseKey": "BMT-7K4P-92XM-Q8TR",
    "status": "ACTIVE",
    "plan": "professional",
    "expiresAt": "2027-08-31T19:00:00.000Z",
    "maxDevices": 5,
    "activeDevices": 0,
    "downloadArtifact": {
      "header": { "alg": "Ed25519", "kid": "bmt_key_2026_01", "typ": "BILLMATE-LICENSE-V1" },
      "payload": { ... },
      "signature": "..."
    }
  }
}
```

---

### 2.2. Activate Device (`POST /api/v1/licensing/activate`)
*Access*: Public / Desktop POS Client.

- **Request Body**:
```json
{
  "licenseKey": "BMT-7K4P-92XM-Q8TR",
  "deviceId": "dev_01J6A1B2C3D4E5F6G7H8",
  "deviceName": "Main Till - Karachi Branch",
  "platform": "win32",
  "appVersion": "1.0.0"
}
```

- **Response Body (`200 OK`)**:
```json
{
  "success": true,
  "data": {
    "licenseArtifact": {
      "header": { "alg": "Ed25519", "kid": "bmt_key_2026_01", "typ": "BILLMATE-LICENSE-V1" },
      "payload": { ... },
      "signature": "..."
    },
    "entitlements": {
      "plan": "professional",
      "features": ["pos", "inventory", "purchasing", "reports", "multi_counter"]
    }
  }
}
```

---

### 2.3. Validate License Heartbeat (`POST /api/v1/licensing/validate`)
*Access*: Authenticated POS Terminal.

- **Request Body**:
```json
{
  "licenseId": "lic_01J6A1B2C3D4E5F6G7H8J9K0L1",
  "deviceId": "dev_01J6A1B2C3D4E5F6G7H8",
  "appVersion": "1.0.0"
}
```

- **Response Body (`200 OK`)**:
```json
{
  "success": true,
  "data": {
    "status": "ACTIVE",
    "validatedUntil": "2026-09-30T19:00:00.000Z",
    "requiresArtifactUpdate": false
  }
}
```

---

### 2.4. Revoke / Suspend License (`POST /api/v1/licensing/admin/licenses/:id/status`)
*Access*: Internal Admin Only.

- **Request Body**:
```json
{
  "status": "REVOKED",
  "reason": "Payment dispute / chargeback"
}
```

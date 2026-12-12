# API Contracts & Typed Endpoints Specification — BillMate POS

## 1. Purpose
This document defines the REST, WebSocket, and IPC API contracts for **BillMate POS**, covering communication between the Electron Desktop app and the Cloud Sync Gateway, as well as the Next.js Web Admin Portal.

## 2. Scope
Applies to Cloud Sync Endpoints (`/api/v1/sync/*`), Catalog Distribution Endpoints (`/api/v1/catalog/*`), Owner Analytics APIs (`/api/v1/reports/*`), and Local Desktop IPC Channels.

## 3. General Protocol Standards
- **REST APIs**: JSON payloads over HTTPS with UTF-8 encoding.
- **Authentication**: `Authorization: Bearer <JWT>` header for Cloud APIs; Pre-shared HMAC signatures for device sync.
- **Standard Response Envelope**:

```typescript
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
  timestamp: string;
}
```

## 4. Cloud Ingestion & Sync Endpoints

### 4.1. Ingest Sync Batch (`POST /api/v1/sync/push`)
Pushes an array of outbox events from a store terminal to the cloud database.

- **Request Body**:
```json
{
  "deviceId": "TERM-KHI-001",
  "branchId": "BR-KHI-MAIN",
  "batchId": "01J6A1B2C3D4E5F6G7H8J9K0L1",
  "events": [
    {
      "eventId": "01J6A1B2C3D4E5F6G7H8J9K0L2",
      "sequenceNumber": 142,
      "entityType": "SALE",
      "action": "CREATE",
      "payload": {
        "id": "01J6A1B2C3D4E5F6G7H8J9K0L2",
        "receiptNumber": "REC-KHI-T01-000142",
        "grandTotal": 250000,
        "itemsCount": 3
      },
      "checksum": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "timestamp": "2026-08-31T19:15:00Z"
    }
  ]
}
```

- **Response Body (`200 OK`)**:
```json
{
  "success": true,
  "data": {
    "batchId": "01J6A1B2C3D4E5F6G7H8J9K0L1",
    "processedCount": 1,
    "acknowledgedEventIds": ["01J6A1B2C3D4E5F6G7H8J9K0L2"],
    "rejectedEventIds": []
  },
  "timestamp": "2026-08-31T19:15:01Z"
}
```

### 4.2. Pull Catalog Updates (`GET /api/v1/sync/catalog/pull`)
Pulls catalog delta changes modified since a specified timestamp or cursor.

- **Query Parameters**:
  - `branchId`: UUID
  - `sinceCursor`: string (Timestamp / Sequence ID)
  - `limit`: number (default: 500)

- **Response Body (`200 OK`)**:
```json
{
  "success": true,
  "data": {
    "nextCursor": "2026-08-31T18:00:00Z",
    "hasMore": false,
    "products": [
      {
        "id": "01J6...",
        "sku": "OLP-1L",
        "name": "Olpers Milk 1L",
        "price": 29000,
        "isWeighted": false,
        "isActive": true
      }
    ],
    "categories": [],
    "priceOverrides": []
  },
  "timestamp": "2026-08-31T19:15:01Z"
}
```

## 5. Web Portal Business Management Endpoints

| Method | Route | Description | Required Role |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/login` | Email/Password login returning JWT & user profile | Public |
| `POST` | `/api/v1/auth/refresh` | Rotate access token via HTTP-only cookie | Public |
| `GET` | `/api/v1/reports/sales/summary` | Real-time sales, profit margins, and tender breakdown | OWNER, BRANCH_ADMIN, ACCOUNTANT |
| `GET` | `/api/v1/reports/inventory/valuation` | Stock on hand, inventory asset value, reorder alerts | OWNER, BRANCH_ADMIN, INVENTORY_CLERK |
| `POST` | `/api/v1/products` | Create new master product with variants & barcodes | OWNER, BRANCH_ADMIN |
| `PUT` | `/api/v1/products/:id` | Update product details, prices, or categories | OWNER, BRANCH_ADMIN |
| `POST` | `/api/v1/purchases` | Create purchase order and receive supplier goods | OWNER, BRANCH_ADMIN, INVENTORY_CLERK |

## 6. Failure & HTTP Status Code Conventions
- `400 Bad Request`: Validation failure (returns Zod error mapping).
- `401 Unauthorized`: Missing or expired JWT token.
- `403 Forbidden`: User lacks necessary permission.
- `409 Conflict`: Sync conflict requiring manual intervention.
- `429 Too Many Requests`: Rate limit exceeded (100 req/min per IP).

## 7. Security Considerations
- Request rate limiting enforced via Redis / in-memory sliding window.
- All request bodies validated against strict Zod schemas before processing.

## 8. Testing Requirements
- Integration tests for all sync endpoints verifying payload validation, batch handling, and error codes.

## 9. Acceptance Criteria
- REST API contracts respond with $< 50\text{ms}$ latency for catalog deltas under normal server load.

## 10. Open Decisions
- *gRPC for High-Throughput Enterprise Sync*: Under review for multi-store chains with $> 500$ registers.

## 11. Dependencies
- `zod`, `@billmate/shared-types`.

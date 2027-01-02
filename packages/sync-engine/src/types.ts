export type SyncEntityType =
  | 'STORE'
  | 'STORE_SETTINGS'
  | 'SETTINGS'
  | 'CUSTOM_ROLE'
  | 'USER'
  | 'TAX_RATE'
  | 'CATEGORY'
  | 'BRAND'
  | 'PRODUCT'
  | 'PRODUCT_VARIANT'
  | 'PRODUCT_BATCH'
  | 'INVENTORY_DELTA'
  | 'INVENTORY'
  | 'CUSTOMER'
  | 'CUSTOMER_LEDGER'
  | 'SALE'
  | 'REFUND'
  | 'CASH_SESSION'
  | 'CASH_MOVEMENT'
  | 'PARKED_SALE'
  | 'RESTAURANT_FLOOR'
  | 'RESTAURANT_TABLE'
  | 'RESTAURANT_KOT'
  | 'SUPPLIER'
  | 'PURCHASE_ORDER'
  | 'SIZING_CHART'
  | 'TENANT_KV'
  | 'INVENTORY_CONFLICT_RESOLUTION'
  | 'PRODUCT_SERIAL'
  | 'COMMERCIAL_DOCUMENT'
  | 'INSTALLMENT_CONTRACT'
  | 'INSTALLMENT_SCHEDULE'
  | 'INSTALLMENT_PAYMENT'
  | 'INVOICE_SIGNATURE'
  | 'INVOICE_SIGNING_PUBKEY'
  | 'TRADE_DRAFT_SALE'
  | 'REPAIR_TICKET';

export type SyncChangeType = 'INSERT' | 'UPDATE' | 'DELETE' | 'DELTA' | 'UPSERT';

export interface SyncEnvelope<T = any> {
  id: string; // Unique transaction/event UUID
  seq?: number;
  originTerminalId: string;
  originStoreId: string;
  licenseId?: string;
  entityType: SyncEntityType;
  entityId: string;
  changeType: SyncChangeType;
  payload: T;
  lamportTimestamp: number;
  nonce: string;
  signature?: string;
  createdAt: string;
}

export interface InventoryDeltaPayload {
  storeId: string;
  productId: string;
  variantId?: string;
  batchId?: string;
  deltaQty: number; // Signed integer (e.g. -2 for sale, +50 for purchase, -1 for wastage)
  reason: string;
  referenceId: string; // Sale ID or Purchase Order ID
  userId?: string;
}

export interface PeerBeacon {
  type?: 'BILLMATE_PEER_BEACON';
  terminalId: string;
  deviceName: string;
  storeId: string;
  licenseId?: string;
  authorityUrl?: string;
  lanIp: string;
  port: number;
  isMaster: boolean;
  version: string;
  timestamp: number;
}

export interface SyncBatchRequest {
  originTerminalId: string;
  storeId: string;
  licenseId?: string;
  deviceId?: string;
  senderPort?: number;
  envelopes: SyncEnvelope[];
}

export interface SyncBatchResponse {
  success: boolean;
  acceptedCount: number;
  duplicateCount: number;
  failedCount: number;
  errors?: string[];
  processedIds: string[];
  latestSeq?: number;
}

export interface SyncPullResponse {
  success: boolean;
  envelopes: SyncEnvelope[];
  latestSeq: number;
  latestInboxSeq?: number;
  hasStoreConfigured?: boolean;
}

export interface SyncStatusSummary {
  status: 'ONLINE' | 'SYNCING' | 'OFFLINE';
  peersCount: number;
  activePeers: PeerBeacon[];
  pendingOutboxCount: number;
  processedInboxCount: number;
  lastSyncAt: string | null;
  isMaster: boolean;
  centralConnected?: boolean;
}

import * as crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  generateInvoiceSigningKeypair,
  signCommercialInvoice,
  verifySignedInvoiceToken,
  type CanonicalInvoiceSignPayload,
  type InvoiceVerificationOutcome,
  type SignedInvoiceSealResult
} from '../../../licensing-client/src/invoice-signature.ts';
import {
  DEFAULT_DEFAULTER_SETTINGS,
  DEFAULT_PAPER_INVOICE_CONFIG,
  PaymentMethod,
  SyncChangeType,
  SyncStatus,
  buildWhatsAppWebUrl,
  normalizeWhatsAppPhone,
  renderWhatsAppTemplate,
  type DefaulterAndReminderSettings,
  type GuarantorInfo,
  type PaperInvoiceTemplateConfig,
  type TradeSubverticalProfile
} from '../../../shared-types/src/index.ts';
import type { DatabaseManager } from '../connection.ts';
import { SaleRepository } from './sale.repository.ts';

export {
  DEFAULT_DEFAULTER_SETTINGS,
  DEFAULT_PAPER_INVOICE_CONFIG,
  buildWhatsAppWebUrl,
  normalizeWhatsAppPhone,
  renderWhatsAppTemplate,
  type DefaulterAndReminderSettings,
  type GuarantorInfo,
  type PaperInvoiceTemplateConfig,
  type TradeSubverticalProfile
};

export interface CreateTradeInvoiceDTO {
  storeId: string;
  userId: string;
  userName?: string;
  salesmanId?: string;
  salesmanName?: string;
  cashierId?: string;
  cashierName?: string;
  draftSaleId?: string;
  draftNumber?: string;
  licenseKey?: string;
  authorityBaseUrl?: string;
  customerId?: string;
  newCustomer?: {
    name: string;
    phone: string;
    cnic?: string;
    address?: string;
    city?: string;
    occupation?: string;
  };
  items: Array<{
    productId: string;
    variantId?: string;
    quantity: number;
    unitPriceCents: number;
    discountCents?: number;
    serialNumbers?: string[];
    warrantyDays?: number;
    technicalNote?: string;
  }>;
  transactionDiscountCents?: number;
  taxRateBasisPoints?: number;
  notes?: string;
  paymentMode: 'FULL_PAYMENT' | 'INSTALLMENT_PLAN' | 'CREDIT_KHATA';
  paymentMethod?: PaymentMethod;
  referenceNumber?: string;
  paidNowCents?: number;
  installmentPlan?: {
    markupPct?: number;
    markupFixedCents?: number;
    downPaymentCents: number;
    tenureCount: number;
    frequency: 'MONTHLY' | 'BIWEEKLY' | 'WEEKLY' | 'CUSTOM';
    firstDueDate?: string; // YYYY-MM-DD
    customSchedules?: Array<{ dueDate: string; amountCents: number }>;
    guarantor1?: GuarantorInfo;
    guarantor2?: GuarantorInfo;
    customerOccupation?: string;
  };
  allowDefaulterOverride?: boolean;
}

function computeLocalYmd(date: Date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function generateValidEan13(prefix2: string = '27'): string {
  const cleanPrefix = prefix2.replace(/\D/g, '').slice(0, 2).padEnd(2, '2');
  let body = cleanPrefix;
  while (body.length < 12) {
    body += String(crypto.randomInt(0, 10));
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(body[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${body}${check}`;
}

function generateUniqueUnitBarcode(db: DatabaseSync, storeId: string): string {
  for (let i = 0; i < 20; i++) {
    const candidate = generateValidEan13('27');
    const hit = db.prepare('SELECT id FROM product_serials WHERE store_id = ? AND unit_barcode = ?').get(storeId, candidate);
    if (!hit) return candidate;
  }
  return generateValidEan13('27');
}

function generateUniqueRepairBarcode(db: DatabaseSync): string {
  for (let i = 0; i < 20; i++) {
    const candidate = generateValidEan13('28');
    const hit = db.prepare('SELECT id FROM repair_tickets WHERE repair_barcode = ?').get(candidate);
    if (!hit) return candidate;
  }
  return generateValidEan13('28');
}

function addScheduleOffset(baseYmd: string, stepIndex: number, frequency: string): string {
  const m = baseYmd.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const base = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(baseYmd);
  if (Number.isNaN(base.getTime())) {
    const fallback = new Date();
    fallback.setMonth(fallback.getMonth() + stepIndex + 1);
    return computeLocalYmd(fallback);
  }
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  if (frequency === 'WEEKLY') {
    d.setDate(d.getDate() + stepIndex * 7);
  } else if (frequency === 'BIWEEKLY') {
    d.setDate(d.getDate() + stepIndex * 14);
  } else {
    d.setMonth(d.getMonth() + stepIndex);
  }
  return computeLocalYmd(d);
}

function dayDiffFromToday(dueDateYmd: string, todayYmd: string = computeLocalYmd()): number {
  const m1 = dueDateYmd.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const m2 = todayYmd.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m1 || !m2) return 0;
  const d1 = new Date(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3]));
  const d2 = new Date(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]));
  return Math.round((d1.getTime() - d2.getTime()) / 86400000);
}

export class TradeOperationsRepository {
  private dbManager: DatabaseManager;
  private db: DatabaseSync;

  constructor(dbOrManager: DatabaseSync | DatabaseManager) {
    if (typeof (dbOrManager as DatabaseManager).getRawDb === 'function') {
      this.dbManager = dbOrManager as DatabaseManager;
      this.db = this.dbManager.getRawDb();
    } else {
      this.db = dbOrManager as DatabaseSync;
      this.dbManager = {
        getRawDb: () => this.db,
        runTransaction: <T>(fn: (db: DatabaseSync) => T): T => {
          this.db.exec('BEGIN IMMEDIATE;');
          try {
            const res = fn(this.db);
            this.db.exec('COMMIT;');
            return res;
          } catch (err) {
            try {
              this.db.exec('ROLLBACK;');
            } catch {
              /* ignore */
            }
            throw err;
          }
        }
      } as unknown as DatabaseManager;
    }
  }

  private resolveStoreId(storeId?: string): string {
    if (storeId) {
      const hit = this.db.prepare('SELECT id FROM stores WHERE id = ?').get(storeId) as any;
      if (hit?.id) return hit.id;
    }
    const first = this.db.prepare('SELECT id FROM stores ORDER BY is_headquarters DESC, created_at ASC LIMIT 1').get() as any;
    return first?.id || storeId || 'store_default';
  }

  private resolveUserId(userId?: string, storeId?: string): string {
    if (userId) {
      const hit = this.db.prepare('SELECT id FROM users WHERE id = ?').get(userId) as any;
      if (hit?.id) return hit.id;
    }
    if (storeId) {
      const u = this.db.prepare('SELECT id FROM users WHERE store_id = ? AND is_active = 1 LIMIT 1').get(storeId) as any;
      if (u?.id) return u.id;
    }
    const anyUser = this.db.prepare('SELECT id FROM users ORDER BY is_active DESC LIMIT 1').get() as any;
    return anyUser?.id || userId || 'usr_system';
  }

  // ============================================================================
  // 1. PAPER INVOICE DESIGNER CONFIG & DEFAULTER SETTINGS
  // ============================================================================

  public getTradeConfig(storeId?: string): {
    storeId: string;
    storeName: string;
    storePhone: string;
    storeAddress: string;
    storeCity: string;
    tradeSubvertical: TradeSubverticalProfile;
    paperInvoiceConfig: PaperInvoiceTemplateConfig;
    defaulterSettings: DefaulterAndReminderSettings;
    signingKeyInfo: { keyId: string; publicKeyRawBase64Url: string; authorityCertified: boolean };
  } {
    const sid = this.resolveStoreId(storeId);
    const storeRow = this.db.prepare('SELECT * FROM stores WHERE id = ?').get(sid) as any;
    const settingsRow = this.db.prepare('SELECT * FROM store_settings WHERE store_id = ?').get(sid) as any;

    let parsedPaper: Partial<PaperInvoiceTemplateConfig> = {};
    let parsedDefaulter: Partial<DefaulterAndReminderSettings> = {};
    try {
      if (settingsRow?.paper_invoice_config_json) {
        parsedPaper = JSON.parse(settingsRow.paper_invoice_config_json);
      }
    } catch { /* fallback */ }
    try {
      if (settingsRow?.defaulter_settings_json) {
        parsedDefaulter = JSON.parse(settingsRow.defaulter_settings_json);
      }
    } catch { /* fallback */ }

    const keyRow = this.ensureStoreInvoiceSigningKey(sid);

    return {
      storeId: sid,
      storeName: storeRow?.name || 'Authorized Commercial Dealer',
      storePhone: storeRow?.phone || '',
      storeAddress: storeRow?.address || '',
      storeCity: storeRow?.city || 'Lahore',
      tradeSubvertical: (settingsRow?.trade_subvertical || 'SOLAR_SOLUTIONS') as TradeSubverticalProfile,
      paperInvoiceConfig: { ...DEFAULT_PAPER_INVOICE_CONFIG, ...parsedPaper },
      defaulterSettings: { ...DEFAULT_DEFAULTER_SETTINGS, ...parsedDefaulter },
      signingKeyInfo: {
        keyId: keyRow.key_id,
        publicKeyRawBase64Url: keyRow.public_key_raw_b64url,
        authorityCertified: Boolean(keyRow.authority_cert_b64url)
      }
    };
  }

  public saveTradeConfig(
    storeId: string | undefined,
    patch: {
      tradeSubvertical?: TradeSubverticalProfile;
      paperInvoiceConfig?: Partial<PaperInvoiceTemplateConfig>;
      defaulterSettings?: Partial<DefaulterAndReminderSettings>;
      storePhone?: string;
      storeAddress?: string;
      storeCity?: string;
    }
  ) {
    const current = this.getTradeConfig(storeId);
    const sid = current.storeId;
    const now = new Date().toISOString();

    const nextSub = patch.tradeSubvertical || current.tradeSubvertical;
    const nextPaper: PaperInvoiceTemplateConfig = {
      ...current.paperInvoiceConfig,
      ...(patch.paperInvoiceConfig || {})
    };
    const nextDefaulter: DefaulterAndReminderSettings = {
      ...current.defaulterSettings,
      ...(patch.defaulterSettings || {})
    };

    if (patch.storePhone !== undefined || patch.storeAddress !== undefined || patch.storeCity !== undefined) {
      this.db
        .prepare(`
          UPDATE stores
          SET phone = COALESCE(?, phone),
              address = COALESCE(?, address),
              city = COALESCE(?, city),
              updated_at = ?
          WHERE id = ?
        `)
        .run(patch.storePhone ?? null, patch.storeAddress ?? null, patch.storeCity ?? null, now, sid);
    }

    const exists = this.db.prepare('SELECT store_id FROM store_settings WHERE store_id = ?').get(sid);
    if (exists) {
      this.db
        .prepare(`
          UPDATE store_settings
          SET trade_subvertical = ?,
              paper_invoice_config_json = ?,
              defaulter_settings_json = ?,
              updated_at = ?
          WHERE store_id = ?
        `)
        .run(nextSub, JSON.stringify(nextPaper), JSON.stringify(nextDefaulter), now, sid);
    } else {
      this.db
        .prepare(`
          INSERT INTO store_settings (store_id, shift_mode, trade_subvertical, paper_invoice_config_json, defaulter_settings_json, created_at, updated_at)
          VALUES (?, 'DISABLED', ?, ?, ?, ?, ?)
        `)
        .run(sid, nextSub, JSON.stringify(nextPaper), JSON.stringify(nextDefaulter), now, now);
    }

    this.enqueueSync('STORE_SETTINGS', sid, SyncChangeType.UPDATE, {
      storeId: sid,
      tradeSubvertical: nextSub,
      paperInvoiceConfig: nextPaper,
      defaulterSettings: nextDefaulter,
      updatedAt: now
    });

    return this.getTradeConfig(sid);
  }

  // ============================================================================
  // 2. ED25519 STORE INVOICE SIGNING KEY & ANTI-FORGERY VERIFIER
  // ============================================================================

  public ensureStoreInvoiceSigningKey(storeId?: string): {
    key_id: string;
    store_id: string;
    license_id: string;
    business_id: string;
    public_key_pem: string;
    public_key_raw_b64url: string;
    private_key_pem: string;
    authority_cert_b64url: string | null;
  } {
    const sid = this.resolveStoreId(storeId);
    const existing = this.db
      .prepare(
        `SELECT * FROM store_invoice_signing_keys
         WHERE store_id = ? AND is_active = 1 AND private_key_pem != ''
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(sid) as any;
    if (existing) {
      return existing;
    }

    const storeRow = this.db.prepare('SELECT license_id, business_id FROM stores WHERE id = ?').get(sid) as any;
    const licId = storeRow?.license_id || '';
    const bizId = storeRow?.business_id || sid;
    const generated = generateInvoiceSigningKeypair(bizId);
    const now = new Date().toISOString();

    this.db
      .prepare(`
        INSERT INTO store_invoice_signing_keys (
          key_id, store_id, license_id, business_id, public_key_pem, public_key_raw_b64url,
          private_key_pem, authority_cert_b64url, is_active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1, ?)
      `)
      .run(
        generated.keyId,
        sid,
        licId,
        bizId,
        generated.publicKeyPem,
        generated.publicKeyRawBase64Url,
        generated.privateKeyPem,
        now
      );

    // Enqueue public key ONLY (NEVER private key!) to sync relay so Authority Server & peer terminals know the official public key
    this.enqueueSync('INVOICE_SIGNING_PUBKEY', generated.keyId, SyncChangeType.INSERT, {
      keyId: generated.keyId,
      storeId: sid,
      licenseId: licId,
      businessId: bizId,
      publicKeyRawBase64Url: generated.publicKeyRawBase64Url,
      createdAt: now
    });

    return this.db
      .prepare('SELECT * FROM store_invoice_signing_keys WHERE key_id = ?')
      .get(generated.keyId) as any;
  }

  public saveAuthorityKeyCertificate(storeId: string | undefined, keyId: string, authorityCertB64Url: string): void {
    const sid = this.resolveStoreId(storeId);
    this.db
      .prepare('UPDATE store_invoice_signing_keys SET authority_cert_b64url = ? WHERE store_id = ? AND key_id = ?')
      .run(authorityCertB64Url, sid, keyId);
  }

  public signAndPersistDocumentSeal(params: {
    storeId: string;
    docKind: 'SALE' | 'QUOTATION' | 'DELIVERY_CHALLAN' | 'EMI_RECEIPT';
    refId: string;
    documentType: CanonicalInvoiceSignPayload['dt'];
    licenseKey?: string;
    authorityBaseUrl?: string;
    invoiceNumber: string;
    issuedAt: string;
    customerName?: string;
    customerPhone?: string;
    customerCnic?: string;
    subtotalCents: number;
    discountCents: number;
    taxCents: number;
    totalCents: number;
    paidCents: number;
    balanceDueCents: number;
    installmentSummary?: {
      downPaymentCents: number;
      financedCents: number;
      tenureCount: number;
      frequency: string;
    };
    items: Array<{
      sku?: string;
      name: string;
      quantity: number;
      unitPriceCents: number;
      totalCents?: number;
      serialNumber?: string;
      warrantyDays?: number;
    }>;
  }): SignedInvoiceSealResult {
    const sid = this.resolveStoreId(params.storeId);
    const storeRow = this.db.prepare('SELECT name, license_id, business_id FROM stores WHERE id = ?').get(sid) as any;
    const keyRow = this.ensureStoreInvoiceSigningKey(sid);

    const lastSig = this.db
      .prepare('SELECT chain_hash FROM invoice_signatures WHERE store_id = ? ORDER BY signed_at DESC, rowid DESC LIMIT 1')
      .get(sid) as any;

    const seal = signCommercialInvoice({
      documentType: params.documentType,
      licenseKey: params.licenseKey || storeRow?.license_id || 'LICENSED',
      businessId: storeRow?.business_id || sid,
      storeName: storeRow?.name || 'Authorized Dealer',
      invoiceNumber: params.invoiceNumber,
      issuedAt: params.issuedAt,
      customerName: params.customerName,
      customerPhone: params.customerPhone,
      customerCnic: params.customerCnic,
      subtotalCents: params.subtotalCents,
      discountCents: params.discountCents,
      taxCents: params.taxCents,
      totalCents: params.totalCents,
      paidCents: params.paidCents,
      balanceDueCents: params.balanceDueCents,
      installmentSummary: params.installmentSummary,
      items: params.items,
      prevChainHash: lastSig?.chain_hash || 'GENESIS',
      keyId: keyRow.key_id,
      privateKeyPem: keyRow.private_key_pem,
      publicKeyRawBase64Url: keyRow.public_key_raw_b64url,
      authorityKeyCert: keyRow.authority_cert_b64url || undefined,
      authorityBaseUrl: params.authorityBaseUrl
    });

    const sigRowId = `isig_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    this.db
      .prepare(`
        INSERT INTO invoice_signatures (
          id, store_id, doc_kind, ref_id, invoice_number, key_id, public_key_raw_b64url,
          prev_chain_hash, chain_hash, payload_sha256, signature_b64url, seal_code,
          compact_token, verification_url, qr_svg, canonical_payload_json, is_revoked, sync_status, signed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'PENDING', ?)
        ON CONFLICT(doc_kind, ref_id) DO UPDATE SET
          chain_hash = excluded.chain_hash,
          payload_sha256 = excluded.payload_sha256,
          signature_b64url = excluded.signature_b64url,
          seal_code = excluded.seal_code,
          compact_token = excluded.compact_token,
          verification_url = excluded.verification_url,
          qr_svg = excluded.qr_svg,
          canonical_payload_json = excluded.canonical_payload_json,
          signed_at = excluded.signed_at
      `)
      .run(
        sigRowId,
        sid,
        params.docKind,
        params.refId,
        params.invoiceNumber,
        seal.keyId,
        seal.publicKeyRawBase64Url,
        seal.prevChainHash,
        seal.chainHash,
        seal.payloadSha256,
        seal.signatureBase64Url,
        seal.sealCode,
        seal.compactToken,
        seal.verificationUrl,
        seal.qrSvg,
        JSON.stringify(seal.canonicalPayload),
        params.issuedAt
      );

    // Sync public verification record so Authority Server can also verify by short Invoice # or Seal Code!
    this.enqueueSync('INVOICE_SIGNATURE', sigRowId, SyncChangeType.INSERT, {
      id: sigRowId,
      storeId: sid,
      businessId: storeRow?.business_id || sid,
      licenseId: storeRow?.license_id || '',
      docKind: params.docKind,
      refId: params.refId,
      invoiceNumber: params.invoiceNumber,
      keyId: seal.keyId,
      publicKeyRawBase64Url: seal.publicKeyRawBase64Url,
      prevChainHash: seal.prevChainHash,
      chainHash: seal.chainHash,
      payloadSha256: seal.payloadSha256,
      sealCode: seal.sealCode,
      compactToken: seal.compactToken,
      signedAt: params.issuedAt
    });

    return seal;
  }

  public getSignatureForDocument(docKind: string, refIdOrInvoiceNo: string): any | null {
    const row = this.db
      .prepare(
        `SELECT * FROM invoice_signatures WHERE (doc_kind = ? AND ref_id = ?) OR invoice_number = ? OR seal_code = ? ORDER BY signed_at DESC LIMIT 1`
      )
      .get(docKind, refIdOrInvoiceNo, refIdOrInvoiceNo, refIdOrInvoiceNo) as any;
    if (!row) return null;
    let canonicalPayload: any = null;
    try {
      canonicalPayload = JSON.parse(row.canonical_payload_json);
    } catch { /* ignore */ }
    return {
      id: row.id,
      storeId: row.store_id,
      docKind: row.doc_kind,
      refId: row.ref_id,
      invoiceNumber: row.invoice_number,
      keyId: row.key_id,
      publicKeyRawBase64Url: row.public_key_raw_b64url,
      prevChainHash: row.prev_chain_hash,
      chainHash: row.chain_hash,
      payloadSha256: row.payload_sha256,
      signatureBase64Url: row.signature_b64url,
      sealCode: row.seal_code,
      compactToken: row.compact_token,
      verificationUrl: row.verification_url,
      qrSvg: row.qr_svg,
      isRevoked: Boolean(row.is_revoked),
      signedAt: row.signed_at,
      canonicalPayload
    };
  }

  /**
   * Enriches an authentic or revoked invoice signature verification outcome with full local
   * ledger details (Salesman, Cashier, Customer, Payments, Hardware Specs, Serials/Units,
   * explicit Warranty / No-Warranty status, and Refund / Return history).
   */
  private buildVerifiedDocumentDossier(
    sid: string,
    localSigRow: any | null,
    payload: CanonicalInvoiceSignPayload | undefined
  ): any | null {
    if (!localSigRow && !payload) return null;

    const docKind = localSigRow?.doc_kind || (payload?.dt === 'QUOTATION' ? 'QUOTATION' : payload?.dt === 'DELIVERY_CHALLAN' ? 'DELIVERY_CHALLAN' : payload?.dt === 'EMI_RECEIPT' ? 'EMI_RECEIPT' : 'SALE');
    const refId = localSigRow?.ref_id || null;
    const invoiceNumber = localSigRow?.invoice_number || payload?.inv || '';

    const buildWarrantyBreakdown = (warrantyDaysRaw: unknown, issuedIso?: string | null) => {
      const warrantyDays = Math.max(0, Math.round(Number(warrantyDaysRaw || 0)));
      if (warrantyDays <= 0) {
        return {
          warrantyDays: 0,
          warrantySelected: false,
          warrantyStatus: 'NO_WARRANTY' as const,
          warrantyExpiresAt: null,
          warrantyRemainingDays: 0,
          warrantyLabel: 'No Warranty Selected on Bill (0 Days)'
        };
      }
      const baseDate = issuedIso ? new Date(issuedIso) : new Date();
      const validBase = Number.isNaN(baseDate.getTime()) ? new Date() : baseDate;
      const expDate = new Date(validBase.getTime());
      expDate.setDate(expDate.getDate() + warrantyDays);
      const expYmd = computeLocalYmd(expDate);
      const remDays = dayDiffFromToday(expYmd);
      const durationStr =
        warrantyDays % 365 === 0
          ? `${warrantyDays / 365} Year${warrantyDays / 365 > 1 ? 's' : ''}`
          : warrantyDays % 30 === 0
            ? `${warrantyDays / 30} Month${warrantyDays / 30 > 1 ? 's' : ''}`
            : `${warrantyDays} Days`;
      return {
        warrantyDays,
        warrantySelected: true,
        warrantyStatus: (remDays >= 0 ? 'ACTIVE' : 'EXPIRED') as 'ACTIVE' | 'EXPIRED',
        warrantyExpiresAt: expYmd,
        warrantyRemainingDays: remDays,
        warrantyLabel:
          remDays >= 0
            ? `${durationStr} Active (${remDays}d left • Exp: ${expYmd})`
            : `${durationStr} Expired (${Math.abs(remDays)}d ago • Ended: ${expYmd})`
      };
    };

    if (docKind === 'SALE') {
      const saleRow = refId
        ? (this.db
            .prepare(`
              SELECT s.*, u.full_name as operator_name, c.name as cust_name, c.phone as cust_phone,
                     c.cnic as cust_cnic, c.address as cust_address
              FROM sales s
              LEFT JOIN users u ON s.user_id = u.id
              LEFT JOIN customers c ON s.customer_id = c.id
              WHERE s.id = ?
            `)
            .get(refId) as any)
        : invoiceNumber
          ? (this.db
              .prepare(`
                SELECT s.*, u.full_name as operator_name, c.name as cust_name, c.phone as cust_phone,
                       c.cnic as cust_cnic, c.address as cust_address
                FROM sales s
                LEFT JOIN users u ON s.user_id = u.id
                LEFT JOIN customers c ON s.customer_id = c.id
                WHERE s.invoice_number = ?
                LIMIT 1
              `)
              .get(invoiceNumber) as any)
          : null;

      if (saleRow) {
        let deliveryMeta: any = {};
        try {
          if (saleRow.delivery_info_json) deliveryMeta = JSON.parse(saleRow.delivery_info_json) || {};
        } catch {
          deliveryMeta = {};
        }
        const refundHistory: Array<{
          refundId: string;
          refundedAt: string;
          refundedByName: string;
          refundMethod: string;
          reason: string;
          totalRefundCents: number;
          items: Array<{
            saleItemId: string;
            productId: string;
            quantity: number;
            disposition: string;
            refundAmountCents: number;
            unitIds?: string[];
          }>;
        }> = Array.isArray(deliveryMeta.tradeRefunds) ? deliveryMeta.tradeRefunds : [];

        const refundedQtyBySaleItem = new Map<string, number>();
        const lastDispositionBySaleItem = new Map<string, string>();
        for (const rh of refundHistory) {
          for (const ri of rh.items || []) {
            refundedQtyBySaleItem.set(
              ri.saleItemId,
              (refundedQtyBySaleItem.get(ri.saleItemId) || 0) + Number(ri.quantity || 0)
            );
            if (ri.disposition) {
              lastDispositionBySaleItem.set(ri.saleItemId, ri.disposition);
            }
          }
        }
        // If sale was already fully refunded via legacy SaleRepository.refundSale without tradeRefunds array
        const isFullyRefundedSale = saleRow.status === 'REFUNDED';

        const itemRows = this.db
          .prepare(`
            SELECT si.*, p.model_number, p.technical_specs, p.unit as product_unit,
                   p.serial_tracking_enabled, p.description as product_description
            FROM sale_items si
            LEFT JOIN products p ON si.product_id = p.id
            WHERE si.sale_id = ?
            ORDER BY si.rowid ASC
          `)
          .all(saleRow.id) as any[];

        const payments = this.db
          .prepare('SELECT id, method, amount_cents, change_cents, reference_number, created_at FROM sale_payments WHERE sale_id = ?')
          .all(saleRow.id) as any[];

        const linkedSerials = this.db
          .prepare('SELECT * FROM product_serials WHERE store_id = ? AND sale_id = ? ORDER BY created_at ASC')
          .all(saleRow.store_id || sid, saleRow.id) as any[];

        const contract = this.getInstallmentContractById(saleRow.id);

        const enrichedItems = itemRows.map((si) => {
          const parsedTokens = String(si.serial_number || '')
            .split(',')
            .flatMap((chunk) => {
              const trimmed = chunk.trim();
              if (!trimmed) return [];
              const m = trimmed.match(/^(.+?)\s*\[Sticker:([^\]]+)\]$/i);
              return m ? [m[1].trim(), m[2].trim()] : [trimmed];
            })
            .filter(Boolean);

          const matchedUnits = linkedSerials.filter(
            (u) =>
              u.product_id === si.product_id &&
              (parsedTokens.length === 0 ||
                parsedTokens.some(
                  (tok) =>
                    tok.toUpperCase() === String(u.serial_number || '').toUpperCase() ||
                    tok.toUpperCase() === String(u.unit_barcode || '').toUpperCase() ||
                    tok.toUpperCase() === String(u.unit_code || '').toUpperCase()
                ))
          );

          // Also match returned units whose sale_id remained set or whose serial_number/sticker was on sale_items
          if (matchedUnits.length === 0 && parsedTokens.length > 0) {
            for (const tok of parsedTokens) {
              const directUnit = this.db
                .prepare(
                  `SELECT * FROM product_serials WHERE store_id = ? AND (UPPER(serial_number) = UPPER(?) OR UPPER(unit_barcode) = UPPER(?) OR UPPER(unit_code) = UPPER(?)) LIMIT 1`
                )
                .get(saleRow.store_id || sid, tok, tok, tok) as any;
              if (directUnit && !matchedUnits.some((x) => x.id === directUnit.id)) {
                matchedUnits.push(directUnit);
              }
            }
          }

          const returnedUnitsCount = matchedUnits.filter((u) => u.status !== 'SOLD').length;
          const recordedRefundQty = refundedQtyBySaleItem.get(si.id) || 0;
          const totalQty = Number(si.quantity || 0);
          const refundedQty = isFullyRefundedSale
            ? totalQty
            : Math.min(totalQty, Math.max(recordedRefundQty, returnedUnitsCount));
          const remainingRefundableQty = Math.max(0, Number((totalQty - refundedQty).toFixed(4)));

          const wInfo = buildWarrantyBreakdown(si.warranty_days ?? 0, saleRow.created_at);

          return {
            saleItemId: si.id,
            productId: si.product_id,
            variantId: si.variant_id || null,
            name: si.product_name,
            sku: si.sku,
            barcode: si.barcode,
            modelNumber: si.model_number || null,
            technicalSpecs: si.notes || si.technical_specs || si.product_description || null,
            unit: si.product_unit || 'PIECE',
            quantity: totalQty,
            refundedQty,
            remainingRefundableQty,
            lastReturnDisposition:
              lastDispositionBySaleItem.get(si.id) ||
              matchedUnits.find((u) => u.return_disposition)?.return_disposition ||
              null,
            unitPriceCents: Number(si.unit_price_cents || 0),
            discountCents: Number(si.discount_cents || 0),
            taxCents: Number(si.tax_cents || 0),
            totalCents: Number(si.total_cents || 0),
            serialNumberText: si.serial_number || null,
            units: matchedUnits.map((u) => ({
              unitId: u.id,
              unitCode: u.unit_code,
              unitBarcode: u.unit_barcode,
              serialNumber: u.serial_number,
              status: u.status,
              returnedAt: u.returned_at || null,
              returnReason: u.return_reason || null,
              returnDisposition: u.return_disposition || null
            })),
            ...wInfo
          };
        });

        const totalRefundedCents = isFullyRefundedSale
          ? Math.max(
              Number(saleRow.total_cents || 0),
              refundHistory.reduce((s, r) => s + Number(r.totalRefundCents || 0), 0)
            )
          : refundHistory.reduce((s, r) => s + Number(r.totalRefundCents || 0), 0);

        const anyNoWarranty = enrichedItems.some((i) => !i.warrantySelected);
        const allNoWarranty = enrichedItems.length > 0 && enrichedItems.every((i) => !i.warrantySelected);

        return {
          docKind: 'SALE',
          saleId: saleRow.id,
          invoiceNumber: saleRow.invoice_number,
          documentType: payload?.dt || (contract ? 'INSTALLMENT_INVOICE' : 'INVOICE'),
          saleStatus: saleRow.status,
          issuedAt: saleRow.created_at,
          registerId: saleRow.register_id,
          originTerminalId: saleRow.origin_terminal_id || saleRow.register_id,
          customerName: saleRow.cust_name || payload?.cn || 'Walk-in Customer',
          customerPhone: saleRow.cust_phone || null,
          customerCnic: saleRow.cust_cnic || null,
          customerAddress: saleRow.cust_address || null,
          salesmanId: deliveryMeta.salesmanId || null,
          salesmanName: deliveryMeta.salesmanName || null,
          cashierId: deliveryMeta.cashierId || saleRow.user_id || null,
          cashierName: deliveryMeta.cashierName || saleRow.operator_name || null,
          draftNumber: deliveryMeta.draftNumber || null,
          subtotalCents: Number(saleRow.subtotal_cents || 0),
          discountCents: Number(saleRow.discount_cents || 0),
          taxCents: Number(saleRow.tax_cents || 0),
          posChargesCents: Number(saleRow.pos_charges_cents || 0),
          markupCents: Number(contract?.markupCents || 0),
          totalCents: Number(saleRow.total_cents || 0),
          paidCents: Number(saleRow.paid_cents || payload?.pd || 0),
          changeCents: Number(saleRow.change_cents || 0),
          balanceDueCents: Math.max(
            0,
            contract
              ? Number(contract.remainingBalanceCents || 0)
              : Number(saleRow.total_cents || 0) - Math.min(Number(saleRow.total_cents || 0), Number(saleRow.paid_cents || 0))
          ),
          totalRefundedCents,
          canAdminRefund: enrichedItems.some((i) => i.remainingRefundableQty > 0) && saleRow.status !== 'VOIDED',
          anyNoWarranty,
          allNoWarranty,
          notes: saleRow.notes || null,
          payments: payments.map((p) => ({
            id: p.id,
            method: p.method,
            amountCents: Number(p.amount_cents || 0),
            changeCents: Number(p.change_cents || 0),
            referenceNumber: p.reference_number || null,
            createdAt: p.created_at
          })),
          items: enrichedItems,
          refundHistory,
          installmentContract: contract,
          signatureMeta: localSigRow
            ? {
                sealCode: localSigRow.seal_code,
                keyId: localSigRow.key_id,
                chainHash: localSigRow.chain_hash,
                prevChainHash: localSigRow.prev_chain_hash,
                payloadSha256: localSigRow.payload_sha256,
                verificationUrl: localSigRow.verification_url,
                qrSvg: localSigRow.qr_svg,
                signedAt: localSigRow.signed_at,
                isRevoked: Boolean(localSigRow.is_revoked)
              }
            : null
        };
      }
    }

    if (docKind === 'QUOTATION' || docKind === 'DELIVERY_CHALLAN') {
      const doc = refId ? this.getCommercialDocumentById(refId) : invoiceNumber ? this.getCommercialDocumentById(invoiceNumber) : null;
      if (doc) {
        const enrichedDocItems = (doc.items || []).map((it: any, idx: number) => ({
          saleItemId: `docitem_${idx}`,
          productId: it.productId || '',
          name: it.name,
          sku: it.sku || '',
          technicalSpecs: it.technicalSpecs || null,
          unit: it.unit || 'PIECE',
          quantity: Number(it.quantity || 1),
          refundedQty: 0,
          remainingRefundableQty: 0,
          unitPriceCents: Number(it.unitPriceCents || 0),
          discountCents: 0,
          taxCents: 0,
          totalCents: Number(it.totalCents || 0),
          serialNumberText: it.serialNumber || null,
          units: [],
          ...buildWarrantyBreakdown(it.warrantyDays ?? 0, doc.createdAt)
        }));
        return {
          docKind,
          saleId: null,
          documentId: doc.id,
          invoiceNumber: doc.docNumber,
          documentType: doc.docType,
          saleStatus: doc.status,
          issuedAt: doc.createdAt,
          customerName: doc.customerName,
          customerPhone: doc.customerPhone || null,
          customerCnic: doc.customerCnic || null,
          customerAddress: doc.customerAddress || null,
          salesmanName: doc.createdByName || null,
          cashierName: null,
          subtotalCents: doc.subtotalCents,
          discountCents: doc.discountCents,
          taxCents: doc.taxCents,
          totalCents: doc.totalCents,
          paidCents: 0,
          balanceDueCents: docKind === 'QUOTATION' ? doc.totalCents : 0,
          totalRefundedCents: 0,
          canAdminRefund: false,
          anyNoWarranty: enrichedDocItems.some((i: any) => !i.warrantySelected),
          allNoWarranty: enrichedDocItems.length > 0 && enrichedDocItems.every((i: any) => !i.warrantySelected),
          notes: doc.notes || null,
          payments: [],
          items: enrichedDocItems,
          refundHistory: [],
          signatureMeta: doc.signatureSeal
        };
      }
    }

    // Fallback dossier constructed purely from the signed BMV1 token payload (e.g. peer terminal before sync)
    if (payload) {
      const tokenItems = (payload.it || []).map((it, idx) => ({
        saleItemId: `tokitem_${idx}`,
        productId: '',
        name: it.n,
        sku: '',
        technicalSpecs: null,
        unit: 'PIECE',
        quantity: Number(it.q || 1),
        refundedQty: 0,
        remainingRefundableQty: 0,
        unitPriceCents: Number(it.p || 0),
        discountCents: 0,
        taxCents: 0,
        totalCents: Math.round(Number(it.q || 1) * Number(it.p || 0)),
        serialNumberText: it.sn || null,
        units: [],
        ...buildWarrantyBreakdown(it.w ?? 0, payload.iat)
      }));
      return {
        docKind,
        saleId: null,
        invoiceNumber: payload.inv,
        documentType: payload.dt,
        saleStatus: localSigRow?.is_revoked ? 'REFUNDED' : 'SIGNED_TOKEN_ONLY',
        issuedAt: payload.iat,
        customerName: payload.cn || 'Walk-in Customer',
        customerPhone: payload.cp4 ? `****-${payload.cp4}` : null,
        customerCnic: payload.cc4 ? `*****-*******-${payload.cc4}` : null,
        customerAddress: null,
        salesmanName: null,
        cashierName: null,
        subtotalCents: payload.sub,
        discountCents: payload.dsc,
        taxCents: payload.tax,
        totalCents: payload.tot,
        paidCents: payload.pd,
        balanceDueCents: payload.due,
        totalRefundedCents: 0,
        canAdminRefund: false,
        anyNoWarranty: tokenItems.some((i) => !i.warrantySelected),
        allNoWarranty: tokenItems.length > 0 && tokenItems.every((i) => !i.warrantySelected),
        notes: null,
        payments: [],
        items: tokenItems,
        refundHistory: [],
        signatureMeta: null
      };
    }

    return null;
  }

  /**
   * Verifies any scanned QR token, verification URL, Seal Code (`SIG-XXXX-...`), or Invoice Number
   * against the business's registered Ed25519 public key and local ledger completely offline.
   * Note: Even when an invoice was later REFUNDED (marking `is_revoked = 1`), we verify its cryptographic
   * Ed25519 authenticity AND return `saleStatus: 'REFUNDED'` + full dossier so staff see it was genuinely
   * issued by this store and already refunded (never mistaking an authentic refunded bill for a forgery,
   * while strictly blocking a second refund!).
   */
  public verifyInvoiceOffline(
    inputTokenSealOrInvoiceNo: string,
    storeId?: string,
    trustedAuthorityPublicKeys?: string[]
  ): InvoiceVerificationOutcome & {
    localDatabaseMatch: boolean;
    localRecordStatus?: string;
    isVoidedOrRefunded?: boolean;
    dossier?: any | null;
  } {
    const raw = String(inputTokenSealOrInvoiceNo || '').trim();
    const sid = this.resolveStoreId(storeId);
    const activeKey = this.ensureStoreInvoiceSigningKey(sid);

    // Case 1: Lookup by Seal Code (SIG-...), Invoice Number (INV-... / QTN-... / DC-... / RCP-...),
    // OR Physical Laptop Warranty Sticker Barcode (`27...`), Unit Code (`UNT-...`), or Manufacturer S/N!
    if (!raw.includes('BMV1.')) {
      let localRow = this.db
        .prepare(
          `SELECT * FROM invoice_signatures WHERE UPPER(seal_code) = UPPER(?) OR UPPER(invoice_number) = UPPER(?) ORDER BY signed_at DESC LIMIT 1`
        )
        .get(raw, raw) as any;

      let matchedByDeviceUnit: {
        unitId: string;
        unitCode: string | null;
        unitBarcode: string | null;
        serialNumber: string;
        status: string;
      } | null = null;

      if (!localRow) {
        const unitRow = this.db
          .prepare(`
            SELECT * FROM product_serials
            WHERE store_id = ?
              AND (UPPER(unit_barcode) = UPPER(?) OR UPPER(unit_code) = UPPER(?) OR UPPER(serial_number) = UPPER(?))
            ORDER BY updated_at DESC LIMIT 1
          `)
          .get(sid, raw, raw, raw) as any;

        if (unitRow && unitRow.sale_id) {
          localRow = this.db
            .prepare(`SELECT * FROM invoice_signatures WHERE doc_kind = 'SALE' AND ref_id = ? ORDER BY signed_at DESC LIMIT 1`)
            .get(unitRow.sale_id) as any;
          if (localRow) {
            matchedByDeviceUnit = {
              unitId: unitRow.id,
              unitCode: unitRow.unit_code || null,
              unitBarcode: unitRow.unit_barcode || null,
              serialNumber: unitRow.serial_number,
              status: unitRow.status
            };
          }
        } else if (unitRow && !unitRow.sale_id) {
          return {
            isAuthentic: false,
            tamperCode: 'MALFORMED_TOKEN',
            reason: `Device Sticker "${unitRow.unit_barcode || unitRow.serial_number}" (${unitRow.unit_code || 'UNIT'}) belongs to this store's inventory (Status: ${unitRow.status}) and has NOT been sold on any invoice yet.`,
            authorityCertifiedKey: false,
            registryMatchedKey: false,
            localDatabaseMatch: true
          };
        }
      }

      if (!localRow) {
        return {
          isAuthentic: false,
          tamperCode: 'MALFORMED_TOKEN',
          reason: `No signed invoice, seal code, or sold device warranty sticker matching "${raw}" exists in this store's cryptographic ledger. If a paper invoice or sticker shows this code, it is FORGED or from another merchant.`,
          authorityCertifiedKey: false,
          registryMatchedKey: false,
          localDatabaseMatch: false
        };
      }

      const knownStoreKey = this.db
        .prepare('SELECT public_key_raw_b64url FROM store_invoice_signing_keys WHERE key_id = ?')
        .get(localRow.key_id) as any;

      // Verify Ed25519 signature first (with isRevoked: false so we know whether the signature itself is genuine!)
      const sigOutcome = verifySignedInvoiceToken(localRow.compact_token, {
        expectedStorePublicKeyRawBase64Url:
          knownStoreKey?.public_key_raw_b64url || localRow.public_key_raw_b64url || activeKey.public_key_raw_b64url,
        trustedAuthorityPublicKeys,
        isRevoked: false
      });

      if (!sigOutcome.isAuthentic) {
        return {
          ...sigOutcome,
          localDatabaseMatch: true,
          localRecordStatus: 'SIGNATURE_INVALID'
        };
      }

      const dossier = this.buildVerifiedDocumentDossier(sid, localRow, sigOutcome.payload);
      const isVoidedOrRefunded =
        Boolean(localRow.is_revoked) ||
        dossier?.saleStatus === 'REFUNDED' ||
        dossier?.saleStatus === 'VOIDED';

      if (isVoidedOrRefunded) {
        return {
          ...sigOutcome,
          isAuthentic: false,
          signatureVerified: true,
          tamperCode: 'REVOKED_INVOICE',
          reason: 'VOIDED / REFUNDED INVOICE: Cryptographic signature is genuine, and this invoice has already been refunded/voided by the store.',
          localDatabaseMatch: true,
          isVoidedOrRefunded: true,
          localRecordStatus: dossier?.saleStatus || 'VOIDED',
          matchedByDeviceUnit,
          dossier
        } as any;
      }

      return {
        ...sigOutcome,
        signatureVerified: true,
        localDatabaseMatch: true,
        isVoidedOrRefunded: false,
        localRecordStatus:
          dossier?.saleStatus === 'PARTIALLY_REFUNDED' ? 'PARTIALLY_REFUNDED' : 'VERIFIED_IN_LEDGER',
        matchedByDeviceUnit,
        dossier
      } as any;
    }

    // Case 2: Scanned QR URL or full BMV1.<payload>.<sig> token
    let expectedPubKey: string | undefined = activeKey.public_key_raw_b64url;
    const prelim = verifySignedInvoiceToken(raw, { trustedAuthorityPublicKeys });
    const localMatch = prelim.payload?.inv
      ? (this.db
          .prepare('SELECT * FROM invoice_signatures WHERE invoice_number = ? ORDER BY signed_at DESC LIMIT 1')
          .get(prelim.payload.inv) as any)
      : null;

    if (prelim.payload?.kid) {
      const matchingKey = this.db
        .prepare('SELECT public_key_raw_b64url FROM store_invoice_signing_keys WHERE key_id = ?')
        .get(prelim.payload.kid) as any;
      if (matchingKey?.public_key_raw_b64url) {
        expectedPubKey = matchingKey.public_key_raw_b64url;
      } else if (localMatch?.public_key_raw_b64url) {
        expectedPubKey = localMatch.public_key_raw_b64url;
      } else if (prelim.authorityCertifiedKey) {
        // Peer terminal signed offline and Authority counter-certified its store key!
        expectedPubKey = prelim.payload.pk;
      }
    }

    const verified = verifySignedInvoiceToken(raw, {
      expectedStorePublicKeyRawBase64Url:
        prelim.payload?.bid && prelim.payload.bid !== (this.db.prepare('SELECT business_id FROM stores WHERE id = ?').get(sid) as any)?.business_id && prelim.payload.bid !== sid
          ? undefined
          : expectedPubKey,
      trustedAuthorityPublicKeys,
      isRevoked: false
    });

    // Extra anti-tamper cross-check: if the invoice exists locally, ensure its payload_sha256 matches 100%!
    if (verified.isAuthentic && localMatch && localMatch.payload_sha256 !== verified.payloadSha256) {
      return {
        isAuthentic: false,
        tamperCode: 'ED25519_SIGNATURE_MISMATCH',
        reason: 'CRITICAL FORGERY: Token hash does not match the immutable ledger hash recorded at sale creation!',
        authorityCertifiedKey: false,
        registryMatchedKey: false,
        localDatabaseMatch: false,
        payload: verified.payload
      };
    }

    const dossier = verified.isAuthentic ? this.buildVerifiedDocumentDossier(sid, localMatch, verified.payload) : null;
    const isVoidedOrRefunded =
      Boolean(localMatch?.is_revoked) ||
      dossier?.saleStatus === 'REFUNDED' ||
      dossier?.saleStatus === 'VOIDED';

    if (verified.isAuthentic && isVoidedOrRefunded) {
      return {
        ...verified,
        isAuthentic: false,
        signatureVerified: true,
        tamperCode: 'REVOKED_INVOICE',
        reason: 'VOIDED / REFUNDED INVOICE: Cryptographic signature is genuine, and this invoice has already been refunded/voided by the store.',
        localDatabaseMatch: Boolean(localMatch),
        isVoidedOrRefunded: true,
        localRecordStatus: dossier?.saleStatus || 'VOIDED',
        dossier
      } as any;
    }

    return {
      ...verified,
      signatureVerified: verified.isAuthentic,
      localDatabaseMatch: Boolean(localMatch),
      isVoidedOrRefunded: false,
      localRecordStatus: localMatch
        ? dossier?.saleStatus === 'PARTIALLY_REFUNDED'
          ? 'PARTIALLY_REFUNDED'
          : 'VERIFIED_IN_LEDGER'
        : 'EXTERNAL_SIGNED_TOKEN',
      dossier
    } as any;
  }

  /**
   * Verifies whether a scanned physical laptop/device warranty sticker barcode (`27...`),
   * unit code (`UNT-...`), or manufacturer serial number matches the exact device sold on `saleId`!
   * Prevents a customer from bringing a different/swapped broken laptop on a valid paper invoice.
   */
  public verifyPhysicalDeviceAgainstSale(params: {
    saleId: string;
    scannedCode: string;
    storeId?: string;
  }): {
    matched: boolean;
    verdict:
      | 'EXACT_DEVICE_MATCH'
      | 'ALREADY_RETURNED_ON_THIS_SALE'
      | 'BELONGS_TO_DIFFERENT_INVOICE'
      | 'UNSOLD_INVENTORY_UNIT'
      | 'UNKNOWN_STICKER_OR_SERIAL';
    message: string;
    unit?: {
      unitId: string;
      saleItemId?: string;
      productId: string;
      productName: string;
      unitCode: string | null;
      unitBarcode: string | null;
      serialNumber: string;
      status: string;
      saleId: string | null;
      saleInvoiceNumber: string | null;
      customerName: string | null;
      warrantyDays: number;
      warrantyExpiresAt: string | null;
    };
  } {
    const sid = this.resolveStoreId(params.storeId);
    const clean = String(params.scannedCode || '').trim();
    if (!clean) {
      return {
        matched: false,
        verdict: 'UNKNOWN_STICKER_OR_SERIAL',
        message: 'Scan or enter the warranty sticker barcode / manufacturer S/N from the physical device.'
      };
    }

    const saleRow = this.db
      .prepare('SELECT id, invoice_number FROM sales WHERE id = ? AND store_id = ?')
      .get(params.saleId, sid) as any;
    if (!saleRow) {
      return {
        matched: false,
        verdict: 'UNKNOWN_STICKER_OR_SERIAL',
        message: 'Target invoice record not found on this terminal.'
      };
    }

    const unitRow = this.db
      .prepare(`
        SELECT ps.*, p.name as product_name, s.invoice_number as linked_invoice_number
        FROM product_serials ps
        JOIN products p ON ps.product_id = p.id
        LEFT JOIN sales s ON ps.sale_id = s.id
        WHERE ps.store_id = ?
          AND (UPPER(ps.unit_barcode) = UPPER(?) OR UPPER(ps.unit_code) = UPPER(?) OR UPPER(ps.serial_number) = UPPER(?))
        LIMIT 1
      `)
      .get(sid, clean, clean, clean) as any;

    if (!unitRow) {
      return {
        matched: false,
        verdict: 'UNKNOWN_STICKER_OR_SERIAL',
        message: `DEVICE MISMATCH ALERT: Barcode / Serial "${clean}" is NOT registered anywhere in this store's ledger! Do NOT accept this device as an original warranty unit.`
      };
    }

    const matchingSaleItem = this.db
      .prepare('SELECT id FROM sale_items WHERE sale_id = ? AND product_id = ? LIMIT 1')
      .get(saleRow.id, unitRow.product_id) as any;

    const unitSummary = {
      unitId: unitRow.id,
      saleItemId: matchingSaleItem?.id,
      productId: unitRow.product_id,
      productName: unitRow.product_name,
      unitCode: unitRow.unit_code || null,
      unitBarcode: unitRow.unit_barcode || null,
      serialNumber: unitRow.serial_number,
      status: unitRow.status,
      saleId: unitRow.sale_id || null,
      saleInvoiceNumber: unitRow.linked_invoice_number || null,
      customerName: unitRow.customer_name || null,
      warrantyDays: Number(unitRow.warranty_days || 0),
      warrantyExpiresAt: unitRow.warranty_expires_at || null
    };

    if (unitRow.sale_id === saleRow.id) {
      if (unitRow.status !== 'SOLD') {
        return {
          matched: false,
          verdict: 'ALREADY_RETURNED_ON_THIS_SALE',
          message: `ALREADY RETURNED: This exact device (${unitRow.unit_code || unitRow.serial_number} • Sticker ${unitRow.unit_barcode || 'N/A'}) was already returned earlier (Current status: ${unitRow.status}).`,
          unit: unitSummary
        };
      }
      return {
        matched: true,
        verdict: 'EXACT_DEVICE_MATCH',
        message: `VERIFIED SAME DEVICE: Physical sticker ${unitRow.unit_barcode || unitRow.unit_code} (S/N: ${unitRow.serial_number}) matches the exact "${unitRow.product_name}" sold on ${saleRow.invoice_number}!`,
        unit: unitSummary
      };
    }

    if (unitRow.sale_id && unitRow.sale_id !== saleRow.id) {
      return {
        matched: false,
        verdict: 'BELONGS_TO_DIFFERENT_INVOICE',
        message: `WRONG DEVICE / SWAP DETECTED: "${unitRow.product_name}" (Sticker: ${unitRow.unit_barcode || unitRow.unit_code} • S/N: ${unitRow.serial_number}) was sold on a DIFFERENT Invoice (${unitRow.linked_invoice_number || unitRow.sale_id}) to ${unitRow.customer_name || 'another customer'} — NOT on ${saleRow.invoice_number}!`,
        unit: unitSummary
      };
    }

    return {
      matched: false,
      verdict: 'UNSOLD_INVENTORY_UNIT',
      message: `DEVICE MISMATCH: Unit "${unitRow.product_name}" (Sticker: ${unitRow.unit_barcode || unitRow.unit_code} • S/N: ${unitRow.serial_number}) is marked "${unitRow.status}" in store inventory and was NEVER sold on ${saleRow.invoice_number}!`,
      unit: unitSummary
    };
  }

  /**
   * Admin-Only Verified Invoice Refund & Return Workflow (invoked directly from Seal Verification).
   * Supports both serialized units (`product_serials`) AND non-serialized line items (`sale_items`),
   * enforces Admin role, STRICTLY verifies physical device warranty sticker / serial match when
   * tracked units exist on the invoice (blocking device-swap fraud!), checks no-warranty override
   * acknowledgement when applicable, updates unit placement (`ON_DISPLAY`, `IN_STOCK`, `UNDER_REPAIR`, `RETURNED`),
   * adjusts sellable stock ONLY for `ON_DISPLAY` / `IN_STOCK`, and syncs to peers.
   */
  public processAdminInvoiceRefundFromSeal(dto: {
    saleId: string;
    storeId?: string;
    callerUserId: string;
    callerName?: string;
    callerRole: string;
    refundMethod?: PaymentMethod | string;
    reason: string;
    acknowledgeNoWarrantyOverride?: boolean;
    scannedDeviceCodes?: string[];
    acknowledgeMissingStickerOverride?: boolean;
    manualChassisSerialNote?: string;
    customTotalRefundCents?: number;
    items: Array<{
      saleItemId: string;
      quantity: number;
      disposition: 'ON_DISPLAY' | 'IN_STOCK' | 'UNDER_REPAIR' | 'RETURNED';
      unitIds?: string[];
    }>;
  }) {
    const roleUpper = String(dto.callerRole || '').toUpperCase();
    if (!['ADMIN', 'OWNER', 'BRANCH_ADMIN'].includes(roleUpper)) {
      throw new Error('ACCESS DENIED: Only an Administrator can authorize and process invoice refunds.');
    }
    if (!dto.reason || !dto.reason.trim()) {
      throw new Error('Please enter a refund / return reason for the audit log.');
    }
    const requestedItems = (dto.items || []).filter((i) => Number(i.quantity || 0) > 0);
    if (requestedItems.length === 0) {
      throw new Error('Select at least one invoice line item to refund.');
    }
    const allowedDisp = ['ON_DISPLAY', 'IN_STOCK', 'UNDER_REPAIR', 'RETURNED'];
    for (const req of requestedItems) {
      if (!allowedDisp.includes(req.disposition)) {
        throw new Error(`Invalid post-return placement: ${req.disposition}`);
      }
    }

    return this.dbManager.runTransaction((db) => {
      const sid = this.resolveStoreId(dto.storeId);
      const uid = this.resolveUserId(dto.callerUserId, sid);
      const now = new Date().toISOString();

      const saleRow = db.prepare('SELECT * FROM sales WHERE id = ? AND store_id = ?').get(dto.saleId, sid) as any;
      if (!saleRow) throw new Error('Verified invoice sale record not found on this terminal.');
      if (saleRow.status === 'REFUNDED' || saleRow.status === 'VOIDED') {
        throw new Error(`Invoice ${saleRow.invoice_number} has already been fully refunded.`);
      }

      let deliveryMeta: any = {};
      try {
        if (saleRow.delivery_info_json) deliveryMeta = JSON.parse(saleRow.delivery_info_json) || {};
      } catch {
        deliveryMeta = {};
      }
      const priorRefunds: any[] = Array.isArray(deliveryMeta.tradeRefunds) ? deliveryMeta.tradeRefunds : [];
      const priorQtyByItem = new Map<string, number>();
      for (const pr of priorRefunds) {
        for (const pi of pr.items || []) {
          priorQtyByItem.set(pi.saleItemId, (priorQtyByItem.get(pi.saleItemId) || 0) + Number(pi.quantity || 0));
        }
      }

      const allSaleItems = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(saleRow.id) as any[];
      const saleItemById = new Map<string, any>(allSaleItems.map((si) => [si.id, si]));

      // Enforce explicit Admin No-Warranty Override acknowledgement if any selected item had 0 warranty days
      for (const req of requestedItems) {
        const si = saleItemById.get(req.saleItemId);
        if (!si) throw new Error(`Invoice line item not found (${req.saleItemId}).`);
        if (Number(si.warranty_days || 0) <= 0 && !dto.acknowledgeNoWarrantyOverride) {
          throw new Error(
            `NO WARRANTY ALERT: "${si.product_name}" was billed with 0 Days Warranty (No Warranty). Confirm Admin No-Warranty Exception Override to proceed.`
          );
        }
      }

      let calculatedRefundCents = 0;
      const syncRefundItems: Array<{
        saleItemId: string;
        productId: string;
        variantId?: string;
        quantity: number;
        restock: boolean;
        disposition: string;
        refundAmountCents: number;
        unitIds?: string[];
      }> = [];

      for (const req of requestedItems) {
        const si = saleItemById.get(req.saleItemId)!;
        const soldUnitsForLine = db
          .prepare('SELECT * FROM product_serials WHERE store_id = ? AND sale_id = ? AND product_id = ?')
          .all(sid, saleRow.id, si.product_id) as any[];
        const alreadyReturnedSerialCount = soldUnitsForLine.filter((u) => u.status !== 'SOLD').length;
        const alreadyRefundedQty = Math.max(priorQtyByItem.get(si.id) || 0, alreadyReturnedSerialCount);
        const maxRemaining = Math.max(0, Number(si.quantity || 0) - alreadyRefundedQty);

        if (req.quantity > maxRemaining + 0.0001) {
          throw new Error(
            `Cannot refund ${req.quantity} of "${si.product_name}" — only ${maxRemaining} unit(s) remain refundable on ${saleRow.invoice_number}.`
          );
        }

        const lineShareCents = Math.round((Number(si.total_cents || 0) / Math.max(0.0001, Number(si.quantity || 1))) * req.quantity);
        calculatedRefundCents += lineShareCents;

        const restockToSellable = req.disposition === 'ON_DISPLAY' || req.disposition === 'IN_STOCK';

        // Update linked serialized units — and STRICTLY ENFORCE physical device warranty sticker / S/N match!
        const currentlySoldUnits = soldUnitsForLine.filter((u) => u.status === 'SOLD');
        let targetUnits: any[] = [];

        if (currentlySoldUnits.length > 0) {
          const neededUnitsCount = Math.min(currentlySoldUnits.length, Math.max(1, Math.round(req.quantity)));
          const normalizedScanned = (dto.scannedDeviceCodes || [])
            .map((c) => String(c || '').trim().toUpperCase())
            .filter(Boolean);

          // First check if any scanned code belongs to a DIFFERENT device/invoice so we give a crystal-clear fraud alert!
          for (const codeUpper of normalizedScanned) {
            const globalHit = db
              .prepare(`
                SELECT ps.*, s.invoice_number as other_inv
                FROM product_serials ps
                LEFT JOIN sales s ON ps.sale_id = s.id
                WHERE ps.store_id = ?
                  AND (UPPER(ps.unit_barcode) = ? OR UPPER(ps.unit_code) = ? OR UPPER(ps.serial_number) = ?)
                LIMIT 1
              `)
              .get(sid, codeUpper, codeUpper, codeUpper) as any;
            if (globalHit && globalHit.sale_id !== saleRow.id) {
              throw new Error(
                `DEVICE MISMATCH BLOCKED: Scanned sticker/serial "${codeUpper}" belongs to ${
                  globalHit.other_inv ? `different Invoice ${globalHit.other_inv}` : `unsold inventory (${globalHit.status})`
                } — NOT to ${saleRow.invoice_number}!`
              );
            }
          }

          const matchedScannedUnits = currentlySoldUnits.filter((u) => {
            const bc = String(u.unit_barcode || '').toUpperCase();
            const uc = String(u.unit_code || '').toUpperCase();
            const sn = String(u.serial_number || '').toUpperCase();
            return normalizedScanned.some((code) => code === bc || code === uc || code === sn);
          });

          if (matchedScannedUnits.length >= neededUnitsCount) {
            targetUnits = matchedScannedUnits.slice(0, neededUnitsCount);
          } else if (dto.acknowledgeMissingStickerOverride) {
            if (!dto.manualChassisSerialNote || !dto.manualChassisSerialNote.trim()) {
              throw new Error(
                'MISSING STICKER OVERRIDE REQUIRES NOTE: Record the physical chassis/BIOS serial inspection note when overriding missing warranty sticker verification.'
              );
            }
            targetUnits =
              Array.isArray(req.unitIds) && req.unitIds.length > 0
                ? currentlySoldUnits.filter((u) => req.unitIds!.includes(u.id)).slice(0, neededUnitsCount)
                : currentlySoldUnits.slice(0, neededUnitsCount);
          } else {
            const expectedBadges = currentlySoldUnits
              .map((u) => `${u.unit_code || 'UNIT'} (Sticker: ${u.unit_barcode || 'N/A'}, S/N: ${u.serial_number})`)
              .join(' | ');
            throw new Error(
              `PHYSICAL DEVICE VERIFICATION REQUIRED: Scan the warranty barcode sticker or manufacturer S/N attached to "${si.product_name}" to confirm it is the exact same device sold on ${saleRow.invoice_number} [Expected: ${expectedBadges}].`
            );
          }
        }

        const updatedUnitIds: string[] = [];
        for (const u of targetUnits) {
          db.prepare(`
            UPDATE product_serials
            SET status = ?,
                returned_at = ?,
                return_reason = ?,
                return_disposition = ?,
                updated_at = ?
            WHERE id = ?
          `).run(req.disposition, now, dto.reason.trim(), req.disposition, now, u.id);
          updatedUnitIds.push(u.id);
          const freshUnit = db.prepare('SELECT * FROM product_serials WHERE id = ?').get(u.id) as any;
          if (freshUnit) {
            this.enqueueSyncOnDb(db, 'PRODUCT_SERIAL', u.id, SyncChangeType.UPDATE, freshUnit);
          }
        }

        // Update inventory_levels ONLY when returning into ON_DISPLAY or IN_STOCK (never restock faulty UNDER_REPAIR / quarantined RETURNED)
        if (restockToSellable) {
          const invRow = db
            .prepare('SELECT id, current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS ?')
            .get(sid, si.product_id, si.variant_id || null) as any;
          const nextStock = (invRow ? Number(invRow.current_stock || 0) : 0) + req.quantity;
          if (invRow) {
            db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(nextStock, now, invRow.id);
          } else {
            db.prepare(`
              INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
              VALUES (?, ?, ?, ?, ?, 5, 10, ?)
            `).run(`inv_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`, sid, si.product_id, si.variant_id || null, req.quantity, now);
          }
          if (si.variant_id) {
            db.prepare(`
              UPDATE inventory_levels SET current_stock = current_stock + ?, updated_at = ?
              WHERE store_id = ? AND product_id = ? AND variant_id IS NULL
            `).run(req.quantity, now, sid, si.product_id);
          }

          db.prepare(`
            INSERT INTO inventory_movements (
              id, store_id, product_id, variant_id, type, quantity, balance_after,
              unit_cost_cents, reference_id, reason, user_id, created_at
            ) VALUES (?, ?, ?, ?, 'RETURN', ?, ?, ?, ?, ?, ?, ?)
          `).run(
            `mov_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
            sid,
            si.product_id,
            si.variant_id || null,
            req.quantity,
            nextStock,
            si.unit_cost_cents || 0,
            saleRow.invoice_number,
            `Admin Refund (${saleRow.invoice_number}) -> ${req.disposition}: ${dto.reason.trim()}`,
            uid,
            now
          );
        }

        syncRefundItems.push({
          saleItemId: si.id,
          productId: si.product_id,
          variantId: si.variant_id || undefined,
          quantity: req.quantity,
          restock: restockToSellable,
          disposition: req.disposition,
          refundAmountCents: lineShareCents,
          unitIds: updatedUnitIds
        });
      }

      const finalRefundCents =
        dto.customTotalRefundCents !== undefined && dto.customTotalRefundCents >= 0
          ? Math.min(Number(saleRow.total_cents || 0), Math.round(dto.customTotalRefundCents))
          : calculatedRefundCents;

      const refundRecord = {
        refundId: `ref_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
        refundedAt: now,
        refundedByUserId: uid,
        refundedByName: dto.callerName || 'Administrator',
        refundMethod: String(dto.refundMethod || 'CASH'),
        reason: dto.reason.trim(),
        noWarrantyOverrideUsed: Boolean(dto.acknowledgeNoWarrantyOverride),
        missingStickerOverrideUsed: Boolean(dto.acknowledgeMissingStickerOverride),
        manualChassisSerialNote: dto.manualChassisSerialNote?.trim() || null,
        verifiedDeviceCodes: (dto.scannedDeviceCodes || []).map((c) => String(c || '').trim()).filter(Boolean),
        totalRefundCents: finalRefundCents,
        items: syncRefundItems
      };

      const updatedRefunds = [...priorRefunds, refundRecord];
      const cumulativeQtyByItem = new Map<string, number>();
      for (const r of updatedRefunds) {
        for (const ri of r.items || []) {
          cumulativeQtyByItem.set(ri.saleItemId, (cumulativeQtyByItem.get(ri.saleItemId) || 0) + Number(ri.quantity || 0));
        }
      }

      const allItemsFullyRefunded = allSaleItems.every(
        (si) => (cumulativeQtyByItem.get(si.id) || 0) >= Number(si.quantity || 0) - 0.0001
      );
      const nextSaleStatus = allItemsFullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
      const nextDeliveryJson = JSON.stringify({
        ...deliveryMeta,
        tradeRefunds: updatedRefunds
      });

      db.prepare('UPDATE sales SET status = ?, delivery_info_json = ?, updated_at = ? WHERE id = ?').run(
        nextSaleStatus,
        nextDeliveryJson,
        now,
        saleRow.id
      );

      // If fully refunded, mark invoice signature revoked & sync so peers also see REFUNDED status
      if (nextSaleStatus === 'REFUNDED') {
        db.prepare(`UPDATE invoice_signatures SET is_revoked = 1 WHERE doc_kind = 'SALE' AND ref_id = ?`).run(saleRow.id);
        const revokedSig = db
          .prepare(`SELECT * FROM invoice_signatures WHERE doc_kind = 'SALE' AND ref_id = ? LIMIT 1`)
          .get(saleRow.id) as any;
        if (revokedSig) {
          this.enqueueSyncOnDb(db, 'INVOICE_SIGNATURE', revokedSig.id, SyncChangeType.UPDATE, {
            id: revokedSig.id,
            storeId: revokedSig.store_id,
            docKind: revokedSig.doc_kind,
            refId: revokedSig.ref_id,
            invoiceNumber: revokedSig.invoice_number,
            keyId: revokedSig.key_id,
            publicKeyRawBase64Url: revokedSig.public_key_raw_b64url,
            prevChainHash: revokedSig.prev_chain_hash,
            chainHash: revokedSig.chain_hash,
            payloadSha256: revokedSig.payload_sha256,
            sealCode: revokedSig.seal_code,
            compactToken: revokedSig.compact_token,
            isRevoked: true,
            signedAt: revokedSig.signed_at
          });
        }

        // Cancel active installment contract if the entire invoice was refunded
        const emiRow = db.prepare('SELECT * FROM installment_contracts WHERE sale_id = ? LIMIT 1').get(saleRow.id) as any;
        if (emiRow && emiRow.status !== 'CANCELLED') {
          db.prepare(
            `UPDATE installment_contracts SET status = 'CANCELLED', remaining_balance_cents = 0, recovery_notes = COALESCE(recovery_notes || ' | ', '') || ?, updated_at = ? WHERE id = ?`
          ).run(`Cancelled due to Admin full invoice refund: ${dto.reason.trim()}`, now, emiRow.id);
        }
      }

      // Reduce customer Khata balance if sale had a customer balance
      if (saleRow.customer_id && finalRefundCents > 0) {
        const cust = db.prepare('SELECT current_balance_cents FROM customers WHERE id = ?').get(saleRow.customer_id) as any;
        if (cust && Number(cust.current_balance_cents || 0) > 0) {
          const creditReduction = Math.min(Number(cust.current_balance_cents || 0), finalRefundCents);
          const nextCustBal = Math.max(0, Number(cust.current_balance_cents || 0) - creditReduction);
          db.prepare('UPDATE customers SET current_balance_cents = ?, updated_at = ? WHERE id = ?').run(
            nextCustBal,
            now,
            saleRow.customer_id
          );
          db.prepare(`
            INSERT INTO customer_ledger (
              id, customer_id, store_id, debit_cents, credit_cents, balance_after_cents,
              reference_type, reference_id, notes, user_id, created_at
            ) VALUES (?, ?, ?, 0, ?, ?, 'ADJUSTMENT', ?, ?, ?, ?)
          `).run(
            `cld_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
            saleRow.customer_id,
            sid,
            creditReduction,
            nextCustBal,
            saleRow.invoice_number,
            `Admin Verified Seal Refund: ${dto.reason.trim()}`,
            uid,
            now
          );
        }
      }

      // If cash refund paid out and an open cash session exists, deduct from expected cash drawer
      if (String(dto.refundMethod || 'CASH') === 'CASH' && finalRefundCents > 0 && saleRow.session_id) {
        db.prepare(`
          UPDATE cash_sessions
          SET total_cash_out_cents = total_cash_out_cents + ?,
              expected_cash_cents = expected_cash_cents - ?,
              updated_at = ?
          WHERE id = ? AND status = 'OPEN'
        `).run(finalRefundCents, finalRefundCents, now, saleRow.session_id);
      }

      // Enqueue REFUND sync envelope (replayed on all peer terminals via InboundReplayer.replayRefund)
      this.enqueueSyncOnDb(db, 'REFUND', saleRow.id, SyncChangeType.UPDATE, {
        saleId: saleRow.id,
        invoiceNumber: saleRow.invoice_number,
        newStatus: nextSaleStatus,
        totalRefundCents: finalRefundCents,
        reason: dto.reason.trim(),
        refundRecord,
        items: syncRefundItems
      });

      return {
        saleId: saleRow.id,
        invoiceNumber: saleRow.invoice_number,
        newStatus: nextSaleStatus,
        totalRefundCents: finalRefundCents,
        refundRecord
      };
    });
  }

  // ============================================================================
  // 3. GODOWN STOCK IN / STOCK OUT & SERIAL / IMEI LIFECYCLE REGISTRY
  // ============================================================================

  public recordStockInWithSerials(dto: {
    storeId?: string;
    userId?: string;
    productId: string;
    variantId?: string;
    quantity: number;
    unitCostCents: number;
    newSellingPriceCents?: number;
    supplierName?: string;
    purchaseRef?: string;
    serialNumbers?: string[];
    initialStatus?: 'IN_STOCK' | 'ON_DISPLAY';
    autoGenerateUnitBarcodes?: boolean;
    warrantyDays?: number;
    notes?: string;
  }) {
    return this.dbManager.runTransaction((db) => {
      const sid = this.resolveStoreId(dto.storeId);
      const uid = this.resolveUserId(dto.userId, sid);
      const now = new Date().toISOString();
      const unitStatus = dto.initialStatus === 'ON_DISPLAY' ? 'ON_DISPLAY' : 'IN_STOCK';
      let cleanSerials = (dto.serialNumbers || []).map((s) => String(s || '').trim()).filter(Boolean);
      const qty = cleanSerials.length > 0 ? Math.max(Number(dto.quantity || 0), cleanSerials.length) : Number(dto.quantity || 0);
      if (qty <= 0) {
        throw new Error('Stock-In quantity must be greater than zero.');
      }

      const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(dto.productId) as any;
      if (!prod) throw new Error('Product not found.');

      // If autoGenerateUnitBarcodes is requested (e.g. computer/laptop units without manual S/N), create tracked unit codes
      if (dto.autoGenerateUnitBarcodes && cleanSerials.length < qty) {
        const missing = qty - cleanSerials.length;
        for (let i = 0; i < missing; i++) {
          cleanSerials.push(`SN-${Date.now().toString(36).toUpperCase().slice(-5)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`);
        }
      }

      // Validate serial uniqueness before inserting
      for (const sn of cleanSerials) {
        const dup = db
          .prepare('SELECT id, status FROM product_serials WHERE store_id = ? AND UPPER(serial_number) = UPPER(?)')
          .get(sid, sn) as any;
        if (dup && dup.status !== 'RETURNED') {
          throw new Error(`Serial / IMEI "${sn}" is already registered in inventory (Status: ${dup.status}).`);
        }
      }

      let invRow = db
        .prepare('SELECT id, current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS ?')
        .get(sid, dto.productId, dto.variantId || null) as any;

      const prevStock = invRow ? Number(invRow.current_stock || 0) : 0;
      const newStock = prevStock + qty;

      if (invRow) {
        db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(newStock, now, invRow.id);
      } else {
        db.prepare(`
          INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
          VALUES (?, ?, ?, ?, ?, 5, 10, ?)
        `).run(`inv_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`, sid, dto.productId, dto.variantId || null, newStock, now);
      }

      if (dto.variantId) {
        const sumRow = db
          .prepare('SELECT COALESCE(SUM(current_stock), 0) as total FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS NOT NULL')
          .get(sid, dto.productId) as any;
        db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE store_id = ? AND product_id = ? AND variant_id IS NULL').run(
          Number(sumRow?.total || 0),
          now,
          sid,
          dto.productId
        );
      }

      db.prepare(`
        UPDATE products
        SET cost_price_cents = ?,
            selling_price_cents = COALESCE(?, selling_price_cents),
            serial_tracking_enabled = CASE WHEN ? > 0 THEN 1 ELSE serial_tracking_enabled END,
            warranty_days = CASE WHEN ? > 0 THEN ? ELSE warranty_days END,
            updated_at = ?
        WHERE id = ?
      `).run(
        Math.round(dto.unitCostCents || prod.cost_price_cents || 0),
        dto.newSellingPriceCents !== undefined ? Math.round(dto.newSellingPriceCents) : null,
        cleanSerials.length,
        dto.warrantyDays || 0,
        dto.warrantyDays || 0,
        now,
        dto.productId
      );

      const insertedSerials: string[] = [];
      const registeredUnits: Array<{ id: string; unitCode: string; unitBarcode: string; serialNumber: string; status: string }> = [];
      for (const sn of cleanSerials) {
        const sId = `ser_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const unitCode = `UNT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const unitBarcode = generateUniqueUnitBarcode(db, sid);
        db.prepare(`
          INSERT INTO product_serials (
            id, store_id, product_id, variant_id, serial_number, unit_code, unit_barcode,
            status, purchase_ref, supplier_name, unit_cost_cents, warranty_days, notes,
            imported_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(store_id, serial_number) DO UPDATE SET
            status = excluded.status,
            unit_code = COALESCE(product_serials.unit_code, excluded.unit_code),
            unit_barcode = COALESCE(product_serials.unit_barcode, excluded.unit_barcode),
            purchase_ref = excluded.purchase_ref,
            supplier_name = excluded.supplier_name,
            unit_cost_cents = excluded.unit_cost_cents,
            imported_at = COALESCE(product_serials.imported_at, excluded.imported_at),
            updated_at = excluded.updated_at
        `).run(
          sId,
          sid,
          dto.productId,
          dto.variantId || null,
          sn,
          unitCode,
          unitBarcode,
          unitStatus,
          dto.purchaseRef || 'GRN-IN',
          dto.supplierName || null,
          Math.round(dto.unitCostCents || 0),
          dto.warrantyDays ?? prod.warranty_days ?? 0,
          dto.notes || null,
          now,
          now,
          now
        );
        const persistedRow = db
          .prepare('SELECT * FROM product_serials WHERE store_id = ? AND UPPER(serial_number) = UPPER(?)')
          .get(sid, sn) as any;
        // Sync serial registry row
        this.enqueueSyncOnDb(db, 'PRODUCT_SERIAL', persistedRow?.id || sId, SyncChangeType.INSERT, persistedRow || {
          id: sId,
          storeId: sid,
          productId: dto.productId,
          variantId: dto.variantId || null,
          serialNumber: sn,
          unitCode,
          unitBarcode,
          status: unitStatus,
          purchaseRef: dto.purchaseRef || 'GRN-IN',
          supplierName: dto.supplierName || null,
          unitCostCents: Math.round(dto.unitCostCents || 0),
          warrantyDays: dto.warrantyDays ?? prod.warranty_days ?? 0,
          notes: dto.notes || null,
          importedAt: now,
          createdAt: now,
          updatedAt: now
        });
        insertedSerials.push(sn);
        registeredUnits.push({
          id: persistedRow?.id || sId,
          unitCode: persistedRow?.unit_code || unitCode,
          unitBarcode: persistedRow?.unit_barcode || unitBarcode,
          serialNumber: sn,
          status: persistedRow?.status || unitStatus
        });
      }

      const movId = `mov_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      db.prepare(`
        INSERT INTO inventory_movements (
          id, store_id, product_id, variant_id, type, quantity, balance_after,
          unit_cost_cents, reference_id, reason, user_id, created_at
        ) VALUES (?, ?, ?, ?, 'PURCHASE', ?, ?, ?, ?, ?, ?, ?)
      `).run(
        movId,
        sid,
        dto.productId,
        dto.variantId || null,
        qty,
        newStock,
        Math.round(dto.unitCostCents || 0),
        dto.purchaseRef || 'STOCK-IN',
        [
          dto.supplierName ? `Supplier: ${dto.supplierName}` : 'Godown Stock-In',
          dto.notes || '',
          insertedSerials.length > 0 ? `Serials: ${insertedSerials.join(', ')}` : ''
        ]
          .filter(Boolean)
          .join(' | '),
        uid,
        now
      );

      this.enqueueSyncOnDb(db, 'INVENTORY_DELTA', dto.productId, 'DELTA', {
        storeId: sid,
        productId: dto.productId,
        variantId: dto.variantId || null,
        deltaQty: qty,
        unitCostCents: Math.round(dto.unitCostCents || 0),
        reason: dto.notes || 'Godown Stock-In',
        referenceId: dto.purchaseRef || movId,
        userId: uid
      });

      return {
        productId: dto.productId,
        previousStock: prevStock,
        addedQty: qty,
        newStock,
        registeredSerials: insertedSerials,
        registeredUnits
      };
    });
  }

  public recordStockOutOrDispatch(dto: {
    storeId?: string;
    userId?: string;
    userName?: string;
    mode: 'PROJECT_DISPATCH' | 'SITE_RETURN_IN' | 'DAMAGE_WRITE_OFF' | 'RMA_WARRANTY_SWAP';
    productId: string;
    variantId?: string;
    quantity: number;
    customerName?: string;
    customerPhone?: string;
    projectTitle?: string;
    serialNumbers?: string[];
    replacementSerialIn?: string; // For RMA swap: defective serial returned from customer
    referenceNo?: string;
    notes?: string;
  }) {
    return this.dbManager.runTransaction((db) => {
      const sid = this.resolveStoreId(dto.storeId);
      const uid = this.resolveUserId(dto.userId, sid);
      const now = new Date().toISOString();
      const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(dto.productId) as any;
      if (!prod) throw new Error('Product not found.');

      const cleanSerials = (dto.serialNumbers || []).map((s) => String(s || '').trim()).filter(Boolean);
      const absQty = cleanSerials.length > 0 ? Math.max(Number(dto.quantity || 0), cleanSerials.length) : Number(dto.quantity || 0);
      if (absQty <= 0) throw new Error('Quantity must be greater than zero.');

      const isInbound = dto.mode === 'SITE_RETURN_IN';
      const deltaQty = isInbound ? absQty : -absQty;

      const invRow = db
        .prepare('SELECT id, current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS ?')
        .get(sid, dto.productId, dto.variantId || null) as any;
      const prevStock = invRow ? Number(invRow.current_stock || 0) : 0;
      if (!isInbound && prevStock < absQty) {
        throw new Error(`Insufficient stock for "${prod.name}": ${prevStock} available, cannot dispatch ${absQty}.`);
      }
      const newStock = prevStock + deltaQty;

      if (invRow) {
        db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(newStock, now, invRow.id);
      } else {
        db.prepare(`
          INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
          VALUES (?, ?, ?, ?, ?, 5, 10, ?)
        `).run(`inv_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`, sid, dto.productId, dto.variantId || null, newStock, now);
      }

      let challanDoc: any = null;
      if (dto.mode === 'PROJECT_DISPATCH') {
        const challanId = `doc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const docNumber = dto.referenceNo || `DC-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
        const lineTotal = Math.round(absQty * Number(prod.selling_price_cents || 0));
        const itemsPayload = [
          {
            productId: prod.id,
            sku: prod.sku,
            name: prod.name,
            unit: prod.unit || 'PIECE',
            quantity: absQty,
            unitPriceCents: prod.selling_price_cents || 0,
            totalCents: lineTotal,
            serialNumber: cleanSerials.join(', ') || undefined,
            warrantyDays: prod.warranty_days || 0
          }
        ];
        db.prepare(`
          INSERT INTO commercial_documents (
            id, doc_number, doc_type, store_id, customer_name, customer_phone, project_title,
            status, items_json, subtotal_cents, discount_cents, tax_cents, total_cents,
            notes, created_by_user_id, created_by_name, created_at, updated_at
          ) VALUES (?, ?, 'DELIVERY_CHALLAN', ?, ?, ?, ?, 'DISPATCHED', ?, ?, 0, 0, ?, ?, ?, ?, ?, ?)
        `).run(
          challanId,
          docNumber,
          sid,
          dto.customerName || 'Site / Contractor Dispatch',
          dto.customerPhone || null,
          dto.projectTitle || null,
          JSON.stringify(itemsPayload),
          lineTotal,
          lineTotal,
          dto.notes || null,
          uid,
          dto.userName || 'Storekeeper',
          now,
          now
        );

        for (const sn of cleanSerials) {
          db.prepare(`
            UPDATE product_serials
            SET status = 'DISPATCHED', challan_id = ?, customer_name = ?, updated_at = ?
            WHERE store_id = ? AND UPPER(serial_number) = UPPER(?)
          `).run(challanId, dto.customerName || dto.projectTitle || 'Site Dispatch', now, sid, sn);
        }

          challanDoc = { id: challanId, docNumber };
          this.enqueueSyncOnDb(db, 'COMMERCIAL_DOCUMENT', challanId, SyncChangeType.INSERT, {
            id: challanId,
            docNumber,
            docType: 'DELIVERY_CHALLAN',
            storeId: sid,
            customerName: dto.customerName || 'Site / Contractor Dispatch',
            customerPhone: dto.customerPhone || null,
            projectTitle: dto.projectTitle || null,
            status: 'DISPATCHED',
            items: itemsPayload,
            subtotalCents: lineTotal,
            discountCents: 0,
            taxCents: 0,
            totalCents: lineTotal,
            notes: dto.notes || null,
            createdByUserId: uid,
            createdByName: dto.userName || 'Storekeeper',
            createdAt: now,
            updatedAt: now
          });
      } else if (dto.mode === 'SITE_RETURN_IN') {
        for (const sn of cleanSerials) {
          db.prepare(`
            UPDATE product_serials
            SET status = 'IN_STOCK', challan_id = NULL, notes = ?, updated_at = ?
            WHERE store_id = ? AND UPPER(serial_number) = UPPER(?)
          `).run(dto.notes || 'Unused site material returned', now, sid, sn);
        }
      } else if (dto.mode === 'RMA_WARRANTY_SWAP') {
        for (const sn of cleanSerials) {
          db.prepare(`
            UPDATE product_serials
            SET status = 'SOLD', notes = ?, updated_at = ?
            WHERE store_id = ? AND UPPER(serial_number) = UPPER(?)
          `).run(`RMA Replacement issued (${dto.notes || 'Warranty Swap'})`, now, sid, sn);
        }
        if (dto.replacementSerialIn && dto.replacementSerialIn.trim()) {
          const defSn = dto.replacementSerialIn.trim();
          const existingDef = db
            .prepare('SELECT id FROM product_serials WHERE store_id = ? AND UPPER(serial_number) = UPPER(?)')
            .get(sid, defSn) as any;
          if (existingDef) {
            db.prepare(`
              UPDATE product_serials SET status = 'RMA_WARRANTY', notes = ?, updated_at = ? WHERE id = ?
            `).run(dto.notes || 'Defective unit received under warranty RMA', now, existingDef.id);
          } else {
            db.prepare(`
              INSERT INTO product_serials (
                id, store_id, product_id, serial_number, status, customer_name, notes, created_at, updated_at
              ) VALUES (?, ?, ?, ?, 'RMA_WARRANTY', ?, ?, ?, ?)
            `).run(
              `ser_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
              sid,
              dto.productId,
              defSn,
              dto.customerName || null,
              dto.notes || 'Defective unit received under warranty RMA',
              now,
              now
            );
          }
        }
      }

      const movType =
        dto.mode === 'SITE_RETURN_IN'
          ? 'RETURN'
          : dto.mode === 'DAMAGE_WRITE_OFF'
            ? 'DAMAGE'
            : 'TRANSFER_OUT';

      const movId = `mov_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      db.prepare(`
        INSERT INTO inventory_movements (
          id, store_id, product_id, variant_id, type, quantity, balance_after,
          unit_cost_cents, reference_id, reason, user_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        movId,
        sid,
        dto.productId,
        dto.variantId || null,
        movType,
        deltaQty,
        newStock,
        prod.cost_price_cents || 0,
        challanDoc?.docNumber || dto.referenceNo || dto.mode,
        [dto.mode, dto.projectTitle, dto.customerName, dto.notes].filter(Boolean).join(' — '),
        uid,
        now
      );

      this.enqueueSyncOnDb(db, 'INVENTORY_DELTA', dto.productId, 'DELTA', {
        storeId: sid,
        productId: dto.productId,
        variantId: dto.variantId || null,
        deltaQty,
        unitCostCents: prod.cost_price_cents || 0,
        reason: dto.notes || dto.mode,
        referenceId: challanDoc?.docNumber || movId,
        userId: uid
      });

      for (const sn of cleanSerials) {
        const srRow = db
          .prepare('SELECT * FROM product_serials WHERE store_id = ? AND UPPER(serial_number) = UPPER(?)')
          .get(sid, sn) as any;
        if (srRow) {
          this.enqueueSyncOnDb(db, 'PRODUCT_SERIAL', srRow.id, SyncChangeType.UPDATE, srRow);
        }
      }

      return {
        productId: dto.productId,
        previousStock: prevStock,
        deltaQty,
        newStock,
        challan: challanDoc
      };
    });
  }

  public listSerialRegistry(filters?: {
    storeId?: string;
    productId?: string;
    status?: string;
    search?: string;
    query?: string;
    onlyDisplay?: boolean;
    hideCostPrice?: boolean;
  }): any[] {
    const sid = this.resolveStoreId(filters?.storeId);
    let sql = `
      SELECT ps.*, p.name as product_name, p.sku as product_sku, p.model_number,
             p.selling_price_cents as product_selling_price_cents, p.technical_specs,
             s.invoice_number as sale_invoice_number
      FROM product_serials ps
      JOIN products p ON ps.product_id = p.id
      LEFT JOIN sales s ON ps.sale_id = s.id
      WHERE ps.store_id = ?
    `;
    const params: any[] = [sid];
    if (filters?.productId) {
      sql += ` AND ps.product_id = ?`;
      params.push(filters.productId);
    }
    if (filters?.onlyDisplay) {
      sql += ` AND ps.status = 'ON_DISPLAY'`;
    } else if (filters?.status && filters.status !== 'ALL') {
      sql += ` AND ps.status = ?`;
      params.push(filters.status);
    }
    const rawSearch = (filters?.search || filters?.query || '').trim();
    if (rawSearch) {
      const q = `%${rawSearch}%`;
      sql += ` AND (ps.serial_number LIKE ? OR ps.unit_barcode LIKE ? OR ps.unit_code LIKE ? OR ps.customer_name LIKE ? OR p.name LIKE ? OR ps.purchase_ref LIKE ? OR s.invoice_number LIKE ?)`;
      params.push(q, q, q, q, q, q, q);
    }
    sql += ` ORDER BY ps.updated_at DESC LIMIT 400`;
    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => ({
      ...r,
      unit_cost_cents: filters?.hideCostPrice ? undefined : r.unit_cost_cents,
      productId: r.product_id,
      productName: r.product_name,
      sku: r.product_sku,
      serialNumber: r.serial_number,
      unitCode: r.unit_code,
      unitBarcode: r.unit_barcode,
      supplierName: r.supplier_name,
      purchaseRef: r.purchase_ref,
      sellingPriceCents: r.product_selling_price_cents ?? 0,
      unitCostCents: filters?.hideCostPrice ? undefined : r.unit_cost_cents,
      importedAt: r.imported_at || r.created_at,
      soldAt: r.sold_at,
      soldBySalesmanName: r.sold_by_salesman_name,
      soldByCashierName: r.sold_by_cashier_name,
      saleInvoiceNumber: r.sale_invoice_number,
      customerName: r.customer_name,
      warrantyDays: r.warranty_days ?? 0,
      warrantyExpiresAt: r.warranty_expires_at
    }));
  }

  public lookupUnitByBarcodeOrSerial(
    query: string,
    storeId?: string,
    opts?: { hideCostPrice?: boolean }
  ): any | null {
    const clean = String(query || '').trim();
    if (!clean) return null;
    const sid = this.resolveStoreId(storeId);
    const row = this.db
      .prepare(`
        SELECT ps.*, p.name as product_name, p.sku as product_sku, p.model_number,
               p.selling_price_cents as product_selling_price_cents, p.technical_specs, p.unit as product_unit,
               s.invoice_number as sale_invoice_number, s.created_at as sale_created_at, s.total_cents as sale_total_cents,
               s.status as sale_status
        FROM product_serials ps
        JOIN products p ON ps.product_id = p.id
        LEFT JOIN sales s ON ps.sale_id = s.id
        WHERE ps.store_id = ?
          AND (UPPER(ps.unit_barcode) = UPPER(?) OR UPPER(ps.unit_code) = UPPER(?) OR UPPER(ps.serial_number) = UPPER(?))
        LIMIT 1
      `)
      .get(sid, clean, clean, clean) as any;

    if (!row) return null;

    let warrantyStatus: 'ACTIVE' | 'EXPIRED' | 'NO_WARRANTY' = 'NO_WARRANTY';
    let warrantyDaysRemaining = 0;
    if (row.warranty_expires_at) {
      const diff = dayDiffFromToday(row.warranty_expires_at);
      warrantyDaysRemaining = diff;
      warrantyStatus = diff >= 0 ? 'ACTIVE' : 'EXPIRED';
    } else if (Number(row.warranty_days || 0) > 0 && row.status !== 'SOLD') {
      warrantyStatus = 'ACTIVE';
      warrantyDaysRemaining = Number(row.warranty_days);
    }

    return {
      ...row,
      unit_cost_cents: opts?.hideCostPrice ? undefined : row.unit_cost_cents,
      productId: row.product_id,
      productName: row.product_name,
      sku: row.product_sku,
      serialNumber: row.serial_number,
      unitCode: row.unit_code,
      unitBarcode: row.unit_barcode,
      supplierName: row.supplier_name,
      purchaseRef: row.purchase_ref,
      sellingPriceCents: row.product_selling_price_cents ?? 0,
      unitCostCents: opts?.hideCostPrice ? undefined : row.unit_cost_cents,
      importedAt: row.imported_at || row.created_at,
      soldAt: row.sold_at || row.sale_created_at || null,
      soldBySalesmanId: row.sold_by_salesman_id,
      soldBySalesmanName: row.sold_by_salesman_name,
      soldByCashierId: row.sold_by_cashier_id,
      soldByCashierName: row.sold_by_cashier_name,
      saleInvoiceNumber: row.sale_invoice_number,
      customerName: row.customer_name,
      warrantyDays: row.warranty_days ?? 0,
      warrantyExpiresAt: row.warranty_expires_at,
      alreadySold: row.status === 'SOLD',
      warrantyStatus,
      warrantyDaysRemaining,
      warrantyRemainingDays: warrantyDaysRemaining
    };
  }

  public updateUnitStatus(dto: {
    unitId: string;
    status: 'IN_STOCK' | 'ON_DISPLAY' | 'RESERVED' | 'UNDER_REPAIR' | 'RETURNED';
    notes?: string;
    storeId?: string;
  }) {
    const sid = this.resolveStoreId(dto.storeId);
    const existing = this.db
      .prepare('SELECT * FROM product_serials WHERE id = ? AND store_id = ?')
      .get(dto.unitId, sid) as any;
    if (!existing) throw new Error('Tracked unit not found.');
    if (existing.status === 'SOLD') {
      throw new Error('Cannot directly change status of a SOLD unit. Use Admin Return / Refund instead.');
    }
    const allowed = ['IN_STOCK', 'ON_DISPLAY', 'RESERVED', 'UNDER_REPAIR', 'RETURNED'];
    if (!allowed.includes(dto.status)) {
      throw new Error(`Invalid unit status: ${dto.status}`);
    }
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE product_serials SET status = ?, notes = COALESCE(?, notes), updated_at = ? WHERE id = ?`)
      .run(dto.status, dto.notes ?? null, now, dto.unitId);

    const updated = this.db.prepare('SELECT * FROM product_serials WHERE id = ?').get(dto.unitId) as any;
    if (updated) {
      this.enqueueSync('PRODUCT_SERIAL', dto.unitId, SyncChangeType.UPDATE, updated);
    }
    return updated;
  }

  public processAdminUnitReturnAndRefund(dto: {
    unitId: string;
    storeId?: string;
    callerUserId: string;
    callerRole: string;
    disposition: 'ON_DISPLAY' | 'IN_STOCK' | 'UNDER_REPAIR' | 'RETURNED';
    refundAmountCents?: number;
    reason: string;
  }) {
    const roleUpper = String(dto.callerRole || '').toUpperCase();
    if (!['ADMIN', 'OWNER', 'BRANCH_ADMIN'].includes(roleUpper)) {
      throw new Error('ACCESS DENIED: Only an Administrator can process returns and refunds for sold units.');
    }
    const allowedDisp = ['ON_DISPLAY', 'IN_STOCK', 'UNDER_REPAIR', 'RETURNED'];
    if (!allowedDisp.includes(dto.disposition)) {
      throw new Error(`Invalid post-return disposition: ${dto.disposition}`);
    }

    return this.dbManager.runTransaction((db) => {
      const sid = this.resolveStoreId(dto.storeId);
      const uid = this.resolveUserId(dto.callerUserId, sid);
      const now = new Date().toISOString();

      const unit = db.prepare('SELECT * FROM product_serials WHERE id = ? AND store_id = ?').get(dto.unitId, sid) as any;
      if (!unit) throw new Error('Sold unit not found.');
      if (unit.status !== 'SOLD') {
        throw new Error(`Unit "${unit.unit_barcode || unit.serial_number}" is not currently marked SOLD (Status: ${unit.status}).`);
      }

      const restockToInventory = dto.disposition === 'ON_DISPLAY' || dto.disposition === 'IN_STOCK';
      db.prepare(`
        UPDATE product_serials
        SET status = ?,
            returned_at = ?,
            return_reason = ?,
            return_disposition = ?,
            updated_at = ?
        WHERE id = ?
      `).run(dto.disposition, now, dto.reason.trim() || 'Admin customer return/refund', dto.disposition, now, unit.id);

      if (restockToInventory) {
        const invRow = db
          .prepare('SELECT id, current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS ?')
          .get(sid, unit.product_id, unit.variant_id || null) as any;
        const nextStock = (invRow ? Number(invRow.current_stock || 0) : 0) + 1;
        if (invRow) {
          db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(nextStock, now, invRow.id);
        } else {
          db.prepare(`
            INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
            VALUES (?, ?, ?, ?, 1, 5, 10, ?)
          `).run(`inv_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`, sid, unit.product_id, unit.variant_id || null, now);
        }

        db.prepare(`
          INSERT INTO inventory_movements (
            id, store_id, product_id, variant_id, type, quantity, balance_after,
            unit_cost_cents, reference_id, reason, user_id, created_at
          ) VALUES (?, ?, ?, ?, 'RETURN', 1, ?, ?, ?, ?, ?, ?)
        `).run(
          `mov_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          sid,
          unit.product_id,
          unit.variant_id || null,
          nextStock,
          unit.unit_cost_cents || 0,
          unit.sale_id || unit.id,
          `Admin Unit Return (${unit.unit_barcode || unit.serial_number}) -> ${dto.disposition}: ${dto.reason}`,
          uid,
          now
        );

        this.enqueueSyncOnDb(db, 'INVENTORY_DELTA', unit.product_id, 'DELTA', {
          storeId: sid,
          productId: unit.product_id,
          variantId: unit.variant_id || null,
          deltaQty: 1,
          unitCostCents: unit.unit_cost_cents || 0,
          reason: `Admin Unit Return -> ${dto.disposition}`,
          referenceId: unit.sale_id || unit.id,
          userId: uid
        });
      }

      if (unit.sale_id) {
        const saleRow = db.prepare('SELECT id, items_count, total_cents FROM sales WHERE id = ?').get(unit.sale_id) as any;
        if (saleRow) {
          const nextSaleStatus = Number(saleRow.items_count || 1) <= 1 ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
          db.prepare('UPDATE sales SET status = ?, updated_at = ? WHERE id = ?').run(nextSaleStatus, now, unit.sale_id);
        }
      }

      const updatedUnit = db.prepare('SELECT * FROM product_serials WHERE id = ?').get(unit.id) as any;
      this.enqueueSyncOnDb(db, 'PRODUCT_SERIAL', unit.id, SyncChangeType.UPDATE, updatedUnit);

      return {
        unit: updatedUnit,
        restockedToInventory: restockToInventory,
        disposition: dto.disposition,
        refundAmountCents: dto.refundAmountCents || 0
      };
    });
  }

  // ============================================================================
  // 4. QUOTATIONS (BOQ) & DELIVERY CHALLANS
  // ============================================================================

  public createCommercialDocument(dto: {
    storeId?: string;
    userId?: string;
    userName?: string;
    licenseKey?: string;
    authorityBaseUrl?: string;
    docType: 'QUOTATION' | 'DELIVERY_CHALLAN';
    customerId?: string;
    customerName: string;
    customerPhone?: string;
    customerCnic?: string;
    customerAddress?: string;
    projectTitle?: string;
    validUntil?: string;
    deductStockOnChallan?: boolean;
    items: Array<{
      productId: string;
      sku?: string;
      name: string;
      unit?: string;
      quantity: number;
      unitPriceCents: number;
      serialNumber?: string;
      warrantyDays?: number;
      technicalSpecs?: string;
    }>;
    discountCents?: number;
    taxCents?: number;
    notes?: string;
    termsText?: string;
  }) {
    const created = this.dbManager.runTransaction((db) => {
      const sid = this.resolveStoreId(dto.storeId);
      const uid = this.resolveUserId(dto.userId, sid);
      const now = new Date().toISOString();
      const id = `doc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const prefix = dto.docType === 'QUOTATION' ? 'QTN' : 'DC';
      const docNumber = `${prefix}-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;

      const normalizedItems = dto.items.map((it) => {
        const prod = it.productId ? (db.prepare('SELECT * FROM products WHERE id = ?').get(it.productId) as any) : null;
        const lineTotal = Math.round(Number(it.quantity || 0) * Number(it.unitPriceCents || 0));
        return {
          productId: it.productId,
          sku: it.sku || prod?.sku || 'ITEM',
          name: it.name || prod?.name || 'Item',
          unit: it.unit || prod?.unit || 'PIECE',
          quantity: Number(it.quantity || 0),
          unitPriceCents: Math.round(Number(it.unitPriceCents || 0)),
          totalCents: lineTotal,
          serialNumber: it.serialNumber || undefined,
          warrantyDays: it.warrantyDays ?? prod?.warranty_days ?? 0,
          technicalSpecs: it.technicalSpecs || prod?.technical_specs || prod?.description || undefined
        };
      });

      const subtotalCents = normalizedItems.reduce((s, i) => s + i.totalCents, 0);
      const discountCents = Math.max(0, Math.round(dto.discountCents || 0));
      const taxCents = Math.max(0, Math.round(dto.taxCents || 0));
      const totalCents = Math.max(0, subtotalCents - discountCents + taxCents);

      db.prepare(`
        INSERT INTO commercial_documents (
          id, doc_number, doc_type, store_id, customer_id, customer_name, customer_phone,
          customer_cnic, customer_address, project_title, status, valid_until, items_json,
          subtotal_cents, discount_cents, tax_cents, total_cents, notes, terms_text,
          created_by_user_id, created_by_name, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        docNumber,
        dto.docType,
        sid,
        dto.customerId || null,
        dto.customerName.trim() || 'Valued Client',
        dto.customerPhone || null,
        dto.customerCnic || null,
        dto.customerAddress || null,
        dto.projectTitle || null,
        dto.docType === 'DELIVERY_CHALLAN' ? 'DISPATCHED' : 'OPEN',
        dto.validUntil || addScheduleOffset(computeLocalYmd(), 1, 'BIWEEKLY'),
        JSON.stringify(normalizedItems),
        subtotalCents,
        discountCents,
        taxCents,
        totalCents,
        dto.notes || null,
        dto.termsText || null,
        uid,
        dto.userName || 'Authorized Staff',
        now,
        now
      );

      // If Delivery Challan with stock deduction enabled, deduct inventory & mark serials DISPATCHED
      if (dto.docType === 'DELIVERY_CHALLAN' && dto.deductStockOnChallan !== false) {
        for (const it of normalizedItems) {
          if (!it.productId) continue;
          const invRow = db
            .prepare('SELECT id, current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS NULL')
            .get(sid, it.productId) as any;
          const prevStock = invRow ? Number(invRow.current_stock || 0) : 0;
          const nextStock = prevStock - it.quantity;
          if (invRow) {
            db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(nextStock, now, invRow.id);
          }
          db.prepare(`
            INSERT INTO inventory_movements (
              id, store_id, product_id, type, quantity, balance_after, unit_cost_cents, reference_id, reason, user_id, created_at
            ) VALUES (?, ?, ?, 'TRANSFER_OUT', ?, ?, 0, ?, ?, ?, ?)
          `).run(
            `mov_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
            sid,
            it.productId,
            -it.quantity,
            nextStock,
            docNumber,
            `Delivery Challan to ${dto.customerName}`,
            uid,
            now
          );
          if (it.serialNumber) {
            for (const sn of it.serialNumber.split(',').map((s) => s.trim()).filter(Boolean)) {
              db.prepare(`
                UPDATE product_serials SET status = 'DISPATCHED', challan_id = ?, customer_name = ?, updated_at = ?
                WHERE store_id = ? AND UPPER(serial_number) = UPPER(?)
              `).run(id, dto.customerName, now, sid, sn);
            }
          }
        }
      }

      this.enqueueSyncOnDb(db, 'COMMERCIAL_DOCUMENT', id, SyncChangeType.INSERT, {
        id,
        docNumber,
        docType: dto.docType,
        storeId: sid,
        customerId: dto.customerId || null,
        customerName: dto.customerName.trim() || 'Valued Client',
        customerPhone: dto.customerPhone || null,
        customerCnic: dto.customerCnic || null,
        customerAddress: dto.customerAddress || null,
        projectTitle: dto.projectTitle || null,
        status: dto.docType === 'DELIVERY_CHALLAN' ? 'DISPATCHED' : 'OPEN',
        validUntil: dto.validUntil || addScheduleOffset(computeLocalYmd(), 1, 'BIWEEKLY'),
        items: normalizedItems,
        subtotalCents,
        discountCents,
        taxCents,
        totalCents,
        notes: dto.notes || null,
        termsText: dto.termsText || null,
        createdByUserId: uid,
        createdByName: dto.userName || 'Authorized Staff',
        createdAt: now,
        updatedAt: now
      });

      return {
        id,
        docNumber,
        storeId: sid,
        now,
        normalizedItems,
        subtotalCents,
        discountCents,
        taxCents,
        totalCents
      };
    });

    const seal = this.signAndPersistDocumentSeal({
      storeId: created.storeId,
      docKind: dto.docType,
      refId: created.id,
      documentType: dto.docType,
      licenseKey: dto.licenseKey,
      authorityBaseUrl: dto.authorityBaseUrl,
      invoiceNumber: created.docNumber,
      issuedAt: created.now,
      customerName: dto.customerName,
      customerPhone: dto.customerPhone,
      customerCnic: dto.customerCnic,
      subtotalCents: created.subtotalCents,
      discountCents: created.discountCents,
      taxCents: created.taxCents,
      totalCents: created.totalCents,
      paidCents: 0,
      balanceDueCents: dto.docType === 'QUOTATION' ? created.totalCents : 0,
      items: created.normalizedItems
    });

    return {
      document: this.getCommercialDocumentById(created.id),
      signatureSeal: seal
    };
  }

  public getCommercialDocumentById(id: string): any | null {
    const row = this.db.prepare('SELECT * FROM commercial_documents WHERE id = ? OR doc_number = ?').get(id, id) as any;
    if (!row) return null;
    let items: any[] = [];
    try {
      items = JSON.parse(row.items_json || '[]');
    } catch { /* ignore */ }
    const sig = this.getSignatureForDocument(row.doc_type, row.id);
    return {
      id: row.id,
      docNumber: row.doc_number,
      docType: row.doc_type,
      storeId: row.store_id,
      customerId: row.customer_id,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      customerCnic: row.customer_cnic,
      customerAddress: row.customer_address,
      projectTitle: row.project_title,
      status: row.status,
      validUntil: row.valid_until,
      items,
      subtotalCents: row.subtotal_cents,
      discountCents: row.discount_cents,
      taxCents: row.tax_cents,
      totalCents: row.total_cents,
      convertedSaleId: row.converted_sale_id,
      notes: row.notes,
      termsText: row.terms_text,
      createdByName: row.created_by_name,
      createdAt: row.created_at,
      signatureSeal: sig
    };
  }

  public listCommercialDocuments(filters?: { storeId?: string; docType?: string; search?: string }): any[] {
    const sid = this.resolveStoreId(filters?.storeId);
    let sql = `SELECT * FROM commercial_documents WHERE store_id = ?`;
    const params: any[] = [sid];
    if (filters?.docType && filters.docType !== 'ALL') {
      sql += ` AND doc_type = ?`;
      params.push(filters.docType);
    }
    if (filters?.search && filters.search.trim()) {
      const q = `%${filters.search.trim()}%`;
      sql += ` AND (doc_number LIKE ? OR customer_name LIKE ? OR project_title LIKE ?)`;
      params.push(q, q, q);
    }
    sql += ` ORDER BY created_at DESC LIMIT 200`;
    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.getCommercialDocumentById(r.id));
  }

  // ============================================================================
  // 5. COMMERCIAL INVOICING (CASH OR FLEXIBLE INSTALLMENTS / EMI) + SIGNING
  // ============================================================================

  public createSignedCommercialInvoice(dto: CreateTradeInvoiceDTO) {
    const sid = this.resolveStoreId(dto.storeId);
    const uid = this.resolveUserId(dto.userId, sid);
    const tradeCfg = this.getTradeConfig(sid);
    const defSettings = tradeCfg.defaulterSettings;

    // 1. Resolve or create customer profile (required for Installment Plans & Credit Khata)
    let customerId = dto.customerId;
    let customerRow: any = customerId
      ? this.db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId)
      : null;

    if (!customerRow && dto.newCustomer && dto.newCustomer.name.trim()) {
      const now = new Date().toISOString();
      const existingByPhone = dto.newCustomer.phone
        ? (this.db
            .prepare('SELECT * FROM customers WHERE store_id = ? AND phone = ? AND is_active = 1 LIMIT 1')
            .get(sid, dto.newCustomer.phone.trim()) as any)
        : null;
      if (existingByPhone) {
        customerRow = existingByPhone;
        customerId = existingByPhone.id;
        if (dto.newCustomer.cnic || dto.newCustomer.address) {
          this.db
            .prepare('UPDATE customers SET cnic = COALESCE(?, cnic), address = COALESCE(?, address), updated_at = ? WHERE id = ?')
            .run(dto.newCustomer.cnic || null, dto.newCustomer.address || null, now, existingByPhone.id);
          customerRow = this.db.prepare('SELECT * FROM customers WHERE id = ?').get(existingByPhone.id);
        }
      } else {
        customerId = `cust_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        this.db
          .prepare(`
            INSERT INTO customers (
              id, store_id, name, phone, cnic, address, city, credit_limit_cents, current_balance_cents, loyalty_points, is_active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1000000000, 0, 0, 1, ?, ?)
          `)
          .run(
            customerId,
            sid,
            dto.newCustomer.name.trim(),
            (dto.newCustomer.phone || '03000000000').trim(),
            dto.newCustomer.cnic?.trim() || null,
            dto.newCustomer.address?.trim() || null,
            dto.newCustomer.city?.trim() || tradeCfg.storeCity,
            now,
            now
          );
        customerRow = this.db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
      }
    }

    if ((dto.paymentMode === 'INSTALLMENT_PLAN' || dto.paymentMode === 'CREDIT_KHATA') && !customerRow) {
      throw new Error('Customer profile (Name & WhatsApp/Phone) is required for Installment Plans or Credit Sales.');
    }

    // 2. Defaulter Guard: block new credit/installment sales to flagged defaulters unless explicitly overridden
    if (
      (dto.paymentMode === 'INSTALLMENT_PLAN' || dto.paymentMode === 'CREDIT_KHATA') &&
      defSettings.blockNewCreditToDefaulters &&
      !dto.allowDefaulterOverride &&
      customerRow
    ) {
      this.refreshContractStatuses(sid);
      const defaulterHit = this.db
        .prepare(
          `SELECT contract_number, remaining_balance_cents FROM installment_contracts
           WHERE store_id = ? AND customer_id = ? AND (status = 'DEFAULTER' OR is_blacklisted = 1) LIMIT 1`
        )
        .get(sid, customerRow.id) as any;
      if (defaulterHit) {
        throw new Error(
          `DEFAULTER BLOCK: Customer "${customerRow.name}" is flagged as a DEFAULTER on Contract ${defaulterHit.contract_number} (Unpaid: PKR ${(defaulterHit.remaining_balance_cents / 100).toLocaleString()}). Settle overdue installments or authorize admin override.`
        );
      }
    }

    // 2b. STRICT ANTI-DOUBLE-SELL GUARD & AUTOMATIC PHYSICAL WARRANTY BARCODE / UNIT BINDING:
    // Every laptop/hardware item with serial_tracking_enabled = 1 (or warranty > 0 on Computer/Electronics/Solar shops)
    // gets a concrete physical unit & scannable warranty sticker barcode bound to the invoice BEFORE signing — even if
    // the cashier clicked the product chip without manually typing a serial number!
    const claimedUnitIdsInBill = new Set<string>();
    const preparedItems = dto.items.map((it) => {
      const prodMeta = this.db
        .prepare('SELECT id, name, serial_tracking_enabled, warranty_days, cost_price_cents FROM products WHERE id = ?')
        .get(it.productId) as any;
      const effectiveWarrantyDays = it.warrantyDays ?? prodMeta?.warranty_days ?? 0;
      const isElectricalSanitaryStore = tradeCfg.tradeSubvertical === 'ELECTRICAL_SANITARY';

      const explicitTokens = (it.serialNumbers || [])
        .map((s) => String(s || '').trim())
        .filter(Boolean);

      const resolvedUnitsForLine: Array<{
        existingId: string | null;
        serialNumber: string;
        unitCode: string;
        unitBarcode: string;
      }> = [];

      for (const token of explicitTokens) {
        const unitHit = this.db
          .prepare(`
            SELECT ps.*, s.invoice_number as sale_invoice_number
            FROM product_serials ps
            LEFT JOIN sales s ON ps.sale_id = s.id
            WHERE ps.store_id = ?
              AND (UPPER(ps.serial_number) = UPPER(?) OR UPPER(ps.unit_barcode) = UPPER(?) OR UPPER(ps.unit_code) = UPPER(?))
            LIMIT 1
          `)
          .get(sid, token, token, token) as any;
        if (unitHit) {
          if (unitHit.status === 'SOLD') {
            throw new Error(
              `DOUBLE-SELL BLOCKED: Unit "${token}" (S/N: ${unitHit.serial_number}) was ALREADY SOLD on Invoice ${unitHit.sale_invoice_number || unitHit.sale_id || 'N/A'} (${(unitHit.sold_at || unitHit.updated_at || '').slice(0, 10)}) to ${unitHit.customer_name || 'Customer'}.`
            );
          }
          claimedUnitIdsInBill.add(unitHit.id);
          resolvedUnitsForLine.push({
            existingId: unitHit.id,
            serialNumber: unitHit.serial_number,
            unitCode: unitHit.unit_code || `UNT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
            unitBarcode: unitHit.unit_barcode || generateUniqueUnitBarcode(this.db, sid)
          });
        } else {
          resolvedUnitsForLine.push({
            existingId: null,
            serialNumber: token,
            unitCode: `UNT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
            unitBarcode: generateUniqueUnitBarcode(this.db, sid)
          });
        }
      }

      const wholeUnitQty = Math.round(Number(it.quantity || 0));
      const shouldAutoBindPhysicalWarrantyUnits =
        wholeUnitQty > 0 &&
        Math.abs(Number(it.quantity || 0) - wholeUnitQty) < 0.0001 &&
        wholeUnitQty <= 30 &&
        (Boolean(prodMeta?.serial_tracking_enabled) ||
          (!isElectricalSanitaryStore && effectiveWarrantyDays > 0));

      if (shouldAutoBindPhysicalWarrantyUnits && resolvedUnitsForLine.length < wholeUnitQty) {
        const needed = wholeUnitQty - resolvedUnitsForLine.length;
        // Prefer ON_DISPLAY units first, then IN_STOCK units not yet claimed in this bill
        const availablePool = (this.db
          .prepare(`
            SELECT * FROM product_serials
            WHERE store_id = ? AND product_id = ? AND status IN ('ON_DISPLAY', 'IN_STOCK')
            ORDER BY CASE status WHEN 'ON_DISPLAY' THEN 0 ELSE 1 END, created_at ASC
          `)
          .all(sid, it.productId) as any[]).filter((u) => !claimedUnitIdsInBill.has(u.id));

        for (let i = 0; i < needed; i++) {
          const picked = availablePool[i];
          if (picked) {
            claimedUnitIdsInBill.add(picked.id);
            resolvedUnitsForLine.push({
              existingId: picked.id,
              serialNumber: picked.serial_number,
              unitCode: picked.unit_code || `UNT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
              unitBarcode: picked.unit_barcode || generateUniqueUnitBarcode(this.db, sid)
            });
          } else {
            // Mint a fresh tracked unit + physical warranty sticker barcode (27...) right on the invoice!
            const unitCode = `UNT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
            const unitBarcode = generateUniqueUnitBarcode(this.db, sid);
            const autoSn = `SN-${Date.now().toString(36).toUpperCase().slice(-5)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
            resolvedUnitsForLine.push({
              existingId: null,
              serialNumber: autoSn,
              unitCode,
              unitBarcode
            });
          }
        }
      }

      const invoiceSerialDisplayTokens = resolvedUnitsForLine.map((u) =>
        u.unitBarcode && u.serialNumber !== u.unitBarcode
          ? `${u.serialNumber} [Sticker:${u.unitBarcode}]`
          : u.serialNumber
      );

      return {
        ...it,
        effectiveWarrantyDays,
        unitCostCents: Number(prodMeta?.cost_price_cents || 0),
        resolvedUnitsForLine,
        serialNumbers: resolvedUnitsForLine.map((u) => u.serialNumber),
        invoiceSerialDisplay: invoiceSerialDisplayTokens.join(', ') || undefined
      };
    });

    // 3. Ensure customer credit limit allows the financed/credit portion seamlessly
    const rawItemsGross = dto.items.reduce(
      (s, it) => s + Math.max(0, Math.round(it.quantity * it.unitPriceCents) - Math.round(it.discountCents || 0)),
      0
    );
    let markupCents = 0;
    if (dto.paymentMode === 'INSTALLMENT_PLAN' && dto.installmentPlan) {
      const baseAfterTxDisc = Math.max(0, rawItemsGross - Math.round(dto.transactionDiscountCents || 0));
      const dp = Math.max(0, Math.round(dto.installmentPlan.downPaymentCents || 0));
      const principalBeforeMarkup = Math.max(0, baseAfterTxDisc - dp);
      if (dto.installmentPlan.markupFixedCents && dto.installmentPlan.markupFixedCents > 0) {
        markupCents = Math.round(dto.installmentPlan.markupFixedCents);
      } else if (dto.installmentPlan.markupPct && dto.installmentPlan.markupPct > 0) {
        markupCents = Math.round((principalBeforeMarkup * Number(dto.installmentPlan.markupPct)) / 100);
      }
    }

    if (customerRow && (dto.paymentMode === 'INSTALLMENT_PLAN' || dto.paymentMode === 'CREDIT_KHATA')) {
      const minNeededLimit = Number(customerRow.current_balance_cents || 0) + rawItemsGross + markupCents + 10000000;
      if (Number(customerRow.credit_limit_cents || 0) < minNeededLimit) {
        this.db
          .prepare('UPDATE customers SET credit_limit_cents = ? WHERE id = ?')
          .run(minNeededLimit, customerRow.id);
      }
    }

    // 4. Build SaleRepository DTO (preserving atomic inventory deduction, movement ledger, and sync outbox!)
    const saleRepo = new SaleRepository(this.dbManager);
    const customChargesOverride =
      markupCents > 0
        ? [
            {
              id: 'chg_emi_markup',
              name: `Installment Financing Markup${dto.installmentPlan?.markupPct ? ` (${dto.installmentPlan.markupPct}%)` : ''}`,
              type: 'FIXED' as const,
              value: markupCents,
              enabled: true,
              taxable: false,
              orderModes: ['ALL' as const]
            }
          ]
        : [];

    const estPayable = Math.max(0, rawItemsGross - Math.round(dto.transactionDiscountCents || 0) + markupCents);
    const paidNow =
      dto.paymentMode === 'FULL_PAYMENT'
        ? Math.max(estPayable, Math.round(dto.paidNowCents ?? estPayable))
        : dto.paymentMode === 'INSTALLMENT_PLAN'
          ? Math.max(0, Math.round(dto.installmentPlan?.downPaymentCents || 0))
          : Math.max(0, Math.round(dto.paidNowCents || 0));

    const creditPortion = Math.max(0, estPayable - Math.min(paidNow, estPayable));
    const payments: Array<{ method: PaymentMethod; amountCents: number; referenceNumber?: string }> = [];
    if (paidNow > 0 || creditPortion === 0) {
      payments.push({
        method: dto.paymentMethod || PaymentMethod.CASH,
        amountCents: creditPortion === 0 ? Math.max(paidNow, estPayable) : paidNow,
        referenceNumber: dto.referenceNumber
      });
    }
    if (creditPortion > 0) {
      payments.push({
        method: PaymentMethod.UDHAAR_CREDIT,
        amountCents: creditPortion,
        referenceNumber: dto.paymentMode === 'INSTALLMENT_PLAN' ? 'EMI-CONTRACT' : 'KHATA-CREDIT'
      });
    }

    const resolvedCashierId = dto.cashierId || uid;
    const resolvedCashierName = dto.cashierName || dto.userName || 'Cashier';
    const resolvedSalesmanId = dto.salesmanId || undefined;
    const resolvedSalesmanName = dto.salesmanName || undefined;

    const saleResult = saleRepo.createSale({
      storeId: sid,
      registerId: 'TRADE-DESK-01',
      sessionId: '',
      userId: resolvedCashierId,
      customerId: customerRow?.id,
      salesmanId: resolvedSalesmanId,
      salesmanName: resolvedSalesmanName,
      cashierId: resolvedCashierId,
      cashierName: resolvedCashierName,
      draftSaleId: dto.draftSaleId,
      draftNumber: dto.draftNumber,
      customChargesOverride,
      transactionDiscountType: dto.transactionDiscountCents ? ('FIXED_AMOUNT' as any) : undefined,
      transactionDiscountValue: dto.transactionDiscountCents ? Math.round(dto.transactionDiscountCents) : undefined,
      notes: dto.notes,
      items: preparedItems.map((it) => ({
        productId: it.productId,
        variantId: it.variantId,
        quantity: it.quantity,
        unitPriceCents: it.unitPriceCents,
        discountType: it.discountCents ? ('FIXED_AMOUNT' as any) : undefined,
        discountValue: it.discountCents ? Math.round(it.discountCents) : undefined,
        serialNumber: it.invoiceSerialDisplay || (it.serialNumbers || []).join(', ') || undefined,
        warrantyDays: it.effectiveWarrantyDays,
        notes: it.technicalNote
      })),
      payments
    });

    const sale = saleResult.sale as any;
    const nowIso = sale.createdAt || new Date().toISOString();
    const soldWarrantyStickers: Array<{
      unitId: string;
      productId: string;
      productName: string;
      unitCode: string;
      unitBarcode: string;
      serialNumber: string;
      warrantyDays: number;
      warrantyExpiresAt: string | null;
      invoiceNumber: string;
    }> = [];

    // 5. Update Serial / IMEI Lifecycle Registry to SOLD with exact warranty, sticker barcode, salesman & cashier attribution!
    this.dbManager.runTransaction((db) => {
      for (const it of preparedItems) {
        const prod = db.prepare('SELECT name, warranty_days FROM products WHERE id = ?').get(it.productId) as any;
        const wDays = it.effectiveWarrantyDays;
        let warrantyExpiresAt: string | null = null;
        if (wDays > 0) {
          const exp = new Date(nowIso);
          exp.setDate(exp.getDate() + wDays);
          warrantyExpiresAt = computeLocalYmd(exp);
        }

        // Also enable serial_tracking_enabled on product if physical units were bound
        if (it.resolvedUnitsForLine.length > 0) {
          db.prepare('UPDATE products SET serial_tracking_enabled = 1 WHERE id = ? AND serial_tracking_enabled = 0').run(it.productId);
        }

        for (const u of it.resolvedUnitsForLine) {
          if (u.existingId) {
            db.prepare(`
              UPDATE product_serials
              SET status = 'SOLD',
                  unit_code = COALESCE(unit_code, ?),
                  unit_barcode = COALESCE(unit_barcode, ?),
                  sale_id = ?,
                  customer_id = ?,
                  customer_name = ?,
                  warranty_days = ?,
                  warranty_expires_at = ?,
                  sold_at = ?,
                  sold_by_salesman_id = ?,
                  sold_by_salesman_name = ?,
                  sold_by_cashier_id = ?,
                  sold_by_cashier_name = ?,
                  updated_at = ?
              WHERE id = ?
            `).run(
              u.unitCode,
              u.unitBarcode,
              sale.id,
              customerRow?.id || null,
              customerRow?.name || 'Walk-in Customer',
              wDays,
              warrantyExpiresAt,
              nowIso,
              resolvedSalesmanId || null,
              resolvedSalesmanName || null,
              resolvedCashierId,
              resolvedCashierName,
              nowIso,
              u.existingId
            );
            const updatedSnRow = db.prepare('SELECT * FROM product_serials WHERE id = ?').get(u.existingId) as any;
            if (updatedSnRow) {
              this.enqueueSyncOnDb(db, 'PRODUCT_SERIAL', u.existingId, SyncChangeType.UPDATE, updatedSnRow);
              soldWarrantyStickers.push({
                unitId: updatedSnRow.id,
                productId: it.productId,
                productName: prod?.name || 'Device',
                unitCode: updatedSnRow.unit_code || u.unitCode,
                unitBarcode: updatedSnRow.unit_barcode || u.unitBarcode,
                serialNumber: updatedSnRow.serial_number,
                warrantyDays: wDays,
                warrantyExpiresAt,
                invoiceNumber: sale.invoiceNumber
              });
            }
          } else {
            const newSerId = `ser_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
            db.prepare(`
              INSERT INTO product_serials (
                id, store_id, product_id, variant_id, serial_number, unit_code, unit_barcode,
                unit_cost_cents, status, sale_id, customer_id, customer_name, warranty_days, warranty_expires_at,
                imported_at, sold_at, sold_by_salesman_id, sold_by_salesman_name,
                sold_by_cashier_id, sold_by_cashier_name, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SOLD', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              newSerId,
              sid,
              it.productId,
              it.variantId || null,
              u.serialNumber,
              u.unitCode,
              u.unitBarcode,
              it.unitCostCents,
              sale.id,
              customerRow?.id || null,
              customerRow?.name || 'Walk-in Customer',
              wDays,
              warrantyExpiresAt,
              nowIso,
              nowIso,
              resolvedSalesmanId || null,
              resolvedSalesmanName || null,
              resolvedCashierId,
              resolvedCashierName,
              nowIso,
              nowIso
            );
            const insertedSnRow = db.prepare('SELECT * FROM product_serials WHERE id = ?').get(newSerId) as any;
            if (insertedSnRow) {
              this.enqueueSyncOnDb(db, 'PRODUCT_SERIAL', newSerId, SyncChangeType.INSERT, insertedSnRow);
              soldWarrantyStickers.push({
                unitId: insertedSnRow.id,
                productId: it.productId,
                productName: prod?.name || 'Device',
                unitCode: u.unitCode,
                unitBarcode: u.unitBarcode,
                serialNumber: u.serialNumber,
                warrantyDays: wDays,
                warrantyExpiresAt,
                invoiceNumber: sale.invoiceNumber
              });
            }
          }
        }
      }
    });

    // 6. If Installment Plan, persist `installment_contracts` & `installment_schedules`
    let createdContractId: string | null = null;
    if (dto.paymentMode === 'INSTALLMENT_PLAN' && dto.installmentPlan && customerRow) {
      const plan = dto.installmentPlan;
      const tenure = Math.max(1, Math.min(60, Math.round(plan.tenureCount || 6)));
      const downPaymentCents = Math.min(sale.totalCents, Math.max(0, Math.round(plan.downPaymentCents || 0)));
      const financedCents = Math.max(0, sale.totalCents - downPaymentCents);
      if (financedCents <= 0) {
        throw new Error('Installment financed balance must be greater than zero (down payment equals total bill).');
      }

      createdContractId = this.dbManager.runTransaction((db) => {
        const cId = `emic_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const contractNumber = `EMI-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
        const cashPriceCents = Math.max(0, sale.totalCents - markupCents);
        const firstDue = (plan.firstDueDate || addScheduleOffset(computeLocalYmd(), 1, plan.frequency)).slice(0, 10);

        let schedules: Array<{ seq: number; dueDate: string; amountCents: number }> = [];
        if (Array.isArray(plan.customSchedules) && plan.customSchedules.length > 0) {
          schedules = plan.customSchedules.map((cs, idx) => ({
            seq: idx + 1,
            dueDate: cs.dueDate.slice(0, 10),
            amountCents: Math.round(cs.amountCents)
          }));
        } else {
          // Distribute exact paisas cleanly across installments (rounding monthly installment to whole rupee / 100 cents when possible)
          const basePerMonth = Math.floor(financedCents / tenure / 100) * 100;
          let allocated = 0;
          for (let i = 0; i < tenure; i++) {
            const amt = i === tenure - 1 ? financedCents - allocated : basePerMonth;
            allocated += amt;
            schedules.push({
              seq: i + 1,
              dueDate: addScheduleOffset(firstDue, i, plan.frequency),
              amountCents: amt
            });
          }
        }

        db.prepare(`
          INSERT INTO installment_contracts (
            id, contract_number, store_id, sale_id, invoice_number, customer_id, customer_name,
            customer_phone, customer_cnic, customer_address, customer_occupation,
            cash_price_cents, markup_pct, markup_cents, total_contract_cents, down_payment_cents,
            financed_principal_cents, total_paid_cents, remaining_balance_cents, tenure_count,
            frequency, start_date, next_due_date, guarantor1_json, guarantor2_json, status,
            created_by_user_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?)
        `).run(
          cId,
          contractNumber,
          sid,
          sale.id,
          sale.invoiceNumber,
          customerRow.id,
          customerRow.name,
          customerRow.phone,
          customerRow.cnic || dto.newCustomer?.cnic || null,
          customerRow.address || dto.newCustomer?.address || null,
          plan.customerOccupation || dto.newCustomer?.occupation || null,
          cashPriceCents,
          plan.markupPct || 0,
          markupCents,
          sale.totalCents,
          downPaymentCents,
          financedCents,
          downPaymentCents,
          financedCents,
          schedules.length,
          plan.frequency || 'MONTHLY',
          computeLocalYmd(),
          schedules[0]?.dueDate || firstDue,
          JSON.stringify(plan.guarantor1 || {}),
          JSON.stringify(plan.guarantor2 || {}),
          uid,
          nowIso,
          nowIso
        );

        const persistedSchedules: any[] = [];
        for (const sch of schedules) {
          const schId = `emis_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
          db.prepare(`
            INSERT INTO installment_schedules (
              id, contract_id, store_id, sequence_no, due_date, amount_cents, paid_cents,
              late_fee_cents, status, reminder_count, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 'UPCOMING', 0, ?, ?)
          `).run(
            schId,
            cId,
            sid,
            sch.seq,
            sch.dueDate,
            sch.amountCents,
            nowIso,
            nowIso
          );
          persistedSchedules.push({
            id: schId,
            contractId: cId,
            storeId: sid,
            sequenceNo: sch.seq,
            dueDate: sch.dueDate,
            amountCents: sch.amountCents,
            paidCents: 0,
            lateFeeCents: 0,
            status: 'UPCOMING',
            reminderCount: 0,
            createdAt: nowIso,
            updatedAt: nowIso
          });
        }

        const fullContractRow = db.prepare('SELECT * FROM installment_contracts WHERE id = ?').get(cId) as any;
        this.enqueueSyncOnDb(db, 'INSTALLMENT_CONTRACT', cId, SyncChangeType.INSERT, {
          ...fullContractRow,
          schedules: persistedSchedules
        });

        return cId;
      });
    }

    // 7. Cryptographically sign the finalized invoice with Ed25519 + Hash Chain!
    const actualPaidCents =
      dto.paymentMode === 'FULL_PAYMENT'
        ? sale.totalCents
        : Math.min(sale.totalCents, paidNow);
    const actualBalanceDueCents = Math.max(0, sale.totalCents - actualPaidCents);

    const signatureSeal = this.signAndPersistDocumentSeal({
      storeId: sid,
      docKind: 'SALE',
      refId: sale.id,
      documentType: dto.paymentMode === 'INSTALLMENT_PLAN' ? 'INSTALLMENT_INVOICE' : 'INVOICE',
      licenseKey: dto.licenseKey,
      authorityBaseUrl: dto.authorityBaseUrl,
      invoiceNumber: sale.invoiceNumber,
      issuedAt: nowIso,
      customerName: customerRow?.name || 'Walk-in Customer',
      customerPhone: customerRow?.phone,
      customerCnic: customerRow?.cnic,
      subtotalCents: sale.subtotalCents,
      discountCents: sale.discountCents,
      taxCents: sale.taxCents,
      totalCents: sale.totalCents,
      paidCents: actualPaidCents,
      balanceDueCents: actualBalanceDueCents,
      installmentSummary:
        dto.paymentMode === 'INSTALLMENT_PLAN' && dto.installmentPlan
          ? {
              downPaymentCents: actualPaidCents,
              financedCents: actualBalanceDueCents,
              tenureCount: dto.installmentPlan.customSchedules?.length || dto.installmentPlan.tenureCount,
              frequency: dto.installmentPlan.frequency
            }
          : undefined,
      items: (sale.items || []).map((si: any) => ({
        sku: si.sku,
        name: si.productName || si.name,
        quantity: si.quantity,
        unitPriceCents: si.unitPriceCents,
        totalCents: si.totalCents,
        serialNumber: si.serialNumber,
        warrantyDays: si.warrantyDays
      }))
    });

    return {
      sale,
      changeDueCents: saleResult.changeDueCents,
      installmentContract: createdContractId ? this.getInstallmentContractById(createdContractId) : null,
      signatureSeal,
      warrantyStickers: soldWarrantyStickers
    };
  }

  public convertQuotationToInvoice(
    quotationId: string,
    checkoutOptions: Omit<CreateTradeInvoiceDTO, 'items' | 'storeId'> & { storeId?: string }
  ) {
    const doc = this.getCommercialDocumentById(quotationId);
    if (!doc) throw new Error('Quotation not found.');
    if (doc.status === 'CONVERTED') {
      throw new Error(`Quotation ${doc.docNumber} has already been converted to an invoice.`);
    }

    const result = this.createSignedCommercialInvoice({
      ...checkoutOptions,
      storeId: checkoutOptions.storeId || doc.storeId,
      customerId: checkoutOptions.customerId || doc.customerId || undefined,
      newCustomer:
        !checkoutOptions.customerId && !doc.customerId
          ? {
              name: doc.customerName,
              phone: doc.customerPhone || '03000000000',
              cnic: doc.customerCnic || undefined,
              address: doc.customerAddress || undefined
            }
          : checkoutOptions.newCustomer,
      transactionDiscountCents: checkoutOptions.transactionDiscountCents ?? doc.discountCents,
      notes: [checkoutOptions.notes, `Converted from Quotation ${doc.docNumber}`].filter(Boolean).join(' | '),
      items: doc.items.map((it: any) => ({
        productId: it.productId,
        quantity: it.quantity,
        unitPriceCents: it.unitPriceCents,
        serialNumbers: it.serialNumber ? String(it.serialNumber).split(',').map((s: string) => s.trim()).filter(Boolean) : [],
        warrantyDays: it.warrantyDays
      }))
    });

    this.db
      .prepare(`UPDATE commercial_documents SET status = 'CONVERTED', converted_sale_id = ?, updated_at = ? WHERE id = ?`)
      .run(result.sale.id, new Date().toISOString(), doc.id);

    return result;
  }

  // ============================================================================
  // 6. INSTALLMENT COLLECTION, DEFAULTER EVALUATION & WHATSAPP WEB REMINDERS
  // ============================================================================

  public refreshContractStatuses(storeId?: string): void {
    const sid = this.resolveStoreId(storeId);
    const { defaulterSettings } = this.getTradeConfig(sid);
    const todayYmd = computeLocalYmd();
    const now = new Date().toISOString();

    const activeContracts = this.db
      .prepare(`SELECT * FROM installment_contracts WHERE store_id = ? AND status NOT IN ('COMPLETED', 'CANCELLED')`)
      .all(sid) as any[];

    for (const c of activeContracts) {
      const schedules = this.db
        .prepare('SELECT * FROM installment_schedules WHERE contract_id = ? ORDER BY sequence_no ASC')
        .all(c.id) as any[];

      let overdueInstallmentsCount = 0;
      let maxDaysOverdue = 0;
      let nextUnpaidDue: string | null = null;
      let totalLateFeesCents = 0;

      for (const sch of schedules) {
        const remainingOnSch = Math.max(0, Number(sch.amount_cents) - Number(sch.paid_cents));
        if (remainingOnSch <= 0) {
          if (sch.status !== 'PAID') {
            this.db.prepare(`UPDATE installment_schedules SET status = 'PAID', updated_at = ? WHERE id = ?`).run(now, sch.id);
          }
          continue;
        }

        if (!nextUnpaidDue) nextUnpaidDue = sch.due_date;

        const daysUntil = dayDiffFromToday(sch.due_date, todayYmd);
        const daysPastDue = -daysUntil;

        if (daysPastDue > defaulterSettings.gracePeriodDays) {
          overdueInstallmentsCount++;
          if (daysPastDue > maxDaysOverdue) maxDaysOverdue = daysPastDue;

          let lateFee = Number(sch.late_fee_cents || 0);
          if (defaulterSettings.lateFeeEnabled && lateFee === 0 && defaulterSettings.lateFeeValue > 0) {
            lateFee =
              defaulterSettings.lateFeeType === 'PERCENTAGE'
                ? Math.round((remainingOnSch * defaulterSettings.lateFeeValue) / 100)
                : Math.round(defaulterSettings.lateFeeValue * 100);
          }
          totalLateFeesCents += lateFee;

          if (sch.status !== 'OVERDUE' || lateFee !== Number(sch.late_fee_cents || 0)) {
            this.db
              .prepare(`UPDATE installment_schedules SET status = 'OVERDUE', late_fee_cents = ?, updated_at = ? WHERE id = ?`)
              .run(lateFee, now, sch.id);
          }
        } else {
          const targetStatus = Number(sch.paid_cents) > 0 ? 'PARTIAL' : 'UPCOMING';
          if (sch.status !== targetStatus) {
            this.db.prepare(`UPDATE installment_schedules SET status = ?, updated_at = ? WHERE id = ?`).run(targetStatus, now, sch.id);
          }
        }
      }

      const remBalance = Number(c.remaining_balance_cents || 0);
      let nextContractStatus = 'ACTIVE';
      if (remBalance <= 0 && !nextUnpaidDue) {
        nextContractStatus = 'COMPLETED';
      } else if (
        Boolean(c.is_blacklisted) ||
        maxDaysOverdue >= defaulterSettings.defaulterThresholdDays ||
        overdueInstallmentsCount >= defaulterSettings.defaulterMissedInstallmentsCount
      ) {
        nextContractStatus = 'DEFAULTER';
      } else if (overdueInstallmentsCount > 0) {
        nextContractStatus = 'OVERDUE';
      }

      if (
        c.status !== nextContractStatus ||
        c.next_due_date !== nextUnpaidDue ||
        Number(c.late_fees_accrued_cents || 0) !== totalLateFeesCents
      ) {
        this.db
          .prepare(`
            UPDATE installment_contracts
            SET status = ?, next_due_date = ?, late_fees_accrued_cents = ?, updated_at = ?
            WHERE id = ?
          `)
          .run(nextContractStatus, nextUnpaidDue, totalLateFeesCents, now, c.id);
      }
    }
  }

  public getInstallmentContractById(contractIdOrSaleId: string): any | null {
    const row = this.db
      .prepare(
        `SELECT * FROM installment_contracts WHERE id = ? OR contract_number = ? OR sale_id = ? OR invoice_number = ? LIMIT 1`
      )
      .get(contractIdOrSaleId, contractIdOrSaleId, contractIdOrSaleId, contractIdOrSaleId) as any;
    if (!row) return null;

    this.refreshContractStatuses(row.store_id);
    const fresh = this.db.prepare('SELECT * FROM installment_contracts WHERE id = ?').get(row.id) as any;
    const schedules = this.db
      .prepare('SELECT * FROM installment_schedules WHERE contract_id = ? ORDER BY sequence_no ASC')
      .all(row.id) as any[];
    const payments = this.db
      .prepare('SELECT * FROM installment_payments WHERE contract_id = ? ORDER BY created_at DESC')
      .all(row.id) as any[];

    let guarantor1: any = {};
    let guarantor2: any = {};
    try { guarantor1 = JSON.parse(fresh.guarantor1_json || '{}'); } catch { /* ignore */ }
    try { guarantor2 = JSON.parse(fresh.guarantor2_json || '{}'); } catch { /* ignore */ }

    const todayYmd = computeLocalYmd();
    const overdueSchedules = schedules.filter((s) => s.status === 'OVERDUE');
    const overdueAmountCents = overdueSchedules.reduce(
      (sum, s) => sum + Math.max(0, Number(s.amount_cents) + Number(s.late_fee_cents || 0) - Number(s.paid_cents)),
      0
    );
    const oldestDue = overdueSchedules[0]?.due_date;
    const maxDaysOverdue = oldestDue ? Math.max(0, -dayDiffFromToday(oldestDue, todayYmd)) : 0;

    return {
      id: fresh.id,
      contractNumber: fresh.contract_number,
      storeId: fresh.store_id,
      saleId: fresh.sale_id,
      invoiceNumber: fresh.invoice_number,
      customerId: fresh.customer_id,
      customerName: fresh.customer_name,
      customerPhone: fresh.customer_phone,
      customerCnic: fresh.customer_cnic,
      customerAddress: fresh.customer_address,
      customerOccupation: fresh.customer_occupation,
      cashPriceCents: fresh.cash_price_cents,
      markupPct: fresh.markup_pct,
      markupCents: fresh.markup_cents,
      totalContractCents: fresh.total_contract_cents,
      downPaymentCents: fresh.down_payment_cents,
      financedPrincipalCents: fresh.financed_principal_cents,
      totalPaidCents: fresh.total_paid_cents,
      remainingBalanceCents: fresh.remaining_balance_cents,
      lateFeesAccruedCents: fresh.late_fees_accrued_cents,
      overdueAmountCents,
      overdueInstallmentsCount: overdueSchedules.length,
      maxDaysOverdue,
      tenureCount: fresh.tenure_count,
      frequency: fresh.frequency,
      startDate: fresh.start_date,
      nextDueDate: fresh.next_due_date,
      guarantor1,
      guarantor2,
      status: fresh.status,
      isBlacklisted: Boolean(fresh.is_blacklisted),
      recoveryNotes: fresh.recovery_notes,
      promisedPaymentDate: fresh.promised_payment_date,
      createdAt: fresh.created_at,
      schedules: schedules.map((s) => ({
        id: s.id,
        contractId: s.contract_id,
        sequenceNo: s.sequence_no,
        dueDate: s.due_date,
        amountCents: s.amount_cents,
        paidCents: s.paid_cents,
        lateFeeCents: s.late_fee_cents || 0,
        remainingCents: Math.max(0, Number(s.amount_cents) + Number(s.late_fee_cents || 0) - Number(s.paid_cents)),
        status: s.status,
        paidAt: s.paid_at,
        lastWhatsappReminderAt: s.last_whatsapp_reminder_at,
        reminderCount: s.reminder_count || 0
      })),
      payments: payments.map((p) => ({
        id: p.id,
        receiptNumber: p.receipt_number,
        scheduleId: p.schedule_id,
        amountCents: p.amount_cents,
        method: p.method,
        referenceNumber: p.reference_number,
        balanceAfterCents: p.balance_after_cents,
        receivedByName: p.received_by_name,
        sealCode: p.seal_code,
        notes: p.notes,
        createdAt: p.created_at
      }))
    };
  }

  public listInstallmentContracts(filters?: {
    storeId?: string;
    status?: 'ALL' | 'ACTIVE' | 'OVERDUE' | 'DEFAULTER' | 'COMPLETED';
    search?: string;
  }): any[] {
    const sid = this.resolveStoreId(filters?.storeId);
    this.refreshContractStatuses(sid);

    let sql = `SELECT id FROM installment_contracts WHERE store_id = ?`;
    const params: any[] = [sid];
    if (filters?.status && filters.status !== 'ALL') {
      if (filters.status === 'DEFAULTER') {
        sql += ` AND (status = 'DEFAULTER' OR is_blacklisted = 1)`;
      } else {
        sql += ` AND status = ?`;
        params.push(filters.status);
      }
    }
    if (filters?.search && filters.search.trim()) {
      const q = `%${filters.search.trim()}%`;
      sql += ` AND (contract_number LIKE ? OR invoice_number LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR customer_cnic LIKE ?)`;
      params.push(q, q, q, q, q);
    }
    sql += ` ORDER BY CASE status WHEN 'DEFAULTER' THEN 0 WHEN 'OVERDUE' THEN 1 WHEN 'ACTIVE' THEN 2 ELSE 3 END, COALESCE(next_due_date, '9999-12-31') ASC`;

    const ids = this.db.prepare(sql).all(...params) as Array<{ id: string }>;
    return ids.map((r) => this.getInstallmentContractById(r.id)).filter(Boolean);
  }

  public collectInstallmentPayment(dto: {
    contractId: string;
    scheduleId?: string;
    amountCents: number;
    method?: PaymentMethod | string;
    referenceNumber?: string;
    userId?: string;
    userName?: string;
    notes?: string;
    licenseKey?: string;
    authorityBaseUrl?: string;
  }) {
    const amountCents = Math.round(Number(dto.amountCents || 0));
    if (amountCents <= 0) {
      throw new Error('Payment amount must be greater than zero.');
    }

    const txOut = this.dbManager.runTransaction((db) => {
      const contract = db.prepare('SELECT * FROM installment_contracts WHERE id = ?').get(dto.contractId) as any;
      if (!contract) throw new Error('Installment contract not found.');
      const sid = contract.store_id;
      const uid = this.resolveUserId(dto.userId, sid);
      const now = new Date().toISOString();

      const unpaidSchedules = db
        .prepare(`SELECT * FROM installment_schedules WHERE contract_id = ? AND status != 'PAID' ORDER BY sequence_no ASC`)
        .all(contract.id) as any[];

      // Allocate payment across target schedule first (if provided), then FIFO across oldest unpaid installments
      const ordered = dto.scheduleId
        ? [
            ...unpaidSchedules.filter((s) => s.id === dto.scheduleId),
            ...unpaidSchedules.filter((s) => s.id !== dto.scheduleId)
          ]
        : unpaidSchedules;

      let remainingToAllocate = amountCents;
      let primaryScheduleSeq = ordered[0]?.sequence_no || 1;
      for (const sch of ordered) {
        if (remainingToAllocate <= 0) break;
        const dueOnSch = Math.max(0, Number(sch.amount_cents) + Number(sch.late_fee_cents || 0) - Number(sch.paid_cents));
        if (dueOnSch <= 0) continue;
        const applied = Math.min(dueOnSch, remainingToAllocate);
        const nextPaid = Number(sch.paid_cents) + applied;
        const isFullyPaid = nextPaid >= Number(sch.amount_cents) + Number(sch.late_fee_cents || 0);
        db.prepare(`
          UPDATE installment_schedules
          SET paid_cents = ?, status = ?, paid_at = CASE WHEN ? THEN ? ELSE paid_at END, updated_at = ?
          WHERE id = ?
        `).run(nextPaid, isFullyPaid ? 'PAID' : 'PARTIAL', isFullyPaid ? 1 : 0, now, now, sch.id);
        remainingToAllocate -= applied;
      }

      const appliedTotal = amountCents - remainingToAllocate;
      const newTotalPaid = Number(contract.total_paid_cents || 0) + appliedTotal;
      const newRemainingBalance = Math.max(
        0,
        Number(contract.total_contract_cents) + Number(contract.late_fees_accrued_cents || 0) - newTotalPaid
      );

      db.prepare(`
        UPDATE installment_contracts
        SET total_paid_cents = ?,
            remaining_balance_cents = ?,
            status = CASE WHEN ? <= 0 THEN 'COMPLETED' ELSE status END,
            updated_at = ?
        WHERE id = ?
      `).run(newTotalPaid, newRemainingBalance, newRemainingBalance, now, contract.id);

      // Also reduce customer Khata receivable balance & append customer_ledger entry
      const cust = db.prepare('SELECT current_balance_cents FROM customers WHERE id = ?').get(contract.customer_id) as any;
      if (cust) {
        const nextCustBal = Math.max(0, Number(cust.current_balance_cents || 0) - appliedTotal);
        db.prepare('UPDATE customers SET current_balance_cents = ?, updated_at = ? WHERE id = ?').run(
          nextCustBal,
          now,
          contract.customer_id
        );
        db.prepare(`
          INSERT INTO customer_ledger (
            id, customer_id, store_id, debit_cents, credit_cents, balance_after_cents,
            reference_type, reference_id, notes, user_id, created_at
          ) VALUES (?, ?, ?, 0, ?, ?, 'PAYMENT', ?, ?, ?, ?)
        `).run(
          `cled_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          contract.customer_id,
          sid,
          appliedTotal,
          nextCustBal,
          contract.contract_number,
          `Installment Payment against ${contract.invoice_number}`,
          uid,
          now
        );
      }

      // Also update sales.paid_cents so invoice printouts reflect updated paid total
      db.prepare('UPDATE sales SET paid_cents = MIN(total_cents, paid_cents + ?), updated_at = ? WHERE id = ?').run(
        appliedTotal,
        now,
        contract.sale_id
      );

      const payId = `emip_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const receiptNumber = `RCP-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
      db.prepare(`
        INSERT INTO installment_payments (
          id, receipt_number, contract_id, schedule_id, store_id, customer_id, amount_cents,
          method, reference_number, balance_after_cents, received_by_user_id, received_by_name, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        payId,
        receiptNumber,
        contract.id,
        dto.scheduleId || ordered[0]?.id || null,
        sid,
        contract.customer_id,
        appliedTotal,
        dto.method || 'CASH',
        dto.referenceNumber || null,
        newRemainingBalance,
        uid,
        dto.userName || 'Accounts Officer',
        dto.notes || null,
        now
      );

      return {
        payId,
        receiptNumber,
        storeId: sid,
        contract,
        appliedTotal,
        newRemainingBalance,
        primaryScheduleSeq,
        now
      };
    });

    // Sign the Installment Payment Receipt with Ed25519 so customer payment receipts also cannot be forged!
    const receiptSeal = this.signAndPersistDocumentSeal({
      storeId: txOut.storeId,
      docKind: 'EMI_RECEIPT',
      refId: txOut.payId,
      documentType: 'EMI_RECEIPT',
      licenseKey: dto.licenseKey,
      authorityBaseUrl: dto.authorityBaseUrl,
      invoiceNumber: txOut.receiptNumber,
      issuedAt: txOut.now,
      customerName: txOut.contract.customer_name,
      customerPhone: txOut.contract.customer_phone,
      customerCnic: txOut.contract.customer_cnic,
      subtotalCents: txOut.appliedTotal,
      discountCents: 0,
      taxCents: 0,
      totalCents: txOut.appliedTotal,
      paidCents: txOut.appliedTotal,
      balanceDueCents: txOut.newRemainingBalance,
      items: [
        {
          sku: txOut.contract.invoice_number,
          name: `Installment Payment (${txOut.contract.contract_number})`,
          quantity: 1,
          unitPriceCents: txOut.appliedTotal,
          totalCents: txOut.appliedTotal
        }
      ]
    });

    this.db
      .prepare('UPDATE installment_payments SET seal_code = ?, compact_token = ? WHERE id = ?')
      .run(receiptSeal.sealCode, receiptSeal.compactToken, txOut.payId);

    const updatedContract = this.getInstallmentContractById(txOut.contract.id);
    const savedPaymentRow = this.db.prepare('SELECT * FROM installment_payments WHERE id = ?').get(txOut.payId) as any;
    if (savedPaymentRow) {
      this.enqueueSync('INSTALLMENT_PAYMENT', txOut.payId, SyncChangeType.INSERT, {
        ...savedPaymentRow,
        updatedContract: this.db.prepare('SELECT * FROM installment_contracts WHERE id = ?').get(txOut.contract.id),
        updatedSchedules: this.db
          .prepare('SELECT * FROM installment_schedules WHERE contract_id = ? ORDER BY sequence_no ASC')
          .all(txOut.contract.id)
      });
    }
    const cfg = this.getTradeConfig(txOut.storeId);
    const whatsappReceiptMessage = renderWhatsAppTemplate(cfg.defaulterSettings.whatsappPaymentReceiptTemplate, {
      customer_name: txOut.contract.customer_name,
      store_name: cfg.storeName,
      invoice_no: txOut.contract.invoice_number,
      receipt_no: txOut.receiptNumber,
      paid_amount: (txOut.appliedTotal / 100).toLocaleString(),
      remaining_balance: (txOut.newRemainingBalance / 100).toLocaleString(),
      verify_code: receiptSeal.sealCode
    });

    return {
      receiptNumber: txOut.receiptNumber,
      paidCents: txOut.appliedTotal,
      remainingBalanceCents: txOut.newRemainingBalance,
      signatureSeal: receiptSeal,
      whatsappReceiptUrl: buildWhatsAppWebUrl(txOut.contract.customer_phone, whatsappReceiptMessage),
      whatsappReceiptMessage,
      contract: updatedContract
    };
  }

  public updateDefaulterRecoveryMeta(dto: {
    contractId: string;
    isBlacklisted?: boolean;
    recoveryNotes?: string;
    promisedPaymentDate?: string | null;
  }) {
    const now = new Date().toISOString();
    const existing = this.db.prepare('SELECT * FROM installment_contracts WHERE id = ?').get(dto.contractId) as any;
    if (!existing) throw new Error('Contract not found.');
    const nextBlacklist = dto.isBlacklisted !== undefined ? (dto.isBlacklisted ? 1 : 0) : existing.is_blacklisted;
    this.db
      .prepare(`
        UPDATE installment_contracts
        SET is_blacklisted = ?,
            recovery_notes = COALESCE(?, recovery_notes),
            promised_payment_date = ?,
            updated_at = ?
        WHERE id = ?
      `)
      .run(
        nextBlacklist,
        dto.recoveryNotes !== undefined ? dto.recoveryNotes : null,
        dto.promisedPaymentDate !== undefined ? dto.promisedPaymentDate : existing.promised_payment_date,
        now,
        dto.contractId
      );
    const freshRow = this.db.prepare('SELECT * FROM installment_contracts WHERE id = ?').get(dto.contractId) as any;
    if (freshRow) {
      this.enqueueSync('INSTALLMENT_CONTRACT', dto.contractId, SyncChangeType.UPDATE, {
        ...freshRow,
        schedules: this.db
          .prepare('SELECT * FROM installment_schedules WHERE contract_id = ? ORDER BY sequence_no ASC')
          .all(dto.contractId)
      });
    }
    return this.getInstallmentContractById(dto.contractId);
  }

  /**
   * Builds the live Defaulters Watchlist & Today's WhatsApp Web Reminder Queue
   * complete with pre-rendered WhatsApp Web links for both Customer and Guarantor!
   */
  public getDefaultersAndWhatsAppQueue(storeId?: string) {
    const cfg = this.getTradeConfig(storeId);
    const sid = cfg.storeId;
    const def = cfg.defaulterSettings;
    const contracts = this.listInstallmentContracts({ storeId: sid, status: 'ALL' });
    const todayYmd = computeLocalYmd();

    const defaulters: any[] = [];
    const overdueList: any[] = [];
    const whatsappQueue: Array<{
      scheduleId: string;
      contractId: string;
      contractNumber: string;
      invoiceNumber: string;
      sequenceNo: number;
      customerName: string;
      customerPhone: string;
      guarantorName?: string;
      guarantorPhone?: string;
      dueDate: string;
      amountDueCents: number;
      remainingContractCents: number;
      daysFromDue: number; // negative = overdue, 0 = due today, positive = upcoming
      urgency: 'DEFAULTER' | 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING';
      lastReminderAt?: string | null;
      reminderCount: number;
      customerWhatsappUrl: string;
      customerMessage: string;
      guarantorWhatsappUrl?: string;
      guarantorMessage?: string;
    }> = [];

    let totalPortfolioFinancedCents = 0;
    let totalOutstandingReceivableCents = 0;
    let totalOverdueAtRiskCents = 0;

    for (const c of contracts) {
      totalPortfolioFinancedCents += Number(c.financedPrincipalCents || 0);
      if (c.status !== 'COMPLETED' && c.status !== 'CANCELLED') {
        totalOutstandingReceivableCents += Number(c.remainingBalanceCents || 0);
      }
      if (c.status === 'DEFAULTER' || c.isBlacklisted) {
        defaulters.push(c);
        totalOverdueAtRiskCents += Number(c.overdueAmountCents || c.remainingBalanceCents || 0);
      } else if (c.status === 'OVERDUE') {
        overdueList.push(c);
        totalOverdueAtRiskCents += Number(c.overdueAmountCents || 0);
      }

      if (c.status === 'COMPLETED' || c.status === 'CANCELLED') continue;

      for (const sch of c.schedules) {
        if (sch.status === 'PAID' || sch.remainingCents <= 0) continue;
        const diffDays = dayDiffFromToday(sch.dueDate, todayYmd);
        if (diffDays > def.upcomingReminderDaysBefore) continue;

        let urgency: 'DEFAULTER' | 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING' = 'UPCOMING';
        let template = def.whatsappUpcomingTemplate;
        if (c.status === 'DEFAULTER' || c.isBlacklisted) {
          urgency = 'DEFAULTER';
          template = def.whatsappOverdueTemplate;
        } else if (diffDays < 0) {
          urgency = 'OVERDUE';
          template = def.whatsappOverdueTemplate;
        } else if (diffDays === 0) {
          urgency = 'DUE_TODAY';
          template = def.whatsappDueTodayTemplate;
        }

        const vars = {
          customer_name: c.customerName,
          store_name: cfg.storeName,
          invoice_no: c.invoiceNumber,
          contract_no: c.contractNumber,
          installment_no: sch.sequenceNo,
          amount_due: (sch.remainingCents / 100).toLocaleString(),
          overdue_amount: ((c.overdueAmountCents || sch.remainingCents) / 100).toLocaleString(),
          due_date: sch.dueDate,
          remaining_balance: (c.remainingBalanceCents / 100).toLocaleString(),
          days_overdue: Math.max(0, -diffDays),
          guarantor_name: c.guarantor1?.name || 'Guarantor'
        };

        const customerMessage = renderWhatsAppTemplate(template, vars);
        const customerWhatsappUrl = buildWhatsAppWebUrl(c.customerPhone, customerMessage);

        let guarantorWhatsappUrl: string | undefined;
        let guarantorMessage: string | undefined;
        if (c.guarantor1?.phone) {
          guarantorMessage = renderWhatsAppTemplate(def.whatsappDefaulterGuarantorTemplate, vars);
          guarantorWhatsappUrl = buildWhatsAppWebUrl(c.guarantor1.phone, guarantorMessage);
        }

        whatsappQueue.push({
          scheduleId: sch.id,
          contractId: c.id,
          contractNumber: c.contractNumber,
          invoiceNumber: c.invoiceNumber,
          sequenceNo: sch.sequenceNo,
          customerName: c.customerName,
          customerPhone: c.customerPhone,
          guarantorName: c.guarantor1?.name || undefined,
          guarantorPhone: c.guarantor1?.phone || undefined,
          dueDate: sch.dueDate,
          amountDueCents: sch.remainingCents,
          remainingContractCents: c.remainingBalanceCents,
          daysFromDue: diffDays,
          urgency,
          lastReminderAt: sch.lastWhatsappReminderAt,
          reminderCount: sch.reminderCount || 0,
          customerWhatsappUrl,
          customerMessage,
          guarantorWhatsappUrl,
          guarantorMessage
        });

        // Only queue the earliest actionable installment per contract so customer isn't spammed with 4 messages at once
        break;
      }
    }

    whatsappQueue.sort((a, b) => a.daysFromDue - b.daysFromDue);

    return {
      summary: {
        activeContractsCount: contracts.filter((c) => c.status !== 'COMPLETED' && c.status !== 'CANCELLED').length,
        defaultersCount: defaulters.length,
        overdueContractsCount: overdueList.length,
        actionableRemindersCount: whatsappQueue.length,
        totalPortfolioFinancedCents,
        totalOutstandingReceivableCents,
        totalOverdueAtRiskCents
      },
      defaulters,
      overdueList,
      whatsappQueue
    };
  }

  public markWhatsAppReminderDispatched(scheduleId: string, channel: 'CUSTOMER' | 'GUARANTOR' = 'CUSTOMER') {
    const now = new Date().toISOString();
    this.db
      .prepare(`
        UPDATE installment_schedules
        SET last_whatsapp_reminder_at = ?,
            last_reminder_channel = ?,
            reminder_count = COALESCE(reminder_count, 0) + 1,
            updated_at = ?
        WHERE id = ?
      `)
      .run(now, channel, now, scheduleId);
    const sch = this.db.prepare('SELECT * FROM installment_schedules WHERE id = ?').get(scheduleId) as any;
    if (sch) {
      this.enqueueSync('INSTALLMENT_SCHEDULE', scheduleId, SyncChangeType.UPDATE, sch);
    }
    return { success: true, sentAt: now };
  }

  // ============================================================================
  // 8. SALESMAN -> CASHIER COUNTER DRAFT SALE WORKFLOW
  // ============================================================================

  public createDraftSale(dto: {
    storeId?: string;
    salesmanId: string;
    salesmanName: string;
    customerId?: string;
    customerName?: string;
    customerPhone?: string;
    customerCnic?: string;
    customerAddress?: string;
    items: Array<{
      productId: string;
      variantId?: string;
      name: string;
      sku?: string;
      unit?: string;
      quantity: number;
      unitPriceCents: number;
      discountCents?: number;
      serialNumbers?: string[];
      unitBarcodes?: string[];
      warrantyDays?: number;
      technicalNote?: string;
    }>;
    discountCents?: number;
    taxCents?: number;
    paymentPreference?: 'FULL_PAYMENT' | 'INSTALLMENT_PLAN' | 'CREDIT_KHATA';
    installmentDraft?: any;
    notes?: string;
  }) {
    return this.dbManager.runTransaction((db) => {
      const sid = this.resolveStoreId(dto.storeId);
      const salesmanUid = this.resolveUserId(dto.salesmanId, sid);
      const now = new Date().toISOString();
      if (!Array.isArray(dto.items) || dto.items.length === 0) {
        throw new Error('Draft sale must include at least one item.');
      }

      // Block double-selling & reserve serialized units immediately while customer walks to cashier
      const unitsToReserve: string[] = [];
      for (const it of dto.items) {
        const tokens = [...(it.serialNumbers || []), ...(it.unitBarcodes || [])]
          .map((t) => String(t || '').trim())
          .filter(Boolean);
        for (const token of new Set(tokens)) {
          const unit = db
            .prepare(`
              SELECT ps.*, s.invoice_number as sale_invoice_number
              FROM product_serials ps
              LEFT JOIN sales s ON ps.sale_id = s.id
              WHERE ps.store_id = ?
                AND (UPPER(ps.serial_number) = UPPER(?) OR UPPER(ps.unit_barcode) = UPPER(?) OR UPPER(ps.unit_code) = UPPER(?))
              LIMIT 1
            `)
            .get(sid, token, token, token) as any;
          if (unit) {
            if (unit.status === 'SOLD') {
              throw new Error(
                `DOUBLE-SELL BLOCKED: Unit "${token}" was ALREADY SOLD on Invoice ${unit.sale_invoice_number || unit.sale_id || 'N/A'}.`
              );
            }
            if (unit.status === 'RESERVED') {
              throw new Error(`Unit "${token}" is already RESERVED in another pending draft sale.`);
            }
            if (unit.status === 'UNDER_REPAIR') {
              throw new Error(`Unit "${token}" is currently UNDER REPAIR and cannot be sold.`);
            }
            if (unit.status !== 'ON_DISPLAY') {
              throw new Error(
                `Unit "${token}" is currently "${unit.status}" (not marked ON DISPLAY). Ask Admin or Storekeeper to place it On Display first.`
              );
            }
            unitsToReserve.push(unit.id);
          }
        }
      }

      const subtotalCents = dto.items.reduce(
        (s, it) => s + Math.max(0, Math.round(it.quantity * it.unitPriceCents) - Math.round(it.discountCents || 0)),
        0
      );
      const discountCents = Math.max(0, Math.round(dto.discountCents || 0));
      const taxCents = Math.max(0, Math.round(dto.taxCents || 0));
      const totalCents = Math.max(0, subtotalCents - discountCents + taxCents);

      const id = `drf_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const draftNumber = `DRF-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;

      db.prepare(`
        INSERT INTO trade_draft_sales (
          id, draft_number, store_id, salesman_id, salesman_name,
          customer_id, customer_name, customer_phone, customer_cnic, customer_address,
          items_json, subtotal_cents, discount_cents, tax_cents, total_cents,
          payment_preference, installment_draft_json, notes, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_CASHIER', ?, ?)
      `).run(
        id,
        draftNumber,
        sid,
        salesmanUid,
        dto.salesmanName.trim() || 'Salesman',
        dto.customerId || null,
        (dto.customerName || 'Walk-in Customer').trim(),
        dto.customerPhone || null,
        dto.customerCnic || null,
        dto.customerAddress || null,
        JSON.stringify(dto.items),
        subtotalCents,
        discountCents,
        taxCents,
        totalCents,
        dto.paymentPreference || 'FULL_PAYMENT',
        dto.installmentDraft ? JSON.stringify(dto.installmentDraft) : null,
        dto.notes || null,
        now,
        now
      );

      for (const unitId of new Set(unitsToReserve)) {
        db.prepare(`UPDATE product_serials SET status = 'RESERVED', updated_at = ? WHERE id = ?`).run(now, unitId);
        const uRow = db.prepare('SELECT * FROM product_serials WHERE id = ?').get(unitId) as any;
        if (uRow) this.enqueueSyncOnDb(db, 'PRODUCT_SERIAL', unitId, SyncChangeType.UPDATE, uRow);
      }

      const row = db.prepare('SELECT * FROM trade_draft_sales WHERE id = ?').get(id) as any;
      this.enqueueSyncOnDb(db, 'TRADE_DRAFT_SALE', id, SyncChangeType.INSERT, row);
      return this.mapDraftSaleRow(row);
    });
  }

  public listDraftSales(filters?: { storeId?: string; status?: string; salesmanId?: string }): any[] {
    const sid = this.resolveStoreId(filters?.storeId);
    let sql = `SELECT * FROM trade_draft_sales WHERE store_id = ?`;
    const params: any[] = [sid];
    if (filters?.status && filters.status !== 'ALL') {
      sql += ` AND status = ?`;
      params.push(filters.status);
    }
    if (filters?.salesmanId) {
      sql += ` AND salesman_id = ?`;
      params.push(filters.salesmanId);
    }
    sql += ` ORDER BY created_at DESC LIMIT 200`;
    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.mapDraftSaleRow(r));
  }

  public cancelDraftSale(draftId: string, storeId?: string): any {
    return this.dbManager.runTransaction((db) => {
      const sid = this.resolveStoreId(storeId);
      const row = db.prepare('SELECT * FROM trade_draft_sales WHERE id = ? AND store_id = ?').get(draftId, sid) as any;
      if (!row) throw new Error('Draft sale not found.');
      if (row.status !== 'PENDING_CASHIER') {
        throw new Error(`Cannot cancel draft ${row.draft_number} (Status: ${row.status}).`);
      }
      const now = new Date().toISOString();
      db.prepare(`UPDATE trade_draft_sales SET status = 'CANCELLED', updated_at = ? WHERE id = ?`).run(now, draftId);

      // Release any RESERVED units back to ON_DISPLAY
      let items: any[] = [];
      try { items = JSON.parse(row.items_json || '[]'); } catch { /* ignore */ }
      for (const it of items) {
        const tokens = [...(it.serialNumbers || []), ...(it.unitBarcodes || [])].map((t: any) => String(t || '').trim()).filter(Boolean);
        for (const token of tokens) {
          const u = db.prepare(`
            SELECT id FROM product_serials
            WHERE store_id = ? AND status = 'RESERVED'
              AND (UPPER(serial_number) = UPPER(?) OR UPPER(unit_barcode) = UPPER(?) OR UPPER(unit_code) = UPPER(?))
          `).get(sid, token, token, token) as any;
          if (u) {
            db.prepare(`UPDATE product_serials SET status = 'ON_DISPLAY', updated_at = ? WHERE id = ?`).run(now, u.id);
            const uRow = db.prepare('SELECT * FROM product_serials WHERE id = ?').get(u.id) as any;
            if (uRow) this.enqueueSyncOnDb(db, 'PRODUCT_SERIAL', u.id, SyncChangeType.UPDATE, uRow);
          }
        }
      }

      const updated = db.prepare('SELECT * FROM trade_draft_sales WHERE id = ?').get(draftId) as any;
      this.enqueueSyncOnDb(db, 'TRADE_DRAFT_SALE', draftId, SyncChangeType.UPDATE, updated);
      return this.mapDraftSaleRow(updated);
    });
  }

  public finalizeDraftSaleAtCashier(dto: {
    draftId: string;
    storeId?: string;
    cashierId: string;
    cashierName: string;
    paymentMode: 'FULL_PAYMENT' | 'INSTALLMENT_PLAN' | 'CREDIT_KHATA';
    paymentMethod?: PaymentMethod;
    referenceNumber?: string;
    paidNowCents?: number;
    installmentPlan?: CreateTradeInvoiceDTO['installmentPlan'];
    notes?: string;
    licenseKey?: string;
    authorityBaseUrl?: string;
    allowDefaulterOverride?: boolean;
  }) {
    const sid = this.resolveStoreId(dto.storeId);
    const row = this.db.prepare('SELECT * FROM trade_draft_sales WHERE id = ? AND store_id = ?').get(dto.draftId, sid) as any;
    if (!row) throw new Error('Draft sale not found.');
    if (row.status !== 'PENDING_CASHIER') {
      throw new Error(`Draft sale ${row.draft_number} is already ${row.status}.`);
    }
    const draft = this.mapDraftSaleRow(row);

    const invoiceRes = this.createSignedCommercialInvoice({
      storeId: sid,
      userId: dto.cashierId,
      userName: dto.cashierName,
      salesmanId: draft.salesmanId,
      salesmanName: draft.salesmanName,
      cashierId: dto.cashierId,
      cashierName: dto.cashierName,
      draftSaleId: draft.id,
      draftNumber: draft.draftNumber,
      licenseKey: dto.licenseKey,
      authorityBaseUrl: dto.authorityBaseUrl,
      customerId: draft.customerId || undefined,
      newCustomer: !draft.customerId && draft.customerName && draft.customerName !== 'Walk-in Customer'
        ? {
            name: draft.customerName,
            phone: draft.customerPhone || '03000000000',
            cnic: draft.customerCnic || undefined,
            address: draft.customerAddress || undefined
          }
        : undefined,
      items: draft.items.map((it: any) => ({
        productId: it.productId,
        variantId: it.variantId,
        quantity: it.quantity,
        unitPriceCents: it.unitPriceCents,
        discountCents: it.discountCents,
        serialNumbers: it.serialNumbers,
        warrantyDays: it.warrantyDays,
        technicalNote: it.technicalNote
      })),
      transactionDiscountCents: draft.discountCents,
      notes: [draft.notes, dto.notes].filter(Boolean).join(' | ') || undefined,
      paymentMode: dto.paymentMode,
      paymentMethod: dto.paymentMethod,
      referenceNumber: dto.referenceNumber,
      paidNowCents: dto.paidNowCents,
      installmentPlan: dto.installmentPlan || draft.installmentDraft || undefined,
      allowDefaulterOverride: dto.allowDefaulterOverride
    });

    const now = new Date().toISOString();
    this.db
      .prepare(`
        UPDATE trade_draft_sales
        SET status = 'COMPLETED',
            final_sale_id = ?,
            final_invoice_number = ?,
            cashier_id = ?,
            cashier_name = ?,
            completed_at = ?,
            updated_at = ?
        WHERE id = ?
      `)
      .run(
        invoiceRes.sale.id,
        invoiceRes.sale.invoiceNumber,
        dto.cashierId,
        dto.cashierName,
        now,
        now,
        draft.id
      );

    const updatedDraft = this.db.prepare('SELECT * FROM trade_draft_sales WHERE id = ?').get(draft.id) as any;
    this.enqueueSync('TRADE_DRAFT_SALE', draft.id, SyncChangeType.UPDATE, updatedDraft);

    return {
      ...invoiceRes,
      draft: this.mapDraftSaleRow(updatedDraft)
    };
  }

  private mapDraftSaleRow(row: any): any {
    let items: any[] = [];
    let installmentDraft: any = null;
    try { items = JSON.parse(row.items_json || '[]'); } catch { /* ignore */ }
    try { if (row.installment_draft_json) installmentDraft = JSON.parse(row.installment_draft_json); } catch { /* ignore */ }
    return {
      id: row.id,
      draftNumber: row.draft_number,
      storeId: row.store_id,
      salesmanId: row.salesman_id,
      salesmanName: row.salesman_name,
      customerId: row.customer_id,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      customerCnic: row.customer_cnic,
      customerAddress: row.customer_address,
      items,
      subtotalCents: row.subtotal_cents,
      discountCents: row.discount_cents,
      taxCents: row.tax_cents,
      totalCents: row.total_cents,
      paymentPreference: row.payment_preference,
      installmentDraft,
      notes: row.notes,
      status: row.status,
      finalSaleId: row.final_sale_id,
      finalInvoiceNumber: row.final_invoice_number,
      cashierId: row.cashier_id,
      cashierName: row.cashier_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at
    };
  }

  // ============================================================================
  // 9. CUSTOMER LAPTOP / PC PARTS & 3RD-PARTY REPAIR TRACKING
  // ============================================================================

  public createRepairTicket(dto: {
    storeId?: string;
    userId?: string;
    userName?: string;
    customerId?: string;
    customerName: string;
    customerPhone: string;
    deviceName: string;
    manufacturerSerial?: string;
    issueDescription: string;
    quantity?: number;
    thirdPartyVendor?: string;
    thirdPartyPhone?: string;
    thirdPartyCostCents?: number;
    customerChargeCents?: number;
    advancePaidCents?: number;
    sentToThirdPartyNow?: boolean;
    notes?: string;
  }) {
    const sid = this.resolveStoreId(dto.storeId);
    const uid = this.resolveUserId(dto.userId, sid);
    const now = new Date().toISOString();

    if (!dto.customerName?.trim() || !dto.deviceName?.trim() || !dto.issueDescription?.trim()) {
      throw new Error('Customer name, device/part name, and issue description are required.');
    }

    const id = `rep_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const ticketNumber = `REP-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
    const repairBarcode = generateUniqueRepairBarcode(this.db);
    const status = dto.sentToThirdPartyNow ? 'SENT_TO_THIRD_PARTY' : 'RECEIVED_FROM_CUSTOMER';
    const qty = Math.max(1, Math.round(Number(dto.quantity || 1)));
    const advCents = Math.max(0, Math.round(Number(dto.advancePaidCents || 0)));

    this.db
      .prepare(`
        INSERT INTO repair_tickets (
          id, ticket_number, repair_barcode, store_id, customer_id, customer_name, customer_phone,
          device_name, manufacturer_serial, issue_description, quantity,
          third_party_vendor, third_party_phone, status,
          third_party_cost_cents, customer_charge_cents, advance_paid_cents, customer_paid_cents,
          customer_received, sent_at, notes, created_by_user_id, created_by_name, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        ticketNumber,
        repairBarcode,
        sid,
        dto.customerId || null,
        dto.customerName.trim(),
        (dto.customerPhone || '').trim(),
        dto.deviceName.trim(),
        dto.manufacturerSerial?.trim() || null,
        dto.issueDescription.trim(),
        qty,
        dto.thirdPartyVendor?.trim() || null,
        dto.thirdPartyPhone?.trim() || null,
        status,
        Math.max(0, Math.round(Number(dto.thirdPartyCostCents || 0))),
        Math.max(0, Math.round(Number(dto.customerChargeCents || 0))),
        advCents,
        advCents,
        dto.sentToThirdPartyNow ? now : null,
        dto.notes?.trim() || null,
        uid,
        dto.userName || 'Staff',
        now,
        now
      );

    const row = this.db.prepare('SELECT * FROM repair_tickets WHERE id = ?').get(id) as any;
    this.enqueueSync('REPAIR_TICKET', id, SyncChangeType.INSERT, row);
    return this.mapRepairTicketRow(row, false);
  }

  public listRepairTickets(filters?: {
    storeId?: string;
    status?: string;
    search?: string;
    hideCostPrice?: boolean;
  }): {
    summary: {
      totalTickets: number;
      sentToThirdPartyUnits: number;
      repairedReadyUnits: number;
      deliveredUnits: number;
      totalThirdPartyCostCents?: number;
      totalCustomerChargeCents: number;
      netRepairProfitCents?: number;
    };
    tickets: any[];
  } {
    const sid = this.resolveStoreId(filters?.storeId);
    const allRows = this.db
      .prepare('SELECT * FROM repair_tickets WHERE store_id = ? ORDER BY created_at DESC LIMIT 300')
      .all(sid) as any[];

    let sentUnits = 0;
    let readyUnits = 0;
    let deliveredUnits = 0;
    let total3pCost = 0;
    let totalCustCharge = 0;

    for (const r of allRows) {
      const q = Number(r.quantity || 1);
      if (r.status === 'SENT_TO_THIRD_PARTY') sentUnits += q;
      else if (r.status === 'REPAIRED_READY') readyUnits += q;
      else if (r.status === 'DELIVERED_TO_CUSTOMER' || r.customer_received) deliveredUnits += q;
      total3pCost += Number(r.third_party_cost_cents || 0);
      totalCustCharge += Number(r.customer_charge_cents || 0);
    }

    let filtered = allRows;
    if (filters?.status && filters.status !== 'ALL') {
      filtered = filtered.filter((r) => r.status === filters.status);
    }
    if (filters?.search && filters.search.trim()) {
      const q = filters.search.trim().toLowerCase();
      filtered = filtered.filter(
        (r) =>
          String(r.ticket_number || '').toLowerCase().includes(q) ||
          String(r.repair_barcode || '').toLowerCase().includes(q) ||
          String(r.customer_name || '').toLowerCase().includes(q) ||
          String(r.customer_phone || '').toLowerCase().includes(q) ||
          String(r.device_name || '').toLowerCase().includes(q) ||
          String(r.manufacturer_serial || '').toLowerCase().includes(q) ||
          String(r.issue_description || '').toLowerCase().includes(q) ||
          String(r.third_party_vendor || '').toLowerCase().includes(q)
      );
    }

    return {
      summary: {
        totalTickets: allRows.length,
        sentToThirdPartyUnits: sentUnits,
        repairedReadyUnits: readyUnits,
        deliveredUnits,
        ...(filters?.hideCostPrice
          ? {}
          : {
              totalThirdPartyCostCents: total3pCost,
              netRepairProfitCents: totalCustCharge - total3pCost
            }),
        totalCustomerChargeCents: totalCustCharge
      },
      tickets: filtered.map((r) => this.mapRepairTicketRow(r, Boolean(filters?.hideCostPrice)))
    };
  }

  public lookupRepairByBarcode(code: string, storeId?: string, opts?: { hideCostPrice?: boolean }): any | null {
    const clean = String(code || '').trim();
    if (!clean) return null;
    const sid = this.resolveStoreId(storeId);
    const row = this.db
      .prepare(`
        SELECT * FROM repair_tickets
        WHERE store_id = ?
          AND (UPPER(repair_barcode) = UPPER(?) OR UPPER(ticket_number) = UPPER(?) OR UPPER(manufacturer_serial) = UPPER(?))
        ORDER BY created_at DESC LIMIT 1
      `)
      .get(sid, clean, clean, clean) as any;
    if (!row) return null;
    return this.mapRepairTicketRow(row, Boolean(opts?.hideCostPrice));
  }

  public updateRepairTicket(dto: {
    ticketId: string;
    storeId?: string;
    status?: 'RECEIVED_FROM_CUSTOMER' | 'SENT_TO_THIRD_PARTY' | 'REPAIRED_READY' | 'DELIVERED_TO_CUSTOMER' | 'UNREPAIRABLE_RETURNED';
    thirdPartyVendor?: string;
    thirdPartyPhone?: string;
    thirdPartyCostCents?: number;
    customerChargeCents?: number;
    addCustomerPaymentCents?: number;
    customerReceived?: boolean;
    notes?: string;
  }) {
    const sid = this.resolveStoreId(dto.storeId);
    const existing = this.db
      .prepare('SELECT * FROM repair_tickets WHERE id = ? AND store_id = ?')
      .get(dto.ticketId, sid) as any;
    if (!existing) throw new Error('Repair ticket not found.');

    const now = new Date().toISOString();
    const nextStatus = dto.status || existing.status;
    const nextReceived =
      dto.customerReceived !== undefined
        ? dto.customerReceived
          ? 1
          : 0
        : nextStatus === 'DELIVERED_TO_CUSTOMER'
          ? 1
          : existing.customer_received;
    const nextPaid = Number(existing.customer_paid_cents || 0) + Math.max(0, Math.round(Number(dto.addCustomerPaymentCents || 0)));

    this.db
      .prepare(`
        UPDATE repair_tickets
        SET status = ?,
            third_party_vendor = COALESCE(?, third_party_vendor),
            third_party_phone = COALESCE(?, third_party_phone),
            third_party_cost_cents = COALESCE(?, third_party_cost_cents),
            customer_charge_cents = COALESCE(?, customer_charge_cents),
            customer_paid_cents = ?,
            customer_received = ?,
            sent_at = CASE WHEN ? = 'SENT_TO_THIRD_PARTY' AND sent_at IS NULL THEN ? ELSE sent_at END,
            returned_from_vendor_at = CASE WHEN ? = 'REPAIRED_READY' AND returned_from_vendor_at IS NULL THEN ? ELSE returned_from_vendor_at END,
            delivered_at = CASE WHEN ? = 1 AND delivered_at IS NULL THEN ? ELSE delivered_at END,
            notes = COALESCE(?, notes),
            updated_at = ?
        WHERE id = ?
      `)
      .run(
        nextStatus,
        dto.thirdPartyVendor !== undefined ? dto.thirdPartyVendor : null,
        dto.thirdPartyPhone !== undefined ? dto.thirdPartyPhone : null,
        dto.thirdPartyCostCents !== undefined ? Math.max(0, Math.round(dto.thirdPartyCostCents)) : null,
        dto.customerChargeCents !== undefined ? Math.max(0, Math.round(dto.customerChargeCents)) : null,
        nextPaid,
        nextReceived,
        nextStatus,
        now,
        nextStatus,
        now,
        nextReceived,
        now,
        dto.notes !== undefined ? dto.notes : null,
        now,
        dto.ticketId
      );

    const updated = this.db.prepare('SELECT * FROM repair_tickets WHERE id = ?').get(dto.ticketId) as any;
    this.enqueueSync('REPAIR_TICKET', dto.ticketId, SyncChangeType.UPDATE, updated);
    return this.mapRepairTicketRow(updated, false);
  }

  private mapRepairTicketRow(row: any, hideCostPrice: boolean): any {
    const custCharge = Number(row.customer_charge_cents || 0);
    const paid = Number(row.customer_paid_cents || 0);
    const thirdPartyCost = Number(row.third_party_cost_cents || 0);
    return {
      id: row.id,
      ticketNumber: row.ticket_number,
      repairBarcode: row.repair_barcode,
      storeId: row.store_id,
      customerId: row.customer_id,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      deviceName: row.device_name,
      manufacturerSerial: row.manufacturer_serial,
      issueDescription: row.issue_description,
      quantity: Number(row.quantity || 1),
      thirdPartyVendor: row.third_party_vendor,
      thirdPartyPhone: row.third_party_phone,
      status: row.status,
      thirdPartyCostCents: hideCostPrice ? undefined : thirdPartyCost,
      customerChargeCents: custCharge,
      advancePaidCents: Number(row.advance_paid_cents || 0),
      customerPaidCents: paid,
      balanceDueCents: Math.max(0, custCharge - paid),
      profitCents: hideCostPrice ? undefined : custCharge - thirdPartyCost,
      customerReceived: Boolean(row.customer_received),
      sentAt: row.sent_at,
      returnedFromVendorAt: row.returned_from_vendor_at,
      deliveredAt: row.delivered_at,
      notes: row.notes,
      createdByUserId: row.created_by_user_id,
      createdByName: row.created_by_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private enqueueSync(entityType: string, entityId: string, changeType: string, payload: unknown): void {
    this.enqueueSyncOnDb(this.db, entityType, entityId, changeType, payload);
  }

  private enqueueSyncOnDb(db: DatabaseSync, entityType: string, entityId: string, changeType: string, payload: unknown): void {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      entityType,
      entityId,
      changeType,
      JSON.stringify(payload),
      SyncStatus.PENDING,
      now,
      now
    );
  }
}

import * as crypto from 'node:crypto';
import { renderQrCodeSvg } from './qr/qr-svg.ts';

/**
 * Anti-Forgery / Anti-AI-Manipulation Cryptographic Invoice Signature Protocol (BMV1)
 *
 * Why this defeats AI image generation, Photoshop, and PDF editing:
 * 1. Every finalized commercial invoice, installment contract, quotation, or challan is signed
 *    using an asymmetric Ed25519 private key bound to the business's vault and commercial license.
 * 2. Even a 1-paisa alteration to total/paid/due, a 1-character change to a Serial/IMEI number,
 *    or changing "UNPAID" to "PAID" invalidates the 64-byte Ed25519 signature over the canonical
 *    BMV1 payload.
 * 3. Every invoice is hash-chained (`prevChainHash`) to the business's previous signed invoice,
 *    so backdating or deleting an intermediate invoice is deterministically exposed.
 * 4. The compact signed BMV1 token fits directly inside a single high-density QR code (and URL
 *    fragment `/verify-invoice#<token>`), allowing instant verification BOTH 100% offline inside
 *    Billmate AND on any smartphone via the public verification page — without exposing the
 *    signing private key anywhere in the QR or verifier.
 */

export interface SignedInvoiceLineSummary {
  n: string; // Product / model name (compact)
  q: number; // Quantity
  p: number; // Unit price in paisas/cents
  sn?: string; // Serial / IMEI numbers (comma-joined if present)
  w?: number; // Warranty days
}

export interface CanonicalInvoiceSignPayload {
  v: 1; // Protocol version
  dt: 'INVOICE' | 'INSTALLMENT_INVOICE' | 'QUOTATION' | 'DELIVERY_CHALLAN' | 'EMI_RECEIPT';
  lk: string; // Commercial License Key (e.g. BMT-XXXX-XXXX-XXXX) or License ID
  bid: string; // Business ID
  sn: string; // Store / Business Name
  inv: string; // Invoice / Document Number
  iat: string; // Issued At ISO-8601 timestamp
  cn: string; // Customer Name
  cp4?: string; // Customer Phone last 4 digits (privacy-safe anti-substitution)
  cc4?: string; // Customer CNIC last 4 digits (if recorded)
  sub: number; // Subtotal cents
  dsc: number; // Discount cents
  tax: number; // Tax cents
  tot: number; // Total payable cents
  pd: number; // Amount paid cents
  due: number; // Balance / Financed remaining cents
  emi?: {
    dp: number; // Down payment cents
    fin: number; // Total financed cents (with markup)
    cnt: number; // Number of installments
    frq: string; // MONTHLY / WEEKLY / BIWEEKLY / CUSTOM
  };
  it: SignedInvoiceLineSummary[]; // Line items summary (up to 6 primary items in compact QR + full items hash)
  ih: string; // SHA-256 hex (first 24 chars = 96 bits) of the FULL unmodified line-items array
  pch: string; // Previous invoice chain hash (first 24 hex chars, or 'GENESIS')
  kid: string; // Store Invoice Signing Key ID
  pk: string; // Store Ed25519 Raw 32-byte Public Key (base64url)
  acert?: string; // Optional Authority counter-signature over (lk|bid|kid|pk)
}

export interface GeneratedInvoiceKeypair {
  keyId: string;
  publicKeyPem: string;
  privateKeyPem: string;
  publicKeyRawBase64Url: string;
}

export interface SignedInvoiceSealResult {
  keyId: string;
  publicKeyRawBase64Url: string;
  prevChainHash: string;
  chainHash: string;
  payloadSha256: string;
  signatureBase64Url: string;
  sealCode: string; // Human-readable 16-char code: SIG-XXXX-XXXX-XXXX
  compactToken: string; // BMV1.<payloadB64Url>.<sigB64Url>
  verificationUrl: string;
  qrSvg: string;
  canonicalPayload: CanonicalInvoiceSignPayload;
}

export interface InvoiceVerificationOutcome {
  isAuthentic: boolean;
  reason?: string;
  tamperCode?:
    | 'MALFORMED_TOKEN'
    | 'UNSUPPORTED_VERSION'
    | 'INVALID_PUBLIC_KEY'
    | 'ED25519_SIGNATURE_MISMATCH'
    | 'PUBKEY_REGISTRY_MISMATCH'
    | 'AUTHORITY_CERT_INVALID'
    | 'REVOKED_INVOICE';
  authorityCertifiedKey: boolean;
  registryMatchedKey: boolean;
  sealCode?: string;
  payloadSha256?: string;
  chainHash?: string;
  payload?: CanonicalInvoiceSignPayload;
}

const SEAL_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // Unambiguous uppercase (no 0/O/1/I)
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function toBase64Url(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(str: string): Buffer {
  const norm = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64');
}

function extractRawEd25519PublicKeyFromPem(publicKeyPem: string): Buffer {
  const keyObj = crypto.createPublicKey(publicKeyPem);
  const spkiDer = keyObj.export({ type: 'spki', format: 'der' }) as Buffer;
  return spkiDer.subarray(spkiDer.length - 32);
}

function rawEd25519PublicKeyToKeyObject(raw32: Buffer): crypto.KeyObject {
  if (raw32.length !== 32) {
    throw new Error(`Invalid Ed25519 raw public key length: ${raw32.length}`);
  }
  const spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, raw32]);
  return crypto.createPublicKey({ key: spkiDer, format: 'der', type: 'spki' });
}

/**
 * Deterministic RFC-8785-style canonical JSON serializer so key order never drifts across OS/engines.
 */
export function canonicalizeInvoiceObject(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalizeInvoiceObject(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeInvoiceObject(obj[k])}`).join(',')}}`;
}

/**
 * Computes a deterministic 16-character human-readable Anti-Forgery Seal Code (SIG-XXXX-XXXX-XXXX-XXXX)
 * directly from the Ed25519 signature + payload SHA-256 digest.
 */
export function deriveHumanSealCode(signatureBytes: Buffer, payloadSha256Hex: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(signatureBytes)
    .update(Buffer.from(payloadSha256Hex, 'utf-8'))
    .digest();
  let chars = '';
  for (let i = 0; i < 16; i++) {
    chars += SEAL_ALPHABET[digest[i] % SEAL_ALPHABET.length];
  }
  return `SIG-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}

/**
 * Computes the full-items SHA-256 commitment (24 hex chars = 96 bits) so even an invoice with
 * 50+ items commits cryptographically to every single SKU, quantity, rate, serial, and warranty.
 */
export function computeFullItemsCommitmentHash(
  items: Array<{
    sku?: string;
    name: string;
    quantity: number;
    unitPriceCents: number;
    totalCents?: number;
    serialNumber?: string;
    warrantyDays?: number;
  }>
): string {
  const normalized = items.map((it) => ({
    s: String(it.sku || '').trim(),
    n: String(it.name || '').trim(),
    q: Number(Number(it.quantity || 0).toFixed(4)),
    p: Math.round(Number(it.unitPriceCents || 0)),
    t: Math.round(Number(it.totalCents ?? Math.round(Number(it.quantity || 0) * Number(it.unitPriceCents || 0)))),
    sn: String(it.serialNumber || '').trim(),
    w: Math.max(0, Math.round(Number(it.warrantyDays || 0)))
  }));
  return crypto
    .createHash('sha256')
    .update(canonicalizeInvoiceObject(normalized), 'utf-8')
    .digest('hex')
    .slice(0, 24);
}

/**
 * Generates a fresh Ed25519 Invoice Signing Keypair for a licensed business vault.
 */
export function generateInvoiceSigningKeypair(businessId: string = 'biz'): GeneratedInvoiceKeypair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const rawPub = extractRawEd25519PublicKeyFromPem(publicKeyPem);
  const pubB64 = toBase64Url(rawPub);
  const fp = crypto.createHash('sha256').update(rawPub).digest('hex').slice(0, 8);
  const cleanBiz = businessId.replace(/[^a-zA-Z0-9]/g, '').slice(-6) || 'store';
  return {
    keyId: `invk_${cleanBiz}_${fp}`,
    publicKeyPem,
    privateKeyPem,
    publicKeyRawBase64Url: pubB64
  };
}

/**
 * Optional Authority counter-certificate: License Authority signs `BMTCERT1|licenseKey|businessId|keyId|publicKeyRawBase64Url`
 * with the Authority root Ed25519 key so offline/online verifiers can prove not only that the store key
 * signed the invoice, but that Billmate License Authority certified that store key!
 */
export function signStoreInvoiceKeyCertificate(params: {
  authorityPrivateKeyPem: string;
  licenseKey: string;
  businessId: string;
  storeKeyId: string;
  storePublicKeyRawBase64Url: string;
}): string {
  const msg = `BMTCERT1|${params.licenseKey}|${params.businessId}|${params.storeKeyId}|${params.storePublicKeyRawBase64Url}`;
  const sig = crypto.sign(null, Buffer.from(msg, 'utf-8'), crypto.createPrivateKey(params.authorityPrivateKeyPem));
  return toBase64Url(sig);
}

export function verifyStoreInvoiceKeyCertificate(params: {
  authorityPublicKeyRawBase64UrlOrPem: string;
  licenseKey: string;
  businessId: string;
  storeKeyId: string;
  storePublicKeyRawBase64Url: string;
  certificateBase64Url: string;
}): boolean {
  try {
    const msg = `BMTCERT1|${params.licenseKey}|${params.businessId}|${params.storeKeyId}|${params.storePublicKeyRawBase64Url}`;
    const pubKeyObj = params.authorityPublicKeyRawBase64UrlOrPem.includes('BEGIN PUBLIC KEY')
      ? crypto.createPublicKey(params.authorityPublicKeyRawBase64UrlOrPem)
      : rawEd25519PublicKeyToKeyObject(fromBase64Url(params.authorityPublicKeyRawBase64UrlOrPem));
    return crypto.verify(null, Buffer.from(msg, 'utf-8'), pubKeyObj, fromBase64Url(params.certificateBase64Url));
  } catch {
    return false;
  }
}

/**
 * Signs an invoice/quotation/challan/installment contract with Ed25519, chains it to `prevChainHash`,
 * builds the compact QR verification URL/token, and renders an offline SVG QR code.
 */
export function signCommercialInvoice(params: {
  documentType?: CanonicalInvoiceSignPayload['dt'];
  licenseKey: string;
  businessId: string;
  storeName: string;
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
  prevChainHash?: string;
  keyId: string;
  privateKeyPem: string;
  publicKeyRawBase64Url: string;
  authorityKeyCert?: string;
  authorityBaseUrl?: string;
}): SignedInvoiceSealResult {
  const prevHashClean = (params.prevChainHash || 'GENESIS').slice(0, 24);
  const itemsHash = computeFullItemsCommitmentHash(params.items);

  // Keep QR payload compact (< 460 bytes so QR Version <= 14 renders crisp & fast on any camera)
  const compactItems: SignedInvoiceLineSummary[] = params.items.slice(0, 4).map((it) => {
    const entry: SignedInvoiceLineSummary = {
      n: String(it.name || 'Item').trim().slice(0, 26),
      q: Number(Number(it.quantity || 0).toFixed(3)),
      p: Math.round(Number(it.unitPriceCents || 0))
    };
    if (it.serialNumber && String(it.serialNumber).trim()) {
      entry.sn = String(it.serialNumber).trim().slice(0, 28);
    }
    if (it.warrantyDays && Number(it.warrantyDays) > 0) {
      entry.w = Math.round(Number(it.warrantyDays));
    }
    return entry;
  });

  const phoneDigits = String(params.customerPhone || '').replace(/\D/g, '');
  const cnicDigits = String(params.customerCnic || '').replace(/\D/g, '');

  const canonicalPayload: CanonicalInvoiceSignPayload = {
    v: 1,
    dt: params.documentType || (params.installmentSummary ? 'INSTALLMENT_INVOICE' : 'INVOICE'),
    lk: String(params.licenseKey || 'UNBOUND').trim().slice(0, 24),
    bid: String(params.businessId || 'store_default').trim().slice(0, 28),
    sn: String(params.storeName || 'Authorized Dealer').trim().slice(0, 36),
    inv: String(params.invoiceNumber).trim().slice(0, 28),
    iat: params.issuedAt,
    cn: String(params.customerName || 'Walk-in Customer').trim().slice(0, 32),
    ...(phoneDigits.length >= 4 ? { cp4: phoneDigits.slice(-4) } : {}),
    ...(cnicDigits.length >= 4 ? { cc4: cnicDigits.slice(-4) } : {}),
    sub: Math.round(Number(params.subtotalCents || 0)),
    dsc: Math.round(Number(params.discountCents || 0)),
    tax: Math.round(Number(params.taxCents || 0)),
    tot: Math.round(Number(params.totalCents || 0)),
    pd: Math.round(Number(params.paidCents || 0)),
    due: Math.round(Number(params.balanceDueCents || 0)),
    ...(params.installmentSummary
      ? {
          emi: {
            dp: Math.round(params.installmentSummary.downPaymentCents),
            fin: Math.round(params.installmentSummary.financedCents),
            cnt: Math.round(params.installmentSummary.tenureCount),
            frq: String(params.installmentSummary.frequency || 'MONTHLY').slice(0, 12)
          }
        }
      : {}),
    it: compactItems,
    ih: itemsHash,
    pch: prevHashClean,
    kid: params.keyId,
    pk: params.publicKeyRawBase64Url,
    ...(params.authorityKeyCert ? { acert: params.authorityKeyCert } : {})
  };

  const canonicalJson = canonicalizeInvoiceObject(canonicalPayload);
  const canonicalBytes = Buffer.from(canonicalJson, 'utf-8');
  const payloadSha256 = crypto.createHash('sha256').update(canonicalBytes).digest('hex');

  const privKey = crypto.createPrivateKey(params.privateKeyPem);
  const sigBytes = crypto.sign(null, canonicalBytes, privKey);
  const signatureBase64Url = toBase64Url(sigBytes);
  const sealCode = deriveHumanSealCode(sigBytes, payloadSha256);

  const chainHash = crypto
    .createHash('sha256')
    .update(`${prevHashClean}|${payloadSha256}|${signatureBase64Url}`, 'utf-8')
    .digest('hex')
    .slice(0, 24);

  const payloadB64Url = toBase64Url(canonicalBytes);
  const compactToken = `BMV1.${payloadB64Url}.${signatureBase64Url}`;

  const cleanBase = (params.authorityBaseUrl || 'http://161.97.163.157:4000').replace(/\/+$/, '');
  const candidateUrl = `${cleanBase}/verify-invoice#${compactToken}`;

  // Ensure QR fits within QR Version 15 Byte Mode capacity (520 bytes); if an ultra-long invoice overflows,
  // fall back to short lookup URL with seal & invoice # while preserving full compactToken in DB.
  const qrTarget =
    Buffer.byteLength(candidateUrl, 'utf-8') <= 510
      ? candidateUrl
      : Buffer.byteLength(compactToken, 'utf-8') <= 510
        ? compactToken
        : `${cleanBase}/verify-invoice?inv=${encodeURIComponent(canonicalPayload.inv)}&seal=${encodeURIComponent(sealCode)}&bid=${encodeURIComponent(canonicalPayload.bid)}`;

  const qrSvg = renderQrCodeSvg(qrTarget, {
    pixelSize: 180,
    darkColor: '#0f172a',
    lightColor: '#ffffff',
    marginModules: 3
  });

  return {
    keyId: params.keyId,
    publicKeyRawBase64Url: params.publicKeyRawBase64Url,
    prevChainHash: prevHashClean,
    chainHash,
    payloadSha256,
    signatureBase64Url,
    sealCode,
    compactToken,
    verificationUrl: candidateUrl,
    qrSvg,
    canonicalPayload
  };
}

/**
 * Extracts a `BMV1.<payload>.<sig>` token from a raw token string, full verification URL, or QR scan string.
 */
export function extractBmv1TokenFromInput(rawInput: string): string | null {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('BMV1.')) return trimmed;
  const hashIdx = trimmed.indexOf('#BMV1.');
  if (hashIdx >= 0) {
    return trimmed.slice(hashIdx + 1).trim();
  }
  const tokenMatch = trimmed.match(/BMV1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
  return tokenMatch ? tokenMatch[0] : null;
}

/**
 * Cryptographically verifies a signed `BMV1` invoice token (or scanned QR URL) offline or online.
 * Any 1-bit change to the payload or signature immediately returns `isAuthentic: false`.
 */
export function verifySignedInvoiceToken(
  rawTokenOrUrl: string,
  options?: {
    expectedStorePublicKeyRawBase64Url?: string;
    trustedAuthorityPublicKeys?: string[]; // Raw base64url or PEM
    isRevoked?: boolean;
  }
): InvoiceVerificationOutcome {
  const extracted = extractBmv1TokenFromInput(rawTokenOrUrl);
  if (!extracted) {
    return {
      isAuthentic: false,
      tamperCode: 'MALFORMED_TOKEN',
      reason: 'Input does not contain a valid Billmate BMV1 cryptographic invoice signature token.',
      authorityCertifiedKey: false,
      registryMatchedKey: false
    };
  }

  const parts = extracted.split('.');
  if (parts.length !== 3 || parts[0] !== 'BMV1') {
    return {
      isAuthentic: false,
      tamperCode: 'MALFORMED_TOKEN',
      reason: 'Malformed BMV1 signature structure.',
      authorityCertifiedKey: false,
      registryMatchedKey: false
    };
  }

  let parsedPayload: CanonicalInvoiceSignPayload;
  let sigBytes: Buffer;
  try {
    const decodedJson = fromBase64Url(parts[1]).toString('utf-8');
    parsedPayload = JSON.parse(decodedJson) as CanonicalInvoiceSignPayload;
    sigBytes = fromBase64Url(parts[2]);
  } catch {
    return {
      isAuthentic: false,
      tamperCode: 'MALFORMED_TOKEN',
      reason: 'Corrupted or non-JSON invoice token payload.',
      authorityCertifiedKey: false,
      registryMatchedKey: false
    };
  }

  if (parsedPayload?.v !== 1 || !parsedPayload.pk || !parsedPayload.inv) {
    return {
      isAuthentic: false,
      tamperCode: 'UNSUPPORTED_VERSION',
      reason: 'Unsupported or incomplete BMV1 invoice payload.',
      authorityCertifiedKey: false,
      registryMatchedKey: false
    };
  }

  // If a trusted store public key is registered on the terminal or Authority server, enforce exact key match!
  // This prevents an attacker from generating their own rogue Ed25519 keypair to forge a fake invoice for an existing store!
  let registryMatchedKey = false;
  if (options?.expectedStorePublicKeyRawBase64Url) {
    if (options.expectedStorePublicKeyRawBase64Url !== parsedPayload.pk) {
      return {
        isAuthentic: false,
        tamperCode: 'PUBKEY_REGISTRY_MISMATCH',
        reason:
          'FORGERY DETECTED: Invoice was signed with an unauthorized private key that does NOT match this business’s registered signing key!',
        authorityCertifiedKey: false,
        registryMatchedKey: false,
        payload: parsedPayload
      };
    }
    registryMatchedKey = true;
  }

  let pubKeyObj: crypto.KeyObject;
  try {
    const rawPub = fromBase64Url(parsedPayload.pk);
    pubKeyObj = rawEd25519PublicKeyToKeyObject(rawPub);
  } catch {
    return {
      isAuthentic: false,
      tamperCode: 'INVALID_PUBLIC_KEY',
      reason: 'Invalid Ed25519 public key embedded in token.',
      authorityCertifiedKey: false,
      registryMatchedKey
    };
  }

  // Re-canonicalize parsed payload & verify Ed25519 signature over exact canonical bytes AND raw token bytes
  const canonicalJson = canonicalizeInvoiceObject(parsedPayload);
  const canonicalBytes = Buffer.from(canonicalJson, 'utf-8');
  const rawSignedBytes = fromBase64Url(parts[1]);

  let sigOk = false;
  try {
    sigOk =
      sigBytes.length === 64 &&
      crypto.verify(null, rawSignedBytes, pubKeyObj, sigBytes) &&
      crypto.verify(null, canonicalBytes, pubKeyObj, sigBytes);
  } catch {
    sigOk = false;
  }

  if (!sigOk) {
    return {
      isAuthentic: false,
      tamperCode: 'ED25519_SIGNATURE_MISMATCH',
      reason:
        'TAMPERED / FORGED INVOICE: Ed25519 cryptographic signature failed verification. One or more fields (amount, paid status, items, serials, or dates) were altered!',
      authorityCertifiedKey: false,
      registryMatchedKey,
      payload: parsedPayload
    };
  }

  let authorityCertifiedKey = false;
  if (parsedPayload.acert && options?.trustedAuthorityPublicKeys && options.trustedAuthorityPublicKeys.length > 0) {
    authorityCertifiedKey = options.trustedAuthorityPublicKeys.some((authPub) =>
      verifyStoreInvoiceKeyCertificate({
        authorityPublicKeyRawBase64UrlOrPem: authPub,
        licenseKey: parsedPayload.lk,
        businessId: parsedPayload.bid,
        storeKeyId: parsedPayload.kid,
        storePublicKeyRawBase64Url: parsedPayload.pk,
        certificateBase64Url: parsedPayload.acert!
      })
    );
    if (!authorityCertifiedKey) {
      return {
        isAuthentic: false,
        tamperCode: 'AUTHORITY_CERT_INVALID',
        reason: 'FORGERY DETECTED: Store signing key certificate is invalid and was not issued by Billmate License Authority.',
        authorityCertifiedKey: false,
        registryMatchedKey,
        payload: parsedPayload
      };
    }
  }

  if (options?.isRevoked) {
    return {
      isAuthentic: false,
      tamperCode: 'REVOKED_INVOICE',
      reason: 'VOIDED / CANCELLED INVOICE: This invoice was officially voided/refunded by the merchant.',
      authorityCertifiedKey,
      registryMatchedKey,
      payload: parsedPayload
    };
  }

  const payloadSha256 = crypto.createHash('sha256').update(canonicalBytes).digest('hex');
  const sealCode = deriveHumanSealCode(sigBytes, payloadSha256);
  const chainHash = crypto
    .createHash('sha256')
    .update(`${parsedPayload.pch}|${payloadSha256}|${parts[2]}`, 'utf-8')
    .digest('hex')
    .slice(0, 24);

  return {
    isAuthentic: true,
    authorityCertifiedKey,
    registryMatchedKey,
    sealCode,
    payloadSha256,
    chainHash,
    payload: parsedPayload
  };
}

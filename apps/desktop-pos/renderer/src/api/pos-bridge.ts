import {
  CartEngine,
  Money,
  PaymentEngine,
  ShiftEngine,
  generateValidEan13Barcode
} from '../../../../../packages/domain/src/index.ts';
import {
  PaymentMethod,
  TaxType,
  DEFAULT_RECEIPT_TEMPLATE_CONFIG,
  getLicenseDefaultReceiptConfig,
  type CreateSaleDTO,
  type OpenShiftDTO,
  type CloseShiftDTO,
  type CashMovementDTO,
  type CustomerPaymentDTO
} from '../../../../../packages/shared-types/src/index.ts';

// ═══════════════════════════════════════════════════════════════════════════════
// DYNAMIC localStorage-backed data stores — ALL start empty.
// No hardcoded dummy data. Admin creates everything via onboarding + management UI.
// ═══════════════════════════════════════════════════════════════════════════════

// --- Active License & Store Resolvers ---
function getActiveLicenseId(): string {
  try {
    const raw = localStorage.getItem('billmate_license_artifact');
    if (raw) {
      const art = JSON.parse(raw);
      if (art?.payload?.license_id) return art.payload.license_id;
    }
  } catch { /* fallback */ }
  return 'license_default';
}

const PRODUCTION_CLOUD_AUTHORITY_URL = 'http://161.97.163.157:4000';

function getBrowserAuthorityUrl(): string {
  const stored = (localStorage.getItem('billmate_authority_url') || '').trim();
  if (!stored || /^https?:\/\/(localhost|127\.0\.0\.1)(:4000)?\/?$/i.test(stored)) {
    return PRODUCTION_CLOUD_AUTHORITY_URL;
  }
  return stored.replace(/\/+$/, '');
}

async function computeWebPbkdf2Pin(pin: string, saltHex: string): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const saltBytes = new Uint8Array(saltHex.match(/.{1,2}/g)!.map((b) => parseInt(b, 16)));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 10000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(bytes: number = 16): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function pushBrowserSyncEnvelopes(envelopes: Array<{ entityType: string; entityId: string; operation: string; payload: any }>): Promise<void> {
  try {
    const licId = getActiveLicenseId();
    if (!licId || licId === 'license_default') return;
    const storeId = getActiveStoreId();
    const deviceId = localStorage.getItem('billmate_device_id') || 'dev_browser';
    const syncToken = localStorage.getItem(`billmate_sync_token_${licId}`) || undefined;
    const now = new Date().toISOString();
    await fetch(`${getBrowserAuthorityUrl()}/api/v1/sync/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(syncToken ? { 'X-Billmate-Sync-Token': syncToken } : {})
      },
      body: JSON.stringify({
        licenseId: licId,
        storeId,
        originTerminalId: deviceId,
        syncToken,
        envelopes: envelopes.map((e, idx) => ({
          id: `env_web_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          originTerminalId: deviceId,
          originStoreId: storeId,
          licenseId: licId,
          entityType: e.entityType,
          entityId: e.entityId,
          changeType: e.operation,
          lamportTimestamp: Date.now(),
          payload: e.payload,
          createdAt: now
        }))
      })
    });
  } catch { /* offline browser fallback */ }
}

async function pullBrowserSyncEnvelopes(): Promise<void> {
  try {
    const licId = getActiveLicenseId();
    if (!licId || licId === 'license_default') return;
    const syncToken = localStorage.getItem(`billmate_sync_token_${licId}`) || '';
    const res = await fetch(
      `${getBrowserAuthorityUrl()}/api/v1/sync/pull?licenseId=${encodeURIComponent(licId)}&sinceSeq=0&limit=500`,
      { headers: syncToken ? { 'X-Billmate-Sync-Token': syncToken } : {} }
    );
    if (!res.ok) return;
    const json = await res.json();
    const envs = json?.data?.envelopes || [];
    if (!Array.isArray(envs) || envs.length === 0) return;

    const users = getStoredUsers(licId);
    let settings = getStoredSettings();
    let storeFound = false;

    for (const env of envs) {
      let p: any = env.payload;
      if (!p && env.payloadJson) {
        try { p = typeof env.payloadJson === 'string' ? JSON.parse(env.payloadJson) : env.payloadJson; } catch { continue; }
      }
      if (!p) continue;
      const op = env.changeType || env.operation;
      if (env.entityType === 'STORE') {
        storeFound = true;
        settings = {
          ...(settings || {}),
          storeId: p.id || p.storeId || getActiveStoreId(),
          licenseId: licId,
          name: p.name || settings?.name || 'My Store',
          code: p.code || settings?.code || 'STR-01',
          city: p.city || settings?.city || 'Lahore',
          phone: p.phone || settings?.phone || '',
          address: p.address || settings?.address || ''
        };
      } else if (env.entityType === 'STORE_SETTINGS') {
        storeFound = true;
        settings = { ...(settings || {}), ...p, licenseId: licId };
      } else if (env.entityType === 'USER') {
        const uid = p.id || env.entityId;
        if (op === 'DELETE' || p.isActive === false || p.is_active === 0) {
          const idx = users.findIndex((u: any) => u.id === uid);
          if (idx >= 0) users.splice(idx, 1);
        } else {
          const normalized = {
            id: uid,
            licenseId: licId,
            storeId: p.storeId || p.store_id || getActiveStoreId(),
            username: p.username,
            fullName: p.fullName || p.full_name,
            role: p.role || 'CASHIER',
            pinHash: p.pinHash || p.pin_hash,
            salt: p.salt,
            defaultPin: p.defaultPin,
            permissionsJson: p.permissionsJson || p.permissions_json
          };
          const idx = users.findIndex((u: any) => u.id === uid);
          if (idx >= 0) users[idx] = { ...users[idx], ...normalized };
          else users.push(normalized);
        }
      }
    }

    if (settings) saveStoredSettings(settings);
    if (users.length > 0) saveStoredUsers(users, licId);
    if ((storeFound || json?.data?.hasStoreConfigured) && users.length > 0) {
      localStorage.setItem(`billmate_pos_onboarding_complete_${licId}`, 'true');
    }
  } catch { /* offline */ }
}

function getActiveStoreId(): string {
  try {
    const raw = localStorage.getItem('billmate_license_artifact');
    if (raw) {
      const art = JSON.parse(raw);
      if (art?.payload?.business_id) return art.payload.business_id;
    }
    const settingsRaw = localStorage.getItem(`billmate_pos_store_settings_${getActiveLicenseId()}`);
    if (settingsRaw) {
      const s = JSON.parse(settingsRaw);
      if (s?.storeId) return s.storeId;
    }
  } catch { /* fallback */ }
  return 'store_default';
}

function getLicenseScopedKey(prefix: string, storeId?: string): string {
  const licId = getActiveLicenseId();
  const sid = storeId || getActiveStoreId();
  return `${prefix}_${licId}_${sid}`;
}

// --- Users (License Scoped) ---
function getStoredUsers(licenseId?: string): any[] {
  try {
    const licId = licenseId || getActiveLicenseId();
    const stored = localStorage.getItem(`billmate_pos_users_db_${licId}`);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch { /* fallback */ }
  return [];
}

function saveStoredUsers(users: any[], licenseId?: string) {
  try {
    const licId = licenseId || getActiveLicenseId();
    localStorage.setItem(`billmate_pos_users_db_${licId}`, JSON.stringify(users));
  } catch (e) {
    console.warn('LocalStorage save failed for users:', e);
  }
}

// --- Products (License & Store Scoped) ---
function getStoredProducts(storeId?: string): any[] {
  try {
    const key = getLicenseScopedKey('billmate_pos_products', storeId);
    const stored = localStorage.getItem(key);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch { /* fallback */ }
  return [];
}

function saveStoredProducts(products: any[], storeId?: string) {
  try {
    const key = getLicenseScopedKey('billmate_pos_products', storeId);
    localStorage.setItem(key, JSON.stringify(products));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('billmate:products-updated', { detail: { products, storeId: key } }));
    }
  } catch (e) {
    console.warn('LocalStorage save failed:', e);
  }
}

// --- Sizing Charts ---
function getStoredSizingCharts(): any[] {
  try {
    const stored = localStorage.getItem('billmate_pos_sizing_charts');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch { /* fallback */ }
  return [];
}

function saveStoredSizingCharts(charts: any[]) {
  try {
    localStorage.setItem('billmate_pos_sizing_charts', JSON.stringify(charts));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('billmate:sizing-updated', { detail: { charts } }));
    }
  } catch (e) {
    console.warn('LocalStorage save failed for sizing charts:', e);
  }
}

// --- Restaurant Floors ---
function getStoredFloors(): any[] {
  try {
    const stored = localStorage.getItem('billmate_pos_restaurant_floors');
    if (stored) return JSON.parse(stored);
  } catch { /* fallback */ }
  return [];
}
function saveStoredFloors(floors: any[]) {
  try { localStorage.setItem('billmate_pos_restaurant_floors', JSON.stringify(floors)); } catch { /* */ }
}

// --- Restaurant Tables ---
function getStoredTables(): any[] {
  try {
    const stored = localStorage.getItem('billmate_pos_restaurant_tables');
    if (stored) return JSON.parse(stored);
  } catch { /* fallback */ }
  return [];
}
function saveStoredTables(tables: any[]) {
  try { localStorage.setItem('billmate_pos_restaurant_tables', JSON.stringify(tables)); } catch { /* */ }
}

// --- KOT Orders ---
function getStoredKOTOrders(): any[] {
  try {
    const stored = localStorage.getItem('billmate_pos_kot_orders');
    if (stored) return JSON.parse(stored);
  } catch { /* fallback */ }
  return [];
}
function saveStoredKOTOrders(orders: any[]) {
  try { localStorage.setItem('billmate_pos_kot_orders', JSON.stringify(orders)); } catch { /* */ }
}

// --- Vendors ---
function getStoredVendors(): any[] {
  try {
    const stored = localStorage.getItem('billmate_pos_vendors');
    if (stored) return JSON.parse(stored);
  } catch { /* fallback */ }
  return [];
}
function saveStoredVendors(vendors: any[]) {
  try { localStorage.setItem('billmate_pos_vendors', JSON.stringify(vendors)); } catch { /* */ }
}

// --- Purchase Orders ---
function getStoredPurchaseOrders(): any[] {
  try {
    const stored = localStorage.getItem('billmate_pos_purchase_orders');
    if (stored) return JSON.parse(stored);
  } catch { /* fallback */ }
  return [];
}
function saveStoredPurchaseOrders(pos: any[]) {
  try { localStorage.setItem('billmate_pos_purchase_orders', JSON.stringify(pos)); } catch { /* */ }
}

// --- Sales History (License & Store Scoped) ---
function getStoredSales(storeId?: string): any[] {
  try {
    const key = getLicenseScopedKey('billmate_pos_sales', storeId);
    const stored = localStorage.getItem(key);
    if (stored) return JSON.parse(stored);
  } catch { /* fallback */ }
  return [];
}
function saveStoredSales(sales: any[], storeId?: string) {
  try {
    const key = getLicenseScopedKey('billmate_pos_sales', storeId);
    localStorage.setItem(key, JSON.stringify(sales));
  } catch { /* */ }
}

// --- Customers ---
function getStoredCustomers(): any[] {
  try {
    const stored = localStorage.getItem('billmate_pos_customers');
    if (stored) return JSON.parse(stored);
  } catch { /* fallback */ }
  return [];
}
function saveStoredCustomers(customers: any[]) {
  try { localStorage.setItem('billmate_pos_customers', JSON.stringify(customers)); } catch { /* */ }
}

// --- Categories ---
const DEFAULT_CATEGORIES = [
  { id: 'cat_general', name: 'General Merchandise', code: 'GEN' },
  { id: 'cat_grocery', name: 'Grocery & Supermarket', code: 'GROC' },
  { id: 'cat_beverages', name: 'Beverages & Drinks', code: 'BEV' },
  { id: 'cat_apparel', name: 'Apparel & Clothing', code: 'APP' },
  { id: 'cat_pharmacy', name: 'Pharmacy & Healthcare', code: 'PHARM' },
  { id: 'cat_electronics', name: 'Electronics & Accessories', code: 'ELEC' },
  { id: 'cat_restaurant', name: 'Food & Restaurant', code: 'FOOD' },
];

function getStoredCategories(): any[] {
  try {
    const stored = localStorage.getItem('billmate_pos_categories');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch { /* fallback */ }
  saveStoredCategories(DEFAULT_CATEGORIES);
  return DEFAULT_CATEGORIES;
}
function saveStoredCategories(cats: any[]) {
  try { localStorage.setItem('billmate_pos_categories', JSON.stringify(cats)); } catch { /* */ }
}

// --- Brands ---
const DEFAULT_BRANDS = [
  { id: 'brand_general', name: 'General / Store Brand' },
  { id: 'brand_local', name: 'Local Manufacturer' }
];

function getStoredBrands(): any[] {
  try {
    const stored = localStorage.getItem('billmate_pos_brands');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch { /* fallback */ }
  saveStoredBrands(DEFAULT_BRANDS);
  return DEFAULT_BRANDS;
}
function saveStoredBrands(brands: any[]) {
  try { localStorage.setItem('billmate_pos_brands', JSON.stringify(brands)); } catch { /* */ }
}

// --- Tax Rates ---
const DEFAULT_TAX_RATES = [
  { id: 'tax_exempt', name: 'Zero Tax / Exempt (0%)', rateBasisPoints: 0, taxType: TaxType.EXEMPT },
  { id: 'tax_standard', name: 'Standard GST (18%)', rateBasisPoints: 1800, taxType: TaxType.TAX_EXCLUSIVE },
  { id: 'tax_services', name: 'Services / Provincial (16%)', rateBasisPoints: 1600, taxType: TaxType.TAX_EXCLUSIVE },
  { id: 'tax_reduced', name: 'Tier-1 Retail (5%)', rateBasisPoints: 500, taxType: TaxType.TAX_EXCLUSIVE }
];

function getStoredTaxRates(): any[] {
  try {
    const stored = localStorage.getItem('billmate_pos_tax_rates');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch { /* fallback */ }
  saveStoredTaxRates(DEFAULT_TAX_RATES);
  return DEFAULT_TAX_RATES;
}
function saveStoredTaxRates(rates: any[]) {
  try { localStorage.setItem('billmate_pos_tax_rates', JSON.stringify(rates)); } catch { /* */ }
}

// --- Store Settings (License Scoped) ---
function getStoredSettings(): any {
  try {
    const licId = getActiveLicenseId();
    const stored = localStorage.getItem(`billmate_pos_store_settings_${licId}`);
    if (stored) return JSON.parse(stored);
  } catch { /* fallback */ }
  return null;
}
function saveStoredSettings(settings: any) {
  try {
    const licId = getActiveLicenseId();
    localStorage.setItem(`billmate_pos_store_settings_${licId}`, JSON.stringify(settings));
  } catch { /* */ }
}

// --- Inventory Movement Ledger ---
function getStoredMovements(): any[] {
  try {
    const key = getLicenseScopedKey('billmate_pos_inventory_movements');
    const stored = localStorage.getItem(key);
    if (stored) return JSON.parse(stored);
  } catch { /* fallback */ }
  return [];
}
function saveStoredMovements(movements: any[]) {
  try {
    const key = getLicenseScopedKey('billmate_pos_inventory_movements');
    localStorage.setItem(key, JSON.stringify(movements));
  } catch { /* */ }
}

// --- Customer Ledger ---
function getStoredCustomerLedger(): any[] {
  try {
    const key = getLicenseScopedKey('billmate_pos_customer_ledger');
    const stored = localStorage.getItem(key);
    if (stored) return JSON.parse(stored);
  } catch { /* fallback */ }
  return [];
}
function saveStoredCustomerLedger(entries: any[]) {
  try {
    const key = getLicenseScopedKey('billmate_pos_customer_ledger');
    localStorage.setItem(key, JSON.stringify(entries));
  } catch { /* */ }
}


function getStoredActiveShift(): any | null {
  try {
    const key = getLicenseScopedKey('billmate_pos_active_shift');
    const stored = localStorage.getItem(key);
    if (stored) return JSON.parse(stored);
  } catch { /* fallback */ }
  return null;
}

function saveStoredActiveShift(shift: any | null): void {
  try {
    const key = getLicenseScopedKey('billmate_pos_active_shift');
    if (shift) {
      localStorage.setItem(key, JSON.stringify(shift));
    } else {
      localStorage.removeItem(key);
    }
  } catch (e) {
    console.warn('LocalStorage save failed for shift:', e);
  }
}

function archiveShiftHistory(shift: any): void {
  try {
    const key = getLicenseScopedKey('billmate_pos_shift_history');
    const raw = localStorage.getItem(key);
    const history = raw ? JSON.parse(raw) : [];
    history.unshift(shift);
    localStorage.setItem(key, JSON.stringify(history.slice(0, 100)));
  } catch (e) {
    console.warn('LocalStorage save failed for shift history:', e);
  }
}

export const POSBridge = {
  onboarding: {
    getStatus: async () => {
      const win = window as any;
      if (win.billmateAPI?.onboarding?.getStatus) {
        return win.billmateAPI.onboarding.getStatus();
      }
      const licId = getActiveLicenseId();
      let flag = localStorage.getItem(`billmate_pos_onboarding_complete_${licId}`);
      let users = getStoredUsers(licId);
      if (flag !== 'true' || users.length === 0) {
        await pullBrowserSyncEnvelopes();
        flag = localStorage.getItem(`billmate_pos_onboarding_complete_${licId}`);
        users = getStoredUsers(licId);
      }
      return { isConfigured: flag === 'true' && users.length > 0, storeCount: flag === 'true' ? 1 : 0, userCount: users.length };
    },
    complete: async (payload: any) => {
      const win = window as any;
      if (win.billmateAPI?.onboarding?.complete) {
        return win.billmateAPI.onboarding.complete(payload);
      }

      const licId = getActiveLicenseId();
      const storeId = payload.storeId || getActiveStoreId() || `store_${Date.now()}`;
      const now = new Date().toISOString();

      const adminSalt = randomHex(16);
      const adminPinHash = await computeWebPbkdf2Pin((payload.adminPin || '0000').trim(), adminSalt);

      const adminUser = {
        id: `usr_admin_${Date.now()}`,
        licenseId: licId,
        username: (payload.adminUsername || 'admin').trim().toLowerCase(),
        fullName: (payload.adminFullName || 'Store Administrator').trim(),
        role: 'ADMIN',
        pinHash: adminPinHash,
        salt: adminSalt,
        defaultPin: (payload.adminPin || '0000').trim(),
        storeId
      };

      const users: any[] = [adminUser];
      const syncEnvelopes: Array<{ entityType: string; entityId: string; operation: string; payload: any }> = [];

      if (payload.cashierFullName && payload.cashierUsername && payload.cashierPin) {
        const cashSalt = randomHex(16);
        const cashPinHash = await computeWebPbkdf2Pin(payload.cashierPin.trim(), cashSalt);
        const cashRole = payload.vertical === 'PHARMACY' ? 'PHARMACIST' : 'CASHIER';
        const cashUser = {
          id: `usr_cashier_${Date.now() + 1}`,
          licenseId: licId,
          username: payload.cashierUsername.trim().toLowerCase(),
          fullName: payload.cashierFullName.trim(),
          role: cashRole,
          pinHash: cashPinHash,
          salt: cashSalt,
          defaultPin: payload.cashierPin.trim(),
          storeId
        };
        users.push(cashUser);
      }

      saveStoredUsers(users, licId);

      const code = `STR-${Date.now().toString().slice(-4)}`;
      const settings = {
        storeId,
        licenseId: licId,
        name: payload.storeName || 'My Store',
        code,
        vertical: payload.vertical || 'GENERAL_RETAIL',
        phone: payload.phone || '',
        address: payload.address || '',
        city: payload.city || 'Lahore',
        currency: 'PKR',
        taxRegistrationNumber: '',
        shiftMode: payload.shiftMode || 'DISABLED',
        receiptHeader: payload.storeName || 'My Store',
        receiptFooter: 'Thank you for your purchase!\nSoftware by Billmate POS',
        enableBarcodePrinting: true,
        defaultTaxRateId: ''
      };
      saveStoredSettings(settings);
      localStorage.setItem(`billmate_pos_onboarding_complete_${licId}`, 'true');

      syncEnvelopes.push({
        entityType: 'STORE',
        entityId: storeId,
        operation: 'INSERT',
        payload: {
          id: storeId,
          name: settings.name,
          code,
          vertical: settings.vertical,
          licenseId: licId,
          businessId: storeId,
          city: settings.city,
          isHeadquarters: true,
          createdAt: now,
          updatedAt: now
        }
      });
      syncEnvelopes.push({
        entityType: 'STORE_SETTINGS',
        entityId: storeId,
        operation: 'INSERT',
        payload: { ...settings, createdAt: now, updatedAt: now }
      });
      for (const u of users) {
        syncEnvelopes.push({
          entityType: 'USER',
          entityId: u.id,
          operation: 'INSERT',
          payload: {
            id: u.id,
            storeId,
            licenseId: licId,
            businessId: storeId,
            username: u.username,
            fullName: u.fullName,
            pinHash: u.pinHash,
            salt: u.salt,
            role: u.role,
            isActive: true,
            permissionsJson: JSON.stringify(u.role === 'ADMIN' ? ['*'] : ['pos:checkout']),
            createdAt: now,
            updatedAt: now
          }
        });
      }
      await pushBrowserSyncEnvelopes(syncEnvelopes);

      return {
        success: true,
        storeId,
        adminUser: {
          id: adminUser.id,
          licenseId: licId,
          username: adminUser.username,
          fullName: adminUser.fullName,
          role: 'ADMIN',
          storeId,
          permissions: ['*']
        }
      };
    }
  },

  auth: {
    getUsers: async () => {
      const win = window as any;
      if (win.billmateAPI?.auth?.getUsers) {
        return win.billmateAPI.auth.getUsers();
      }
      const licId = getActiveLicenseId();
      await pullBrowserSyncEnvelopes();
      return getStoredUsers(licId);
    },
    loginWithPin: async (userId: string, pin: string) => {
      const win = window as any;
      if (win.billmateAPI?.auth?.loginWithPin) {
        return win.billmateAPI.auth.loginWithPin(userId, pin);
      }
      const licId = getActiveLicenseId();
      const users = getStoredUsers(licId);
      const user = users.find((u: any) => u.id === userId);
      if (!user) return { success: false, error: 'Operator not found.' };

      let matched = false;
      if (user.pinHash && user.salt) {
        const hash = await computeWebPbkdf2Pin(pin, user.salt);
        matched = hash === user.pinHash;
      } else if (user.defaultPin) {
        matched = pin === user.defaultPin;
      }
      if (!matched) {
        return { success: false, error: 'Incorrect PIN.' };
      }
      return {
        success: true,
        user: {
          id: user.id,
          licenseId: licId,
          username: user.username,
          fullName: user.fullName,
          role: user.role,
          storeId: user.storeId || getActiveStoreId(),
          permissions: Array.isArray(user.permissions)
            ? user.permissions
            : user.permissionsJson
            ? JSON.parse(user.permissionsJson)
            : undefined
        }
      };
    },
    createUser: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.auth?.createUser) {
        return win.billmateAPI.auth.createUser(dto);
      }
      const licId = getActiveLicenseId();
      const users = getStoredUsers(licId);

      if (users.some((u: any) => u.username === dto.username)) {
        return { success: false, error: `Username "${dto.username}" is already taken.` };
      }

      const salt = randomHex(16);
      const pinHash = await computeWebPbkdf2Pin((dto.pin || '1234').trim(), salt);
      const now = new Date().toISOString();
      const newUser = {
        id: `usr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        licenseId: licId,
        username: dto.username.trim().toLowerCase(),
        fullName: dto.fullName.trim(),
        role: dto.role,
        pinHash,
        salt,
        defaultPin: dto.pin || '1234',
        phone: dto.phone || '',
        storeId: dto.storeId || getActiveStoreId()
      };
      users.push(newUser);
      saveStoredUsers(users, licId);
      await pushBrowserSyncEnvelopes([{
        entityType: 'USER',
        entityId: newUser.id,
        operation: 'INSERT',
        payload: {
          id: newUser.id,
          storeId: newUser.storeId,
          licenseId: licId,
          username: newUser.username,
          fullName: newUser.fullName,
          pinHash,
          salt,
          role: newUser.role,
          isActive: true,
          phone: newUser.phone,
          permissionsJson: JSON.stringify(['*']),
          createdAt: now,
          updatedAt: now
        }
      }]);
      return { success: true, userId: newUser.id };
    },
    updateUser: async (id: string, dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.auth?.updateUser) {
        return win.billmateAPI.auth.updateUser(id, dto);
      }
      const licId = getActiveLicenseId();
      const users = getStoredUsers(licId);
      const u = users.find((user: any) => user.id === id);
      if (u) {
        if (dto.fullName) u.fullName = dto.fullName;
        if (dto.role) u.role = dto.role;
        if (dto.phone !== undefined) u.phone = dto.phone;
        saveStoredUsers(users, licId);
      }
      return { success: true };
    },
    resetPin: async (userId: string, newPin: string, callerRole?: string) => {
      const win = window as any;
      if (win.billmateAPI?.auth?.resetPin) {
        return win.billmateAPI.auth.resetPin(userId, newPin, callerRole);
      }
      const licId = getActiveLicenseId();
      const users = getStoredUsers(licId);
      const u = users.find((user: any) => user.id === userId);
      if (u) {
        const salt = randomHex(16);
        u.salt = salt;
        u.pinHash = await computeWebPbkdf2Pin(newPin.trim(), salt);
        u.defaultPin = newPin.trim();
        saveStoredUsers(users, licId);
      }
      return { success: true };
    },
    deleteUser: async (userId: string, callerRole?: string) => {
      const win = window as any;
      if (win.billmateAPI?.auth?.deleteUser) {
        return win.billmateAPI.auth.deleteUser(userId, callerRole);
      }
      const licId = getActiveLicenseId();
      let users = getStoredUsers(licId);
      users = users.filter((u: any) => u.id !== userId);
      saveStoredUsers(users, licId);
      return { success: true };
    }
  },

  roles: {
    list: async () => {
      const win = window as any;
      if (win.billmateAPI?.roles?.list) {
        return win.billmateAPI.roles.list();
      }
      const licId = getActiveLicenseId();
      const raw = localStorage.getItem(`billmate_pos_custom_roles_${licId}`);
      return { customRoles: raw ? JSON.parse(raw) : [] };
    },
    create: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.roles?.create) {
        return win.billmateAPI.roles.create(dto);
      }
      const licId = getActiveLicenseId();
      const key = `billmate_pos_custom_roles_${licId}`;
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      if (list.some((r: any) => r.name.toLowerCase() === dto.name.trim().toLowerCase())) {
        return { success: false, error: `Role "${dto.name}" already exists.` };
      }
      const created = {
        id: `role_${Date.now()}`,
        name: dto.name.trim(),
        description: dto.description || '',
        permissionsJson: JSON.stringify(dto.permissions || [])
      };
      list.push(created);
      localStorage.setItem(key, JSON.stringify(list));
      return { success: true, roleId: created.id };
    },
    delete: async (roleId: string) => {
      const win = window as any;
      if (win.billmateAPI?.roles?.delete) {
        return win.billmateAPI.roles.delete(roleId);
      }
      const licId = getActiveLicenseId();
      const key = `billmate_pos_custom_roles_${licId}`;
      const list = JSON.parse(localStorage.getItem(key) || '[]').filter((r: any) => r.id !== roleId);
      localStorage.setItem(key, JSON.stringify(list));
      return { success: true };
    }
  },

  products: {
    lookupBarcode: async (barcode: string, storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.products?.lookupBarcode) {
        return win.billmateAPI.products.lookupBarcode(barcode, storeId);
      }
      const raw = barcode.trim();
      const allProducts = getStoredProducts();
      const p = allProducts.find((pr) => pr.barcode === raw || pr.sku === raw);
      if (p) return p;

      // Check variants
      for (const prod of allProducts) {
        if (prod.variants) {
          const v = prod.variants.find((vr: any) => vr.barcode === raw || vr.sku === raw);
          if (v) {
            return {
              id: prod.id,
              productId: prod.id,
              variantId: v.id,
              variantName: v.variantName,
              size: v.size,
              color: v.color,
              sku: v.sku,
              barcode: v.barcode,
              name: `${prod.name} (${v.variantName})`,
              fabric: prod.fabric,
              categoryName: prod.categoryName,
              unit: prod.unit,
              sellingPriceCents: v.sellingPriceCents || prod.sellingPriceCents,
              costPriceCents: v.costPriceCents || prod.costPriceCents,
              currentStock: v.currentStock,
              taxRateBasisPoints: prod.taxRateBasisPoints,
              isWeighingScale: prod.isWeighingScale,
              isControlledMedicine: prod.isControlledMedicine
            };
          }
        }
      }
      return null;
    },
    search: async (query: string, limit: number = 20, storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.products?.search) {
        return win.billmateAPI.products.search(query, limit, storeId);
      }
      const allProducts = getStoredProducts();
      const q = query.toLowerCase().trim();
      if (!q) return allProducts.slice(0, limit);
      return allProducts.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.barcode.includes(q) ||
          (p.urduName && p.urduName.includes(q)) ||
          (p.categoryName && p.categoryName.toLowerCase().includes(q)) ||
          (p.fabric && p.fabric.toLowerCase().includes(q))
      ).slice(0, limit);
    },
    getById: async (productId: string) => {
      const win = window as any;
      if (win.billmateAPI?.products?.getById) {
        return win.billmateAPI.products.getById(productId);
      }
      const all = getStoredProducts();
      return all.find((p) => p.id === productId) || null;
    },
    listAll: async (filters?: any) => {
      const win = window as any;
      if (win.billmateAPI?.products?.listAll) {
        return win.billmateAPI.products.listAll(filters);
      }
      let prods = getStoredProducts();
      if (filters?.search) {
        const q = filters.search.toLowerCase();
        prods = prods.filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || p.barcode.includes(q) || (p.fabric && p.fabric.toLowerCase().includes(q)));
      }
      if (filters?.category) {
        prods = prods.filter((p) => (p.categoryName || '').toLowerCase() === filters.category.toLowerCase());
      }
      if (filters?.lowStockOnly) {
        prods = prods.filter((p) => p.currentStock <= 20);
      }
      return prods;
    },
    create: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.products?.create) {
        const res = await win.billmateAPI.products.create(dto);
        if (res?.success && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('billmate:products-updated'));
        }
        return res;
      }
      const prods = getStoredProducts();
      const calculatedStock = dto.variants && dto.variants.length > 0
        ? dto.variants.reduce((s: number, v: any) => s + (v.currentStock || 0), 0)
        : (dto.initialStock || dto.currentStock || 0);

      const newP = {
        id: `prod_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        sku: dto.sku,
        barcode: dto.barcode || `8964${Math.floor(100000000 + Math.random() * 900000000)}`,
        name: dto.name,
        urduName: dto.urduName,
        categoryName: dto.categoryName || 'General',
        fabric: dto.fabric,
        unit: dto.unit || 'PIECE',
        costPriceCents: dto.costPriceCents || 0,
        sellingPriceCents: dto.sellingPriceCents || 0,
        currentStock: calculatedStock,
        taxRateId: dto.taxRateId || undefined,
        taxRateBasisPoints: dto.taxRateBasisPoints !== undefined ? dto.taxRateBasisPoints : 0,
        taxType: dto.taxType || undefined,
        isWeighingScale: Boolean(dto.isWeighingScale),
        isControlledMedicine: Boolean(dto.isControlledMedicine),
        variants: dto.variants || [],
        batches: dto.batches || []
      };
      prods.unshift(newP);
      saveStoredProducts(prods);
      return { success: true, data: newP };
    },
    update: async (id: string, dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.products?.update) {
        const res = await win.billmateAPI.products.update(id, dto);
        if (res?.success && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('billmate:products-updated'));
        }
        return res;
      }
      const prods = getStoredProducts();
      const p = prods.find((item) => item.id === id);
      if (p) {
        if (dto.name !== undefined) p.name = dto.name;
        if (dto.urduName !== undefined) p.urduName = dto.urduName;
        if (dto.categoryName !== undefined) p.categoryName = dto.categoryName;
        if (dto.fabric !== undefined) p.fabric = dto.fabric;
        if (dto.sellingPriceCents !== undefined) p.sellingPriceCents = dto.sellingPriceCents;
        if (dto.costPriceCents !== undefined) p.costPriceCents = dto.costPriceCents;
        if (dto.sku !== undefined) p.sku = dto.sku;
        if (dto.barcode !== undefined) p.barcode = dto.barcode;
        if (dto.unit !== undefined) p.unit = dto.unit;
        if (dto.taxRateId !== undefined) {
          p.taxRateId = dto.taxRateId || undefined;
          const matchedTax = dto.taxRateId ? getStoredTaxRates().find((tr: any) => tr.id === dto.taxRateId) : null;
          p.taxRateBasisPoints = matchedTax ? Number(matchedTax.rateBasisPoints || 0) : 0;
          p.taxType = matchedTax ? matchedTax.taxType : undefined;
        }
        if (dto.isWeighingScale !== undefined) p.isWeighingScale = Boolean(dto.isWeighingScale);
        if (dto.isControlledMedicine !== undefined) p.isControlledMedicine = Boolean(dto.isControlledMedicine);
        if (dto.currentStock !== undefined) p.currentStock = dto.currentStock;
        if (dto.variants !== undefined) {
          p.variants = dto.variants;
          p.currentStock = p.variants.reduce((s: number, v: any) => s + (v.currentStock || 0), 0);
        }
        saveStoredProducts(prods);
      }
      return { success: true, data: p };
    },
    delete: async (id: string) => {
      const win = window as any;
      if (win.billmateAPI?.products?.delete) {
        const res = await win.billmateAPI.products.delete(id);
        if (res?.success && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('billmate:products-updated'));
        }
        return res;
      }
      const prods = getStoredProducts();
      const idx = prods.findIndex((item) => item.id === id);
      if (idx >= 0) {
        prods.splice(idx, 1);
        saveStoredProducts(prods);
      }
      return { success: true };
    },
    updateVariantStock: async (productId: string, variantId: string, newStock: number) => {
      const win = window as any;
      if (win.billmateAPI?.products?.updateVariantStock) {
        const res = await win.billmateAPI.products.updateVariantStock(productId, variantId, newStock);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('billmate:products-updated'));
        }
        return res;
      }
      const prods = getStoredProducts();
      const p = prods.find((item) => item.id === productId);
      if (p && p.variants) {
        const v = p.variants.find((vr: any) => vr.id === variantId);
        if (v) {
          v.currentStock = Math.max(0, newStock);
          p.currentStock = p.variants.reduce((s: number, vr: any) => s + (vr.currentStock || 0), 0);
          saveStoredProducts(prods);
          return { success: true, variant: v, product: p };
        }
      }
      return { success: false, error: 'Variant not found' };
    },
    bulkUpdateVariantStock: async (productId: string, updates: Record<string, number> | Array<{ variantId: string; currentStock: number }>) => {
      const win = window as any;
      if (win.billmateAPI?.products?.bulkUpdateVariantStock) {
        const res = await win.billmateAPI.products.bulkUpdateVariantStock(productId, updates);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('billmate:products-updated'));
        }
        return res;
      }
      const prods = getStoredProducts();
      const p = prods.find((item) => item.id === productId);
      if (p && p.variants) {
        if (Array.isArray(updates)) {
          for (const item of updates) {
            const v = p.variants.find((vr: any) => vr.id === item.variantId);
            if (v) v.currentStock = Math.max(0, item.currentStock);
          }
        } else {
          for (const v of p.variants) {
            if (updates[v.id] !== undefined) {
              v.currentStock = Math.max(0, updates[v.id]);
            }
          }
        }
        p.currentStock = p.variants.reduce((s: number, vr: any) => s + (vr.currentStock || 0), 0);
        saveStoredProducts(prods);
        return { success: true, product: p };
      }
      return { success: false, error: 'Product not found' };
    },
    addVariant: async (productId: string, variantDto: any) => {
      const win = window as any;
      if (win.billmateAPI?.products?.addVariant) {
        return win.billmateAPI.products.addVariant(productId, variantDto);
      }
      const prods = getStoredProducts();
      const p = prods.find((item) => item.id === productId);
      if (p) {
        if (!p.variants) p.variants = [];
        const newV = {
          id: `var_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          sku: variantDto.sku || `${p.sku}-${variantDto.size}-${variantDto.color?.slice(0, 3).toUpperCase()}`,
          barcode: variantDto.barcode || `8964${Math.floor(100000000 + Math.random() * 900000000)}`,
          variantName: variantDto.variantName || `${variantDto.size} / ${variantDto.color}`,
          size: variantDto.size,
          color: variantDto.color,
          colorHex: variantDto.colorHex || '#475569',
          sellingPriceCents: variantDto.sellingPriceCents || p.sellingPriceCents,
          costPriceCents: variantDto.costPriceCents || p.costPriceCents,
          currentStock: variantDto.currentStock || 0
        };
        p.variants.push(newV);
        p.currentStock = p.variants.reduce((s: number, vr: any) => s + (vr.currentStock || 0), 0);
        saveStoredProducts(prods);
        return { success: true, variant: newV, product: p };
      }
      return { success: false, error: 'Product not found' };
    },
    deleteVariant: async (productId: string, variantId: string) => {
      const win = window as any;
      if (win.billmateAPI?.products?.deleteVariant) {
        return win.billmateAPI.products.deleteVariant(productId, variantId);
      }
      const prods = getStoredProducts();
      const p = prods.find((item) => item.id === productId);
      if (p && p.variants) {
        p.variants = p.variants.filter((vr: any) => vr.id !== variantId);
        p.currentStock = p.variants.reduce((s: number, vr: any) => s + (vr.currentStock || 0), 0);
        saveStoredProducts(prods);
        return { success: true, product: p };
      }
      return { success: false, error: 'Variant not found' };
    },
    getCategories: async () => {
      const win = window as any;
      if (win.billmateAPI?.products?.getCategories) {
        return win.billmateAPI.products.getCategories();
      }
      return getStoredCategories();
    },
    createCategory: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.products?.createCategory) {
        return win.billmateAPI.products.createCategory(dto);
      }
      const cats = getStoredCategories();
      const newCat = { id: `cat_${Date.now()}`, ...dto };
      cats.push(newCat);
      saveStoredCategories(cats);
      return { success: true, data: newCat };
    },
    getBrands: async () => {
      const win = window as any;
      if (win.billmateAPI?.products?.getBrands) {
        return win.billmateAPI.products.getBrands();
      }
      return getStoredBrands();
    },
    createBrand: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.products?.createBrand) {
        return win.billmateAPI.products.createBrand(dto);
      }
      const brands = getStoredBrands();
      const newBrand = { id: `brand_${Date.now()}`, ...dto };
      brands.push(newBrand);
      saveStoredBrands(brands);
      return { success: true, data: newBrand };
    },
    getTaxRates: async (storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.products?.getTaxRates) {
        return win.billmateAPI.products.getTaxRates(storeId);
      }
      return getStoredTaxRates();
    },
    createTaxRate: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.products?.createTaxRate) {
        return win.billmateAPI.products.createTaxRate(dto);
      }
      const rates = getStoredTaxRates();
      const newRate = {
        id: `tax_${Date.now()}`,
        name: dto.name,
        rateBasisPoints: Number(dto.rateBasisPoints || 0),
        taxType: dto.taxType || (Number(dto.rateBasisPoints || 0) > 0 ? TaxType.TAX_EXCLUSIVE : TaxType.EXEMPT),
        isActive: true
      };
      rates.push(newRate);
      saveStoredTaxRates(rates);
      return { success: true, data: newRate };
    },
    updateTaxRate: async (id: string, dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.products?.updateTaxRate) {
        return win.billmateAPI.products.updateTaxRate(id, dto);
      }
      const rates = getStoredTaxRates();
      const idx = rates.findIndex((r: any) => r.id === id);
      if (idx >= 0) {
        rates[idx] = {
          ...rates[idx],
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.rateBasisPoints !== undefined ? { rateBasisPoints: Number(dto.rateBasisPoints) } : {}),
          ...(dto.taxType !== undefined ? { taxType: dto.taxType } : {})
        };
        saveStoredTaxRates(rates);
        return { success: true, data: rates[idx] };
      }
      return { success: false, error: 'Tax rate not found.' };
    },
    deleteTaxRate: async (id: string) => {
      const win = window as any;
      if (win.billmateAPI?.products?.deleteTaxRate) {
        return win.billmateAPI.products.deleteTaxRate(id);
      }
      const rates = getStoredTaxRates().filter((r: any) => r.id !== id);
      saveStoredTaxRates(rates);
      const settings = getStoredSettings();
      if (settings?.defaultTaxRateId === id) {
        settings.defaultTaxRateId = '';
        saveStoredSettings(settings);
      }
      return { success: true };
    },
    getLowStock: async (threshold?: number) => {
      const win = window as any;
      if (win.billmateAPI?.products?.getLowStock) {
        return win.billmateAPI.products.getLowStock(threshold);
      }
      return getStoredProducts().filter((p) => p.currentStock <= (threshold || 20));
    },
    generateBarcode: async (storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.products?.generateBarcode) {
        return win.billmateAPI.products.generateBarcode(storeId);
      }
      const prods = getStoredProducts(storeId);
      const used = new Set<string>(prods.map((p: any) => String(p.barcode || '')));
      for (let i = 0; i < 40; i++) {
        const cand = generateValidEan13Barcode('8964');
        if (!used.has(cand)) return { success: true, barcode: cand };
      }
      return { success: true, barcode: generateValidEan13Barcode('8964') };
    },
    assignGeneratedBarcode: async (productId: string, storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.products?.assignGeneratedBarcode) {
        const res = await win.billmateAPI.products.assignGeneratedBarcode(productId, storeId);
        if (res?.success && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('billmate:products-updated'));
        }
        return res;
      }
      const prods = getStoredProducts(storeId);
      const target = prods.find((p: any) => p.id === productId);
      if (!target) return { success: false, error: 'Product not found.' };
      const gen = await POSBridge.products.generateBarcode(storeId);
      target.barcode = gen.barcode;
      saveStoredProducts(prods, storeId);
      return { success: true, product: target, barcode: target.barcode };
    },
    parseImportFile: async (payload?: { fileName?: string; base64Data?: string; openDialog?: boolean }) => {
      const win = window as any;
      if (win.billmateAPI?.products?.parseImportFile) {
        return win.billmateAPI.products.parseImportFile(payload);
      }
      if (!payload?.base64Data) {
        return { success: false, error: 'Please choose a CSV file in browser preview mode.' };
      }
      const binary = atob(payload.base64Data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length === 0) return { success: false, error: 'The selected file is empty.' };
      const splitCsvLine = (line: string): string[] => {
        const out: string[] = [];
        let cur = '';
        let q = false;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (q) {
            if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
            else if (ch === '"') q = false;
            else cur += ch;
          } else {
            if (ch === '"') q = true;
            else if (ch === ',') { out.push(cur.trim()); cur = ''; }
            else cur += ch;
          }
        }
        out.push(cur.trim());
        return out;
      };
      const headers = splitCsvLine(lines[0]);
      const rawRows = lines.slice(1).map((l, idx) => {
        const vals = splitCsvLine(l);
        const rec: Record<string, string> = {};
        headers.forEach((h, cIdx) => { rec[h] = vals[cIdx] ?? ''; });
        return { sourceRowNumber: idx + 2, values: rec };
      });
      const findHdr = (cands: string[]) =>
        headers.find((h) => cands.some((c) => h.toLowerCase().trim() === c || h.toLowerCase().includes(c)));
      const suggestedMapping: Record<string, string | undefined> = {
        barcode: findHdr(['barcode', 'ean', 'upc']),
        sku: findHdr(['sku', 'item code']),
        name: findHdr(['product name', 'name', 'title']),
        urduName: findHdr(['urdu name', 'urdu']),
        categoryName: findHdr(['category', 'department']),
        brandName: findHdr(['brand', 'manufacturer']),
        unit: findHdr(['unit', 'uom']),
        costPrice: findHdr(['purchase price', 'cost price', 'cost']),
        sellingPrice: findHdr(['selling price', 'sale price', 'price', 'mrp']),
        wholesalePrice: findHdr(['wholesale']),
        stockQty: findHdr(['stock quantity', 'stock', 'quantity', 'qty']),
        lowStockThreshold: findHdr(['low stock', 'reorder']),
        rackLocation: findHdr(['rack', 'shelf']),
        description: findHdr(['description', 'notes'])
      };
      return {
        success: true,
        fileName: payload.fileName || 'import.csv',
        format: 'CSV',
        sheetName: 'CSV Import',
        headers,
        rawRows,
        suggestedMapping
      };
    },
    previewBulkImport: async (payload: any) => {
      const win = window as any;
      if (win.billmateAPI?.products?.previewBulkImport) {
        return win.billmateAPI.products.previewBulkImport(payload);
      }
      const prods = getStoredProducts();
      const mapping = payload?.mapping || {};
      const inputRows: any[] = Array.isArray(payload?.rows)
        ? payload.rows
        : (payload?.rawRows || []).map((r: any, idx: number) => {
            const pick = (k: string) => (mapping[k] ? String(r.values?.[mapping[k]] ?? '').trim() : '');
            return {
              rowId: `imp_row_${r.sourceRowNumber}_${idx}`,
              rowNumber: r.sourceRowNumber || idx + 2,
              barcode: pick('barcode'),
              sku: pick('sku'),
              name: pick('name'),
              urduName: pick('urduName'),
              categoryName: pick('categoryName'),
              brandName: pick('brandName'),
              unit: pick('unit') || 'PIECE',
              costPrice: pick('costPrice'),
              sellingPrice: pick('sellingPrice'),
              wholesalePrice: pick('wholesalePrice'),
              stockQty: pick('stockQty'),
              lowStockThreshold: pick('lowStockThreshold'),
              rackLocation: pick('rackLocation'),
              description: pick('description'),
              fabric: pick('fabric')
            };
          });

      const seenBc = new Map<string, number>();
      let validNewCount = 0;
      let validUpdateCount = 0;
      let duplicateCount = 0;
      let invalidCount = 0;
      const dupStrategy = payload?.options?.duplicateStrategy || 'REJECT_DUPLICATES';

      const rows = inputRows.map((r: any, idx: number) => {
        const errors: string[] = [];
        const warnings: string[] = [];
        if (!r.name?.trim()) errors.push('Product Name is required.');
        const bc = (r.barcode || '').trim();
        if (!bc && !payload?.options?.autoGenerateMissingBarcode) errors.push('Barcode is required.');
        const sell = Number(String(r.sellingPrice ?? '').replace(/,/g, ''));
        if (String(r.sellingPrice ?? '').trim() === '' || !Number.isFinite(sell) || sell < 0) errors.push('Valid Selling Price is required.');
        const cost = String(r.costPrice ?? '').trim() === '' ? 0 : Number(String(r.costPrice).replace(/,/g, ''));
        if (!Number.isFinite(cost) || cost < 0) errors.push('Invalid Purchase Price.');
        const qty = String(r.stockQty ?? '').trim() === '' ? 0 : Number(String(r.stockQty).replace(/,/g, ''));
        if (!Number.isFinite(qty) || qty < 0) errors.push('Invalid Stock Quantity.');

        let isDup = false;
        if (bc) {
          const prev = seenBc.get(bc.toUpperCase());
          if (prev !== undefined) {
            isDup = true;
            errors.push(`Duplicate barcode "${bc}" already appears on Row ${prev}.`);
          } else {
            seenBc.set(bc.toUpperCase(), r.rowNumber || idx + 2);
          }
        }
        const existing = bc ? prods.find((p: any) => String(p.barcode).toUpperCase() === bc.toUpperCase()) : undefined;
        let status = 'VALID_NEW';
        if (errors.length > 0) status = isDup ? 'DUPLICATE' : 'INVALID';
        else if (existing) {
          if (dupStrategy === 'UPDATE_EXISTING') status = 'VALID_UPDATE';
          else {
            status = 'DUPLICATE';
            errors.push(`Barcode "${bc}" already exists on "${existing.name}".`);
          }
        }
        if (status === 'VALID_NEW') validNewCount++;
        else if (status === 'VALID_UPDATE') validUpdateCount++;
        else if (status === 'DUPLICATE') duplicateCount++;
        else invalidCount++;
        return {
          rowId: r.rowId || `row_${idx}`,
          rowNumber: r.rowNumber || idx + 2,
          status,
          row: r,
          parsedValues: {
            costPriceCents: Math.round((Number.isFinite(cost) ? cost : 0) * 100),
            sellingPriceCents: Math.round((Number.isFinite(sell) ? sell : 0) * 100),
            wholesalePriceCents: 0,
            stockQty: Number.isFinite(qty) ? qty : 0,
            lowStockThreshold: Number(r.lowStockThreshold) || 10,
            normalizedUnit: (r.unit || 'PIECE').toUpperCase(),
            resolvedBarcode: bc || `8964${Math.floor(10000000 + Math.random() * 90000000)}`,
            resolvedSku: (r.sku || '').trim() || `SKU-${Date.now().toString().slice(-5)}-${idx + 1}`
          },
          errors,
          warnings,
          existingProduct: existing
        };
      });

      return {
        success: true,
        summary: {
          totalRows: rows.length,
          validNewCount,
          validUpdateCount,
          duplicateCount,
          invalidCount,
          readyToCommitCount: validNewCount + validUpdateCount,
          rows
        }
      };
    },
    commitBulkImport: async (payload: any) => {
      const win = window as any;
      if (win.billmateAPI?.products?.commitBulkImport) {
        const res = await win.billmateAPI.products.commitBulkImport(payload);
        if (res?.result?.succeededCount > 0 && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('billmate:products-updated'));
        }
        return res;
      }
      const prevRes = await POSBridge.products.previewBulkImport(payload);
      const summary = prevRes.summary;
      const prods = getStoredProducts();
      const succeeded: any[] = [];
      const failed: any[] = [];
      let createdCount = 0;
      let updatedCount = 0;

      for (const item of summary.rows) {
        if (item.status === 'VALID_NEW') {
          const newP = {
            id: `prod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            sku: item.parsedValues.resolvedSku,
            barcode: item.parsedValues.resolvedBarcode,
            name: item.row.name,
            urduName: item.row.urduName || undefined,
            categoryName: item.row.categoryName || 'General',
            unit: item.parsedValues.normalizedUnit,
            costPriceCents: item.parsedValues.costPriceCents,
            sellingPriceCents: item.parsedValues.sellingPriceCents,
            currentStock: item.parsedValues.stockQty,
            lowStockThreshold: item.parsedValues.lowStockThreshold
          };
          prods.unshift(newP);
          createdCount++;
          succeeded.push({ rowId: item.rowId, rowNumber: item.rowNumber, action: 'CREATED', product: newP });
        } else if (item.status === 'VALID_UPDATE' && item.existingProduct) {
          const p = prods.find((x: any) => x.id === item.existingProduct.id);
          if (p) {
            p.name = item.row.name;
            p.sellingPriceCents = item.parsedValues.sellingPriceCents;
            if (item.row.costPrice !== '') p.costPriceCents = item.parsedValues.costPriceCents;
            if (item.row.stockQty !== '') {
              p.currentStock =
                payload?.options?.duplicateStockMode === 'REPLACE_STOCK'
                  ? item.parsedValues.stockQty
                  : (p.currentStock || 0) + item.parsedValues.stockQty;
            }
            updatedCount++;
            succeeded.push({ rowId: item.rowId, rowNumber: item.rowNumber, action: 'UPDATED', product: p });
          }
        } else {
          failed.push(item);
        }
      }
      saveStoredProducts(prods);
      return {
        success: true,
        result: {
          totalSubmitted: summary.rows.length,
          succeededCount: succeeded.length,
          createdCount,
          updatedCount,
          failedCount: failed.length,
          succeeded,
          failed
        }
      };
    },
    downloadImportTemplate: async (payload?: { format?: 'xlsx' | 'csv'; vertical?: string }) => {
      const win = window as any;
      if (win.billmateAPI?.products?.downloadImportTemplate) {
        return win.billmateAPI.products.downloadImportTemplate(payload);
      }
      const csvContent =
        '\uFEFFBarcode,SKU,Product Name,Urdu Name,Category,Brand,Unit,Purchase Price,Selling Price,Wholesale Price,Stock Quantity,Low Stock Alert,Rack Location,Description\r\n' +
        '8964000100101,GRC-1001,Super Kernel Basmati Rice 5kg,,Staples & Grains,Guard,PACK,1420,1750,1640,45,10,AISLE-1,Aged aromatic basmati rice\r\n' +
        '8964000100102,GRC-1002,Full Cream UHT Milk 1L,,Dairy & Milk,Olpers,PACK,245,290,275,120,24,AISLE-2,1 Liter UHT milk carton\r\n';
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Billmate_Product_Import_Sample.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return { success: true, fileName: 'Billmate_Product_Import_Sample.csv' };
    }
  },

  branches: {
    list: async () => {
      const win = window as any;
      if (win.billmateAPI?.branches?.list) {
        return win.billmateAPI.branches.list();
      }
      const s = getStoredSettings();
      return s ? [{ id: s.storeId || 'store_default', name: s.name || 'Main Store', code: s.code || 'STR-01', city: s.city || 'Lahore', isHeadquarters: 1 }] : [];
    },
    create: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.branches?.create) {
        return win.billmateAPI.branches.create(dto);
      }
      return { success: true, branch: { id: `store_br_${Date.now()}`, ...dto, isHeadquarters: 0 } };
    }
  },

  sizing: {
    getCharts: async (storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.sizing?.getCharts) {
        return win.billmateAPI.sizing.getCharts(storeId);
      }
      return getStoredSizingCharts();
    },
    saveChart: async (chart: any) => {
      const win = window as any;
      if (win.billmateAPI?.sizing?.saveChart) {
        return win.billmateAPI.sizing.saveChart(chart);
      }
      const charts = getStoredSizingCharts();
      const idx = charts.findIndex((c: any) => c.id === chart.id);
      if (idx >= 0) {
        charts[idx] = chart;
      } else {
        charts.push(chart);
      }
      saveStoredSizingCharts(charts);
      return { success: true, data: chart };
    },
    addChart: async (dto: any) => {
      const newChart = {
        id: `chart_${Date.now()}`,
        storeId: dto.storeId,
        garmentType: dto.garmentType || 'Custom Apparel',
        title: dto.title || 'Custom Sizing Chart',
        urduTitle: dto.urduTitle || undefined,
        columns: dto.columns || ['Size', 'Chest (Inches)', 'Shoulder (Inches)', 'Length (Inches)', 'Waist (Inches)'],
        rows: dto.rows || [
          { id: `row_${Date.now()}_1`, sizeLabel: 'Small (S)', col1: '38"', col2: '17.5"', col3: '39"', col4: '30" - 32"', col5: '24"' }
        ]
      };
      const win = window as any;
      if (win.billmateAPI?.sizing?.saveChart) {
        return win.billmateAPI.sizing.saveChart(newChart);
      }
      const charts = getStoredSizingCharts();
      charts.push(newChart);
      saveStoredSizingCharts(charts);
      return { success: true, data: newChart };
    },
    deleteChart: async (chartId: string) => {
      const win = window as any;
      if (win.billmateAPI?.sizing?.deleteChart) {
        return win.billmateAPI.sizing.deleteChart(chartId);
      }
      let charts = getStoredSizingCharts();
      charts = charts.filter((c: any) => c.id !== chartId);
      saveStoredSizingCharts(charts);
      return { success: true };
    }
  },

  inventory: {
    adjustStock: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.inventory?.adjustStock) {
        const res = await win.billmateAPI.inventory.adjustStock(dto);
        if (res?.success && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('billmate:products-updated'));
        }
        return res;
      }
      const prods = getStoredProducts();
      const p = prods.find((item) => item.id === dto.productId);
      if (p) {
        if (dto.variantId && p.variants) {
          const v = p.variants.find((vr: any) => vr.id === dto.variantId);
          if (v) {
            v.currentStock = Math.max(0, v.currentStock + dto.quantityDelta);
            p.currentStock = p.variants.reduce((s: number, vr: any) => s + (vr.currentStock || 0), 0);
          }
        } else {
          p.currentStock = Math.max(0, p.currentStock + dto.quantityDelta);
        }
        saveStoredProducts(prods);

        // Record movement
        const movements = getStoredMovements();
        movements.unshift({
          id: `mov_${Date.now()}`,
          product_name: p.name,
          productId: p.id,
          type: dto.quantityDelta > 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
          quantity: dto.quantityDelta,
          balance_after: p.currentStock,
          reason: dto.reason || 'Manual stock adjustment',
          created_at: new Date().toISOString()
        });
        saveStoredMovements(movements);

        return { success: true, data: { newStock: p.currentStock } };
      }
      return { success: false, error: 'Product not found' };
    },
    restockPurchase: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.inventory?.restockPurchase) {
        const res = await win.billmateAPI.inventory.restockPurchase(dto);
        if (res?.success && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('billmate:products-updated'));
        }
        return res;
      }
      const prods = getStoredProducts();
      const movements = getStoredMovements();
      for (const it of dto.items) {
        const p = prods.find((item) => item.id === it.productId);
        if (p) {
          if (it.variantId && p.variants) {
            const v = p.variants.find((vr: any) => vr.id === it.variantId);
            if (v) v.currentStock += it.quantity;
            p.currentStock = p.variants.reduce((s: number, vr: any) => s + (vr.currentStock || 0), 0);
          } else {
            p.currentStock += it.quantity;
          }
          if (it.unitCostCents) p.costPriceCents = it.unitCostCents;

          movements.unshift({
            id: `mov_${Date.now()}_${Math.random().toString(36).substring(2, 4)}`,
            product_name: p.name,
            productId: p.id,
            type: 'PURCHASE',
            quantity: it.quantity,
            balance_after: p.currentStock,
            reason: dto.reason || 'Purchase restock',
            created_at: new Date().toISOString()
          });
        }
      }
      saveStoredProducts(prods);
      saveStoredMovements(movements);
      return { success: true, data: { itemsProcessed: dto.items.length } };
    },
    getBatches: async (filters?: any) => {
      const win = window as any;
      if (win.billmateAPI?.inventory?.getBatches) {
        return win.billmateAPI.inventory.getBatches(filters);
      }
      const allBatches: any[] = [];
      const prods = getStoredProducts();
      for (const p of prods) {
        if (p.batches && p.batches.length > 0) {
          for (const b of p.batches) {
            allBatches.push({
              ...b,
              productId: p.id,
              productName: p.name,
              productSku: p.sku,
              status: new Date(b.expiryDate) < new Date() ? 'EXPIRED' : 'HEALTHY'
            });
          }
        }
      }
      return allBatches;
    },
    getExpiryAlerts: async (storeId?: string, warningDays: number = 30) => {
      const win = window as any;
      if (win.billmateAPI?.inventory?.getExpiryAlerts) {
        return win.billmateAPI.inventory.getExpiryAlerts(storeId, warningDays);
      }
      const prods = getStoredProducts(storeId);
      const alerts: any[] = [];
      let expiredCount = 0;
      let critical7DaysCount = 0;
      let expiringSoonCount = 0;
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      for (const p of prods) {
        const batches = Array.isArray(p.batches) && p.batches.length > 0
          ? p.batches
          : p.expiryDate
            ? [{ id: `batch_${p.id}`, batchNumber: `LOT-${p.sku}`, expiryDate: p.expiryDate, remainingQty: p.currentStock || 1 }]
            : [];
        for (const b of batches) {
          if (!b?.expiryDate) continue;
          const m = String(b.expiryDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
          const expLocal = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(b.expiryDate);
          const diffDays = Math.round((expLocal.getTime() - todayStart.getTime()) / (1000 * 60 * 60 * 24));
          if (diffDays > warningDays) continue;
          const status = diffDays <= 0 ? 'EXPIRED' : diffDays <= 7 ? 'EXPIRING_CRITICAL' : 'EXPIRING_SOON';
          const severity = diffDays <= 0 ? 'CRITICAL' : diffDays <= 7 ? 'HIGH' : 'MEDIUM';
          if (status === 'EXPIRED') expiredCount++;
          else if (status === 'EXPIRING_CRITICAL') critical7DaysCount++;
          else expiringSoonCount++;
          alerts.push({
            batchId: b.id || `batch_${p.id}`,
            productId: p.id,
            productName: p.name,
            productSku: p.sku,
            barcode: p.barcode || p.sku,
            unit: p.unit || 'PIECE',
            batchNumber: b.batchNumber || `LOT-${p.sku}`,
            expiryDate: b.expiryDate,
            daysUntilExpiry: diffDays,
            remainingQty: b.remainingQty ?? p.currentStock ?? 0,
            currentStock: p.currentStock ?? 0,
            isRecalled: Boolean(b.isRecalled),
            status,
            severity,
            message:
              diffDays <= 0
                ? `${p.name} expired (${b.expiryDate}).`
                : `${p.name} expires in ${diffDays} day(s) (${b.expiryDate}).`
          });
        }
      }
      return {
        summary: {
          totalAlerts: alerts.length,
          expiredCount,
          critical7DaysCount,
          expiringSoonCount,
          warningWindowDays: warningDays,
          checkedAt: now.toISOString()
        },
        alerts
      };
    },
    addBatch: async (productId: string, batchDto: any) => {
      const prods = getStoredProducts();
      const p = prods.find((item) => item.id === productId);
      if (p) {
        if (!p.batches) p.batches = [];
        const newBatch = {
          id: `batch_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          batchNumber: batchDto.batchNumber || `LOT-${Date.now().toString().slice(-6)}`,
          expiryDate: batchDto.expiryDate || '2027-12-31',
          remainingQty: batchDto.quantity || 0,
          costPriceCents: batchDto.costPriceCents || p.costPriceCents
        };
        p.batches.push(newBatch);
        p.currentStock += newBatch.remainingQty;
        saveStoredProducts(prods);
        return { success: true, batch: newBatch, product: p };
      }
      return { success: false, error: 'Product not found' };
    },
    setBatchRecallStatus: async (batchId: string, isRecalled: boolean, reason?: string) => {
      const win = window as any;
      if (win.billmateAPI?.inventory?.setBatchRecallStatus) {
        return win.billmateAPI.inventory.setBatchRecallStatus(batchId, isRecalled, reason);
      }
      return { success: true };
    },
    getMovementLedger: async (productId?: string, limit?: number, storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.inventory?.getMovementLedger) {
        return win.billmateAPI.inventory.getMovementLedger(productId, limit, storeId);
      }
      let movements = getStoredMovements();
      if (productId) {
        movements = movements.filter((m: any) => m.productId === productId);
      }
      return movements.slice(0, limit || 50);
    },
    transferStock: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.inventory?.transferStock) {
        return win.billmateAPI.inventory.transferStock(dto);
      }
      return { success: true };
    },
    getConflicts: async (filters?: any) => {
      const win = window as any;
      if (win.billmateAPI?.inventory?.getConflicts) {
        return win.billmateAPI.inventory.getConflicts(filters);
      }
      return [];
    },
    getConflictAuditHistory: async (conflictId?: string, storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.inventory?.getConflictAuditHistory) {
        return win.billmateAPI.inventory.getConflictAuditHistory(conflictId, storeId);
      }
      return [];
    },
    updateConflictStatus: async (conflictId: string, status: string, actor?: any) => {
      const win = window as any;
      if (win.billmateAPI?.inventory?.updateConflictStatus) {
        return win.billmateAPI.inventory.updateConflictStatus(conflictId, status, actor);
      }
      return { success: true };
    },
    resolveConflict: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.inventory?.resolveConflict) {
        return win.billmateAPI.inventory.resolveConflict(dto);
      }
      return { success: true };
    }
  },

  shifts: {
    getCurrent: async (storeId: string, registerId: string) => {
      const win = window as any;
      if (win.billmateAPI?.shifts?.getCurrent) {
        return win.billmateAPI.shifts.getCurrent(storeId, registerId);
      }
      return getStoredActiveShift();
    },
    ensureDefault: async (storeId: string, registerId: string, userId: string) => {
      const win = window as any;
      if (win.billmateAPI?.shifts?.ensureDefault) {
        return win.billmateAPI.shifts.ensureDefault(storeId, registerId, userId);
      }
      const existing = getStoredActiveShift();
      if (existing) return { success: true, shift: existing };
      const shift = {
        id: `shift_auto_${Date.now()}`,
        storeId,
        registerId,
        userId,
        openedAt: new Date().toISOString(),
        status: 'OPEN',
        openingFloatCents: 0,
        totalSalesCents: 0,
        totalCashSalesCents: 0,
        totalCardSalesCents: 0,
        totalDigitalSalesCents: 0,
        totalUdhaarSalesCents: 0,
        totalCashInCents: 0,
        totalCashOutCents: 0,
        expectedCashCents: 0
      };
      saveStoredActiveShift(shift);
      return { success: true, shift };
    },
    openShift: async (dto: OpenShiftDTO) => {
      const win = window as any;
      if (win.billmateAPI?.shifts?.openShift) {
        return win.billmateAPI.shifts.openShift(dto);
      }
      const newShift = {
        id: `shift_${Date.now()}`,
        storeId: dto.storeId,
        registerId: dto.registerId,
        userId: dto.userId,
        openedAt: new Date().toISOString(),
        status: 'OPEN',
        openingFloatCents: dto.openingFloatCents,
        totalSalesCents: 0,
        totalCashSalesCents: 0,
        totalCardSalesCents: 0,
        totalDigitalSalesCents: 0,
        totalUdhaarSalesCents: 0,
        totalCashInCents: 0,
        totalCashOutCents: 0,
        expectedCashCents: dto.openingFloatCents,
        notes: dto.notes
      };
      saveStoredActiveShift(newShift);
      return { success: true, shift: newShift };
    },
    closeShift: async (dto: CloseShiftDTO) => {
      const win = window as any;
      if (win.billmateAPI?.shifts?.closeShift) {
        return win.billmateAPI.shifts.closeShift(dto);
      }
      const activeShift = getStoredActiveShift();
      if (!activeShift) return { success: false, error: 'No active shift found.' };
      const summary = ShiftEngine.computeShiftReconciliation(
        activeShift.openingFloatCents,
        activeShift.totalCashSalesCents,
        activeShift.totalCardSalesCents,
        activeShift.totalDigitalSalesCents,
        activeShift.totalUdhaarSalesCents,
        activeShift.totalCashInCents,
        activeShift.totalCashOutCents,
        dto.countedCashCents
      );
      activeShift.status = 'CLOSED';
      activeShift.closedAt = new Date().toISOString();
      activeShift.countedCashCents = dto.countedCashCents;
      activeShift.varianceCents = summary.cashVarianceCents;
      archiveShiftHistory(activeShift);
      saveStoredActiveShift(null);
      return { success: true, shift: activeShift };
    },
    addCashMovement: async (dto: CashMovementDTO) => {
      const win = window as any;
      if (win.billmateAPI?.shifts?.addCashMovement) {
        return win.billmateAPI.shifts.addCashMovement(dto);
      }
      const activeShift = getStoredActiveShift();
      if (activeShift) {
        if (dto.type === 'CASH_IN') {
          activeShift.totalCashInCents += dto.amountCents;
          activeShift.expectedCashCents += dto.amountCents;
        } else {
          activeShift.totalCashOutCents += dto.amountCents;
          activeShift.expectedCashCents -= dto.amountCents;
        }
        saveStoredActiveShift(activeShift);
      }
      return { success: true };
    }
  },

  sales: {
    createSale: async (dto: CreateSaleDTO) => {
      const win = window as any;
      if (win.billmateAPI?.sales?.createSale) {
        return win.billmateAPI.sales.createSale(dto);
      }

      const prods = getStoredProducts();
      const settings = getStoredSettings() || {};
      const taxRates = getStoredTaxRates();
      const defaultTax = settings.defaultTaxRateId
        ? taxRates.find((r: any) => r.id === settings.defaultTaxRateId)
        : null;

      // Recompute Cart in Domain & Deplete Stock
      const rawLineItems = dto.items.map((item: any, idx: number) => {
        const prod = prods.find((p) => p.id === item.productId) || {
          id: item.productId,
          name: 'Item',
          sku: item.productId,
          barcode: item.productId,
          costPriceCents: 0,
          sellingPriceCents: item.unitPriceCents || 0,
          taxRateId: undefined,
          taxRateBasisPoints: 0,
          taxType: undefined
        };

        // Deplete Stock in dynamic repository
        if (item.variantId && prod.variants) {
          const v = prod.variants.find((vr: any) => vr.id === item.variantId);
          if (v) {
            v.currentStock = Math.max(0, v.currentStock - item.quantity);
          }
          prod.currentStock = prod.variants.reduce((s: number, vr: any) => s + (vr.currentStock || 0), 0);
        } else if (item.batchId && prod.batches) {
          const b = prod.batches.find((bt: any) => bt.id === item.batchId);
          if (b) {
            b.remainingQty = Math.max(0, b.remainingQty - item.quantity);
          }
          prod.currentStock = Math.max(0, prod.currentStock - item.quantity);
        } else {
          prod.currentStock = Math.max(0, prod.currentStock - item.quantity);
        }

        let resolvedTax = { rateBasisPoints: 0, taxType: TaxType.EXEMPT };
        if (item.taxRateId) {
          const tr = taxRates.find((r: any) => r.id === item.taxRateId);
          if (tr) resolvedTax = { rateBasisPoints: Number(tr.rateBasisPoints || 0), taxType: tr.taxType || TaxType.TAX_EXCLUSIVE };
        } else if (prod.taxRateId) {
          const tr = taxRates.find((r: any) => r.id === prod.taxRateId);
          if (tr) {
            resolvedTax = { rateBasisPoints: Number(tr.rateBasisPoints || 0), taxType: tr.taxType || TaxType.TAX_EXCLUSIVE };
          } else {
            resolvedTax = { rateBasisPoints: Number(prod.taxRateBasisPoints || 0), taxType: prod.taxType || (prod.taxRateBasisPoints > 0 ? TaxType.TAX_EXCLUSIVE : TaxType.EXEMPT) };
          }
        } else if (defaultTax) {
          resolvedTax = { rateBasisPoints: Number(defaultTax.rateBasisPoints || 0), taxType: defaultTax.taxType || TaxType.TAX_EXCLUSIVE };
        }

        return {
          id: `line_${idx + 1}`,
          productId: item.productId,
          variantId: item.variantId,
          batchId: item.batchId,
          name: prod.name,
          sku: prod.sku,
          barcode: prod.barcode,
          quantity: item.quantity,
          unitCostCents: prod.costPriceCents,
          unitPriceCents: item.unitPriceCents || prod.sellingPriceCents,
          discountType: item.discountType,
          discountValue: item.discountValue,
          taxRate: resolvedTax
        };
      });

      // Persist stock depletion immediately
      saveStoredProducts(prods);

      const excludedSet = new Set(dto.excludedChargeIds || []);
      const activeCharges = (dto.customChargesOverride ?? settings.posCharges ?? []).filter((c: any) => !excludedSet.has(c.id));
      const cart = CartEngine.calculateCart(
        rawLineItems,
        dto.transactionDiscountType,
        dto.transactionDiscountValue,
        Boolean(settings.roundToNearestRupee),
        activeCharges,
        dto.orderMode || 'WALK_IN'
      );

      const customers = getStoredCustomers();
      let custProfile: any = undefined;
      if (dto.customerId) {
        const c = customers.find((cust) => cust.id === dto.customerId);
        if (c) custProfile = { creditLimitCents: c.creditLimitCents, currentBalanceCents: c.currentBalanceCents };
      }

      const rec = PaymentEngine.reconcilePayments(cart.payableCents, dto.payments, custProfile);
      if (!rec.isFullyPaid) {
        return { success: false, error: `Payment failed: ${rec.errors.join('; ')}` };
      }

      const activeShift = getStoredActiveShift();
      if (activeShift) {
        activeShift.totalSalesCents += cart.grandTotalCents;
        activeShift.totalCashSalesCents += rec.cashTenderedCents - rec.changeDueCents;
        activeShift.totalCardSalesCents += dto.payments.filter((p: any) => p.method === PaymentMethod.CARD_1LINK).reduce((s: number, p: any) => s + p.amountCents, 0);
        activeShift.totalUdhaarSalesCents += rec.udhaarAmountCents;
        saveStoredActiveShift(activeShift);
      }

      const users = getStoredUsers(getActiveLicenseId());
      const matchedUser = users.find((u: any) => u.id === dto.userId);
      const now = new Date().toISOString();
      const sale = {
        id: `sale_${Date.now()}`,
        invoiceNumber: `INV-${Date.now().toString().slice(-8)}`,
        storeId: dto.storeId,
        registerId: dto.registerId,
        sessionId: dto.sessionId,
        userId: dto.userId,
        userName: matchedUser?.fullName || matchedUser?.username || 'Cashier',
        customerId: dto.customerId,
        status: 'COMPLETED',
        subtotalCents: cart.grossSubtotalCents,
        discountCents: cart.totalDiscountCents,
        taxCents: cart.totalTaxCents,
        posChargesCents: cart.totalPosChargesCents,
        appliedCharges: cart.appliedCharges,
        totalCents: cart.grandTotalCents,
        roundedCents: cart.cashRoundingDifferenceCents,
        paidCents: rec.totalPaidCents,
        changeCents: rec.changeDueCents,
        orderMode: dto.orderMode || 'WALK_IN',
        tableId: dto.tableId,
        tableNumber: dto.tableNumber,
        waiterId: dto.waiterId,
        waiterName: dto.waiterName,
        kotOrderId: dto.kotOrderId,
        notes: dto.notes,
        itemsCount: cart.itemCount,
        syncStatus: 'PENDING',
        createdAt: now,
        updatedAt: now,
        items: cart.calculatedItems,
        payments: dto.payments.map((p: any, pIdx: number) => ({
          ...p,
          changeCents: p.method === PaymentMethod.CASH && pIdx === 0 ? rec.changeDueCents : 0
        }))
      };

      const sales = getStoredSales();
      sales.unshift(sale);
      saveStoredSales(sales);

      return { success: true, data: { sale, changeDueCents: rec.changeDueCents } };
    },
    getById: async (saleId: string) => {
      const win = window as any;
      if (win.billmateAPI?.sales?.getById) {
        return win.billmateAPI.sales.getById(saleId);
      }
      const sales = getStoredSales();
      return sales.find((s) => s.id === saleId) || null;
    },
    getDetails: async (saleId: string) => {
      const win = window as any;
      if (win.billmateAPI?.sales?.getDetails) {
        return win.billmateAPI.sales.getDetails(saleId);
      }
      const sales = getStoredSales();
      return sales.find((s) => s.id === saleId) || null;
    },
    search: async (filters?: any) => {
      const win = window as any;
      if (win.billmateAPI?.sales?.search) {
        return win.billmateAPI.sales.search(filters);
      }
      let list = [...getStoredSales()];
      if (filters?.status && filters.status !== 'ALL') {
        list = list.filter((s) => s.status === filters.status);
      }
      if (filters?.query && String(filters.query).trim()) {
        const q = String(filters.query).trim().toLowerCase();
        list = list.filter(
          (s) =>
            String(s.invoiceNumber || '').toLowerCase().includes(q) ||
            String(s.customerName || '').toLowerCase().includes(q) ||
            String(s.tableNumber || '').toLowerCase().includes(q) ||
            String(s.waiterName || '').toLowerCase().includes(q) ||
            String(s.orderMode || '').toLowerCase().includes(q) ||
            String(s.notes || '').toLowerCase().includes(q)
        );
      }
      return list;
    },
    refund: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.sales?.refund) {
        return win.billmateAPI.sales.refund(dto);
      }
      return { success: true, data: { totalRefundedCents: dto.amountCents || 0 } };
    }
  },

  customers: {
    search: async (query: string) => {
      const win = window as any;
      if (win.billmateAPI?.customers?.search) {
        return win.billmateAPI.customers.search(query);
      }
      const customers = getStoredCustomers();
      const q = query.toLowerCase().trim();
      if (!q) return customers;
      return customers.filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q) || c.cnic.includes(q));
    },
    listAll: async (search?: string, _storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.customers?.listAll) {
        return win.billmateAPI.customers.listAll(search);
      }
      let custs = [...getStoredCustomers()];
      if (search && search.trim()) {
        const q = search.toLowerCase();
        custs = custs.filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q) || c.cnic.includes(q));
      }
      return custs;
    },
    create: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.customers?.create) {
        return win.billmateAPI.customers.create(dto);
      }
      const customers = getStoredCustomers();
      const newC = {
        id: `cust_${Date.now()}`,
        name: dto.name,
        phone: dto.phone,
        cnic: dto.cnic || '',
        creditLimitCents: dto.creditLimitCents || 0,
        currentBalanceCents: 0,
        loyaltyPoints: 0
      };
      customers.unshift(newC);
      saveStoredCustomers(customers);
      return { success: true, data: newC };
    },
    update: async (id: string, dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.customers?.update) {
        return win.billmateAPI.customers.update(id, dto);
      }
      const customers = getStoredCustomers();
      const c = customers.find((item) => item.id === id);
      if (c) {
        if (dto.name) c.name = dto.name;
        if (dto.phone) c.phone = dto.phone;
        if (dto.creditLimitCents !== undefined) c.creditLimitCents = dto.creditLimitCents;
        saveStoredCustomers(customers);
      }
      return { success: true, data: c };
    },
    getById: async (id: string) => {
      const win = window as any;
      if (win.billmateAPI?.customers?.getById) {
        return win.billmateAPI.customers.getById(id);
      }
      const customers = getStoredCustomers();
      return customers.find((c) => c.id === id) || null;
    },
    getLedger: async (customerId: string, limit?: number) => {
      const win = window as any;
      if (win.billmateAPI?.customers?.getLedger) {
        return win.billmateAPI.customers.getLedger(customerId, limit);
      }
      const ledger = getStoredCustomerLedger();
      return ledger.filter((e: any) => e.customerId === customerId).slice(0, limit || 50);
    },
    recordPayment: async (dto: CustomerPaymentDTO) => {
      const win = window as any;
      if (win.billmateAPI?.customers?.recordPayment) {
        return win.billmateAPI.customers.recordPayment(dto);
      }
      const customers = getStoredCustomers();
      const cust = customers.find((c) => c.id === dto.customerId);
      if (cust) {
        cust.currentBalanceCents = Math.max(0, cust.currentBalanceCents - dto.amountCents);
        saveStoredCustomers(customers);

        // Record ledger entry
        const ledger = getStoredCustomerLedger();
        ledger.unshift({
          id: `cld_${Date.now()}`,
          customerId: dto.customerId,
          debitCents: 0,
          creditCents: dto.amountCents,
          balanceAfterCents: cust.currentBalanceCents,
          referenceType: 'PAYMENT',
          referenceId: `PAY-${Date.now().toString().slice(-6)}`,
          notes: dto.notes || 'Customer payment received',
          createdAt: new Date().toISOString()
        });
        saveStoredCustomerLedger(ledger);
      }
      return { success: true, data: { customer: cust } };
    }
  },

  reports: {
    getDailySummary: async (storeId?: string, startDate?: string, endDate?: string) => {
      const win = window as any;
      if (win.billmateAPI?.reports?.getDailySummary) {
        return win.billmateAPI.reports.getDailySummary(storeId, startDate, endDate);
      }
      const sid = storeId || getActiveStoreId();
      // Compute from real sales data for this store
      const sales = getStoredSales(sid);
      const totalNetSalesCents = sales.reduce((s, it) => s + (it.totalCents || 0), 0);
      const totalCostCents = sales.reduce((s, it) => {
        return s + (it.items || []).reduce((is: number, item: any) => is + ((item.unitCostCents || 0) * (item.quantity || 0)), 0);
      }, 0);
      const totalDiscountCents = sales.reduce((s, it) => s + (it.discountCents || 0), 0);
      const totalTaxCents = sales.reduce((s, it) => s + (it.taxCents || 0), 0);
      const totalPosChargesCents = sales.reduce((s, it) => s + (it.posChargesCents || 0), 0);
      const totalInvoices = sales.length;
      const cashCents = sales.reduce((s, it) => {
        const cashPayments = (it.payments || []).filter((p: any) => p.method === 'CASH' || p.method === PaymentMethod.CASH);
        const rawCash = cashPayments.reduce((ps: number, p: any) => ps + (p.amountCents || 0), 0);
        return s + Math.max(0, rawCash - (it.changeCents || 0));
      }, 0);
      const cardCents = sales.reduce((s, it) => {
        const cardPayments = (it.payments || []).filter((p: any) => p.method === 'CARD_1LINK' || p.method === PaymentMethod.CARD_1LINK);
        return s + cardPayments.reduce((ps: number, p: any) => ps + (p.amountCents || 0), 0);
      }, 0);

      return {
        totalGrossSalesCents: totalNetSalesCents + totalDiscountCents,
        totalDiscountCents,
        totalTaxCents,
        totalPosChargesCents,
        totalNetSalesCents,
        totalCostCents,
        netProfitCents: totalInvoices > 0 ? Math.max(0, (totalNetSalesCents - totalTaxCents) - totalCostCents) : 0,
        totalInvoices,
        averageOrderValueCents: totalInvoices > 0 ? Math.round(totalNetSalesCents / totalInvoices) : 0,
        paymentBreakdown: {
          cashCents,
          cardCents,
          jazzcashCents: 0,
          easypaisaCents: 0,
          raastCents: 0,
          udhaarCents: 0
        }
      };
    },
    getProductPerformance: async (storeId?: string, limit: number = 10) => {
      const win = window as any;
      if (win.billmateAPI?.reports?.getProductPerformance) {
        return win.billmateAPI.reports.getProductPerformance(storeId, limit);
      }
      const sid = storeId || getActiveStoreId();
      // Compute from real sales data for this store
      const sales = getStoredSales(sid);
      const productMap: Record<string, { productId: string; name: string; sku: string; quantitySold: number; totalRevenueCents: number; totalCostCents: number }> = {};
      for (const sale of sales) {
        for (const item of (sale.items || [])) {
          const key = item.productId || item.id;
          if (!productMap[key]) {
            productMap[key] = { productId: key, name: item.name || 'Unknown', sku: item.sku || '', quantitySold: 0, totalRevenueCents: 0, totalCostCents: 0 };
          }
          productMap[key].quantitySold += item.quantity || 0;
          productMap[key].totalRevenueCents += item.netAmountCents || (item.unitPriceCents * item.quantity) || 0;
          productMap[key].totalCostCents += (item.unitCostCents || 0) * (item.quantity || 0);
        }
      }
      return Object.values(productMap)
        .map((p) => ({
          ...p,
          grossProfitCents: p.totalRevenueCents - p.totalCostCents,
          profitMarginPercent: p.totalRevenueCents > 0 ? Math.round((p.totalRevenueCents - p.totalCostCents) / p.totalRevenueCents * 1000) / 10 : 0
        }))
        .sort((a, b) => b.quantitySold - a.quantitySold)
        .slice(0, limit);
    },
    getHourlyVelocity: async (storeId?: string, range?: '1D' | 'TODAY' | '7D' | '30D') => {
      const win = window as any;
      if (win.billmateAPI?.reports?.getHourlyVelocity) {
        return win.billmateAPI.reports.getHourlyVelocity(storeId, range);
      }
      const sid = storeId || getActiveStoreId();
      const sales = getStoredSales(sid);
      const buckets: Record<string, number> = {
        '09:00': 0,
        '11:00': 0,
        '13:00': 0,
        '15:00': 0,
        '17:00': 0,
        '19:00': 0,
        '21:00': 0
      };

      for (const sale of sales) {
        const saleDate = sale.createdAt ? new Date(sale.createdAt) : null;
        if (!saleDate || isNaN(saleDate.getTime())) continue;

        const hour = saleDate.getHours();
        let bucketKey = '09:00';
        if (hour < 10) bucketKey = '09:00';
        else if (hour < 12) bucketKey = '11:00';
        else if (hour < 14) bucketKey = '13:00';
        else if (hour < 16) bucketKey = '15:00';
        else if (hour < 18) bucketKey = '17:00';
        else if (hour < 20) bucketKey = '19:00';
        else bucketKey = '21:00';

        buckets[bucketKey] += Math.round((sale.totalCents || 0) / 100);
      }

      return Object.entries(buckets).map(([label, value]) => ({ label, value }));
    },
    getUdhaarAging: async (storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.reports?.getUdhaarAging) {
        return win.billmateAPI.reports.getUdhaarAging(storeId);
      }
      const customers = getStoredCustomers();
      const debtors = customers
        .filter((c) => c.currentBalanceCents > 0)
        .map((c) => ({
          customerId: c.id,
          name: c.name,
          phone: c.phone,
          creditLimitCents: c.creditLimitCents,
          currentBalanceCents: c.currentBalanceCents,
          utilizationPercent: c.creditLimitCents > 0 ? Math.round(c.currentBalanceCents / c.creditLimitCents * 1000) / 10 : 0
        }));
      return {
        totalOutstandingCents: debtors.reduce((s, d) => s + d.currentBalanceCents, 0),
        totalCustomersWithDebt: debtors.length,
        debtors
      };
    },
    getInventoryValuation: async (storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.reports?.getInventoryValuation) {
        return win.billmateAPI.reports.getInventoryValuation(storeId);
      }
      const sid = storeId || getActiveStoreId();
      const prods = getStoredProducts(sid);
      const totalItemsCount = prods.length;
      const totalUnitsInStock = prods.reduce((s, p) => s + (p.currentStock || 0), 0);
      const totalCostValueCents = prods.reduce((s, p) => s + ((p.costPriceCents || 0) * (p.currentStock || 0)), 0);
      const totalRetailValueCents = prods.reduce((s, p) => s + ((p.sellingPriceCents || 0) * (p.currentStock || 0)), 0);
      return {
        totalItemsCount,
        totalUnitsInStock,
        totalCostValueCents,
        totalRetailValueCents,
        potentialProfitCents: totalRetailValueCents - totalCostValueCents
      };
    }
  },

  settings: {
    get: async (storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.settings?.get) {
        return win.billmateAPI.settings.get(storeId);
      }
      let activeLicVertical = 'GENERAL_RETAIL';
      let activeLicFeatures: string[] = [];
      try {
        const rawLic = localStorage.getItem('billmate_license_artifact');
        if (rawLic) {
          const parsedLic = JSON.parse(rawLic);
          activeLicVertical = parsedLic?.payload?.business_type || activeLicVertical;
          activeLicFeatures = parsedLic?.payload?.features || [];
        }
      } catch { /* ignore */ }

      const taxRates = getStoredTaxRates();
      const stored = getStoredSettings();
      const licDefaultCfg = getLicenseDefaultReceiptConfig(stored?.vertical || activeLicVertical, activeLicFeatures);
      const base = stored || {
        storeId: storeId || 'store_default',
        name: 'My Store',
        code: 'STR-01',
        vertical: activeLicVertical,
        phone: '',
        address: '',
        city: 'Lahore',
        currency: 'PKR',
        taxRegistrationNumber: '',
        shiftMode: 'DISABLED',
        receiptHeader: 'My Store',
        receiptFooter: 'Thank you for your purchase!',
        enableBarcodePrinting: licDefaultCfg.enableBarcodePrinting,
        defaultTaxRateId: '',
        roundToNearestRupee: false,
        allowCashierToggleCharges: false,
        posCharges: [],
        receiptConfig: { ...licDefaultCfg }
      };
      const matchedTax = base.defaultTaxRateId
        ? taxRates.find((r: any) => r.id === base.defaultTaxRateId)
        : null;
      const mergedReceiptConfig = base.receiptConfig?.isCustomizedByBusiness
        ? {
            ...DEFAULT_RECEIPT_TEMPLATE_CONFIG,
            ...licDefaultCfg,
            ...(base.receiptConfig || {})
          }
        : {
            ...DEFAULT_RECEIPT_TEMPLATE_CONFIG,
            ...(base.receiptConfig || {}),
            ...licDefaultCfg
          };
      return {
        ...base,
        defaultTaxRateId: base.defaultTaxRateId || '',
        defaultTaxName: matchedTax ? matchedTax.name : null,
        defaultTaxRateBasisPoints: matchedTax ? Number(matchedTax.rateBasisPoints || 0) : 0,
        defaultTaxType: matchedTax ? (matchedTax.taxType || TaxType.TAX_EXCLUSIVE) : TaxType.EXEMPT,
        roundToNearestRupee: Boolean(base.roundToNearestRupee),
        allowCashierToggleCharges: Boolean(base.allowCashierToggleCharges),
        posCharges: Array.isArray(base.posCharges) ? base.posCharges : [],
        receiptConfig: mergedReceiptConfig
      };
    },
    update: async (storeId: string, dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.settings?.update) {
        return win.billmateAPI.settings.update(storeId, dto);
      }
      const current = getStoredSettings() || {};
      const licDefaultCfg = getLicenseDefaultReceiptConfig(dto?.vertical || current?.vertical);
      const updated = {
        ...current,
        ...dto,
        storeId,
        receiptConfig: dto.receiptConfig
          ? {
              ...DEFAULT_RECEIPT_TEMPLATE_CONFIG,
              ...licDefaultCfg,
              ...(current.receiptConfig || {}),
              ...dto.receiptConfig,
              isCustomizedByBusiness: true
            }
          : current.receiptConfig
      };
      saveStoredSettings(updated);
      await pushBrowserSyncEnvelopes([{
        entityType: 'STORE_SETTINGS',
        entityId: storeId,
        operation: 'UPDATE',
        payload: { ...updated, updatedAt: new Date().toISOString() }
      }]);
      const data = await (POSBridge as any).settings.get(storeId);
      return { success: true, data };
    }
  },

  hardware: {
    getConfig: async () => {
      const win = window as any;
      if (win.billmateAPI?.hardware?.getConfig) {
        return win.billmateAPI.hardware.getConfig();
      }
      try {
        const raw = localStorage.getItem('billmate_pos_hardware_config');
        if (raw) return JSON.parse(raw);
      } catch { /* ignore */ }
      return {
        printerType: 'VIRTUAL',
        printerHost: '192.168.1.100',
        printerPort: 9100,
        serialPath: 'COM1',
        spoolerName: '',
        paperSize: '80MM',
        autoKickDrawer: true,
        drawerPin: 0,
        scaleProtocol: 'GENERIC_ASCII',
        customerDisplayEnabled: true
      };
    },
    saveConfig: async (config: any) => {
      const win = window as any;
      if (win.billmateAPI?.hardware?.saveConfig) {
        return win.billmateAPI.hardware.saveConfig(config);
      }
      try {
        localStorage.setItem('billmate_pos_hardware_config', JSON.stringify(config));
      } catch { /* ignore */ }
      return { success: true, config };
    },
    printReceipt: async (receiptData: any) => {
      const win = window as any;
      if (win.billmateAPI?.hardware?.printReceipt) {
        return win.billmateAPI.hardware.printReceipt(receiptData);
      }
      console.log('Virtual Receipt Print:', receiptData);
      return { success: true, simulated: true, bytesWritten: 512 };
    },
    printBarcodeStickers: async (payload: {
      htmlDocument: string;
      silent?: boolean;
      printerName?: string;
      pageWidthMm?: number;
      pageHeightMm?: number;
    }) => {
      const win = window as any;
      if (win.billmateAPI?.hardware?.printBarcodeStickers) {
        return win.billmateAPI.hardware.printBarcodeStickers(payload);
      }
      if (typeof window !== 'undefined' && payload?.htmlDocument) {
        const w = window.open('', '_blank', 'width=760,height=600');
        if (w) {
          w.document.open();
          w.document.write(payload.htmlDocument);
          w.document.close();
          setTimeout(() => {
            try {
              w.focus();
              w.print();
            } catch {
              /* ignore */
            }
          }, 150);
          return { success: true };
        }
      }
      return { success: false, error: 'Unable to open print window.' };
    },
    listPrinters: async () => {
      const win = window as any;
      if (win.billmateAPI?.hardware?.listPrinters) {
        return win.billmateAPI.hardware.listPrinters();
      }
      return [];
    },
    testPrint: async (storeName?: string) => {
      const win = window as any;
      if (win.billmateAPI?.hardware?.testPrint) {
        return win.billmateAPI.hardware.testPrint(storeName);
      }
      return { success: true, simulated: true, bytesWritten: 320 };
    },
    kickDrawer: async (pin: 0 | 1 = 0) => {
      const win = window as any;
      if (win.billmateAPI?.hardware?.kickDrawer) {
        return win.billmateAPI.hardware.kickDrawer(pin);
      }
      return { success: true, simulated: true };
    },
    getScaleWeight: async () => {
      const win = window as any;
      if (win.billmateAPI?.hardware?.getScaleWeight) {
        return win.billmateAPI.hardware.getScaleWeight();
      }
      return { weightKg: 0, isStable: true, unit: 'KG', raw: '0.000 kg' };
    },
    injectScaleWeight: async (weightKg: number) => {
      const win = window as any;
      if (win.billmateAPI?.hardware?.injectScaleWeight) {
        return win.billmateAPI.hardware.injectScaleWeight(weightKg);
      }
      return { weightKg, isStable: true, unit: 'KG', raw: `${weightKg.toFixed(3)} kg` };
    },
    updateCustomerDisplay: async (type: string, payload: any) => {
      const win = window as any;
      if (win.billmateAPI?.hardware?.updateCustomerDisplay) {
        return win.billmateAPI.hardware.updateCustomerDisplay(type, payload);
      }
      return { success: true, lines: { line1: payload.totalStr || '', line2: '' } };
    }
  },

  restaurant: {
    getFloors: async (storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.getFloors) {
        return win.billmateAPI.restaurant.getFloors(storeId);
      }
      return [...getStoredFloors()];
    },
    getTables: async (floorId?: string, storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.getTables) {
        return win.billmateAPI.restaurant.getTables(floorId, storeId);
      }
      const tables = getStoredTables();
      if (floorId) {
        return tables.filter((t) => t.floorId === floorId);
      }
      return [...tables];
    },
    saveFloor: async (floor: any) => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.saveFloor) {
        return win.billmateAPI.restaurant.saveFloor(floor);
      }
      const floors = getStoredFloors();
      const newFloor = { id: `floor_${Date.now()}`, ...floor, sortOrder: floors.length + 1 };
      floors.push(newFloor);
      saveStoredFloors(floors);
      return { success: true, floor: newFloor };
    },
    saveTable: async (table: any) => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.saveTable) {
        return win.billmateAPI.restaurant.saveTable(table);
      }
      const tables = getStoredTables();
      if (table.id) {
        const idx = tables.findIndex((t) => t.id === table.id);
        if (idx >= 0) {
          tables[idx] = { ...tables[idx], ...table };
          saveStoredTables(tables);
          return { success: true, table: tables[idx] };
        }
      }
      const newTable = {
        id: `table_${Date.now()}`,
        status: 'AVAILABLE',
        activeOrderId: null,
        activeWaiterName: null,
        currentSubtotalCents: 0,
        ...table
      };
      tables.push(newTable);
      saveStoredTables(tables);
      return { success: true, table: newTable };
    },
    deleteTable: async (tableId: string) => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.deleteTable) {
        return win.billmateAPI.restaurant.deleteTable(tableId);
      }
      let tables = getStoredTables();
      tables = tables.filter((t) => t.id !== tableId);
      saveStoredTables(tables);
      return { success: true };
    },
    updateTableStatus: async (tableId: string, status: string) => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.updateTableStatus) {
        return win.billmateAPI.restaurant.updateTableStatus(tableId, status);
      }
      const tables = getStoredTables();
      const tbl = tables.find((t) => t.id === tableId);
      if (tbl) {
        tbl.status = status;
        if (status === 'AVAILABLE') {
          const kotOrders = getStoredKOTOrders();
          let changed = false;
          for (const k of kotOrders) {
            if (k.tableId === tableId && !['SETTLED', 'COMPLETED', 'CANCELLED'].includes(k.status)) {
              k.status = 'SETTLED';
              changed = true;
            }
          }
          if (changed) saveStoredKOTOrders(kotOrders);
          tbl.activeOrderId = null;
          tbl.activeWaiterName = null;
          tbl.activeWaiterId = null;
          tbl.activeKotStatus = null;
          tbl.activeKotNumber = null;
          tbl.currentSubtotalCents = 0;
          tbl.occupiedSince = undefined;
        }
        saveStoredTables(tables);
      }
      return { success: true, table: tbl };
    },
    createKOT: async (dto: { tableId: string; waiterId?: string; waiterName?: string; guestCount?: number; items: any[]; notes?: string }) => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.createKOT) {
        return win.billmateAPI.restaurant.createKOT(dto);
      }
      const tables = getStoredTables();
      const tbl = tables.find((t) => t.id === dto.tableId);
      const kotOrders = getStoredKOTOrders();
      const existingOrder = tbl?.activeOrderId ? kotOrders.find((o) => o.id === tbl.activeOrderId) : null;
      const subtotalCents = dto.items.reduce((s, it) => s + (it.totalCents || it.unitPriceCents * it.quantity), 0);

      let kotOrder: any;
      if (existingOrder && !['SETTLED', 'COMPLETED', 'CANCELLED'].includes(existingOrder.status)) {
        existingOrder.items = dto.items;
        existingOrder.subtotalCents = subtotalCents;
        existingOrder.status = 'SENT_TO_KITCHEN';
        if (dto.notes) existingOrder.notes = dto.notes;
        if (dto.guestCount) existingOrder.guestCount = dto.guestCount;
        kotOrder = existingOrder;
      } else {
        const kotNumber = `#${Math.floor(1000 + Math.random() * 9000)}`;
        kotOrder = {
          id: `order_kot_${Date.now()}`,
          kotNumber,
          tableId: dto.tableId,
          tableName: tbl?.tableNumber || 'Table',
          waiterId: dto.waiterId || '',
          waiterName: dto.waiterName || 'Staff',
          guestCount: dto.guestCount || 2,
          items: dto.items,
          notes: dto.notes,
          status: 'SENT_TO_KITCHEN',
          subtotalCents,
          createdAt: new Date().toISOString()
        };
        kotOrders.push(kotOrder);
      }
      saveStoredKOTOrders(kotOrders);

      if (tbl) {
        tbl.status = 'OCCUPIED';
        tbl.activeOrderId = kotOrder.id;
        tbl.activeWaiterId = kotOrder.waiterId;
        tbl.activeWaiterName = kotOrder.waiterName;
        tbl.activeKotNumber = kotOrder.kotNumber;
        tbl.activeKotStatus = kotOrder.status;
        tbl.guestCount = kotOrder.guestCount || 2;
        tbl.currentSubtotalCents = subtotalCents;
        tbl.occupiedSince = tbl.occupiedSince || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        saveStoredTables(tables);
      }

      return { success: true, kotOrder };
    },
    getTableOrder: async (tableId: string) => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.getTableOrder) {
        return win.billmateAPI.restaurant.getTableOrder(tableId);
      }
      const tables = getStoredTables();
      const tbl = tables.find((t) => t.id === tableId);
      if (!tbl || !tbl.activeOrderId) return null;
      const kotOrders = getStoredKOTOrders();
      const order = kotOrders.find((o) => o.id === tbl.activeOrderId || o.tableId === tableId);
      return order || null;
    },
    mergeTables: async (sourceTableId: string, targetTableId: string) => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.mergeTables) {
        return win.billmateAPI.restaurant.mergeTables(sourceTableId, targetTableId);
      }
      return { success: true };
    },
    deleteFloor: async (floorId: string) => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.deleteFloor) {
        return win.billmateAPI.restaurant.deleteFloor(floorId);
      }
      return { success: true };
    },
    settleTable: async (tableId: string, paymentMethod: string, userId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.settleTable) {
        return win.billmateAPI.restaurant.settleTable(tableId, paymentMethod, userId);
      }
      const tables = getStoredTables();
      const tbl = tables.find((t) => t.id === tableId);
      if (tbl) {
        const kotOrders = getStoredKOTOrders();
        const order = kotOrders.find((o) => o.id === tbl.activeOrderId);
        if (order) {
          order.status = 'COMPLETED';
          order.paymentMethod = paymentMethod;
          saveStoredKOTOrders(kotOrders);

          // Record as completed restaurant sale
          const tableSale = {
            id: `sale_tbl_${Date.now()}`,
            invoiceNumber: `INV-REST-${Date.now().toString().slice(-6)}`,
            storeId: tbl.storeId || 'store_default',
            userName: order.waiterName || 'Staff',
            customerName: `Dine-In (${tbl.tableNumber})`,
            status: 'COMPLETED',
            totalCents: order.subtotalCents,
            itemsCount: order.items?.length || 1,
            paymentMethod,
            createdAt: new Date().toISOString()
          };
          const sales = getStoredSales();
          sales.unshift(tableSale);
          saveStoredSales(sales);
        }
        tbl.status = 'AVAILABLE';
        tbl.activeOrderId = null;
        tbl.activeWaiterName = null;
        tbl.currentSubtotalCents = 0;
        tbl.occupiedSince = undefined;
        saveStoredTables(tables);
      }
      return { success: true };
    },
    getKOTQueue: async () => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.getKOTQueue) {
        return win.billmateAPI.restaurant.getKOTQueue();
      }
      const kotOrders = getStoredKOTOrders();
      return kotOrders.filter((k) => k.status === 'SENT_TO_KITCHEN' || k.status === 'PREPARING' || k.status === 'READY_FOR_PICKUP');
    },
    getKOTHistory: async () => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.getKOTHistory) {
        return win.billmateAPI.restaurant.getKOTHistory();
      }
      return [...getStoredKOTOrders()].reverse();
    },
    updateKOTStatus: async (orderId: string, status: string) => {
      const win = window as any;
      if (win.billmateAPI?.restaurant?.updateKOTStatus) {
        return win.billmateAPI.restaurant.updateKOTStatus(orderId, status);
      }
      const kotOrders = getStoredKOTOrders();
      const order = kotOrders.find((o) => o.id === orderId);
      if (order) {
        order.status = status;
        saveStoredKOTOrders(kotOrders);
        const tables = getStoredTables();
        const tbl = tables.find((t) => t.id === order.tableId || t.activeOrderId === orderId);
        if (tbl) {
          tbl.activeKotStatus = status;
          if (status === 'BILL_REQUESTED') tbl.status = 'BILLING';
          saveStoredTables(tables);
        }
      }
      return { success: true, order };
    }
  },

  purchasing: {
    getVendors: async () => {
      const win = window as any;
      if (win.billmateAPI?.purchasing?.getVendors) {
        return win.billmateAPI.purchasing.getVendors();
      }
      return [...getStoredVendors()];
    },
    createVendor: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.purchasing?.createVendor) {
        return win.billmateAPI.purchasing.createVendor(dto);
      }
      const vendors = getStoredVendors();
      const newV = { id: `vend_${Date.now()}`, balancePayableCents: 0, ...dto };
      vendors.push(newV);
      saveStoredVendors(vendors);
      return { success: true, vendor: newV };
    },
    getPurchaseOrders: async () => {
      const win = window as any;
      if (win.billmateAPI?.purchasing?.getPurchaseOrders) {
        return win.billmateAPI.purchasing.getPurchaseOrders();
      }
      return [...getStoredPurchaseOrders()];
    },
    createPurchaseOrder: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.purchasing?.createPurchaseOrder) {
        return win.billmateAPI.purchasing.createPurchaseOrder(dto);
      }
      const pos = getStoredPurchaseOrders();
      const po = {
        id: `po_${Date.now()}`,
        poNumber: `PO-${Date.now().toString().slice(-6)}`,
        createdAt: new Date().toISOString(),
        status: 'ORDERED',
        ...dto
      };
      pos.push(po);
      saveStoredPurchaseOrders(pos);
      return { success: true, purchaseOrder: po };
    },
    deleteVendor: async (vendorId: string) => {
      const win = window as any;
      if (win.billmateAPI?.purchasing?.deleteVendor) {
        return win.billmateAPI.purchasing.deleteVendor(vendorId);
      }
      let vendors = getStoredVendors();
      vendors = vendors.filter((v) => v.id !== vendorId);
      saveStoredVendors(vendors);
      return { success: true };
    },
    receivePurchaseOrder: async (poId: string, userId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.purchasing?.receivePurchaseOrder) {
        return win.billmateAPI.purchasing.receivePurchaseOrder(poId, userId);
      }
      const pos = getStoredPurchaseOrders();
      const po = pos.find((p) => p.id === poId);
      if (po) {
        po.status = 'RECEIVED';
        saveStoredPurchaseOrders(pos);
      }
      return { success: true, purchaseOrder: po };
    }
  },

  parkedSales: {
    list: async (storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.parkedSales?.list) {
        return win.billmateAPI.parkedSales.list(storeId);
      }
      try {
        const raw = localStorage.getItem(getLicenseScopedKey('billmate_pos_parked_sales', storeId));
        return raw ? JSON.parse(raw) : [];
      } catch {
        return [];
      }
    },
    save: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.parkedSales?.save) {
        return win.billmateAPI.parkedSales.save(dto);
      }
      const key = getLicenseScopedKey('billmate_pos_parked_sales', dto?.storeId);
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      const item = { id: dto.id || `HOLD-${Date.now().toString().slice(-5)}`, timestamp: new Date().toISOString(), ...dto };
      list.unshift(item);
      localStorage.setItem(key, JSON.stringify(list));
      return { success: true, parked: item };
    },
    delete: async (id: string, storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.parkedSales?.delete) {
        return win.billmateAPI.parkedSales.delete(id);
      }
      const key = getLicenseScopedKey('billmate_pos_parked_sales', storeId);
      const list = JSON.parse(localStorage.getItem(key) || '[]').filter((x: any) => x.id !== id);
      localStorage.setItem(key, JSON.stringify(list));
      return { success: true };
    }
  },

  system: {
    clearAllData: async () => {
      const win = window as any;
      if (win.billmateAPI?.system?.clearAllData) {
        await win.billmateAPI.system.clearAllData();
      }
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('billmate_') || k.startsWith('bmt_'))) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        localStorage.removeItem(k);
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('billmate:data-cleared'));
      }
      return { success: true };
    },
    getAppInfo: async () => {
      const win = window as any;
      if (win.billmateAPI?.system?.getAppInfo) {
        return win.billmateAPI.system.getAppInfo();
      }
      return {
        name: 'Billmate POS',
        version: '1.0.3',
        electronVersion: 'Web Preview',
        nodeVersion: 'Browser Runtime',
        platform: 'win32',
        arch: 'x64',
        isPackaged: false,
        deviceId: localStorage.getItem('billmate_terminal_device_id') || 'dev_web_preview',
        dataDir: '%APPDATA%\\Billmate POS',
        dbPath: '%APPDATA%\\Billmate POS\\billmate_pos.db',
        logPath: '%APPDATA%\\Billmate POS\\logs\\app.log',
        authorityUrl: getBrowserAuthorityUrl()
      };
    },
    getStartupSettings: async () => {
      const win = window as any;
      if (win.billmateAPI?.system?.getStartupSettings) {
        return win.billmateAPI.system.getStartupSettings();
      }
      return {
        openAtLogin: localStorage.getItem('billmate_open_at_login') === 'true'
      };
    },
    setStartupSettings: async (dto: { openAtLogin: boolean }) => {
      const win = window as any;
      if (win.billmateAPI?.system?.setStartupSettings) {
        return win.billmateAPI.system.setStartupSettings(dto);
      }
      localStorage.setItem('billmate_open_at_login', dto.openAtLogin ? 'true' : 'false');
      return { success: true, openAtLogin: dto.openAtLogin };
    },
    listBackups: async () => {
      const win = window as any;
      if (win.billmateAPI?.system?.listBackups) {
        return win.billmateAPI.system.listBackups();
      }
      try {
        return JSON.parse(localStorage.getItem(`billmate_browser_backups_${getActiveLicenseId()}`) || '[]');
      } catch {
        return [];
      }
    },
    createBackup: async (reason?: string) => {
      const win = window as any;
      if (win.billmateAPI?.system?.createBackup) {
        return win.billmateAPI.system.createBackup(reason);
      }
      const key = `billmate_browser_backups_${getActiveLicenseId()}`;
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      const snap = {
        id: `billmate-pos-v1.0.0-${reason || 'manual'}-${Date.now()}.bmtsnap`,
        fileName: `billmate-pos-v1.0.0-${reason || 'manual'}-${Date.now()}.bmtsnap`,
        filePath: 'Protected Vault Snapshot',
        sizeBytes: 131072,
        createdAt: new Date().toISOString(),
        appVersion: '1.0.0',
        reason: reason || 'manual',
        encrypted: true,
        licenseId: getActiveLicenseId(),
        sha256: 'e3b0c44298fc1c149afbf4c8996fb924'
      };
      list.unshift(snap);
      localStorage.setItem(key, JSON.stringify(list.slice(0, 12)));
      return { success: true, backup: snap };
    },
    restoreBackup: async (backupIdOrPath: string) => {
      const win = window as any;
      if (win.billmateAPI?.system?.restoreBackup) {
        return win.billmateAPI.system.restoreBackup(backupIdOrPath);
      }
      return { success: true, restoredFrom: backupIdOrPath, safetySnapshotPath: 'pre-restore-safety.bmtsnap' };
    },
    exportBackupDialog: async (password?: string) => {
      const win = window as any;
      if (win.billmateAPI?.system?.exportBackupDialog) {
        return win.billmateAPI.system.exportBackupDialog(password);
      }
      return { success: false, error: 'Password-encrypted file export requires the installed Billmate POS desktop app.' };
    },
    selectBackupArchiveForImport: async () => {
      const win = window as any;
      if (win.billmateAPI?.system?.selectBackupArchiveForImport) {
        return win.billmateAPI.system.selectBackupArchiveForImport();
      }
      return { success: false, error: 'File import dialog requires the installed Billmate POS desktop app.' };
    },
    importBackupArchive: async (filePath: string, password: string) => {
      const win = window as any;
      if (win.billmateAPI?.system?.importBackupArchive) {
        return win.billmateAPI.system.importBackupArchive(filePath, password);
      }
      return { success: false, error: 'Encrypted archive import requires the installed Billmate POS desktop app.' };
    }
  },

  diagnostics: {
    submitIssue: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.diagnostics?.submitIssue) {
        return win.billmateAPI.diagnostics.submitIssue(dto);
      }
      const key = `billmate_browser_issues_${getActiveLicenseId()}`;
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      const issue = {
        id: `iss_web_${Date.now()}`,
        reportCode: `RPT-${Date.now().toString(36).toUpperCase().slice(-5)}`,
        source: dto.source || 'MANUAL',
        licenseId: getActiveLicenseId(),
        category: dto.category || 'OTHER',
        severity: dto.severity || 'MEDIUM',
        affectedModule: dto.affectedModule || 'POS',
        relatedInvoiceId: dto.relatedInvoiceId,
        relatedTransactionId: dto.relatedTransactionId,
        title: dto.title,
        description: dto.description,
        status: 'NEW',
        transmissionStatus: 'QUEUED',
        createdAt: new Date().toISOString()
      };
      list.unshift(issue);
      localStorage.setItem(key, JSON.stringify(list));
      try {
        const res = await fetch(`${getBrowserAuthorityUrl()}/api/v1/diagnostics/issues`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(issue)
        });
        if (res.ok) issue.transmissionStatus = 'SENT';
      } catch { /* offline */ }
      localStorage.setItem(key, JSON.stringify(list));
      return { success: true, issue, transmittedOnline: issue.transmissionStatus === 'SENT' };
    },
    listIssues: async () => {
      const win = window as any;
      if (win.billmateAPI?.diagnostics?.listIssues) {
        return win.billmateAPI.diagnostics.listIssues();
      }
      try {
        return JSON.parse(localStorage.getItem(`billmate_browser_issues_${getActiveLicenseId()}`) || '[]');
      } catch {
        return [];
      }
    },
    previewDbSnapshot: async (opts?: any) => {
      const win = window as any;
      if (win.billmateAPI?.diagnostics?.previewDbSnapshot) {
        return win.billmateAPI.diagnostics.previewDbSnapshot(opts);
      }
      return {
        capturedAt: new Date().toISOString(),
        licenseId: getActiveLicenseId(),
        queriedInvoiceId: opts?.relatedInvoiceId || null,
        salesCount: getStoredSales().length
      };
    },
    flushNow: async () => {
      const win = window as any;
      if (win.billmateAPI?.diagnostics?.flushNow) {
        return win.billmateAPI.diagnostics.flushNow();
      }
      return { success: true };
    },
    captureRuntimeError: async (payload: any) => {
      const win = window as any;
      if (win.billmateAPI?.diagnostics?.captureRuntimeError) {
        return win.billmateAPI.diagnostics.captureRuntimeError(payload);
      }
      return { success: false };
    }
  },

  updates: {
    getStatus: async () => {
      const win = window as any;
      if (win.billmateUpdates?.getStatus) {
        return win.billmateUpdates.getStatus();
      }
      return {
        phase: 'idle',
        currentVersion: '1.0.0',
        latestVersion: '1.0.0',
        updateAvailable: false,
        suppressedByUser: false,
        latestRelease: null,
        downloadUrl: null,
        stagedInstallerPath: null,
        verifiedSha256: false,
        verifiedSignature: false,
        lastCheckedAt: null,
        errorMessage: null,
        progress: null
      };
    },
    getSettings: async () => {
      const win = window as any;
      if (win.billmateUpdates?.getSettings) {
        return win.billmateUpdates.getSettings();
      }
      try {
        const saved = JSON.parse(localStorage.getItem('billmate_update_settings') || 'null');
        if (saved) return saved;
      } catch { /* fallback */ }
      return {
        checkOnStartup: true,
        checkIntervalMinutes: 240,
        notifyOnAvailable: true,
        autoDownload: false,
        autoInstall: false,
        channel: 'stable',
        skippedVersion: null,
        postponedUntil: null,
        customUpdateUrl: ''
      };
    },
    saveSettings: async (partial: any) => {
      const win = window as any;
      if (win.billmateUpdates?.saveSettings) {
        return win.billmateUpdates.saveSettings(partial);
      }
      const cur = await (POSBridge as any).updates.getSettings();
      const next = { ...cur, ...partial };
      localStorage.setItem('billmate_update_settings', JSON.stringify(next));
      return { success: true, settings: next };
    },
    checkForUpdates: async (manual: boolean = true) => {
      const win = window as any;
      if (win.billmateUpdates?.checkForUpdates) {
        return win.billmateUpdates.checkForUpdates(manual);
      }
      const authUrl = getBrowserAuthorityUrl();
      try {
        const res = await fetch(`${authUrl}/api/v1/updates/latest?currentVersion=1.0.0&channel=stable&platform=win32`);
        const json = await res.json();
        const latest = json?.data?.latest || null;
        const updateAvailable = Boolean(json?.data?.updateAvailable);
        return {
          phase: updateAvailable ? 'available' : 'up-to-date',
          currentVersion: '1.0.0',
          latestVersion: latest?.version || '1.0.0',
          updateAvailable,
          suppressedByUser: false,
          latestRelease: latest,
          downloadUrl: json?.data?.downloadUrl || null,
          stagedInstallerPath: null,
          verifiedSha256: false,
          verifiedSignature: true,
          lastCheckedAt: new Date().toISOString(),
          errorMessage: null,
          progress: null
        };
      } catch (err: any) {
        return {
          phase: 'error',
          currentVersion: '1.0.0',
          latestVersion: null,
          updateAvailable: false,
          suppressedByUser: false,
          latestRelease: null,
          downloadUrl: null,
          stagedInstallerPath: null,
          verifiedSha256: false,
          verifiedSignature: false,
          lastCheckedAt: new Date().toISOString(),
          errorMessage: err?.message || 'Unable to reach Update Server.',
          progress: null
        };
      }
    },
    downloadUpdate: async () => {
      const win = window as any;
      if (win.billmateUpdates?.downloadUpdate) {
        return win.billmateUpdates.downloadUpdate();
      }
      throw new Error('Installer downloading requires the installed Billmate POS desktop executable.');
    },
    installUpdate: async (silent?: boolean) => {
      const win = window as any;
      if (win.billmateUpdates?.installUpdate) {
        return win.billmateUpdates.installUpdate(silent);
      }
      return { success: false, error: 'Installer launch requires the installed Billmate POS desktop executable.' };
    },
    postponeUpdate: async (hours: number = 24) => {
      const win = window as any;
      if (win.billmateUpdates?.postponeUpdate) {
        return win.billmateUpdates.postponeUpdate(hours);
      }
      return (POSBridge as any).updates.saveSettings({
        postponedUntil: new Date(Date.now() + hours * 3600 * 1000).toISOString()
      });
    },
    skipVersion: async (version: string | null) => {
      const win = window as any;
      if (win.billmateUpdates?.skipVersion) {
        return win.billmateUpdates.skipVersion(version);
      }
      return (POSBridge as any).updates.saveSettings({ skippedVersion: version });
    },
    getReleaseHistory: async () => {
      const win = window as any;
      if (win.billmateUpdates?.getReleaseHistory) {
        return win.billmateUpdates.getReleaseHistory();
      }
      const authUrl = getBrowserAuthorityUrl();
      try {
        const res = await fetch(`${authUrl}/api/v1/updates/history?channel=stable`);
        const json = await res.json();
        return { success: true, history: Array.isArray(json?.data) ? json.data : [] };
      } catch {
        return { success: false, history: [] };
      }
    }
  },

  sync: {
    getStatus: async () => {
      const win = window as any;
      if (win.billmateAPI?.sync?.getStatus) {
        return win.billmateAPI.sync.getStatus();
      }
      return {
        pendingOutboxCount: 0,
        activePeersCount: 0,
        lastSyncTimestamp: null,
        isMeshConnected: false
      };
    },
    getPeers: async () => {
      const win = window as any;
      if (win.billmateAPI?.sync?.getPeers) {
        return win.billmateAPI.sync.getPeers();
      }
      return [];
    },
    triggerNow: async () => {
      const win = window as any;
      if (win.billmateAPI?.sync?.triggerNow) {
        return win.billmateAPI.sync.triggerNow();
      }
      return { success: true };
    }
  },

  trade: {
    getConfig: async (storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.getConfig) return win.billmateAPI.trade.getConfig(storeId);
      return null;
    },
    saveConfig: async (storeId: string | undefined, patch: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.saveConfig) return win.billmateAPI.trade.saveConfig(storeId, patch);
      return { success: false, error: 'Desktop IPC required' };
    },
    stockIn: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.stockIn) return win.billmateAPI.trade.stockIn(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    stockOut: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.stockOut) return win.billmateAPI.trade.stockOut(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    listSerials: async (filters?: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.listSerials) return win.billmateAPI.trade.listSerials(filters);
      return [];
    },
    lookupUnit: async (query: string, storeId?: string, opts?: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.lookupUnit) return win.billmateAPI.trade.lookupUnit(query, storeId, opts);
      return null;
    },
    updateUnitStatus: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.updateUnitStatus) return win.billmateAPI.trade.updateUnitStatus(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    refundUnit: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.refundUnit) return win.billmateAPI.trade.refundUnit(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    refundVerifiedInvoice: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.refundVerifiedInvoice) return win.billmateAPI.trade.refundVerifiedInvoice(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    verifyDeviceOnSale: async (dto: { saleId: string; scannedCode: string; storeId?: string }) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.verifyDeviceOnSale) return win.billmateAPI.trade.verifyDeviceOnSale(dto);
      return { matched: false, verdict: 'UNKNOWN_STICKER_OR_SERIAL', message: 'Desktop IPC required' };
    },
    createDraftSale: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.createDraftSale) return win.billmateAPI.trade.createDraftSale(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    listDraftSales: async (filters?: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.listDraftSales) return win.billmateAPI.trade.listDraftSales(filters);
      return [];
    },
    cancelDraftSale: async (draftId: string, storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.cancelDraftSale) return win.billmateAPI.trade.cancelDraftSale(draftId, storeId);
      return { success: false, error: 'Desktop IPC required' };
    },
    finalizeDraftSale: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.finalizeDraftSale) return win.billmateAPI.trade.finalizeDraftSale(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    createRepairTicket: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.createRepairTicket) return win.billmateAPI.trade.createRepairTicket(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    listRepairTickets: async (filters?: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.listRepairTickets) return win.billmateAPI.trade.listRepairTickets(filters);
      return [];
    },
    lookupRepair: async (code: string, storeId?: string, opts?: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.lookupRepair) return win.billmateAPI.trade.lookupRepair(code, storeId, opts);
      return null;
    },
    updateRepairTicket: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.updateRepairTicket) return win.billmateAPI.trade.updateRepairTicket(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    createDocument: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.createDocument) return win.billmateAPI.trade.createDocument(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    listDocuments: async (filters?: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.listDocuments) return win.billmateAPI.trade.listDocuments(filters);
      return [];
    },
    createInvoice: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.createInvoice) return win.billmateAPI.trade.createInvoice(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    convertQuotation: async (quotationId: string, opts: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.convertQuotation) return win.billmateAPI.trade.convertQuotation(quotationId, opts);
      return { success: false, error: 'Desktop IPC required' };
    },
    listContracts: async (filters?: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.listContracts) return win.billmateAPI.trade.listContracts(filters);
      return [];
    },
    getContract: async (idOrInv: string) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.getContract) return win.billmateAPI.trade.getContract(idOrInv);
      return null;
    },
    collectInstallment: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.collectInstallment) return win.billmateAPI.trade.collectInstallment(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    updateDefaulterMeta: async (dto: any) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.updateDefaulterMeta) return win.billmateAPI.trade.updateDefaulterMeta(dto);
      return { success: false, error: 'Desktop IPC required' };
    },
    getDefaultersQueue: async (storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.getDefaultersQueue) return win.billmateAPI.trade.getDefaultersQueue(storeId);
      return { summary: {}, defaulters: [], overdueList: [], whatsappQueue: [] };
    },
    openWhatsAppReminder: async (payload: { url: string; scheduleId?: string; channel?: 'CUSTOMER' | 'GUARANTOR' }) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.openWhatsAppReminder) return win.billmateAPI.trade.openWhatsAppReminder(payload);
      if (typeof window !== 'undefined' && payload?.url) {
        window.open(payload.url, '_blank', 'noopener,noreferrer');
      }
      return { success: true };
    },
    getDocumentSignature: async (docKind: string, refIdOrInv: string) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.getDocumentSignature) return win.billmateAPI.trade.getDocumentSignature(docKind, refIdOrInv);
      return null;
    },
    verifyInvoice: async (query: string, storeId?: string) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.verifyInvoice) return win.billmateAPI.trade.verifyInvoice(query, storeId);
      return { isAuthentic: false, reason: 'Desktop IPC required' };
    },
    printA4Html: async (payload: { html: string; silent?: boolean; printerName?: string; landscape?: boolean }) => {
      const win = window as any;
      if (win.billmateAPI?.trade?.printA4Html) return win.billmateAPI.trade.printA4Html(payload);
      if (typeof window !== 'undefined') {
        const w = window.open('', '_blank', 'width=900,height=1100');
        if (w) {
          w.document.open();
          w.document.write(payload.html);
          w.document.close();
          setTimeout(() => w.print(), 350);
          return { success: true };
        }
      }
      return { success: false, error: 'Unable to open print window.' };
    }
  }
};

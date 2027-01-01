import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'apps', 'desktop-pos', 'dist');
const OUT_DIR = path.join(ROOT_DIR, 'docs', '_guide_assets', 'screenshots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const BROWSER_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];

function findBrowser(): string {
  for (const b of BROWSER_CANDIDATES) {
    if (fs.existsSync(b)) return b;
  }
  throw new Error('No Chromium browser (Chrome/Edge) found.');
}

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2'
};

async function startStaticAndMockServer(): Promise<{ server: http.Server; baseUrl: string }> {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;

    if (pathname === '/api/v1/licensing/validate') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ success: true, data: { status: 'ACTIVE' } }));
      return;
    }
    if (pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ success: true, status: 'operational' }));
      return;
    }
    if (pathname.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ success: true, data: { envelopes: [], hasStoreConfigured: true } }));
      return;
    }

    let filePath = path.join(DIST_DIR, pathname === '/' ? 'index.html' : pathname);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

class CdpClient {
  private ws!: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

  async connect(wsUrl: string): Promise<void> {
    this.ws = new WebSocket(wsUrl);
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      }
    });
    await new Promise<void>((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (err) => reject(err));
    });
  }

  send(method: string, params: Record<string, any> = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalJs(expression: string): Promise<any> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (res?.exceptionDetails) {
      throw new Error(`JS Eval Error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res?.result?.value;
  }

  async screenshot(filename: string): Promise<string> {
    const res = await this.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false
    });
    const outPath = path.join(OUT_DIR, filename);
    fs.writeFileSync(outPath, Buffer.from(res.data, 'base64'));
    console.log(`Captured: ${outPath}`);
    return outPath;
  }

  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForDebuggerEndpoint(debugPort: number): Promise<string> {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      if (res.ok) {
        const list = (await res.json()) as any[];
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch { /* retry */ }
    await sleep(250);
  }
  throw new Error('Timed out waiting for Chromium CDP endpoint');
}

function buildSeedStorageScript(baseUrl: string, theme: 'dark' | 'light' = 'dark'): string {
  const licId = 'lic_rest_guide_2027';
  const storeId = 'biz_zauq_lahore';
  const now = new Date().toISOString();

  const licenseArtifact = {
    payload: {
      license_id: licId,
      license_key: 'BMT-REST-2027-ZAUQ',
      customer_id: 'cust_zauq',
      business_id: storeId,
      business_name: 'Zauq-e-Lahore Family Restaurant',
      business_type: 'restaurant',
      plan: 'enterprise',
      status: 'ACTIVE',
      max_devices: 6,
      max_branches: 2,
      max_users: 20,
      issued_at: now,
      expires_at: '2029-12-31T23:59:59.000Z',
      features: [
        'pos',
        'inventory',
        'purchasing',
        'reports',
        'multi_counter',
        'multi_branch',
        'customer_credit',
        'restaurant',
        'restaurant:floor_tables',
        'restaurant:kot_kitchen',
        'restaurant:kds_display',
        'restaurant:split_merge_bill',
        'restaurant:order_modes'
      ]
    },
    signature: 'ed25519_verified_guide_signature',
    key_id: 'bmt_key_2026_01'
  };

  const storeSettings = {
    storeId,
    licenseId: licId,
    name: 'Zauq-e-Lahore Family Restaurant',
    code: 'STR-ZAUQ',
    vertical: 'RESTAURANT',
    phone: '042-35751122',
    address: 'MM Alam Road, Gulberg III',
    city: 'Lahore',
    currency: 'PKR',
    taxRegistrationNumber: 'STRN-8841209-7',
    shiftMode: 'SINGLE_DAILY',
    defaultTaxRateId: 'tax_gst_restaurant',
    defaultTaxName: 'Restaurant GST (5%)',
    defaultTaxRateBasisPoints: 500,
    taxInclusivePricing: false,
    posCharges: [
      { id: 'chg_service', name: 'Service Charge (Dine-In)', type: 'FIXED', value: 5000, enabled: true, orderModes: ['DINE_IN'] },
      { id: 'chg_packing', name: 'Parcel Packing Box', type: 'FIXED', value: 3000, enabled: true, orderModes: ['TAKEAWAY', 'DELIVERY'] }
    ],
    receiptHeader: 'ZAUQ-E-LAHORE RESTAURANT',
    receiptFooter: 'Shukriya! Dobara Tashreef Layein • Software by Billmate POS',
    enableBarcodePrinting: true
  };

  const users = [
    {
      id: 'usr_admin_owner',
      licenseId: licId,
      storeId,
      username: 'junaid',
      fullName: 'Junaid Ikram (Admin / Owner)',
      role: 'ADMIN',
      phone: '0300-8411223',
      defaultPin: '0000',
      permissionsJson: JSON.stringify(['*'])
    },
    {
      id: 'usr_manager_tariq',
      licenseId: licId,
      storeId,
      username: 'kamran',
      fullName: 'Kamran Malik (Floor Manager)',
      role: 'MANAGER',
      phone: '0321-4455667',
      defaultPin: '5555',
      permissionsJson: JSON.stringify(['pos:*', 'inventory:*', 'reports:*', 'shift:*', 'customer:*', 'restaurant:floor_tables', 'restaurant:take_orders'])
    },
    {
      id: 'usr_cashier_hamza',
      licenseId: licId,
      storeId,
      username: 'hamza',
      fullName: 'Hamza (Cashier)',
      role: 'CASHIER',
      phone: '0333-7788990',
      defaultPin: '1111',
      permissionsJson: JSON.stringify(['pos:checkout', 'pos:apply_discount', 'pos:reprint_receipt', 'restaurant:floor_tables', 'shift:open_close', 'customer:view_khata', 'customer:record_payment'])
    },
    {
      id: 'usr_waiter_bilal',
      licenseId: licId,
      storeId,
      username: 'bilal',
      fullName: 'Bilal (Waiter)',
      role: 'WAITER',
      phone: '0301-2233445',
      defaultPin: '2222',
      permissionsJson: JSON.stringify(['restaurant:floor_tables', 'restaurant:take_orders'])
    },
    {
      id: 'usr_waiter_usman',
      licenseId: licId,
      storeId,
      username: 'usman',
      fullName: 'Usman (Waiter)',
      role: 'WAITER',
      phone: '0302-9988776',
      defaultPin: '3333',
      permissionsJson: JSON.stringify(['restaurant:floor_tables', 'restaurant:take_orders'])
    },
    {
      id: 'usr_chef_ustad',
      licenseId: licId,
      storeId,
      username: 'chef',
      fullName: 'Ustad Tariq (Head Chef)',
      role: 'CHEF',
      phone: '0345-6677889',
      defaultPin: '4444',
      permissionsJson: JSON.stringify(['restaurant:kds_view', 'restaurant:prep_status'])
    }
  ];

  const categories = [
    { id: 'cat_karahi', name: 'Karahi & Handi', code: 'KAR' },
    { id: 'cat_bbq', name: 'Charcoal BBQ', code: 'BBQ' },
    { id: 'cat_rice', name: 'Biryani & Pulao', code: 'RIC' },
    { id: 'cat_bread', name: 'Tandoor & Naan', code: 'BRD' },
    { id: 'cat_drinks', name: 'Drinks & Lassi', code: 'DRK' }
  ];

  const products = [
    { id: 'prd_mutton_karahi', sku: 'REST-MK-01', barcode: '8964001001112', name: 'Special Mutton Karahi (Full)', categoryId: 'cat_karahi', categoryName: 'Karahi & Handi', unit: 'PIECE', costPriceCents: 190000, sellingPriceCents: 320000, currentStock: 25, lowStockThreshold: 8, taxRateBasisPoints: 500 },
    { id: 'prd_chicken_handi', sku: 'REST-CH-02', barcode: '8964001002119', name: 'Chicken Makhni Handi', categoryId: 'cat_karahi', categoryName: 'Karahi & Handi', unit: 'PIECE', costPriceCents: 105000, sellingPriceCents: 185000, currentStock: 30, lowStockThreshold: 8, taxRateBasisPoints: 500 },
    { id: 'prd_seekh_kabab', sku: 'REST-BBQ-01', barcode: '8964001003116', name: 'Reshmi Seekh Kabab (Platter)', categoryId: 'cat_bbq', categoryName: 'Charcoal BBQ', unit: 'PIECE', costPriceCents: 65000, sellingPriceCents: 125000, currentStock: 40, lowStockThreshold: 10, taxRateBasisPoints: 500 },
    { id: 'prd_malai_boti', sku: 'REST-BBQ-02', barcode: '8964001004113', name: 'Chicken Malai Boti (12 Pcs)', categoryId: 'cat_bbq', categoryName: 'Charcoal BBQ', unit: 'PIECE', costPriceCents: 60000, sellingPriceCents: 115000, currentStock: 35, lowStockThreshold: 10, taxRateBasisPoints: 500 },
    { id: 'prd_sindhi_biryani', sku: 'REST-RIC-01', barcode: '8964001005110', name: 'Special Mutton Biryani', categoryId: 'cat_rice', categoryName: 'Biryani & Pulao', unit: 'PIECE', costPriceCents: 45000, sellingPriceCents: 85000, currentStock: 50, lowStockThreshold: 12, taxRateBasisPoints: 500 },
    { id: 'prd_garlic_naan', sku: 'REST-BRD-01', barcode: '8964001006117', name: 'Garlic Roghni Naan', categoryId: 'cat_bread', categoryName: 'Tandoor & Naan', unit: 'PIECE', costPriceCents: 4000, sellingPriceCents: 12000, currentStock: 200, lowStockThreshold: 30, taxRateBasisPoints: 500 },
    { id: 'prd_mint_margarita', sku: 'REST-DRK-01', barcode: '8964001007114', name: 'Fresh Mint Margarita', categoryId: 'cat_drinks', categoryName: 'Drinks & Lassi', unit: 'PIECE', costPriceCents: 12000, sellingPriceCents: 35000, currentStock: 90, lowStockThreshold: 15, taxRateBasisPoints: 500 },
    { id: 'prd_sweet_lassi', sku: 'REST-DRK-02', barcode: '8964001008111', name: 'Punjabi Sweet Lassi Jug', categoryId: 'cat_drinks', categoryName: 'Drinks & Lassi', unit: 'PIECE', costPriceCents: 25000, sellingPriceCents: 65000, currentStock: 40, lowStockThreshold: 10, taxRateBasisPoints: 500 }
  ];

  const floors = [
    { id: 'flr_main_hall', name: 'Main Dining Hall', sortOrder: 1 },
    { id: 'flr_family_vip', name: 'Family & Rooftop VIP', sortOrder: 2 }
  ];

  const tables = [
    { id: 'tbl_01', floorId: 'flr_main_hall', tableNumber: 'Table 01', seats: 4, status: 'AVAILABLE', activeOrderId: null, currentSubtotalCents: 0 },
    { id: 'tbl_02', floorId: 'flr_main_hall', tableNumber: 'Table 02', seats: 4, status: 'OCCUPIED', activeOrderId: 'kot_tbl02', activeWaiterId: 'usr_waiter_usman', activeWaiterName: 'Usman (Waiter)', activeKotNumber: '#4819', activeKotStatus: 'PREPARING', guestCount: 3, occupiedSince: '08:12 PM', currentSubtotalCents: 209000 },
    { id: 'tbl_03', floorId: 'flr_main_hall', tableNumber: 'Table 03', seats: 6, status: 'AVAILABLE', activeOrderId: null, currentSubtotalCents: 0 },
    { id: 'tbl_04', floorId: 'flr_main_hall', tableNumber: 'Table 04', seats: 6, status: 'AVAILABLE', activeOrderId: null, currentSubtotalCents: 0 },
    { id: 'tbl_05', floorId: 'flr_main_hall', tableNumber: 'Table 05', seats: 4, status: 'AVAILABLE', activeOrderId: null, currentSubtotalCents: 0 },
    { id: 'tbl_06', floorId: 'flr_main_hall', tableNumber: 'Table 06', seats: 8, status: 'RESERVED', activeOrderId: null, currentSubtotalCents: 0 },
    { id: 'tbl_vip_01', floorId: 'flr_family_vip', tableNumber: 'Family VIP 01', seats: 8, status: 'AVAILABLE', activeOrderId: null, currentSubtotalCents: 0 },
    { id: 'tbl_vip_02', floorId: 'flr_family_vip', tableNumber: 'Family VIP 02', seats: 10, status: 'AVAILABLE', activeOrderId: null, currentSubtotalCents: 0 }
  ];

  const kotOrders = [
    {
      id: 'kot_tbl02',
      kotNumber: '#4819',
      tableId: 'tbl_02',
      tableName: 'Table 02',
      waiterId: 'usr_waiter_usman',
      waiterName: 'Usman (Waiter)',
      guestCount: 3,
      items: [
        { productId: 'prd_chicken_handi', name: 'Chicken Makhni Handi', unitPriceCents: 185000, quantity: 1, totalCents: 185000, notes: '' },
        { productId: 'prd_garlic_naan', name: 'Garlic Roghni Naan', unitPriceCents: 12000, quantity: 2, totalCents: 24000, notes: '' }
      ],
      notes: '',
      status: 'PREPARING',
      subtotalCents: 209000,
      createdAt: new Date(Date.now() - 8 * 60000).toISOString()
    }
  ];

  const vendors = [
    { id: 'vend_meat', name: 'Al-Madina Fresh Mutton & Poultry', contactPerson: 'Haji Rafaqat', phone: '0300-4123987', city: 'Lahore', balancePayableCents: 4500000 },
    { id: 'vend_spice', name: 'Punjab Basmati & Spice Traders', contactPerson: 'Sheikh Naveed', phone: '0321-8844210', city: 'Lahore', balancePayableCents: 1800000 },
    { id: 'vend_bev', name: 'Lahore Beverages & Dairy Supply', contactPerson: 'Asif Mehmood', phone: '0333-4499110', city: 'Lahore', balancePayableCents: 0 }
  ];

  const purchaseOrders = [
    {
      id: 'po_101',
      poNumber: 'PO-841920',
      vendorId: 'vend_meat',
      vendorName: 'Al-Madina Fresh Mutton & Poultry',
      status: 'RECEIVED',
      expectedDate: now.slice(0, 10),
      totalCents: 6850000,
      items: [{ productId: 'prd_mutton_karahi', name: 'Fresh Mutton & Chicken Stock Lot', quantity: 35, unitCostCents: 195714 }],
      createdAt: new Date(Date.now() - 5 * 3600000).toISOString()
    },
    {
      id: 'po_102',
      poNumber: 'PO-841955',
      vendorId: 'vend_spice',
      vendorName: 'Punjab Basmati & Spice Traders',
      status: 'ORDERED',
      expectedDate: now.slice(0, 10),
      totalCents: 2250000,
      items: [{ productId: 'prd_sindhi_biryani', name: 'Super Kernel Basmati & Masala Bags', quantity: 50, unitCostCents: 45000 }],
      createdAt: new Date(Date.now() - 2 * 3600000).toISOString()
    }
  ];

  const customers = [
    { id: 'cust_corp_1', name: 'TechLogix Corporate Account', phone: '0300-8455110', cnic: '35202-4411223-1', address: 'MM Alam Tower, Gulberg III', creditLimitCents: 15000000, currentBalanceCents: 3450000, loyaltyPoints: 680 },
    { id: 'cust_vip_2', name: 'Dr. Salman Farooq (VIP Family)', phone: '0321-4400998', cnic: '35202-8877665-3', address: 'DHA Phase 5, Lahore', creditLimitCents: 5000000, currentBalanceCents: 850000, loyaltyPoints: 310 }
  ];

  const movements = [
    { id: 'mov_1', product_name: 'Special Mutton Karahi (Full)', productId: 'prd_mutton_karahi', type: 'PURCHASE', quantity: 25, balance_after: 25, reason: 'Morning kitchen prep & GRN #PO-841920', created_at: new Date(Date.now() - 4 * 3600000).toISOString() },
    { id: 'mov_2', product_name: 'Chicken Makhni Handi', productId: 'prd_chicken_handi', type: 'PURCHASE', quantity: 30, balance_after: 30, reason: 'Morning kitchen batch stock', created_at: new Date(Date.now() - 4 * 3600000).toISOString() },
    { id: 'mov_3', product_name: 'Garlic Roghni Naan', productId: 'prd_garlic_naan', type: 'ADJUSTMENT', quantity: 200, balance_after: 200, reason: 'Tandoor dough tray count', created_at: new Date(Date.now() - 3 * 3600000).toISOString() }
  ];

  // Seed initial historical sales so Admin Overview charts & Reports look rich and realistic immediately!
  const seededSales = [
    {
      id: 'sale_hist_1',
      invoiceNumber: 'INV-22041102',
      storeId,
      registerId: 'REG-01',
      userId: 'usr_cashier_hamza',
      userName: 'Hamza (Cashier)',
      customerName: 'TechLogix Corporate Account',
      status: 'COMPLETED',
      orderMode: 'DINE_IN',
      tableId: 'tbl_vip_01',
      tableNumber: 'Family VIP 01',
      waiterId: 'usr_waiter_usman',
      waiterName: 'Usman (Waiter)',
      subtotalCents: 1120000,
      discountCents: 0,
      taxCents: 56000,
      posChargesCents: 5000,
      totalCents: 1181000,
      paidCents: 1200000,
      changeCents: 19000,
      itemsCount: 9,
      createdAt: new Date(Date.now() - 3 * 3600000).toISOString(),
      items: [
        { productId: 'prd_mutton_karahi', name: 'Special Mutton Karahi (Full)', sku: 'REST-MK-01', quantity: 2, unitCostCents: 190000, unitPriceCents: 320000, netAmountCents: 640000 },
        { productId: 'prd_seekh_kabab', name: 'Reshmi Seekh Kabab (Platter)', sku: 'REST-BBQ-01', quantity: 3, unitCostCents: 65000, unitPriceCents: 125000, netAmountCents: 375000 },
        { productId: 'prd_mint_margarita', name: 'Fresh Mint Margarita', sku: 'REST-DRK-01', quantity: 3, unitCostCents: 12000, unitPriceCents: 35000, netAmountCents: 105000 }
      ],
      payments: [{ method: 'CARD_1LINK', amountCents: 1181000 }]
    },
    {
      id: 'sale_hist_2',
      invoiceNumber: 'INV-22048890',
      storeId,
      registerId: 'REG-01',
      userId: 'usr_cashier_hamza',
      userName: 'Hamza (Cashier)',
      customerName: 'Walk-in Customer',
      status: 'COMPLETED',
      orderMode: 'DELIVERY',
      subtotalCents: 435000,
      discountCents: 0,
      taxCents: 21750,
      posChargesCents: 3000,
      totalCents: 459750,
      paidCents: 500000,
      changeCents: 40250,
      itemsCount: 4,
      notes: 'Delivery: 0300-4455991 House 24-B Gulberg III',
      createdAt: new Date(Date.now() - 1.5 * 3600000).toISOString(),
      items: [
        { productId: 'prd_chicken_handi', name: 'Chicken Makhni Handi', sku: 'REST-CH-02', quantity: 2, unitCostCents: 105000, unitPriceCents: 185000, netAmountCents: 370000 },
        { productId: 'prd_sweet_lassi', name: 'Punjabi Sweet Lassi Jug', sku: 'REST-DRK-02', quantity: 1, unitCostCents: 25000, unitPriceCents: 65000, netAmountCents: 65000 }
      ],
      payments: [{ method: 'CASH', amountCents: 500000, changeCents: 40250 }]
    }
  ];

  const backups = [
    {
      id: 'billmate-pos-v1.0.3-auto-daily.bmtsnap',
      fileName: 'billmate-pos-v1.0.3-auto-daily.bmtsnap',
      filePath: '%APPDATA%\\Billmate POS\\vaults\\lic_rest_guide_2027\\backups',
      sizeBytes: 384512,
      createdAt: new Date(Date.now() - 3600000).toISOString(),
      appVersion: '1.0.3',
      reason: 'scheduled-daily',
      encrypted: true,
      licenseId: licId,
      sha256: '9f86d081884c7d659a2feaa0c55ad015'
    }
  ];

  const taxRates = [
    { id: 'tax_exempt', name: 'Zero Tax (0%)', rateBasisPoints: 0, taxType: 'EXEMPT' },
    { id: 'tax_gst_restaurant', name: 'Restaurant GST (5%)', rateBasisPoints: 500, taxType: 'TAX_EXCLUSIVE' }
  ];

  const activeShift = {
    id: 'shift_evening_01',
    storeId,
    registerId: 'REG-01',
    userId: 'usr_cashier_hamza',
    status: 'OPEN',
    openingFloatCents: 1000000,
    expectedCashCents: 1459750,
    totalSalesCents: 1640750,
    totalCashSalesCents: 459750,
    totalCardSalesCents: 1181000,
    totalDigitalSalesCents: 0,
    totalUdhaarSalesCents: 0,
    totalCashInCents: 0,
    totalCashOutCents: 0,
    openedAt: new Date(Date.now() - 5 * 3600000).toISOString()
  };

  return `
    (() => {
      localStorage.clear();
      localStorage.setItem('billmate_theme', ${JSON.stringify(theme)});
      localStorage.setItem('billmate_authority_url', ${JSON.stringify(baseUrl)});
      localStorage.setItem('billmate_license_artifact', ${JSON.stringify(JSON.stringify(licenseArtifact))});
      localStorage.setItem('billmate_pos_onboarding_complete_${licId}', 'true');
      localStorage.setItem('billmate_pos_users_db_${licId}', ${JSON.stringify(JSON.stringify(users))});
      localStorage.setItem('billmate_pos_store_settings_${licId}', ${JSON.stringify(JSON.stringify(storeSettings))});
      localStorage.setItem('billmate_pos_categories', ${JSON.stringify(JSON.stringify(categories))});
      localStorage.setItem('billmate_pos_tax_rates', ${JSON.stringify(JSON.stringify(taxRates))});
      localStorage.setItem('billmate_pos_products_${licId}_${storeId}', ${JSON.stringify(JSON.stringify(products))});
      localStorage.setItem('billmate_pos_restaurant_floors', ${JSON.stringify(JSON.stringify(floors))});
      localStorage.setItem('billmate_pos_restaurant_tables', ${JSON.stringify(JSON.stringify(tables))});
      localStorage.setItem('billmate_pos_kot_orders', ${JSON.stringify(JSON.stringify(kotOrders))});
      localStorage.setItem('billmate_pos_vendors', ${JSON.stringify(JSON.stringify(vendors))});
      localStorage.setItem('billmate_pos_purchase_orders', ${JSON.stringify(JSON.stringify(purchaseOrders))});
      localStorage.setItem('billmate_pos_customers', ${JSON.stringify(JSON.stringify(customers))});
      localStorage.setItem('billmate_pos_inventory_movements_${licId}_${storeId}', ${JSON.stringify(JSON.stringify(movements))});
      localStorage.setItem('billmate_pos_sales_${licId}_${storeId}', ${JSON.stringify(JSON.stringify(seededSales))});
      localStorage.setItem('billmate_browser_backups_${licId}', ${JSON.stringify(JSON.stringify(backups))});
      localStorage.setItem('billmate_pos_active_shift_${licId}_${storeId}', ${JSON.stringify(JSON.stringify(activeShift))});
      document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)});
      return true;
    })()
  `;
}

const DOM_HELPERS = `
  window.__guideClickText = (selector, textSubstr) => {
    const els = Array.from(document.querySelectorAll(selector));
    const target = els.find((el) => (el.textContent || '').trim().includes(textSubstr));
    if (!target) throw new Error('Could not find ' + selector + ' containing: ' + textSubstr);
    target.click();
    return true;
  };
  window.__guideClickExactNav = (labelStr) => {
    const btns = Array.from(document.querySelectorAll('nav button, button'));
    const target = btns.find((b) => (b.textContent || '').trim() === labelStr) ||
                   btns.find((b) => (b.textContent || '').trim().includes(labelStr));
    if (!target) throw new Error('Nav button not found: ' + labelStr);
    target.click();
    return true;
  };
  window.__guideSelectOperatorAndLogin = async (userId, pinStr) => {
    const sel = document.querySelector('select');
    if (sel) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, userId);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await new Promise((r) => setTimeout(r, 150));
    for (const ch of pinStr) {
      const btns = Array.from(document.querySelectorAll('button'));
      const digitBtn = btns.find((b) => (b.textContent || '').trim() === ch);
      if (digitBtn) digitBtn.click();
    }
    await new Promise((r) => setTimeout(r, 120));
    const signBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('Sign In'));
    if (signBtn) signBtn.click();
    return true;
  };
  window.__guideSetInputValue = (placeholderSubstr, val) => {
    const inp = Array.from(document.querySelectorAll('input')).find((i) => (i.placeholder || '').includes(placeholderSubstr));
    if (!inp) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(inp, val);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
`;

async function main() {
  const { server, baseUrl } = await startStaticAndMockServer();
  const browserExe = findBrowser();
  const debugPort = 9346;
  const userDataDir = path.join(ROOT_DIR, 'scratch', `_cdp_full_profile_${Date.now()}`);
  fs.mkdirSync(userDataDir, { recursive: true });

  const browserProc: ChildProcess = spawn(
    browserExe,
    [
      '--headless=new',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1440,900',
      '--force-device-scale-factor=2',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      baseUrl
    ],
    { stdio: 'ignore' }
  );

  const cdp = new CdpClient();
  try {
    const wsUrl = await waitForDebuggerEndpoint(debugPort);
    await cdp.connect(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 2,
      mobile: false
    });

    await cdp.send('Page.navigate', { url: baseUrl });
    await sleep(1000);
    await cdp.evalJs(buildSeedStorageScript(baseUrl, 'dark'));
    await cdp.send('Page.reload', { ignoreCache: true });
    await sleep(1300);
    await cdp.evalJs(DOM_HELPERS);

    // =========================================================================
    // 1. PIN LOGIN SCREEN (Showing All Restaurant Roles: Admin, Manager, Cashier, Waiter, Chef)
    // =========================================================================
    await cdp.evalJs(`
      (() => {
        const sel = document.querySelector('select');
        if (sel) {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
          setter.call(sel, 'usr_admin_owner');
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        const btns = Array.from(document.querySelectorAll('button'));
        for (const d of ['0', '0']) {
          const b = btns.find((x) => (x.textContent || '').trim() === d);
          if (b) b.click();
        }
      })()
    `);
    await sleep(350);
    await cdp.screenshot('01_pin_login_all_roles.png');

    // =========================================================================
    // SECTION 1: ADMIN / OWNER BACK-OFFICE SCREENS (FIRST, AS REQUESTED!)
    // =========================================================================
    await cdp.send('Page.reload', { ignoreCache: true });
    await sleep(900);
    await cdp.evalJs(DOM_HELPERS);
    await cdp.evalJs(`window.__guideSelectOperatorAndLogin('usr_admin_owner', '0000')`);
    await sleep(1100);
    await cdp.evalJs(DOM_HELPERS);

    // A1. Admin Hub Overview Dashboard (KPIs, Sales Velocity Graph, Top Dishes, Recent Transactions)
    await cdp.screenshot('02_admin_overview_dashboard.png');

    // A2. Staff Accounts & Different Restaurant Staff Roles (Admin, Manager, Cashier, Waiter, Chef + Add Staff Modal + Custom Role Modal)
    await cdp.evalJs(`window.__guideClickExactNav('Staff Accounts')`);
    await sleep(550);
    await cdp.screenshot('03_admin_staff_accounts_list.png');

    await cdp.evalJs(`window.__guideClickText('button', 'Add Staff Member')`);
    await sleep(400);
    await cdp.screenshot('04_admin_add_staff_roles_modal.png');
    await cdp.evalJs(`window.__guideClickText('button', 'Cancel')`);
    await sleep(250);

    await cdp.evalJs(`window.__guideClickText('button', '+ Custom Role')`);
    await sleep(400);
    await cdp.screenshot('05_admin_custom_role_permissions.png');
    await cdp.evalJs(`
      (() => {
        const cancelBtn = Array.from(document.querySelectorAll('.modal-overlay button')).find((b) => (b.textContent || '').includes('Cancel'));
        if (cancelBtn) cancelBtn.click();
        else {
          const closeBtn = document.querySelector('.modal-header button');
          if (closeBtn) closeBtn.click();
        }
      })()
    `);
    await sleep(250);

    // A3. Admin Restaurant Floor & Table Setup (Tables, Floors, Live Kitchen Queue, KOT Audit History)
    await cdp.evalJs(`window.__guideClickExactNav('Restaurant Floor')`);
    await sleep(550);
    await cdp.screenshot('06_admin_restaurant_tables_setup.png');

    await cdp.evalJs(`window.__guideClickText('button', 'Floors & Dining Areas')`);
    await sleep(350);
    await cdp.screenshot('07_admin_restaurant_floors_setup.png');

    // A4. Admin Products & Menu Catalog (Add Dish, Barcode Stickers, Excel Import)
    await cdp.evalJs(`window.__guideClickExactNav('Products & Catalog')`);
    await sleep(600);
    await cdp.screenshot('08_admin_products_menu_catalog.png');

    await cdp.evalJs(`window.__guideClickText('button', 'Add Product')`);
    await sleep(450);
    await cdp.screenshot('09_admin_add_menu_product_modal.png');
    await cdp.evalJs(`
      (() => {
        const cancelBtn = Array.from(document.querySelectorAll('.modal-overlay button')).find((b) => (b.textContent || '').trim() === 'Cancel');
        if (cancelBtn) cancelBtn.click();
      })()
    `);
    await sleep(250);

    // A5. Admin Inventory & Kitchen Stock Control (Stock Adjustments, GRN Restock, Conflict Audit, Stock Ledger)
    await cdp.evalJs(`window.__guideClickExactNav('Inventory & Stock')`);
    await sleep(550);
    await cdp.screenshot('10_admin_inventory_stock_control.png');

    // A6. Admin Vendors & Purchase Orders (Meat/Spice/Beverage Suppliers & PO Receiving)
    await cdp.evalJs(`window.__guideClickExactNav('Vendors & POs')`);
    await sleep(550);
    await cdp.screenshot('11_admin_purchasing_vendors_pos.png');

    // A7. Admin Customers & Corporate Khata / Udhaar Ledger
    await cdp.evalJs(`window.__guideClickExactNav('Customers & Khata')`);
    await sleep(550);
    await cdp.screenshot('12_admin_customers_khata.png');

    // A8. Admin Reports & Profit/Loss Analytics
    await cdp.evalJs(`window.__guideClickExactNav('Reports & P&L')`);
    await sleep(650);
    await cdp.screenshot('13_admin_reports_pnl.png');

    // A9. Admin Store Settings: Custom GST Tax & Dine-In/Parcel Charges + Restaurant Receipt Designer + Encrypted Backups
    await cdp.evalJs(`window.__guideClickExactNav('Store Settings')`);
    await sleep(550);
    await cdp.evalJs(`window.__guideClickText('button', 'Taxes & POS Charges')`);
    await sleep(400);
    await cdp.screenshot('14_admin_settings_tax_pos_charges.png');

    await cdp.evalJs(`window.__guideClickText('button', 'Bill / Receipt Designer')`);
    await sleep(450);
    await cdp.screenshot('15_admin_settings_receipt_designer.png');

    await cdp.evalJs(`window.__guideClickText('button', 'Data Backups')`);
    await sleep(400);
    await cdp.screenshot('16_admin_settings_encrypted_backups.png');

    // A10. Admin Hardware (Thermal Printer, Cash Drawer) & Technical Support / Issue Reporting
    await cdp.evalJs(`window.__guideClickExactNav('Hardware')`);
    await sleep(450);
    await cdp.screenshot('17_admin_hardware_printers.png');

    await cdp.evalJs(`window.__guideClickExactNav('Report Issue / Support')`);
    await sleep(450);
    await cdp.screenshot('18_admin_support_diagnostics.png');

    // Reload to PIN Login Screen cleanly before Section 2 (Waiter)
    await cdp.send('Page.reload', { ignoreCache: true });
    await sleep(950);

    // =========================================================================
    // SECTION 2: WAITER STATION -> CHEF KITCHEN (KDS) -> WAITER SERVE & BILL (DINE-IN)
    // =========================================================================
    await cdp.evalJs(DOM_HELPERS);
    await cdp.evalJs(`window.__guideSelectOperatorAndLogin('usr_waiter_bilal', '2222')`);
    await sleep(900);
    await cdp.evalJs(DOM_HELPERS);

    // Waiter clicks Table 04 & punches full family meal
    await cdp.evalJs(`
      (() => {
        const tblCards = Array.from(document.querySelectorAll('div')).filter((d) =>
          (d.textContent || '').includes('Table 04') && (d.textContent || '').includes('AVAILABLE')
        );
        if (tblCards.length > 0) tblCards[tblCards.length - 1].click();
      })()
    `);
    await sleep(350);

    for (const [itemName, count] of [
      ['Special Mutton Karahi', 1],
      ['Chicken Malai Boti', 1],
      ['Garlic Roghni Naan', 4],
      ['Punjabi Sweet Lassi', 1]
    ] as const) {
      for (let i = 0; i < count; i++) {
        await cdp.evalJs(`window.__guideClickText('button', '+ ${itemName}')`);
        await sleep(90);
      }
    }
    await sleep(200);
    await cdp.evalJs(`
      (() => {
        window.__guideSetInputValue('Item kitchen note', 'Medium spicy, desi ghee');
        window.__guideSetInputValue('Order note for Chef', 'Family guests on Table 04 — serve BBQ & Karahi hot together');
      })()
    `);
    await sleep(350);
    await cdp.screenshot('19_waiter_table_order_punch.png');

    // Waiter sends KOT to Kitchen
    await cdp.evalJs(`window.__guideClickText('button', 'Send to Kitchen')`);
    await sleep(500);
    await cdp.screenshot('20_waiter_kot_slip_modal.png');
    await cdp.evalJs(`window.__guideClickText('button', 'Done')`);
    await sleep(300);
    await cdp.evalJs(`window.__guideClickText('button', 'Lock / Sign Out')`);
    await sleep(750);

    // Chef / Kitchen Staff logs in to Kitchen Display System (KDS)
    await cdp.evalJs(DOM_HELPERS);
    await cdp.evalJs(`window.__guideSelectOperatorAndLogin('usr_chef_ustad', '4444')`);
    await sleep(900);
    await cdp.evalJs(DOM_HELPERS);
    await cdp.screenshot('21_chef_kds_received_ticket.png');

    // Chef clicks Start Cooking -> shows "Mark Cooked — Notify Bilal (Waiter)"
    await cdp.evalJs(`
      (() => {
        const startBtns = Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').includes('Start Cooking'));
        if (startBtns.length > 0) startBtns[0].click();
      })()
    `);
    await sleep(450);
    await cdp.screenshot('22_chef_kds_cooking_notify_waiter.png');

    // Chef marks Table 04 Cooked -> triggers targeted notification specifically for Bilal (Waiter)
    await cdp.evalJs(`
      (() => {
        const readyBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('Notify Bilal'));
        if (readyBtn) readyBtn.click();
      })()
    `);
    await sleep(400);
    await cdp.evalJs(`window.__guideClickText('button', 'Lock / Exit')`);
    await sleep(750);

    // Waiter Bilal logs back in -> sees targeted green Ready Alert Banner & pulsing Table 04!
    await cdp.evalJs(DOM_HELPERS);
    await cdp.evalJs(`window.__guideSelectOperatorAndLogin('usr_waiter_bilal', '2222')`);
    await sleep(900);
    await cdp.evalJs(DOM_HELPERS);

    await cdp.evalJs(`
      (() => {
        const tblCards = Array.from(document.querySelectorAll('div')).filter((d) =>
          (d.textContent || '').includes('Table 04') && (d.textContent || '').includes('COOKED')
        );
        if (tblCards.length > 0) tblCards[tblCards.length - 1].click();
      })()
    `);
    await sleep(400);
    await cdp.screenshot('23_waiter_targeted_ready_alert.png');

    // Waiter serves food -> clicks "Mark Food Served"
    await cdp.evalJs(`
      (() => {
        const serveBtns = Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').includes('Mark Food Served'));
        if (serveBtns.length > 0) serveBtns[0].click();
      })()
    `);
    await sleep(500);
    await cdp.screenshot('24_waiter_food_served_stage.png');

    // Waiter clicks "Generate Table Bill" -> opens Guest Check & notifies Cashier!
    await cdp.evalJs(`window.__guideClickText('button', 'Generate Table Bill')`);
    await sleep(550);
    await cdp.screenshot('25_waiter_guest_check_bill.png');
    await cdp.evalJs(`window.__guideClickText('button', 'Close')`);
    await sleep(300);
    await cdp.evalJs(`window.__guideClickText('button', 'Lock / Sign Out')`);
    await sleep(750);

    // =========================================================================
    // SECTION 3: CASHIER STATION — DINE-IN TABLE SETTLEMENT, DIRECT TAKEAWAY, DELIVERY & HISTORY
    // =========================================================================
    await cdp.evalJs(DOM_HELPERS);
    await cdp.evalJs(`window.__guideSelectOperatorAndLogin('usr_cashier_hamza', '1111')`);
    await sleep(900);
    await cdp.evalJs(DOM_HELPERS);

    // C1. Cashier sees "WAITER GENERATED TABLE BILL (1 AWAITING PAYMENT): Pay Table 04"
    await cdp.screenshot('26_cashier_dinein_bill_alert.png');

    // C2. Cashier clicks "Pay Table 04", selects Rs. 10,000 cash (or 6,000) and settles Dine-In Table 04!
    await cdp.evalJs(`window.__guideClickText('button', 'Pay Table 04')`);
    await sleep(500);
    await cdp.evalJs(`
      (() => {
        const quickBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '10,000' || (b.textContent || '').trim() === '5,000');
        if (quickBtn) quickBtn.click();
      })()
    `);
    await sleep(350);
    await cdp.screenshot('27_cashier_dinein_payment_modal.png');

    await cdp.evalJs(`window.__guideClickText('button', 'Complete Sale')`);
    await sleep(700);
    await cdp.screenshot('28_cashier_dinein_final_receipt.png');

    await cdp.evalJs(`window.__guideClickText('button', 'Next Transaction')`);
    await sleep(350);

    // C3. Direct Takeaway Order via Cashier ID (No Table Required!)
    await cdp.evalJs(`window.__guideClickText('button', 'TAKEAWAY')`);
    await sleep(200);
    await cdp.evalJs(`
      (() => {
        const clickProd = (substr) => {
          const cards = Array.from(document.querySelectorAll('div')).filter((d) =>
            (d.textContent || '').includes(substr) && (d.textContent || '').includes('in stock')
          );
          if (cards.length > 0) cards[cards.length - 1].click();
        };
        clickProd('Reshmi Seekh Kabab');
        clickProd('Garlic Roghni Naan');
        clickProd('Garlic Roghni Naan');
        clickProd('Fresh Mint Margarita');
      })()
    `);
    await sleep(400);
    await cdp.screenshot('29_cashier_takeaway_register.png');

    await cdp.evalJs(`window.__guideClickText('button', 'PAY')`);
    await sleep(450);
    await cdp.evalJs(`
      (() => {
        const quickBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '2,000' || (b.textContent || '').trim() === '3,000');
        if (quickBtn) quickBtn.click();
      })()
    `);
    await sleep(300);
    await cdp.screenshot('30_cashier_takeaway_payment.png');

    await cdp.evalJs(`window.__guideClickText('button', 'Complete Sale')`);
    await sleep(700);
    await cdp.screenshot('31_cashier_takeaway_receipt.png');

    await cdp.evalJs(`window.__guideClickText('button', 'Next Transaction')`);
    await sleep(350);

    // C4. Delivery Order Mode on Cashier Register (Phone # + Delivery Address)
    await cdp.evalJs(`window.__guideClickText('button', 'DELIVERY')`);
    await sleep(250);
    await cdp.evalJs(`
      (() => {
        window.__guideSetInputValue('Phone #', '0321-4589900');
        window.__guideSetInputValue('Delivery Address', 'House 18-C, Block H, Gulberg II, Lahore');
        const cards = Array.from(document.querySelectorAll('div')).filter((d) =>
          (d.textContent || '').includes('Special Mutton Biryani') && (d.textContent || '').includes('in stock')
        );
        if (cards.length > 0) { cards[cards.length - 1].click(); cards[cards.length - 1].click(); }
      })()
    `);
    await sleep(400);
    await cdp.screenshot('32_cashier_delivery_register.png');

    // C5. Cashier Shift Drawer Modal (F10 — Opening Float, Cash-In/Out, Close Shift)
    await cdp.evalJs(`window.__guideClickText('button', 'Drawer')`);
    await sleep(450);
    await cdp.screenshot('33_cashier_shift_drawer_modal.png');
    await cdp.evalJs(`
      (() => {
        const closeBtn = document.querySelector('.modal-header button');
        if (closeBtn) closeBtn.click();
      })()
    `);
    await sleep(250);

    // C6. Cashier Sales History showing ALL order types: TAKEAWAY, DINE-IN • Table 04, DINE-IN • Family VIP 01, DELIVERY!
    await cdp.evalJs(`window.__guideClickText('button', 'History')`);
    await sleep(650);
    await cdp.screenshot('34_cashier_sales_history_all_modes.png');

    // Open Details on Dine-In Table 04 row (row index 1 since Takeaway was most recent)
    await cdp.evalJs(`
      (() => {
        const rows = Array.from(document.querySelectorAll('tbody tr'));
        const dineRow = rows.find((r) => (r.textContent || '').includes('Table 04')) || rows[0];
        if (dineRow) {
          const detBtn = Array.from(dineRow.querySelectorAll('button')).find((b) => (b.textContent || '').includes('Details'));
          if (detBtn) detBtn.click();
        }
      })()
    `);
    await sleep(450);
    await cdp.screenshot('35_sales_history_dinein_detail.png');

    console.log('ALL 35 COMPREHENSIVE RESTAURANT SCREENSHOTS CAPTURED SUCCESSFULLY!');
  } finally {
    cdp.close();
    try { browserProc.kill(); } catch { /* ignore */ }
    server.close();
    await sleep(400);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

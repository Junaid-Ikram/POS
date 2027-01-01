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

    // Mock Authority endpoints so validateLicenseOnline always returns ACTIVE immediately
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
    shiftMode: 'DISABLED',
    defaultTaxRateId: 'tax_gst_restaurant',
    defaultTaxName: 'GST (5%)',
    defaultTaxRateBasisPoints: 500,
    taxInclusivePricing: false,
    posCharges: [
      { id: 'chg_service', name: 'Service Charge (Dine-In)', type: 'FIXED', value: 5000, enabled: true, scope: 'DINE_IN' }
    ],
    receiptHeader: 'ZAUQ-E-LAHORE RESTAURANT',
    receiptFooter: 'Shukriya! Dobara Tashreef Layein • Software by Billmate POS',
    enableBarcodePrinting: true
  };

  const users = [
    {
      id: 'usr_cashier_hamza',
      licenseId: licId,
      storeId,
      username: 'hamza',
      fullName: 'Hamza (Cashier)',
      role: 'CASHIER',
      defaultPin: '1111',
      permissionsJson: JSON.stringify(['pos:checkout', 'pos:apply_discount', 'pos:reprint_receipt', 'restaurant:floor_tables', 'shift:open_close'])
    },
    {
      id: 'usr_waiter_bilal',
      licenseId: licId,
      storeId,
      username: 'bilal',
      fullName: 'Bilal (Waiter)',
      role: 'WAITER',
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
      defaultPin: '4444',
      permissionsJson: JSON.stringify(['restaurant:kds_view', 'restaurant:prep_status'])
    },
    {
      id: 'usr_admin_owner',
      licenseId: licId,
      storeId,
      username: 'admin',
      fullName: 'Junaid Ikram (Owner)',
      role: 'ADMIN',
      defaultPin: '0000',
      permissionsJson: JSON.stringify(['*'])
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
    { id: 'prd_mutton_karahi', sku: 'REST-MK-01', barcode: '8964001001', name: 'Special Mutton Karahi (Full)', categoryId: 'cat_karahi', categoryName: 'Karahi & Handi', unit: 'PIECE', costPriceCents: 190000, sellingPriceCents: 320000, currentStock: 25, taxRateBasisPoints: 500 },
    { id: 'prd_chicken_handi', sku: 'REST-CH-02', barcode: '8964001002', name: 'Chicken Makhni Handi', categoryId: 'cat_karahi', categoryName: 'Karahi & Handi', unit: 'PIECE', costPriceCents: 105000, sellingPriceCents: 185000, currentStock: 30, taxRateBasisPoints: 500 },
    { id: 'prd_seekh_kabab', sku: 'REST-BBQ-01', barcode: '8964001003', name: 'Reshmi Seekh Kabab (Platter)', categoryId: 'cat_bbq', categoryName: 'Charcoal BBQ', unit: 'PIECE', costPriceCents: 65000, sellingPriceCents: 125000, currentStock: 40, taxRateBasisPoints: 500 },
    { id: 'prd_malai_boti', sku: 'REST-BBQ-02', barcode: '8964001004', name: 'Chicken Malai Boti (12 Pcs)', categoryId: 'cat_bbq', categoryName: 'Charcoal BBQ', unit: 'PIECE', costPriceCents: 60000, sellingPriceCents: 115000, currentStock: 35, taxRateBasisPoints: 500 },
    { id: 'prd_sindhi_biryani', sku: 'REST-RIC-01', barcode: '8964001005', name: 'Special Mutton Biryani', categoryId: 'cat_rice', categoryName: 'Biryani & Pulao', unit: 'PIECE', costPriceCents: 45000, sellingPriceCents: 85000, currentStock: 50, taxRateBasisPoints: 500 },
    { id: 'prd_garlic_naan', sku: 'REST-BRD-01', barcode: '8964001006', name: 'Garlic Roghni Naan', categoryId: 'cat_bread', categoryName: 'Tandoor & Naan', unit: 'PIECE', costPriceCents: 4000, sellingPriceCents: 12000, currentStock: 200, taxRateBasisPoints: 500 },
    { id: 'prd_mint_margarita', sku: 'REST-DRK-01', barcode: '8964001007', name: 'Fresh Mint Margarita', categoryId: 'cat_drinks', categoryName: 'Drinks & Lassi', unit: 'PIECE', costPriceCents: 12000, sellingPriceCents: 35000, currentStock: 90, taxRateBasisPoints: 500 },
    { id: 'prd_sweet_lassi', sku: 'REST-DRK-02', barcode: '8964001008', name: 'Punjabi Sweet Lassi Jug', categoryId: 'cat_drinks', categoryName: 'Drinks & Lassi', unit: 'PIECE', costPriceCents: 25000, sellingPriceCents: 65000, currentStock: 40, taxRateBasisPoints: 500 }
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
    expectedCashCents: 1000000,
    totalSalesCents: 0,
    totalCashSalesCents: 0,
    totalCardSalesCents: 0,
    totalDigitalSalesCents: 0,
    totalUdhaarSalesCents: 0,
    totalCashInCents: 0,
    totalCashOutCents: 0,
    openedAt: now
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
      localStorage.setItem('billmate_pos_active_shift_${licId}_${storeId}', ${JSON.stringify(JSON.stringify(activeShift))});
      document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)});
      return true;
    })()
  `;
}

// Helper scripts to interact with React DOM cleanly
const DOM_HELPERS = `
  window.__guideClickText = (selector, textSubstr) => {
    const els = Array.from(document.querySelectorAll(selector));
    const target = els.find((el) => (el.textContent || '').trim().includes(textSubstr));
    if (!target) throw new Error('Could not find ' + selector + ' containing: ' + textSubstr);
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
  const debugPort = 9344;
  const userDataDir = path.join(ROOT_DIR, 'scratch', `_cdp_profile_${Date.now()}`);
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
    // Seed storage & reload into PIN Login Screen
    await cdp.evalJs(buildSeedStorageScript(baseUrl, 'dark'));
    await cdp.send('Page.reload', { ignoreCache: true });
    await sleep(1400);
    await cdp.evalJs(DOM_HELPERS);

    // 1. PIN Login Screen (showing Restaurant roles dropdown / operator selection)
    await cdp.evalJs(`
      (() => {
        const sel = document.querySelector('select');
        if (sel) {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
          setter.call(sel, 'usr_waiter_bilal');
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        const btns = Array.from(document.querySelectorAll('button'));
        for (const d of ['2', '2']) {
          const b = btns.find((x) => (x.textContent || '').trim() === d);
          if (b) b.click();
        }
      })()
    `);
    await sleep(350);
    await cdp.screenshot('01_pin_login_roles.png');

    // =========================================================================
    // PART A: TAKEAWAY DIRECT VIA CASHIER ID
    // =========================================================================
    await cdp.send('Page.reload', { ignoreCache: true });
    await sleep(900);
    await cdp.evalJs(DOM_HELPERS);
    await cdp.evalJs(`window.__guideSelectOperatorAndLogin('usr_cashier_hamza', '1111')`);
    await sleep(900);
    await cdp.evalJs(DOM_HELPERS);

    // Ensure TAKEAWAY is selected and add items to Cashier Register cart
    await cdp.evalJs(`
      (() => {
        window.__guideClickText('button', 'TAKEAWAY');
      })()
    `);
    await sleep(200);
    await cdp.evalJs(`
      (() => {
        const cards = Array.from(document.querySelectorAll('div')).filter((d) =>
          (d.textContent || '').includes('Reshmi Seekh Kabab') && (d.textContent || '').includes('in stock')
        );
        if (cards.length > 0) cards[cards.length - 1].click();
      })()
    `);
    await sleep(200);
    await cdp.evalJs(`
      (() => {
        const cards = Array.from(document.querySelectorAll('div')).filter((d) =>
          (d.textContent || '').includes('Garlic Roghni Naan') && (d.textContent || '').includes('in stock')
        );
        if (cards.length > 0) { cards[cards.length - 1].click(); cards[cards.length - 1].click(); }
        const drinkCards = Array.from(document.querySelectorAll('div')).filter((d) =>
          (d.textContent || '').includes('Fresh Mint Margarita') && (d.textContent || '').includes('in stock')
        );
        if (drinkCards.length > 0) drinkCards[drinkCards.length - 1].click();
      })()
    `);
    await sleep(450);
    await cdp.screenshot('02_takeaway_cashier_register.png');

    // Open Payment Modal for Takeaway, enter Rs 3000 cash to show change calculation, and complete sale!
    await cdp.evalJs(`window.__guideClickText('button', 'PAY')`);
    await sleep(500);
    await cdp.evalJs(`
      (() => {
        const quickBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('3,000') || (b.textContent || '').includes('2,000'));
        if (quickBtn) quickBtn.click();
      })()
    `);
    await sleep(350);
    await cdp.screenshot('03_takeaway_payment_modal.png');

    // Complete the Takeaway Sale so it sits in Sales History alongside Dine-In!
    await cdp.evalJs(`window.__guideClickText('button', 'Complete Sale')`);
    await sleep(700);
    await cdp.screenshot('04_takeaway_receipt.png');

    // Close receipt modal & sign out cashier
    await cdp.evalJs(`
      (() => {
        const nextBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('Next Transaction'));
        if (nextBtn) nextBtn.click();
      })()
    `);
    await sleep(300);
    await cdp.evalJs(`
      (() => {
        const lockBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('Lock Station'));
        if (lockBtn) lockBtn.click();
      })()
    `);
    await sleep(700);

    // =========================================================================
    // PART B: DINE-IN STEP 1 — WAITER SELECTS TABLE 04 & ADDS FOOD ITEMS -> SEND TO KITCHEN
    // =========================================================================
    await cdp.evalJs(DOM_HELPERS);
    await cdp.evalJs(`window.__guideSelectOperatorAndLogin('usr_waiter_bilal', '2222')`);
    await sleep(900);
    await cdp.evalJs(DOM_HELPERS);

    // Click Table 04
    await cdp.evalJs(`
      (() => {
        const tblCards = Array.from(document.querySelectorAll('div')).filter((d) =>
          (d.textContent || '').includes('Table 04') && (d.textContent || '').includes('AVAILABLE')
        );
        if (tblCards.length > 0) tblCards[tblCards.length - 1].click();
      })()
    `);
    await sleep(350);

    // Add Mutton Karahi, Malai Boti, 4x Garlic Naan, Sweet Lassi + kitchen notes (one item per React tick)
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
    await sleep(250);
    await cdp.evalJs(`
      (() => {
        window.__guideSetInputValue('Item kitchen note', 'Medium spicy, desi ghee');
        window.__guideSetInputValue('Order note for Chef', 'Family guests on Table 04 — serve BBQ & Karahi hot together');
      })()
    `);
    await sleep(400);
    await cdp.screenshot('05_waiter_table_order_punch.png');

    // Click "Send to Kitchen" -> Capture KOT Slip Preview!
    await cdp.evalJs(`window.__guideClickText('button', 'Send to Kitchen')`);
    await sleep(500);
    await cdp.screenshot('06_waiter_kot_dispatched.png');

    // Close KOT modal & Sign out Waiter
    await cdp.evalJs(`window.__guideClickText('button', 'Done')`);
    await sleep(300);
    await cdp.evalJs(`window.__guideClickText('button', 'Lock / Sign Out')`);
    await sleep(700);

    // =========================================================================
    // PART B: DINE-IN STEP 2 — CHEF KITCHEN DISPLAY (KDS) -> START COOKING & MARK COOKED
    // =========================================================================
    await cdp.evalJs(DOM_HELPERS);
    await cdp.evalJs(`window.__guideSelectOperatorAndLogin('usr_chef_ustad', '4444')`);
    await sleep(900);
    await cdp.evalJs(DOM_HELPERS);

    // Capture KDS showing New Order received for Table 04 (with Start Cooking button) alongside Table 02 Cooking!
    await cdp.screenshot('07_chef_kds_new_order.png');

    // Chef clicks "Start Cooking" on Table 04 so it shows "Mark Cooked — Notify Bilal (Waiter)"!
    await cdp.evalJs(`
      (() => {
        const startBtns = Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').includes('Start Cooking'));
        if (startBtns.length > 0) startBtns[0].click();
      })()
    `);
    await sleep(450);
    await cdp.screenshot('08_chef_kds_mark_cooked_notify_waiter.png');

    // Chef clicks "Mark Cooked — Notify Bilal (Waiter)" -> transitions Table 04 KOT to READY_FOR_PICKUP!
    await cdp.evalJs(`
      (() => {
        const readyBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('Notify Bilal'));
        if (readyBtn) readyBtn.click();
      })()
    `);
    await sleep(400);

    // Sign out Chef
    await cdp.evalJs(`window.__guideClickText('button', 'Lock / Exit')`);
    await sleep(700);

    // =========================================================================
    // PART B: DINE-IN STEP 3 — SPECIFIC WAITER RECEIVES READY ALERT & MARKS FOOD SERVED
    // =========================================================================
    await cdp.evalJs(DOM_HELPERS);
    await cdp.evalJs(`window.__guideSelectOperatorAndLogin('usr_waiter_bilal', '2222')`);
    await sleep(900);
    await cdp.evalJs(DOM_HELPERS);

    // Click Table 04 so right drawer ALSO opens alongside the top Emerald Targeted Waiter Notification Banner!
    await cdp.evalJs(`
      (() => {
        const tblCards = Array.from(document.querySelectorAll('div')).filter((d) =>
          (d.textContent || '').includes('Table 04') && (d.textContent || '').includes('COOKED')
        );
        if (tblCards.length > 0) tblCards[tblCards.length - 1].click();
      })()
    `);
    await sleep(450);
    await cdp.screenshot('09_waiter_specific_ready_alert.png');

    // Waiter clicks "Mark Food Served"
    await cdp.evalJs(`
      (() => {
        const serveBtns = Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').includes('Mark Food Served'));
        if (serveBtns.length > 0) serveBtns[0].click();
      })()
    `);
    await sleep(500);
    await cdp.screenshot('10_waiter_food_served_stage.png');

    // =========================================================================
    // PART B: DINE-IN STEP 4 — WAITER GENERATES TABLE BILL (GUEST CHECK + NOTIFY CASHIER)
    // =========================================================================
    await cdp.evalJs(`window.__guideClickText('button', 'Generate Table Bill')`);
    await sleep(550);
    await cdp.screenshot('11_waiter_generate_table_bill.png');

    // Close Guest Check modal & sign out Waiter
    await cdp.evalJs(`window.__guideClickText('button', 'Close')`);
    await sleep(300);
    await cdp.evalJs(`window.__guideClickText('button', 'Lock / Sign Out')`);
    await sleep(700);

    // =========================================================================
    // PART B: DINE-IN STEP 5 — CASHIER SEES TABLE 04 AWAITING PAYMENT, SETTLES BILL & VIEWS SALES HISTORY
    // =========================================================================
    await cdp.evalJs(DOM_HELPERS);
    await cdp.evalJs(`window.__guideSelectOperatorAndLogin('usr_cashier_hamza', '1111')`);
    await sleep(900);
    await cdp.evalJs(DOM_HELPERS);

    // Capture Cashier Register showing cyan "Waiter Generated Table Bill (1 Awaiting Payment): Pay Table 04" alert bar!
    await cdp.screenshot('12_cashier_table_bill_notification.png');

    // Cashier clicks "Pay Table 04" -> loads Table 04 items & opens Payment Modal
    await cdp.evalJs(`window.__guideClickText('button', 'Pay Table 04')`);
    await sleep(500);
    // Select Rs. 6,000 tender to show clean change calculation
    await cdp.evalJs(`
      (() => {
        const quickBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('10,000') || (b.textContent || '').includes('6,000'));
        if (quickBtn) quickBtn.click();
      })()
    `);
    await sleep(350);
    await cdp.screenshot('13_cashier_settle_table_payment.png');

    // Complete Dine-In Payment -> Capture Final Receipt showing "DINE IN • Table 04" + Waiter Bilal + Cashier Hamza!
    await cdp.evalJs(`
      (() => {
        const completeBtn = Array.from(document.querySelectorAll('button')).find((b) =>
          (b.textContent || '').includes('Complete Payment') || (b.textContent || '').includes('Complete Sale') || (b.textContent || '').includes('Confirm Payment')
        );
        if (completeBtn) completeBtn.click();
      })()
    `);
    await sleep(650);
    await cdp.screenshot('14_dinein_final_receipt.png');

    // Close receipt & open History on Cashier Station -> Shows BOTH DINE-IN • Table 04 (Waiter: Bilal) and TAKEAWAY (Cashier: Hamza)!
    await cdp.evalJs(`
      (() => {
        const nextBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('Next Transaction'));
        if (nextBtn) nextBtn.click();
      })()
    `);
    await sleep(350);
    await cdp.evalJs(`window.__guideClickText('button', 'History')`);
    await sleep(650);
    await cdp.screenshot('15_cashier_sales_history_with_table.png');

    // Also open Details on the Dine-In Table 04 transaction for a second stacked screenshot!
    await cdp.evalJs(`
      (() => {
        const detailBtns = Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').includes('Details'));
        if (detailBtns.length > 0) detailBtns[0].click();
      })()
    `);
    await sleep(450);
    await cdp.screenshot('16_sales_history_table_detail_modal.png');

    // Also capture Pure Daylight theme of Floor View for theme showcase / clarity!
    await cdp.evalJs(`
      (() => {
        localStorage.setItem('billmate_theme', 'light');
        document.documentElement.setAttribute('data-theme', 'light');
      })()
    `);
    await sleep(300);
    await cdp.screenshot('17_daylight_sales_detail.png');

    console.log('ALL 17 REAL SCREENSHOTS CAPTURED SUCCESSFULLY!');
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

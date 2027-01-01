import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const SHOTS_DIR = path.join(ROOT_DIR, 'docs', '_guide_assets', 'screenshots');
const LOGO_PATH = path.join(ROOT_DIR, 'apps', 'desktop-pos', 'build', 'icon.png');
const OUT_HTML = path.join(ROOT_DIR, 'docs', '_guide_assets', 'restaurant_urdu_guide.html');
const OUT_PDF = path.join(ROOT_DIR, 'docs', 'BillMate_POS_Restaurant_Urdu_User_Guide.pdf');

const BROWSER_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];

function findBrowser(): string {
  for (const b of BROWSER_CANDIDATES) {
    if (fs.existsSync(b)) return b;
  }
  throw new Error('No Chromium browser found.');
}

function imgUri(filename: string): string {
  const full = path.join(SHOTS_DIR, filename);
  const b64 = fs.readFileSync(full).toString('base64');
  return `data:image/png;base64,${b64}`;
}

function logoUri(): string {
  const b64 = fs.readFileSync(LOGO_PATH).toString('base64');
  return `data:image/png;base64,${b64}`;
}

const CHECK_SVG = `<svg class="chk" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="11" fill="#0284c7"/><path d="M7.5 12.3L10.5 15.3L16.8 9" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CHECK_DARK_SVG = `<svg class="chk" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="11" fill="#38bdf8"/><path d="M7.5 12.3L10.5 15.3L16.8 9" stroke="#04101d" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

interface FeatureSpread {
  pageNum: number;
  badge: string;
  badgeColor: 'indigo' | 'emerald' | 'amber' | 'cyan' | 'rose';
  titleUr: string;
  subtitleUr: string;
  bulletsUr: string[];
  clickHintUr: string;
  primaryShot: string;
  secondaryShot?: string;
}

const ALL_SPREADS: FeatureSpread[] = [
  // ===========================================================================
  // PART 1: STAFF ROLES & LOGIN + FULL ADMIN BACK-OFFICE CONSOLE (FIRST!)
  // ===========================================================================
  {
    pageNum: 4,
    badge: 'حصہ اول: اسٹاف اکاؤنٹس اور لاگ اِن • صفحہ 1',
    badgeColor: 'indigo',
    titleUr: 'ٹرمینل سائن اِن: ہر ملازم اپنی آئی ڈی اور PIN سے داخل ہو',
    subtitleUr: 'ریسٹورنٹ کے ہر ملازم کا الگ پروفائل اور 4 ہندسوں کا PIN ہوتا ہے جو اسے خودکار متعلقہ اسکرین پر لے جاتا ہے۔',
    bulletsUr: [
      '<span class="ltr">OPERATOR PROFILE</span> ڈراپ ڈاؤن پر کلک کر کے اپنا اکاؤنٹ منتخب کریں (<span class="ltr">Admin</span>، <span class="ltr">Manager</span>، <span class="ltr">Cashier</span>، <span class="ltr">Waiter</span> یا <span class="ltr">Chef</span>)',
      'نمبر پیڈ یا کی بورڈ سے اپنا 4 ہندسوں کا خفیہ <span class="ltr">PIN</span> درج کریں اور <span class="ltr">Sign In</span> پر کلک کریں',
      'ایڈمن یا مینیجر لاگ اِن کرے تو <span class="ltr">Admin Console</span> کھلتا ہے؛ ویٹر لاگ اِن کرے تو صرف <span class="ltr">Floor &amp; Table KOT</span> کھلتا ہے',
      'شیف لاگ اِن کرے تو سیدھا <span class="ltr">Kitchen Display (KDS)</span> کھلتا ہے، اور کیشیئر سیدھا <span class="ltr">Billing Register</span> پر پہنچتا ہے'
    ],
    clickHintUr: 'کہاں کلک کریں: Operator Profile منتخب کریں ← 4 ہندسوں کا PIN دبائیں ← Sign In بٹن',
    primaryShot: '01_pin_login_all_roles.png'
  },
  {
    pageNum: 5,
    badge: 'ایڈمن کنسول (Admin Hub) • ڈیش بورڈ',
    badgeColor: 'indigo',
    titleUr: 'ایڈمن کنسول: پورے ریسٹورنٹ کی سیلز اور منافع ایک نظر میں',
    subtitleUr: 'مالک (Admin / Owner) لاگ اِن کرتے ہی آج کی کل فروخت، خالص منافع، سب سے زیادہ بکنے والے کھانے اور حالیہ بل دیکھتا ہے۔',
    bulletsUr: [
      'اوپر چار کارڈز میں <span class="ltr">TOTAL SALES</span>، کل بلز (<span class="ltr">TRANSACTIONS</span>)، اوسط بل اور خالص منافع (<span class="ltr">NET PROFIT</span>) نظر آتا ہے',
      '<span class="ltr">Sales Performance</span> گراف میں <span class="ltr">1D / 7D / 30D</span> پر کلک کر کے مصروف اوقات کا موازنہ کریں اور <span class="ltr">Top Products</span> میں مقبول ڈشز دیکھیں',
      'اوپر برانچ سلیکٹر اور <span class="ltr">+ Add Outlet</span> سے ایک سے زیادہ برانچز کا حساب الگ الگ دیکھیں',
      'اگر ایڈمن خود بل کاٹنا چاہے تو بائیں کونے میں نیلے بٹن <span class="ltr">+ New Transaction</span> پر کلک کر کے کیشیئر رجسٹر کھول سکتا ہے'
    ],
    clickHintUr: 'ایڈمن کہاں کلک کرے: بائیں مینو میں Overview ← گراف فلٹرز (1D/7D/30D) ← + New Transaction',
    primaryShot: '02_admin_overview_dashboard.png'
  },
  {
    pageNum: 6,
    badge: 'ایڈمن کنسول • اسٹاف اکاؤنٹس اور رولز کی اقسام',
    badgeColor: 'indigo',
    titleUr: 'مختلف اسٹاف اکاؤنٹس بنانا اور کسٹم اختیارات (RBAC)',
    subtitleUr: 'ایڈمن ہر ملازم کو صرف اتنا اختیار دیتا ہے جتنا اس کے کام کے لیے ضروری ہے تاکہ حساب کتاب محفوظ رہے۔',
    bulletsUr: [
      'بائیں مینو میں <span class="ltr">Staff Accounts</span> پر کلک کریں اور نیا اکاؤنٹ بنانے کے لیے <span class="ltr">+ Add Staff Member</span> دبائیں',
      'نام، یوزر نیم اور 4 ہندسوں کا <span class="ltr">PIN</span> لکھیں اور <span class="ltr">STAFF ROLE</span> میں سے رول چنیں: <span class="ltr">Admin</span>، <span class="ltr">Manager</span>، <span class="ltr">Cashier</span>، <span class="ltr">Waiter</span>، <span class="ltr">Chef / Kitchen</span>',
      'اگر کوئی خاص رول بنانا ہو (مثلاً فلور سپروائزر یا باریستا) تو <span class="ltr">+ Custom Role</span> پر کلک کر کے اپنی مرضی کی پرمیشنز ٹک کریں',
      'کسی ملازم کا پن بھول جائے تو اس کے نام کے آگے <span class="ltr">Reset PIN</span> پر کلک کر کے فوری نیا پن لگائیں'
    ],
    clickHintUr: 'ایڈمن کہاں کلک کرے: Staff Accounts ← + Add Staff Member یا + Custom Role ← Create Account',
    primaryShot: '03_admin_staff_accounts_list.png',
    secondaryShot: '04_admin_add_staff_roles_modal.png'
  },
  {
    pageNum: 7,
    badge: 'ایڈمن کنسول • کسٹم رولز اور ڈائننگ ہالز و ٹیبلز کی سیٹنگ',
    badgeColor: 'cyan',
    titleUr: 'ڈائننگ ہالز (Floors) اور میزوں (Tables) کی ترتیب',
    subtitleUr: 'ریسٹورنٹ میں جتنے ہال، فیملی روم یا روف ٹاپ اور میزیں ہیں، ایڈمن انہیں یہاں سے شامل یا تبدیل کرتا ہے۔',
    bulletsUr: [
      'بائیں مینو میں <span class="ltr">Restaurant Floor</span> پر کلک کریں',
      '<span class="ltr">Floors &amp; Dining Areas</span> ٹیب میں <span class="ltr">+ Add Floor Section</span> سے نئے ہال بنائیں (مثلاً مین ہال، فیملی ہال، آؤٹ ڈور لان)',
      '<span class="ltr">Tables &amp; Seating</span> ٹیب میں <span class="ltr">+ Add Dining Table</span> پر کلک کر کے ٹیبل کا نام (<span class="ltr">Table 01</span>، <span class="ltr">Family VIP 01</span>) اور کرسیوں کی تعداد درج کریں',
      'یہیں سے ایڈمن <span class="ltr">Live Kitchen Queue</span> اور <span class="ltr">KOT Audit History</span> میں کچن کے تمام پرانے اور چلتے ٹکٹ بھی چیک کر سکتا ہے'
    ],
    clickHintUr: 'ایڈمن کہاں کلک کرے: Restaurant Floor ← Floors & Dining Areas / Tables & Seating ← + Add Dining Table',
    primaryShot: '06_admin_restaurant_tables_setup.png',
    secondaryShot: '05_admin_custom_role_permissions.png'
  },
  {
    pageNum: 8,
    badge: 'ایڈمن کنسول • مینو کیٹیگریز، کھانے اور ایکسل امپورٹ',
    badgeColor: 'indigo',
    titleUr: 'ریسٹورنٹ مینو، قیمتیں، بارکوڈ اسٹیکرز اور بلک امپورٹ',
    subtitleUr: 'کڑاہی، باربی کیو، بریانی، تندور اور مشروبات سمیت تمام کھانے اور ان کی لاگت و فروخت کی قیمت یہاں درج کریں۔',
    bulletsUr: [
      'بائیں مینو میں <span class="ltr">Products &amp; Catalog</span> پر کلک کریں اور نیا کھانا شامل کرنے کے لیے <span class="ltr">+ Add Product</span> دبائیں',
      'کھانے کا انگریزی/اردو نام، کیٹیگری (<span class="ltr">+ New Category</span>)، لاگت (<span class="ltr">Cost Price</span>)، فروخت قیمت (<span class="ltr">Selling Price</span>) اور اسٹاک لکھ کر <span class="ltr">Save Product</span> دبائیں',
      'پیک شدہ بوتلوں، سلاد یا بیکری آئٹمز کے لیے <span class="ltr">Auto-Generate</span> سے بارکوڈ بنائیں اور <span class="ltr">Print Stickers</span> سے لیبل پرنٹ کریں',
      'سینکڑوں مینو آئٹمز ایک ساتھ ڈالنے کے لیے <span class="ltr">Import Excel/CSV</span> بٹن استعمال کریں'
    ],
    clickHintUr: 'ایڈمن کہاں کلک کرے: Products & Catalog ← + Add Product ← تفصیل درج کریں ← Save Product',
    primaryShot: '08_admin_products_menu_catalog.png',
    secondaryShot: '09_admin_add_menu_product_modal.png'
  },
  {
    pageNum: 9,
    badge: 'ایڈمن کنسول • کچن اسٹاک، انوینٹری اور سپلائرز (Vendors & POs)',
    badgeColor: 'amber',
    titleUr: 'انوینٹری کنٹرول، سپلائرز کا کھاتہ اور خریداری (GRN)',
    subtitleUr: 'گوشت، چاول، مصالحہ جات اور کولڈ ڈرنکس کے سپلائرز، پرچیز آرڈرز اور اسٹاک کی کمی بیشی کا مکمل حساب۔',
    bulletsUr: [
      'بائیں مینو میں <span class="ltr">Inventory &amp; Stock</span> کھولیں: ضائع یا کم ہونے والا اسٹاک <span class="ltr">Stock Adjustment</span> سے درست کریں اور <span class="ltr">Audit Stock Ledger</span> میں ہر تبدیلی کا ریکارڈ دیکھیں',
      'اگر دو ٹرمینلز آف لائن ہونے کی وجہ سے اسٹاک میں فرق آئے تو <span class="ltr">Sync Conflicts &amp; Buffer</span> ٹیب میں ایڈمن اسے چیک کر کے حل کرتا ہے',
      'بائیں مینو میں <span class="ltr">Vendors &amp; POs</span> پر کلک کر کے <span class="ltr">Suppliers &amp; Vendors</span> میں سپلائرز رجسٹر کریں',
      '<span class="ltr">+ Create Purchase Order</span> سے آرڈر بنائیں اور مال آنے پر <span class="ltr">Receive GRN Stock</span> کلک کریں — اسٹاک خودکار جمع ہو جائے گا'
    ],
    clickHintUr: 'ایڈمن کہاں کلک کرے: Inventory & Stock (اسٹاک ایڈجسٹمنٹ) • Vendors & POs ← Receive GRN Stock',
    primaryShot: '10_admin_inventory_stock_control.png',
    secondaryShot: '11_admin_purchasing_vendors_pos.png'
  },
  {
    pageNum: 10,
    badge: 'ایڈمن کنسول • کارپوریٹ کھاتہ اور نفع و نقصان رپورٹس (P&L)',
    badgeColor: 'emerald',
    titleUr: 'کسٹمر کھاتہ (Udhaar) اور تفصیلی مالیاتی رپورٹس',
    subtitleUr: 'کمپنیوں یا مستقل گاہکوں کے ادھار کھاتے سنبھالیں اور روزانہ یا ماہانہ آمدنی و منافع کی رپورٹس نکالیں۔',
    bulletsUr: [
      '<span class="ltr">Customers &amp; Khata</span> میں مستقل یا کارپوریٹ گاہکوں کا نام، فون، شناختی کارڈ اور کریڈٹ لمٹ محفوظ کریں اور قسط/ادھار وصولی درج کریں',
      '<span class="ltr">Reports &amp; P&amp;L</span> پر کلک کر کے کل آمدنی (<span class="ltr">Gross Revenue</span>)، دی گئی رعایت، ٹیکس، اسٹاک کی مالیت اور خالص منافع دیکھیں',
      'نیچے <span class="ltr">Tender Method Breakdown</span> میں چیک کریں کہ آج نقد (<span class="ltr">Cash</span>)، کارڈ (<span class="ltr">1Link</span>) اور موبائل والٹس سے کتنی رقم آئی',
      'اکاؤنٹنٹ کو بھیجنے کے لیے اوپر دائیں جانب <span class="ltr">Export CSV</span> بٹن دبا کر رپورٹ ایکسل فائل میں محفوظ کریں'
    ],
    clickHintUr: 'ایڈمن کہاں کلک کرے: Customers & Khata (گاہک کھاتہ) • Reports & P&L ← Export CSV',
    primaryShot: '13_admin_reports_pnl.png',
    secondaryShot: '12_admin_customers_khata.png'
  },
  {
    pageNum: 11,
    badge: 'ایڈمن کنسول • ٹیکس، سروس چارجز اور ریسٹورنٹ بل ڈیزائنر',
    badgeColor: 'indigo',
    titleUr: 'کسٹم جی ایس ٹی ٹیکس، سروس چارجز اور رسید کا ڈیزائن',
    subtitleUr: 'اپنے ریسٹورنٹ کا لوگو، ٹیکس ریٹ، ڈائن اِن سروس چارج یا پارسل پیکنگ فیس اور بل کا سائز اپنی مرضی سے سیٹ کریں۔',
    bulletsUr: [
      '<span class="ltr">Store Settings</span> ← <span class="ltr">Taxes &amp; POS Charges</span> میں جی ایس ٹی ٹیکس (مثلاً <span class="ltr">5%</span> یا <span class="ltr">16%</span>) اور خودکار چارجز (جیسے سروس چارج یا پیکنگ چارج) سیٹ کریں',
      '<span class="ltr">Bill / Receipt Designer</span> ٹیب کھول کر اپنا لوگو اپلوڈ کریں، پیپر سائز (<span class="ltr">80mm / 58mm / Custom</span>) اور فونٹ اسٹائل منتخب کریں',
      'ریسٹورنٹ کے خصوصی آپشنز جیسے <span class="ltr">Dine-In / Takeaway Banner</span>، ٹیبل نمبر اور ویٹر کا نام آن/آف کریں اور دائیں جانب لائیو پریویو دیکھیں',
      '<span class="ltr">Save Format for Business</span> دباتے ہی تمام کاؤنٹرز پر یہی خوبصورت بل فارمیٹ لاگو ہو جائے گا'
    ],
    clickHintUr: 'ایڈمن کہاں کلک کرے: Store Settings ← Taxes & POS Charges ← Bill / Receipt Designer ← Save Format',
    primaryShot: '15_admin_settings_receipt_designer.png',
    secondaryShot: '14_admin_settings_tax_pos_charges.png'
  },
  {
    pageNum: 12,
    badge: 'ایڈمن کنسول • انکرپٹڈ بیک اپ، پرنٹر ہارڈویئر اور ٹیکنیکل سپورٹ',
    badgeColor: 'cyan',
    titleUr: 'محفوظ ڈیٹا بیک اپ، تھرمل پرنٹر سیٹنگ اور ایشو رپورٹنگ',
    subtitleUr: 'ڈیٹا بیس کو پاس ورڈ کے ساتھ محفوظ رکھیں، پرنٹر/کیش ڈراور جوڑیں اور کسی بھی مسئلے پر براہِ راست سپورٹ حاصل کریں۔',
    bulletsUr: [
      '<span class="ltr">Store Settings</span> ← <span class="ltr">Data Backups</span> میں ایک کلک سے اسنیپ شاٹ بنائیں یا پاس ورڈ کے ساتھ انکرپٹڈ بیک اپ فائل ایکسپورٹ/ریسٹور کریں',
      '<span class="ltr">Hardware</span> ٹیب میں اپنا نیٹ ورک، USB یا سیریل تھرمل پرنٹر اور کیش ڈراور کنیکٹ کر کے <span class="ltr">Test Print</span> چیک کریں',
      'سافٹ ویئر کی نئی اپڈیٹس چیک کرنے کے لیے اوپر دائیں کونے میں <span class="ltr">About &amp; Updates</span> پر کلک کریں',
      'اگر کبھی کوئی تیکنیکی مسئلہ پیش آئے تو <span class="ltr">Report Issue / Support</span> سے لاگز اور اسکرین شاٹ کے ساتھ لائسنس اتھارٹی کو رپورٹ بھیجیں'
    ],
    clickHintUr: 'ایڈمن کہاں کلک کرے: Store Settings (Data Backups) • Hardware (Test Print) • Report Issue / Support',
    primaryShot: '16_admin_settings_encrypted_backups.png',
    secondaryShot: '17_admin_hardware_printers.png'
  },

  // ===========================================================================
  // PART 2: WAITER & CHEF (KITCHEN KDS) — COMPLETE DINE-IN TABLE WORKFLOW
  // ===========================================================================
  {
    pageNum: 13,
    badge: 'حصہ دوم: ویٹر فلور اسٹیشن • ڈائن اِن مرحلہ 1',
    badgeColor: 'cyan',
    titleUr: 'ویٹر کا ٹیبل منتخب کرنا اور مہمانوں کا آرڈر لینا',
    subtitleUr: 'ویٹر اپنی PIN سے لاگ اِن کرتا ہے تو سیدھا ڈائننگ فلور کھلتا ہے جہاں ہر میز کی لائیو حالت نظر آتی ہے۔',
    bulletsUr: [
      'اوپر ہال منتخب کریں (<span class="ltr">Main Dining Hall</span> یا <span class="ltr">Family &amp; Rooftop VIP</span>) اور خالی سبز <span class="ltr">AVAILABLE</span> میز (مثلاً <span class="ltr">Table 04</span>) پر کلک کریں',
      'دائیں پینل میں اوپر مہمانوں کی تعداد درج کریں اور کیٹیگری ٹیبز یا سرچ بار سے کھانوں کے بٹن (<span class="ltr">+ Dish Name</span>) پر کلک کریں',
      'مقدار بڑھانے یا کم کرنے کے لیے <span class="ltr">+</span> یا <span class="ltr">-</span> دبائیں اور ہر ڈش کے نیچے گاہک کی فرمائش (جیسے <span class="ltr">Medium spicy, desi ghee</span>) لکھ دیں',
      'آرڈر مکمل ہونے پر نیچے نیلے بٹن <span class="ltr">Send to Kitchen</span> پر کلک کریں'
    ],
    clickHintUr: 'ویٹر کہاں کلک کرے: سبز AVAILABLE ٹیبل کارڈ ← دائیں جانب (+ Menu Items) ← Send to Kitchen',
    primaryShot: '19_waiter_table_order_punch.png'
  },
  {
    pageNum: 14,
    badge: 'ویٹر اور شیف (Chef KDS) • ڈائن اِن مرحلہ 2',
    badgeColor: 'amber',
    titleUr: 'کچن آرڈر ٹکٹ (KOT) کی ترسیل اور شیف کی کچن اسکرین',
    subtitleUr: 'ویٹر کے کلک کرتے ہی آرڈر فوری طور پر کچن میں شیف کی اسکرین (KDS) پر گھنٹی کے ساتھ پہنچ جاتا ہے۔',
    bulletsUr: [
      'ویٹر کی اسکرین پر <span class="ltr">KITCHEN ORDER TICKET (KOT)</span> کھلتا ہے جسے <span class="ltr">Print KOT</span> سے کچن پرنٹر پر نکالا جا سکتا ہے یا <span class="ltr">Done</span> دبا کر بند کر دیں',
      'کچن میں شیف کی <span class="ltr">Kitchen Display System (KDS)</span> پر نیا آرڈر سرخ بارڈر میں ٹیبل نمبر، ویٹر کے نام، ٹائمر اور نوٹس کے ساتھ آ جاتا ہے',
      'کھانا بنانا شروع کرتے وقت شیف نارنجی بٹن <span class="ltr">Start Cooking</span> پر کلک کرتا ہے جس سے کارڈ پیلے رنگ (<span class="ltr">IN PREPARATION</span>) میں آ جاتا ہے',
      'اگر مہمان کھانے کے دوران مزید نان یا ڈرنک منگوائیں تو ویٹر اسی ٹیبل میں آئٹم بڑھا کر <span class="ltr">Send Add-on KOT</span> دباتا ہے اور شیف کو <span class="ltr">+NEW</span> نظر آتا ہے'
    ],
    clickHintUr: 'شیف کہاں کلک کرے: کچن KDS اسکرین پر نئے سرخ کارڈ کے نیچے Start Cooking پر کلک کریں',
    primaryShot: '21_chef_kds_received_ticket.png',
    secondaryShot: '20_waiter_kot_slip_modal.png'
  },
  {
    pageNum: 15,
    badge: 'شیف سے مخصوص ویٹر کو الرٹ • ڈائن اِن مرحلہ 3',
    badgeColor: 'emerald',
    titleUr: 'کھانا تیار ہونے پر صرف آرڈر بھیجنے والے ویٹر کو الرٹ',
    subtitleUr: 'شیف کے تیار مارک کرتے ہی صرف اسی ویٹر کی اسکرین پر گھنٹی اور سبز الرٹ آتا ہے جس نے اس ٹیبل کا آرڈر لیا تھا۔',
    bulletsUr: [
      'کھانا پک جانے پر شیف سبز بٹن <span class="ltr">Mark Cooked — Notify Bilal (Waiter)</span> پر کلک کرتا ہے',
      'ہال میں موجود باقی ویٹرز کو تنگ کیے بغیر صرف متعلقہ ویٹر (بلال) کی اسکرین کے اوپر سبز پک اپ بینر آتا ہے اور اس کا <span class="ltr">Table 04</span> سبز بارڈر سے چمکتا ہے',
      'ویٹر کچن سے گرما گرم کھانا اٹھا کر میز پر پیش کرتا ہے اور اوپر سبز الرٹ یا دائیں پینل میں <span class="ltr">Mark Food Served</span> پر کلک کرتا ہے',
      '<span class="ltr">Mark Food Served</span> دباتے ہی وہ ٹکٹ شیف کی کچن اسکرین سے صاف ہو جاتا ہے تاکہ کچن میں صرف پکنے والے آرڈرز نظر آئیں'
    ],
    clickHintUr: 'شیف: Mark Cooked — Notify Waiter دبائے ← ویٹر: کھانا سرو کر کے Mark Food Served پر کلک کرے',
    primaryShot: '23_waiter_targeted_ready_alert.png',
    secondaryShot: '22_chef_kds_cooking_notify_waiter.png'
  },
  {
    pageNum: 16,
    badge: 'ویٹر فلور اسٹیشن • ڈائن اِن مرحلہ 4 (بل بنانا)',
    badgeColor: 'cyan',
    titleUr: 'کھانا پیش ہونے کے بعد ویٹر کا ٹیبل بل (Guest Check) بنانا',
    subtitleUr: 'مہمان کھانا مکمل کر لیں تو ویٹر اپنی اسکرین سے ٹیبل کا بل جنریٹ کرتا ہے اور کیشیئر کاؤنٹر کو اطلاع بھیجتا ہے۔',
    bulletsUr: [
      'کھانا سرو ہونے کے بعد ٹیبل کارڈ پر <span class="ltr">FOOD SERVED</span> لکھا نظر آتا ہے؛ مہمان بل مانگیں تو ویٹر اس ٹیبل پر کلک کرے',
      'دائیں پینل کے نیچے <span class="ltr">Generate Table Bill</span> بٹن پر کلک کریں',
      'اسکرین پر مکمل <span class="ltr">TABLE BILL (PROFORMA / UNPAID)</span> کھل جائے گا جس میں تمام کھانے، جی ایس ٹی ٹیکس اور سروس چارج شامل ہوتے ہیں — اسے <span class="ltr">Print Table Bill</span> سے پرنٹ کر کے میز پر پیش کریں',
      'اسی لمحے ٹیبل کا اسٹیٹس <span class="ltr">BILL GENERATED</span> ہو جاتا ہے اور کیشیئر کی اسکرین پر خودکار پیمنٹ الرٹ پہنچ جاتا ہے'
    ],
    clickHintUr: 'ویٹر کہاں کلک کرے: ٹیبل کارڈ منتخب کریں ← Generate Table Bill ← Print Table Bill',
    primaryShot: '24_waiter_food_served_stage.png',
    secondaryShot: '25_waiter_guest_check_bill.png'
  },

  // ===========================================================================
  // PART 3: CASHIER BILLING STATION — DINE-IN SETTLEMENT, TAKEAWAY, DELIVERY & HISTORY
  // ===========================================================================
  {
    pageNum: 17,
    badge: 'حصہ سوم: کیشیئر بلنگ اسٹیشن • ڈائن اِن بل کی ادائیگی',
    badgeColor: 'emerald',
    titleUr: 'کیشیئر کاؤنٹر پر ڈائن اِن ٹیبل کے بل کی وصولی اور رسید',
    subtitleUr: 'ویٹر جیسے ہی بل جنریٹ کرتا ہے، کیشیئر کو اپنے رجسٹر پر اوپر نیلے بکس میں ٹیبل نمبر اور رقم نظر آ جاتی ہے۔',
    bulletsUr: [
      'کیشیئر اپنے رجسٹر کے دائیں حصے میں <span class="ltr">WAITER GENERATED TABLE BILL</span> کے اندر نیلے بٹن <span class="ltr">Pay Table 04</span> پر کلک کرے',
      'ایک کلک سے اس میز کے تمام کھانے لوڈ ہو کر سیدھا پیمنٹ ونڈو کھل جائے گی؛ نقد، کارڈ (<span class="ltr">1Link</span>)، <span class="ltr">JazzCash</span> یا <span class="ltr">Raast</span> منتخب کریں',
      'گاہک کی دی ہوئی رقم لکھیں (بقایا رقم سبز بکس میں خودکار نکل آئے گی) اور <span class="ltr">Complete Sale</span> پر کلک کریں',
      'پکی رسید پر <span class="ltr">DINE IN • TABLE 04</span>، ویٹر کا نام اور کیشیئر کا نام چھپے گا اور میز نئے مہمانوں کے لیے فوری <span class="ltr">AVAILABLE</span> ہو جائے گی'
    ],
    clickHintUr: 'کیشیئر کہاں کلک کرے: Pay Table 04 بٹن ← وصول شدہ رقم درج کریں ← Complete Sale ← Print Receipt',
    primaryShot: '26_cashier_dinein_bill_alert.png',
    secondaryShot: '28_cashier_dinein_final_receipt.png'
  },
  {
    pageNum: 18,
    badge: 'کیشیئر بلنگ اسٹیشن • ڈائریکٹ ٹیک اوے (Takeaway)',
    badgeColor: 'indigo',
    titleUr: 'ٹیک اوے (پارسل): براہِ راست کیشیئر آئی ڈی سے فوری بلنگ',
    subtitleUr: 'ٹیک اوے گاہک کے لیے کسی ٹیبل یا ویٹر کی ضرورت نہیں — کیشیئر اپنی آئی ڈی سے سیدھا آرڈر بنا کر بل کاٹتا ہے۔',
    bulletsUr: [
      'کیشیئر رجسٹر پر دائیں جانب <span class="ltr">Current Sale</span> کے نیچے <span class="ltr">TAKEAWAY</span> بٹن پر کلک کریں (جب کوئی ٹیبل نہ کھلا ہو تو یہ خودکار منتخب رہتا ہے)',
      'بائیں طرف کیٹیگریز یا سرچ بار سے کھانوں کے کارڈز پر کلک کریں یا بارکوڈ اسکینر سے آئٹم اسکین کریں',
      'پارسل پیکنگ چارج اور ٹیکس خودکار شامل ہو جائیں گے؛ نیچے بڑے نیلے بٹن <span class="ltr">PAY</span> پر کلک کریں',
      'پیمنٹ ونڈو میں نقد رقم درج کریں، سبز بکس سے بقایا (<span class="ltr">Change</span>) دیکھیں، <span class="ltr">Complete Sale</span> دبائیں اور <span class="ltr">TAKEAWAY</span> رسید پرنٹ کریں'
    ],
    clickHintUr: 'کیشیئر کہاں کلک کرے: TAKEAWAY بٹن ← کھانے منتخب کریں (+) ← PAY ← Complete Sale',
    primaryShot: '29_cashier_takeaway_register.png',
    secondaryShot: '31_cashier_takeaway_receipt.png'
  },
  {
    pageNum: 19,
    badge: 'کیشیئر بلنگ اسٹیشن • ہوم ڈلیوری اور کیش ڈراور شفٹ (F10)',
    badgeColor: 'amber',
    titleUr: 'ہوم ڈلیوری آرڈرز اور کیشیئر شفٹ / کیش ڈراور کا حساب',
    subtitleUr: 'فون پر آنے والے ہوم ڈلیوری آرڈرز پر گاہک کا فون و پتہ چھاپیں اور شفٹ کے اختتام پر گلے کا پورا حساب ملائیں۔',
    bulletsUr: [
      'ہوم ڈلیوری کے لیے دائیں جانب <span class="ltr">DELIVERY</span> بٹن پر کلک کریں، گاہک کا <span class="ltr">Phone #</span> اور <span class="ltr">Delivery Address</span> لکھیں اور <span class="ltr">PAY</span> دبا کر بل نکالیں (رسید پر مکمل پتہ چھپے گا)',
      'اگر کسی گاہک کا بل عارضی طور پر روکنا ہو تو <span class="ltr">HOLD ORDER</span> دبائیں اور بعد میں نیچے پٹی سے واپس کھول لیں',
      'کیش گلے کا حساب دیکھنے یا شفٹ بند کرنے کے لیے اوپر دائیں جانب <span class="ltr">Drawer (F10)</span> بٹن پر کلک کریں',
      'یہاں سے اوپننگ فلوٹ، کیش اِن/کیش آؤٹ خرچہ درج کریں اور شفٹ ختم ہونے پر گلے کی نقدی گن کر شفٹ کلوز کریں'
    ],
    clickHintUr: 'کیشیئر کہاں کلک کرے: DELIVERY بٹن (فون و پتہ لکھیں) • اوپر Drawer (F10) بٹن (شفٹ اور کیش حساب)',
    primaryShot: '32_cashier_delivery_register.png',
    secondaryShot: '33_cashier_shift_drawer_modal.png'
  },
  {
    pageNum: 20,
    badge: 'کیشیئر اور ایڈمن • سیلز ہسٹری (ٹیبل نمبر کے ساتھ مکمل ریکارڈ)',
    badgeColor: 'indigo',
    titleUr: 'سیلز ہسٹری: ڈائن اِن ٹیبل نمبر، ویٹر، ٹیک اوے اور ڈلیوری کا ریکارڈ',
    subtitleUr: 'کیشیئر یا ایڈمن کسی بھی وقت دیکھ سکتے ہیں کہ کون سا بل کس ٹیبل کا تھا، کس ویٹر نے سرو کیا اور کون سا ٹیک اوے تھا۔',
    bulletsUr: [
      'کیشیئر رجسٹر کے بائیں مینو میں <span class="ltr">History</span> (یا ایڈمن کنسول میں <span class="ltr">Sales History</span>) پر کلک کریں',
      'ڈائن اِن بلوں کے آگے سبز بیج <span class="ltr">DINE-IN • Table 04</span> یا <span class="ltr">DINE-IN • Family VIP 01</span> اور نیچے ویٹر اور کیشیئر دونوں کا نام درج ہوتا ہے',
      'ٹیک اوے کے آگے نیلا بیج <span class="ltr">TAKEAWAY</span> اور ہوم ڈلیوری کے آگے پیلا بیج <span class="ltr">DELIVERY</span> صاف نظر آتا ہے',
      'سرچ بار میں ٹیبل نمبر (مثلاً <span class="ltr">Table 04</span>)، ویٹر کا نام یا انوائس نمبر لکھ کر بل تلاش کریں، <span class="ltr">Details</span> دیکھیں، <span class="ltr">Reprint</span> نکالیں یا ریفنڈ کریں'
    ],
    clickHintUr: 'کہاں کلک کریں: بائیں مینو میں History ← سرچ باکس میں Table 04 لکھیں ← Details یا Reprint',
    primaryShot: '34_cashier_sales_history_all_modes.png',
    secondaryShot: '35_sales_history_dinein_detail.png'
  }
];

function renderBadge(text: string, color: string = 'indigo'): string {
  const map: Record<string, { bg: string; text: string; border: string }> = {
    indigo: { bg: '#e0e7ff', text: '#3730a3', border: '#c7d2fe' },
    emerald: { bg: '#d1fae5', text: '#065f46', border: '#a7f3d0' },
    amber: { bg: '#fef3c7', text: '#92400e', border: '#fde68a' },
    cyan: { bg: '#cffafe', text: '#155e75', border: '#a5f3fc' },
    rose: { bg: '#ffe4e6', text: '#9f1239', border: '#fecdd3' }
  };
  const c = map[color] || map.indigo;
  return `<div class="pill-badge ur" style="background:${c.bg};color:${c.text};border:1px solid ${c.border};">${text}</div>`;
}

function buildGuideHtml(): string {
  const logo = logoUri();
  const coverShot = imgUri('02_admin_overview_dashboard.png');

  const overviewCards = [
    { title: '1. ایڈمن کنسول اور ڈیش بورڈ', desc: 'لائیو سیلز، منافع، گراف، ٹاپ ڈشز اور ملٹی برانچ آؤٹ لیٹس کی مکمل نگرانی۔' },
    { title: '2. اسٹاف اکاؤنٹس اور کسٹم رولز', desc: 'ایڈمن، مینیجر، کیشیئر، ویٹر، شیف اور کسٹم رولز کے الگ PIN اور مخصوص اختیارات۔' },
    { title: '3. ہالز، فلورز اور ٹیبل سیٹ اپ', desc: 'مین ہال، فیملی رومز اور VIP ٹیبلز کی تعداد اور کرسیوں کی آسان ترتیب۔' },
    { title: '4. مینو، بارکوڈ اور ایکسل امپورٹ', desc: 'کھانوں کی کیٹیگریز، قیمتیں، بارکوڈ اسٹیکر پرنٹنگ اور ایکسل سے بلک امپورٹ۔' },
    { title: '5. کچن اسٹاک اور سپلائرز (GRN)', desc: 'اسٹاک ایڈجسٹمنٹ، آڈٹ لیجر، سپلائرز کھاتہ اور پرچیز آرڈر سے اسٹاک وصولی۔' },
    { title: '6. کسٹمر کھاتہ اور P&L رپورٹس', desc: 'کارپوریٹ ادھار کھاتہ، کیش بمقابلہ کارڈ رپورٹ، نفع و نقصان اور CSV ایکسپورٹ۔' },
    { title: '7. ٹیکس، چارجز اور بل ڈیزائنر', desc: 'جی ایس ٹی ٹیکس، ڈائن اِن سروس چارج، پارسل فیس اور لوگو کے ساتھ کسٹم رسید ڈیزائن۔' },
    { title: '8. انکرپٹڈ بیک اپ اور ہارڈویئر', desc: 'پاس ورڈ سے محفوظ بیک اپ، تھرمل پرنٹر ٹیسٹ، آٹو اپڈیٹس اور ٹیکنیکل سپورٹ۔' },
    { title: '9. ویٹر ٹیبل آرڈر اور KOT', desc: 'میز پر کلک کر کے کھانے اور کچن نوٹس شامل کرنا اور ایک کلک سے کچن بھیجنا۔' },
    { title: '10. شیف KDS اور مخصوص ویٹر الرٹ', desc: 'شیف کا کھانا پکانا اور تیار ہونے پر صرف آرڈر بھیجنے والے ویٹر کو گھنٹی اور سبز الرٹ۔' },
    { title: '11. کھانا سرو اور ٹیبل بل جنریٹ', desc: 'ویٹر کا Mark Food Served کرنا، ٹیبل کا کچا بل پرنٹ کرنا اور کیشیئر کو نوٹیفکیشن۔' },
    { title: '12. ٹیک اوے، ڈلیوری اور ٹیبل ہسٹری', desc: 'کیشیئر ID سے ڈائریکٹ ٹیک اوے/ڈلیوری، ٹیبل بل وصولی اور ٹیبل نمبر کے ساتھ سیلز ہسٹری۔' }
  ];

  const roleCards = [
    {
      roleEn: 'ADMIN / OWNER',
      roleUr: '1. ایڈمن / مالک (Admin)',
      color: '#e0e7ff',
      textColor: '#3730a3',
      screen: 'Admin Console + POS Register',
      desc: 'ریسٹورنٹ پر مکمل اختیار: اسٹاف اکاؤنٹس، مینو قیمتیں، ہالز و ٹیبلز، انوینٹری، سپلائرز، ٹیکس، رسید ڈیزائن، بیک اپ، رپورٹس اور بلنگ۔'
    },
    {
      roleEn: 'MANAGER',
      roleUr: '2. فلور مینیجر (Manager)',
      color: '#ede9fe',
      textColor: '#5b21b6',
      screen: 'Admin Console + Floor & Register',
      desc: 'روزمرہ آپریشنز کی نگرانی: اسٹاک چیکنگ، شفٹ کنٹرول، کسٹمر کھاتہ، سیلز رپورٹس اور ضرورت پڑنے پر ٹیبل آرڈر یا بلنگ (ایڈمن اکاؤنٹ نہیں بنا سکتا)۔'
    },
    {
      roleEn: 'WAITER',
      roleUr: '3. ویٹر (Waiter)',
      color: '#cffafe',
      textColor: '#155e75',
      screen: 'Dine-In Floor & KOT Station',
      desc: 'صرف ڈائننگ فلور تک رسائی: خالی میز منتخب کرنا، کھانے کچن بھیجنا، اپنے تیار آرڈر کا الرٹ پانا، کھانا سرو کرنا اور میز کا کچا بل بنانا۔'
    },
    {
      roleEn: 'CHEF / KITCHEN',
      roleUr: '4. شیف / کچن اسٹاف (Chef & Kitchen)',
      color: '#fef3c7',
      textColor: '#92400e',
      screen: 'Kitchen Display System (KDS)',
      desc: 'صرف کچن اسکرین تک رسائی: نئے KOT ٹکٹ اور کچن نوٹس دیکھنا، Start Cooking دبانا اور کھانا تیار ہونے پر متعلقہ ویٹر کو الرٹ بھیجنا۔'
    },
    {
      roleEn: 'CASHIER',
      roleUr: '5. کیشیئر (Cashier)',
      color: '#d1fae5',
      textColor: '#065f46',
      screen: 'Cashier Billing Register & History',
      desc: 'کاؤنٹر بلنگ: اپنی آئی ڈی سے ڈائریکٹ ٹیک اوے اور ڈلیوری بل کاٹنا، ویٹر کے بھیجے ہوئے ٹیبل بل وصول کرنا، کیش گلہ (F10) اور سیلز ہسٹری۔'
    },
    {
      roleEn: 'CUSTOM ROLE',
      roleUr: '6. کسٹم رول (Custom Role)',
      color: '#fce7f3',
      textColor: '#9d174d',
      screen: 'ایڈمن کے منتخب کردہ اختیارات کے مطابق',
      desc: 'ایڈمن کسی بھی خاص عہدے (مثلاً ہیڈ ویٹر، باریستا یا شفٹ انچارج) کے لیے اپنی مرضی کے چیک باکس ٹک کر کے نیا رول بنا سکتا ہے۔'
    }
  ];

  const overviewGridHtml = overviewCards
    .map(
      (c) => `
      <div class="ov-card">
        <div class="ov-title ur">${c.title}</div>
        <div class="ov-desc ur">${c.desc}</div>
      </div>`
    )
    .join('');

  const rolesGridHtml = roleCards
    .map(
      (r) => `
      <div class="role-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-direction:row-reverse;">
          <span class="ur" style="font-size:20px;font-weight:900;color:#0f172a;">${r.roleUr}</span>
          <span style="padding:4px 12px;border-radius:999px;font-size:12px;font-weight:800;background:${r.color};color:${r.textColor};">${r.roleEn}</span>
        </div>
        <div class="ur" style="font-size:13px;font-weight:700;color:#0284c7;">کھلنے والی اسکرین: <span class="ltr">${r.screen}</span></div>
        <div class="ur" style="font-size:14.5px;font-weight:500;line-height:1.72;color:#334155;">${r.desc}</div>
      </div>`
    )
    .join('');

  const featurePagesHtml = ALL_SPREADS.map((fp) => {
    const pUri = imgUri(fp.primaryShot);
    const sUri = fp.secondaryShot ? imgUri(fp.secondaryShot) : null;
    const bulletsHtml = fp.bulletsUr
      .map(
        (b) => `
        <li class="bullet-item">
          ${CHECK_SVG}
          <span class="ur">${b}</span>
        </li>`
      )
      .join('');

    const visualsHtml = sUri
      ? `
        <div class="shots-dual">
          <div class="shot-frame primary-dual">
            <img src="${pUri}" alt="Primary Screen" />
          </div>
          <div class="shot-frame secondary-dual">
            <img src="${sUri}" alt="Secondary Screen" />
          </div>
        </div>`
      : `
        <div class="shots-single">
          <div class="shot-frame single-large">
            <img src="${pUri}" alt="Screen" />
          </div>
        </div>`;

    return `
      <section class="page light-page">
        <div class="spread-grid">
          <div class="text-col">
            ${renderBadge(fp.badge, fp.badgeColor)}
            <h2 class="feat-title ur">${fp.titleUr}</h2>
            <p class="feat-sub ur">${fp.subtitleUr}</p>
            <ul class="bullet-list">
              ${bulletsHtml}
            </ul>
            <div class="click-callout ur"><strong>کلک گائیڈ:</strong> ${fp.clickHintUr}</div>
          </div>

          <div class="visual-col">
            ${visualsHtml}
          </div>
        </div>

        <footer class="page-footer">
          <span class="footer-brand">Billmate POS v1.0.3 — Complete Restaurant Manual (Admin • Waiter • Chef • Cashier)</span>
          <span class="footer-page">${fp.pageNum}</span>
        </footer>
      </section>
    `;
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="ur">
<head>
<meta charset="UTF-8" />
<title>Billmate POS — Complete Restaurant Urdu User Guide</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@500;600;700;800;900&family=Noto+Sans+Arabic:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
<style>
  @page {
    size: 16in 10in;
    margin: 0;
  }
  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  html, body {
    width: 1536px;
    background: #050811;
    font-family: 'Inter', 'Segoe UI', sans-serif;
    color: #0f172a;
  }
  .ur {
    direction: rtl;
    text-align: right;
    font-family: 'Noto Sans Arabic', 'Segoe UI', Tahoma, sans-serif;
    unicode-bidi: isolate;
  }
  .ltr {
    direction: ltr;
    unicode-bidi: embed;
    font-family: 'Inter', 'Segoe UI', sans-serif;
    font-weight: 700;
    display: inline-block;
    background: rgba(15, 23, 42, 0.07);
    color: #0f172a;
    padding: 0px 7px;
    border-radius: 5px;
    font-size: 0.9em;
    margin: 0 2px;
  }
  .dark-page .ltr {
    background: rgba(255, 255, 255, 0.12);
    color: #f8fafc;
  }

  .page {
    width: 1536px;
    height: 960px;
    position: relative;
    overflow: hidden;
    page-break-after: always;
    break-after: page;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .page:last-child {
    page-break-after: auto;
    break-after: auto;
  }

  .dark-page {
    background:
      radial-gradient(circle at 18% 82%, rgba(14, 165, 233, 0.24), transparent 46%),
      radial-gradient(circle at 82% 20%, rgba(99, 102, 241, 0.22), transparent 45%),
      linear-gradient(135deg, #020409 0%, #070d19 58%, #03060d 100%);
    color: #f8fafc;
  }

  .light-page {
    background: #f4f7fa;
    color: #0f172a;
    padding: 48px 66px 32px 66px;
  }

  /* COVER LAYOUT */
  .cover-wrap {
    flex: 1;
    display: grid;
    grid-template-columns: 1.06fr 1.14fr;
    align-items: center;
    gap: 44px;
    padding: 56px 76px 56px 64px;
  }
  .cover-shot-bleed {
    width: 100%;
    aspect-ratio: 16 / 10;
    border-radius: 18px;
    border: 2px solid rgba(148, 163, 184, 0.28);
    overflow: hidden;
    box-shadow: 0 34px 90px rgba(0, 0, 0, 0.78);
    background: #080c16;
  }
  .cover-shot-bleed img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .cover-text {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 18px;
  }
  .cover-logo-row {
    display: flex;
    align-items: center;
    gap: 16px;
    flex-direction: row-reverse;
    margin-bottom: 4px;
  }
  .cover-logo-row img {
    width: 68px;
    height: 68px;
    border-radius: 16px;
    box-shadow: 0 12px 30px rgba(99, 102, 241, 0.35);
  }
  .cover-en-tag {
    font-size: 14px;
    font-weight: 800;
    letter-spacing: 0.08em;
    color: #38bdf8;
    text-transform: uppercase;
  }
  .cover-title {
    font-size: 52px;
    font-weight: 900;
    line-height: 1.34;
    color: #ffffff;
  }
  .cover-sub {
    font-size: 20.5px;
    font-weight: 500;
    line-height: 1.75;
    color: #cbd5e1;
    max-width: 590px;
  }
  .cover-pills {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 10px;
    margin-top: 8px;
  }
  .cover-pill {
    padding: 7px 15px;
    border-radius: 999px;
    background: rgba(56, 189, 248, 0.13);
    border: 1px solid rgba(56, 189, 248, 0.35);
    color: #7dd3fc;
    font-size: 13.5px;
    font-weight: 700;
  }
  .cover-studio {
    margin-top: 18px;
    font-size: 15.5px;
    font-weight: 700;
    color: #38bdf8;
  }

  /* PAGE 2 & 3 GRIDS */
  .ov-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    flex-direction: row-reverse;
    margin-bottom: 22px;
  }
  .ov-heading {
    font-size: 36px;
    font-weight: 900;
    color: #0f172a;
  }
  .ov-sub {
    font-size: 16.5px;
    font-weight: 600;
    color: #475569;
  }
  .ov-grid {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    grid-template-rows: repeat(3, 1fr);
    gap: 16px;
    direction: rtl;
  }
  .ov-card {
    background: #ffffff;
    border: 1px solid #e2e8f0;
    border-radius: 16px;
    padding: 20px 22px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    box-shadow: 0 4px 14px rgba(15, 23, 42, 0.03);
  }
  .ov-title {
    font-size: 18px;
    font-weight: 800;
    color: #0f172a;
  }
  .ov-desc {
    font-size: 14px;
    font-weight: 500;
    line-height: 1.7;
    color: #475569;
  }

  .roles-grid {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    grid-template-rows: repeat(2, 1fr);
    gap: 20px;
    direction: rtl;
  }
  .role-card {
    background: #ffffff;
    border: 1px solid #cbd5e1;
    border-radius: 18px;
    padding: 24px 26px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    box-shadow: 0 8px 22px rgba(15, 23, 42, 0.04);
  }

  /* FEATURE SPREADS */
  .spread-grid {
    flex: 1;
    display: grid;
    grid-template-columns: 1.35fr 0.95fr;
    gap: 40px;
    align-items: center;
  }
  .visual-col {
    order: 1;
    height: 810px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .text-col {
    order: 2;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    justify-content: center;
    gap: 13px;
  }

  .pill-badge {
    display: inline-block;
    padding: 5px 15px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 800;
  }
  .feat-title {
    font-size: 33px;
    font-weight: 900;
    line-height: 1.42;
    color: #0f172a;
  }
  .feat-sub {
    font-size: 16px;
    font-weight: 500;
    line-height: 1.7;
    color: #475569;
    margin-bottom: 2px;
  }
  .bullet-list {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 11px;
    width: 100%;
    direction: rtl;
  }
  .bullet-item {
    display: flex;
    align-items: flex-start;
    gap: 11px;
    font-size: 14.8px;
    font-weight: 600;
    line-height: 1.7;
    color: #1e293b;
  }
  .chk {
    width: 21px;
    height: 21px;
    flex-shrink: 0;
    margin-top: 5px;
  }
  .click-callout {
    margin-top: 6px;
    width: 100%;
    padding: 11px 15px;
    border-radius: 12px;
    background: #e0f2fe;
    border: 1px solid #bae6fd;
    color: #0c4a6e;
    font-size: 13.5px;
    font-weight: 700;
    line-height: 1.62;
  }

  /* SCREENSHOT FRAMES */
  .shot-frame {
    border-radius: 16px;
    overflow: hidden;
    background: #080c16;
    border: 3px solid #1e293b;
    box-shadow: 0 22px 50px rgba(15, 23, 42, 0.22);
  }
  .shot-frame img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .shots-single {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .single-large {
    width: 100%;
    max-height: 545px;
  }
  .shots-dual {
    width: 100%;
    height: 100%;
    position: relative;
  }
  .primary-dual {
    position: absolute;
    top: 10px;
    left: 0;
    width: 79%;
    z-index: 1;
  }
  .secondary-dual {
    position: absolute;
    bottom: 10px;
    right: 0;
    width: 74%;
    z-index: 2;
    border: 3px solid #334155;
    box-shadow: 0 26px 60px rgba(2, 6, 23, 0.44);
  }

  /* SUMMARY TABLE PAGE */
  .table-card {
    background: #ffffff;
    border-radius: 18px;
    overflow: hidden;
    border: 1px solid #cbd5e1;
    box-shadow: 0 10px 30px rgba(15, 23, 42, 0.05);
    direction: rtl;
    flex: 1;
    display: flex;
    flex-direction: column;
  }
  .wf-table {
    width: 100%;
    border-collapse: collapse;
    text-align: right;
  }
  .wf-table thead tr {
    background: #0f172a;
    color: #ffffff;
  }
  .wf-table th {
    padding: 15px 20px;
    font-size: 15px;
    font-weight: 800;
  }
  .wf-table td {
    padding: 12.5px 20px;
    font-size: 14px;
    font-weight: 600;
    border-bottom: 1px solid #e2e8f0;
    color: #1e293b;
    line-height: 1.6;
  }
  .wf-table tbody tr:nth-child(even) {
    background: #f8fafc;
  }
  .role-tag {
    display: inline-block;
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 12.5px;
    font-weight: 800;
  }

  /* CLOSING DARK PAGE */
  .closing-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    padding: 68px 96px 40px 96px;
    gap: 44px;
  }
  .closing-cols {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 68px;
    direction: rtl;
  }
  .closing-h {
    font-size: 38px;
    font-weight: 900;
    color: #ffffff;
    margin-bottom: 20px;
  }
  .closing-list {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .closing-list li {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    font-size: 17px;
    font-weight: 600;
    color: #e2e8f0;
    line-height: 1.7;
  }
  .closing-bar {
    border-top: 1px solid rgba(148, 163, 184, 0.25);
    padding-top: 22px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-direction: row-reverse;
  }

  .page-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-top: 8px;
    font-size: 13px;
    font-weight: 600;
    color: #64748b;
  }
</style>
</head>
<body>

  <!-- PAGE 1: DARK HERO COVER -->
  <section class="page dark-page">
    <div class="cover-wrap">
      <div class="cover-shot-bleed">
        <img src="${coverShot}" alt="Billmate POS Admin Console" />
      </div>
      <div class="cover-text">
        <div class="cover-logo-row">
          <img src="${logo}" alt="Billmate POS" />
          <div style="text-align:right;">
            <div class="cover-en-tag">BILLMATE POS v1.0.3 • COMPLETE RESTAURANT EDITION</div>
            <div class="ur" style="font-size:18px;font-weight:800;color:#e2e8f0;">مکمل ریسٹورنٹ ایڈمن، ویٹر، شیف اور کیشیئر گائیڈ</div>
          </div>
        </div>

        <h1 class="cover-title ur">بل میٹ ریسٹورنٹ<br/>مکمل یوزر اینڈ ٹریننگ مینول</h1>
        <p class="cover-sub ur">
          سب سے پہلے ایڈمن کنسول، مختلف اسٹاف اکاؤنٹس، مینو، انوینٹری، سپلائرز، رپورٹس اور بل ڈیزائنر — اور اس کے بعد ویٹر کے ٹیبل آرڈر، شیف کچن ڈسپلے (KDS)، مخصوص ویٹر الرٹ، ڈائریکٹ ٹیک اوے، ڈلیوری اور ٹیبل ہسٹری کی مکمل تصویری رہنمائی۔
        </p>

        <div class="cover-pills">
          <span class="cover-pill ur">1. ایڈمن اور اسٹاف رولز</span>
          <span class="cover-pill ur">2. ویٹر فلور اور KOT</span>
          <span class="cover-pill ur">3. شیف کچن ڈسپلے (KDS)</span>
          <span class="cover-pill ur">4. کیشیئر ڈائن اِن، ٹیک اوے و ڈلیوری</span>
        </div>

        <div class="cover-studio">Billmate Commercial POS Ecosystem • Complete A-to-Z Restaurant Manual</div>
      </div>
    </div>
  </section>

  <!-- PAGE 2: 12-CARD COMPLETE SYSTEM OVERVIEW -->
  <section class="page light-page">
    <div>
      <div class="ov-header">
        <h2 class="ov-heading ur">ریسٹورنٹ کا ہر شعبہ، ایک ہی مکمل سافٹ ویئر میں</h2>
        <span class="ov-sub ur">ایڈمن بیک آفس سے لے کر ڈائننگ ہال، کچن اور کیش کاؤنٹر تک تمام 12 ماڈیولز</span>
      </div>
    </div>

    <div class="ov-grid">
      ${overviewGridHtml}
    </div>

    <footer class="page-footer">
      <span class="footer-brand">Billmate POS v1.0.3 — Complete Restaurant Manual (Admin • Waiter • Chef • Cashier)</span>
      <span class="footer-page">2</span>
    </footer>
  </section>

  <!-- PAGE 3: ALL RESTAURANT STAFF ACCOUNT TYPES & ROLES EXPLAINED -->
  <section class="page light-page">
    <div>
      <div class="ov-header">
        <h2 class="ov-heading ur">ریسٹورنٹ کے مختلف اسٹاف اکاؤنٹس اور ان کے اختیارات</h2>
        <span class="ov-sub ur">ہر ملازم کے عہدے کے مطابق الگ لاگ اِن اور الگ اسکرین</span>
      </div>
    </div>

    <div class="roles-grid">
      ${rolesGridHtml}
    </div>

    <footer class="page-footer">
      <span class="footer-brand">Billmate POS v1.0.3 — Complete Restaurant Manual (Admin • Waiter • Chef • Cashier)</span>
      <span class="footer-page">3</span>
    </footer>
  </section>

  <!-- PAGES 4 - 20: STEP-BY-STEP VISUAL SPREADS (ADMIN -> WAITER -> CHEF -> CASHIER) -->
  ${featurePagesHtml}

  <!-- PAGE 21: MASTER WORKFLOW CHEAT-SHEET TABLE -->
  <section class="page light-page">
    <div class="ov-header" style="margin-bottom:16px;">
      <h2 class="ov-heading ur">مکمل ورک فلو چارٹ: ایڈمن، ویٹر، شیف اور کیشیئر کہاں کلک کریں؟</h2>
      <span class="ov-sub ur">سیٹ اپ سے لے کر ڈائن اِن، ٹیک اوے اور ہوم ڈلیوری بلنگ تک فوری خلاصہ</span>
    </div>

    <div class="table-card">
      <table class="wf-table ur">
        <thead>
          <tr>
            <th>مرحلہ / کام</th>
            <th>ذمہ دار اکاؤنٹ</th>
            <th>اسکرین</th>
            <th>کہاں کلک کرنا ہے؟ (Where to Click)</th>
            <th>نتیجہ</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>اسٹاف، مینو، ٹیبلز اور ٹیکس سیٹ اپ</strong></td>
            <td><span class="role-tag" style="background:#e0e7ff;color:#3730a3;">ایڈمن (Admin)</span></td>
            <td><span class="ltr">Admin Console</span></td>
            <td><span class="ltr">Staff Accounts</span> • <span class="ltr">Restaurant Floor</span> • <span class="ltr">Products</span> • <span class="ltr">Store Settings</span></td>
            <td>اسٹاف PINs، ہالز/میزیں، کھانوں کا مینو، ٹیکس اور رسید ڈیزائن تیار۔</td>
          </tr>
          <tr>
            <td><strong>اسٹاک، سپلائرز اور منافع رپورٹس</strong></td>
            <td><span class="role-tag" style="background:#ede9fe;color:#5b21b6;">ایڈمن / مینیجر</span></td>
            <td><span class="ltr">Admin Console</span></td>
            <td><span class="ltr">Inventory &amp; Stock</span> • <span class="ltr">Vendors &amp; POs</span> • <span class="ltr">Reports &amp; P&amp;L</span></td>
            <td>کچن انوینٹری، سپلائر GRN وصولی اور روزانہ نفع و نقصان کنٹرول میں۔</td>
          </tr>
          <tr>
            <td><strong>ڈائن اِن • 1. ٹیبل آرڈر لینا</strong></td>
            <td><span class="role-tag" style="background:#cffafe;color:#155e75;">ویٹر (Waiter)</span></td>
            <td><span class="ltr">Floor &amp; Tables</span></td>
            <td>خالی میز (<span class="ltr">Table 04</span>) ← <span class="ltr">+ Menu Items</span> ← نوٹس ← <span class="ltr">Send to Kitchen</span></td>
            <td>میز <span class="ltr">OCCUPIED</span> ہو جاتی ہے اور KOT فوری کچن میں شیف کو ملتا ہے۔</td>
          </tr>
          <tr>
            <td><strong>ڈائن اِن • 2. کھانا پکانا اور الرٹ</strong></td>
            <td><span class="role-tag" style="background:#fef3c7;color:#92400e;">شیف (Chef)</span></td>
            <td><span class="ltr">Kitchen KDS</span></td>
            <td>پہلے <span class="ltr">Start Cooking</span> ← تیار ہونے پر <span class="ltr">Mark Cooked — Notify Waiter</span></td>
            <td>صرف آرڈر بھیجنے والے مخصوص ویٹر کو گھنٹی اور سبز پک اپ الرٹ ملتا ہے۔</td>
          </tr>
          <tr>
            <td><strong>ڈائن اِن • 3. سرو اور ٹیبل بل</strong></td>
            <td><span class="role-tag" style="background:#cffafe;color:#155e75;">متعلقہ ویٹر</span></td>
            <td><span class="ltr">Floor &amp; Tables</span></td>
            <td>کھانا پیش کر کے <span class="ltr">Mark Food Served</span> ← آخر میں <span class="ltr">Generate Table Bill</span></td>
            <td>کچن اسکرین صاف، مہمان کے لیے کچا بل پرنٹ اور کیشیئر کو پیمنٹ نوٹیفکیشن۔</td>
          </tr>
          <tr>
            <td><strong>ڈائن اِن • 4. بل کی وصولی</strong></td>
            <td><span class="role-tag" style="background:#d1fae5;color:#065f46;">کیشیئر (Cashier)</span></td>
            <td><span class="ltr">POS Register</span></td>
            <td>اوپر نیلی پٹی میں <span class="ltr">Pay Table 04</span> ← رقم درج کریں ← <span class="ltr">Complete Sale</span></td>
            <td>پکی رسید پر <span class="ltr">DINE IN • Table 04</span> چھپتا ہے اور میز خالی ہو جاتی ہے۔</td>
          </tr>
          <tr>
            <td><strong>ڈائریکٹ ٹیک اوے اور ڈلیوری</strong></td>
            <td><span class="role-tag" style="background:#d1fae5;color:#065f46;">کیشیئر (Cashier)</span></td>
            <td><span class="ltr">POS Register</span></td>
            <td><span class="ltr">TAKEAWAY</span> یا <span class="ltr">DELIVERY</span> ← کھانے چنیں ← <span class="ltr">PAY</span> ← <span class="ltr">Complete Sale</span></td>
            <td>بغیر ٹیبل کے سیدھا کیشیئر ID سے بل اور <span class="ltr">History</span> میں مکمل ریکارڈ۔</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="page-footer">
      <span class="footer-brand">Billmate POS v1.0.3 — Complete Restaurant Manual (Admin • Waiter • Chef • Cashier)</span>
      <span class="footer-page">21</span>
    </footer>
  </section>

  <!-- PAGE 22: DARK CLOSING CHECKLIST & DEPLOYMENT PAGE -->
  <section class="page dark-page">
    <div class="closing-body">
      <div class="closing-cols">
        <div class="ur">
          <h2 class="closing-h">ریسٹورنٹ میں سسٹم لگانے کے لیے ضروری اشیاء</h2>
          <ul class="closing-list">
            <li>${CHECK_DARK_SVG}<span>ونڈوز 10 یا ونڈوز 11 کمپیوٹر / ٹچ پی او ایس (آپ ایک ہی کمپیوٹر پر یا کیشیئر، ویٹر اور کچن کے الگ الگ ٹرمینلز پر چلا سکتے ہیں)</span></li>
            <li>${CHECK_DARK_SVG}<span>بل میٹ کمرشل ریسٹورنٹ لائسنس کی (<span class="ltr">Restaurant License Key</span>)</span></li>
            <li>${CHECK_DARK_SVG}<span>80mm یا 58mm تھرمل پرنٹر (کاؤنٹر رسید، ٹیبل گیسٹ چیک اور کچن KOT کے لیے) اور کیش ڈراور</span></li>
            <li>${CHECK_DARK_SVG}<span>ملٹی ٹرمینل چلانے کے لیے لوکل Wi-Fi راؤٹر یا LAN کیبل (انٹرنیٹ بند ہونے پر بھی تمام ٹرمینلز آپس میں فوری سنک رہتے ہیں)</span></li>
          </ul>
        </div>

        <div class="ur">
          <h2 class="closing-h">ایڈمن کے لیے پہلے دن کی ترتیب (1 تا 4)</h2>
          <ul class="closing-list">
            <li>${CHECK_DARK_SVG}<span><strong>1. اسٹاف بنائیں:</strong> ایڈمن کنسول میں <span class="ltr">Staff Accounts</span> کھول کر مینیجر، کیشیئر، ویٹرز اور شیف کے PIN اکاؤنٹس بنائیں</span></li>
            <li>${CHECK_DARK_SVG}<span><strong>2. ہالز اور میزیں:</strong> <span class="ltr">Restaurant Floor</span> میں اپنے ڈائننگ ہالز اور ٹیبل نمبرز سیٹ کریں</span></li>
            <li>${CHECK_DARK_SVG}<span><strong>3. مینو اور بل ڈیزائن:</strong> <span class="ltr">Products &amp; Catalog</span> میں کھانے ڈالیں اور <span class="ltr">Store Settings</span> میں ٹیکس، سروس چارج اور لوگو سیٹ کریں</span></li>
            <li>${CHECK_DARK_SVG}<span><strong>4. سروس شروع کریں:</strong> ویٹر ٹیبل آرڈر لیں، شیف KDS پر تیار مارک کریں اور کیشیئر ڈائن اِن و ٹیک اوے بلنگ چلائیں!</span></li>
          </ul>
        </div>
      </div>

      <div class="closing-bar">
        <div style="display:flex;align-items:center;gap:14px;flex-direction:row-reverse;">
          <img src="${logo}" alt="Logo" style="width:44px;height:44px;border-radius:10px;" />
          <div class="ur" style="font-size:18px;font-weight:800;color:#38bdf8;">
            بل میٹ پی او ایس (Billmate POS v1.0.3) — مکمل ریسٹورنٹ ایڈمن، فلور، کچن اور بلنگ سسٹم
          </div>
        </div>
        <div style="font-size:14px;color:#94a3b8;font-weight:700;">Page 22 of 22</div>
      </div>
    </div>
  </section>

</body>
</html>`;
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

async function renderPdf() {
  const html = buildGuideHtml();
  fs.writeFileSync(OUT_HTML, html, 'utf-8');
  console.log(`Wrote HTML guide (${Math.round(html.length / 1024)} KB): ${OUT_HTML}`);

  const browserExe = findBrowser();
  const debugPort = 9357;
  const userDataDir = path.join(ROOT_DIR, 'scratch', `_pdf_full_profile_${Date.now()}`);
  fs.mkdirSync(userDataDir, { recursive: true });

  const fileUrl = `file:///${OUT_HTML.replace(/\\/g, '/')}`;
  const proc: ChildProcess = spawn(
    browserExe,
    [
      '--headless=new',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1536,960',
      '--no-first-run',
      '--disable-gpu',
      fileUrl
    ],
    { stdio: 'ignore' }
  );

  const cdp = new CdpClient();
  try {
    const wsUrl = await waitForDebuggerEndpoint(debugPort);
    await cdp.connect(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.navigate', { url: fileUrl });
    await sleep(2800);

    await cdp.send('Runtime.evaluate', {
      expression: `Promise.all([document.fonts.ready, ...Array.from(document.images).map(img => img.complete ? Promise.resolve() : new Promise(r => { img.onload = r; img.onerror = r; }))])`,
      awaitPromise: true
    });
    await sleep(900);

    const pdfRes = await cdp.send('Page.printToPDF', {
      landscape: false,
      printBackground: true,
      paperWidth: 16,
      paperHeight: 10,
      marginTop: 0,
      marginBottom: 0,
      marginLeft: 0,
      marginRight: 0,
      preferCSSPageSize: true
    });

    const pdfBuf = Buffer.from(pdfRes.data, 'base64');
    fs.writeFileSync(OUT_PDF, pdfBuf);
    console.log(`Generated Complete 22-Page PDF (${(pdfBuf.length / (1024 * 1024)).toFixed(2)} MB): ${OUT_PDF}`);
  } finally {
    cdp.close();
    try { proc.kill(); } catch { /* ignore */ }
    await sleep(400);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

renderPdf().catch((err) => {
  console.error(err);
  process.exit(1);
});

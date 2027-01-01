import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const SHOTS_DIR = path.join(ROOT_DIR, 'docs', '_guide_assets', 'screenshots');
const LOGO_PATH = path.join(ROOT_DIR, 'apps', 'desktop-pos', 'build', 'icon.png');
const OUT_HTML = path.join(ROOT_DIR, 'docs', '_guide_assets', 'restaurant_urdu_guide.html');
const OUT_PDF = path.join(ROOT_DIR, 'docs', 'BillMate_POS_Restaurant_Urdu_User_Guide.pdf');
const PREVIEW_DIR = path.join(ROOT_DIR, 'docs', '_guide_assets', 'pdf_page_previews');
fs.mkdirSync(PREVIEW_DIR, { recursive: true });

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
  badge?: string;
  badgeColor?: 'indigo' | 'emerald' | 'amber' | 'cyan';
  titleUr: string;
  subtitleUr: string;
  bulletsUr: string[];
  clickHintUr?: string;
  primaryShot: string;
  secondaryShot?: string;
}

const FEATURE_PAGES: FeatureSpread[] = [
  {
    pageNum: 3,
    badge: 'مرحلہ 1 • اسٹاف لاگ اِن (PIN Sign-In)',
    badgeColor: 'indigo',
    titleUr: 'اپنی آئی ڈی منتخب کریں اور PIN درج کریں',
    subtitleUr: 'ہر ملازم کا اپنا رول ہوتا ہے — لاگ اِن کرتے ہی سسٹم خودکار درست اسکرین کھول دیتا ہے۔',
    bulletsUr: [
      '<span class="ltr">OPERATOR PROFILE</span> ڈراپ ڈاؤن پر کلک کر کے اپنا نام منتخب کریں (کیشیئر، ویٹر یا شیف)',
      'اسکرین پر موجود ہندسوں یا کی بورڈ سے اپنا 4 ہندسوں کا سیکیورٹی <span class="ltr">PIN</span> ٹائپ کریں',
      'نیچے نیلے بٹن <span class="ltr">Sign In</span> پر کلک کریں',
      'کیشیئر سیدھا بلنگ کاؤنٹر پر، ویٹر ٹیبل فلور پر اور شیف کچن اسکرین (<span class="ltr">KDS</span>) پر پہنچ جاتا ہے'
    ],
    clickHintUr: 'کہاں کلک کریں: Operator Profile ← 4-Digit PIN ← Sign In بٹن',
    primaryShot: '01_pin_login_roles.png'
  },
  {
    pageNum: 4,
    badge: 'ٹیک اوے (Takeaway) • مرحلہ 1',
    badgeColor: 'indigo',
    titleUr: 'ٹیک اوے آرڈر: براہِ راست کیشیئر آئی ڈی سے',
    subtitleUr: 'پارسل یا ٹیک اوے گاہک کے لیے کسی ٹیبل یا ویٹر کی ضرورت نہیں — کیشیئر خود بل بناتا ہے۔',
    bulletsUr: [
      'کیشیئر اپنی آئی ڈی سے لاگ اِن کرے تو دائیں جانب <span class="ltr">Current Sale</span> کے نیچے <span class="ltr">TAKEAWAY</span> بٹن پہلے سے منتخب ہوتا ہے',
      'بائیں جانب مینو کارڈز پر کلک کریں یا بارکوڈ اسکین کریں — کھانے فوری بل میں شامل ہو جائیں گے',
      'مقدار کم یا زیادہ کرنے کے لیے آئٹم کے سامنے <span class="ltr">+</span> یا <span class="ltr">-</span> پر کلک کریں',
      'آرڈر مکمل ہونے پر نیچے دائیں کونے میں بڑے نیلے بٹن <span class="ltr">PAY</span> پر کلک کریں'
    ],
    clickHintUr: 'کہاں کلک کریں: TAKEAWAY بٹن ← کھانے کے کارڈز (+) ← نیچے دائیں PAY بٹن',
    primaryShot: '02_takeaway_cashier_register.png'
  },
  {
    pageNum: 5,
    badge: 'ٹیک اوے (Takeaway) • مرحلہ 2',
    badgeColor: 'emerald',
    titleUr: 'نقد یا کارڈ وصولی اور ٹیک اوے رسید پرنٹ',
    subtitleUr: 'گاہک سے ملنے والی رقم درج کریں؛ سسٹم بقایا رقم (Change) خودکار نکال کر رسید پرنٹ کر دے گا۔',
    bulletsUr: [
      'ادائیگی کا طریقہ منتخب کریں: <span class="ltr">Cash (PKR)</span>، <span class="ltr">1Link / Card</span>، <span class="ltr">JazzCash</span>، <span class="ltr">Easypaisa</span> یا <span class="ltr">Raast</span>',
      'گاہک نے جتنے روپے دیے وہ درج کریں (یا <span class="ltr">2,000 / 5,000</span> کے کوئیک بٹن دبائیں) — سبز باکس میں واپس کرنے والا بقایا صاف نظر آئے گا',
      '<span class="ltr">Complete Sale</span> پر کلک کریں؛ رسید پر واضح طور پر <span class="ltr">TAKEAWAY</span> اور کیشیئر کا نام چھپے گا',
      '<span class="ltr">Print Receipt</span> سے پرنٹ نکالیں اور اگلے گاہک کے لیے <span class="ltr">Next Transaction</span> دبائیں'
    ],
    clickHintUr: 'کہاں کلک کریں: رقم منتخب کریں ← Complete Sale ← Print Receipt',
    primaryShot: '03_takeaway_payment_modal.png',
    secondaryShot: '04_takeaway_receipt.png'
  },
  {
    pageNum: 6,
    badge: 'ڈائن اِن (Dine-In) • مرحلہ 1 (ویٹر)',
    badgeColor: 'cyan',
    titleUr: 'ویٹر کا ٹیبل منتخب کرنا اور کھانے شامل کرنا',
    subtitleUr: 'مہمان جس میز پر بیٹھیں، ویٹر اپنی اسکرین پر اسی ٹیبل پر کلک کر کے آرڈر لیتا ہے۔',
    bulletsUr: [
      'سب سے اوپر ہال منتخب کریں (<span class="ltr">Main Dining Hall</span> یا <span class="ltr">Family &amp; Rooftop VIP</span>) اور خالی سبز <span class="ltr">AVAILABLE</span> ٹیبل (مثلاً <span class="ltr">Table 04</span>) پر کلک کریں',
      'دائیں پینل میں مہمانوں کی تعداد درج کریں اور کیٹیگری یا سرچ سے کھانوں کے بٹن (<span class="ltr">+ Item</span>) پر کلک کریں',
      'اگر گاہک کوئی خاص فرمائش کرے (جیسے کم مرچ یا دیسی گھی) تو ہر کھانے کے نیچے نوٹ لکھ دیں',
      'آرڈر چیک کر کے نیچے نیلے بٹن <span class="ltr">Send to Kitchen</span> پر کلک کریں'
    ],
    clickHintUr: 'کہاں کلک کریں: Table کارڈ ← دائیں جانب (+ Menu Items) ← Send to Kitchen',
    primaryShot: '05_waiter_table_order_punch.png'
  },
  {
    pageNum: 7,
    badge: 'ڈائن اِن (Dine-In) • مرحلہ 2 (کچن اور شیف)',
    badgeColor: 'amber',
    titleUr: 'کچن آرڈر ٹکٹ (KOT) اور شیف کی کچن اسکرین',
    subtitleUr: 'ویٹر کے کلک کرتے ہی آرڈر فوری طور پر کچن میں شیف کی اسکرین پر گھنٹی کے ساتھ نمودار ہو جاتا ہے۔',
    bulletsUr: [
      'ویٹر کے پاس <span class="ltr">KOT</span> پرچی کھلتی ہے جسے چاہے تو <span class="ltr">Print KOT</span> سے پرنٹ کرے یا <span class="ltr">Done</span> دبا دے',
      'شیف کی <span class="ltr">Kitchen Display System (KDS)</span> اسکرین پر ٹیبل نمبر، ویٹر کا نام، کھانے کی مقدار اور خصوصی ہدایات سرخ کارڈ میں نظر آتی ہیں',
      'کھانا پکانا شروع کرتے وقت شیف نارنجی بٹن <span class="ltr">Start Cooking</span> پر کلک کرتا ہے',
      'ٹیبل پر بیٹھے مہمان اگر بعد میں مزید روٹی یا ڈرنک منگوائیں تو شیف کو <span class="ltr">+NEW</span> کے نشان کے ساتھ نظر آتا ہے'
    ],
    clickHintUr: 'شیف کہاں کلک کرے: نئے KOT کارڈ پر Start Cooking بٹن دبائیں',
    primaryShot: '07_chef_kds_new_order.png',
    secondaryShot: '06_waiter_kot_dispatched.png'
  },
  {
    pageNum: 8,
    badge: 'ڈائن اِن (Dine-In) • مرحلہ 3 (شیف سے مخصوص ویٹر کو اطلاع)',
    badgeColor: 'emerald',
    titleUr: 'کھانا تیار ہونے پر صرف متعلقہ ویٹر کو الرٹ',
    subtitleUr: 'شیف جیسے ہی کھانا تیار مارک کرتا ہے، صرف اسی ویٹر کو نوٹیفکیشن اور گھنٹی بجتی ہے جس نے آرڈر بھیجا تھا۔',
    bulletsUr: [
      'کھانا پک جانے پر شیف سبز بٹن <span class="ltr">Mark Cooked — Notify Bilal (Waiter)</span> پر کلک کرتا ہے',
      'دوسرے ویٹرز کو پریشان کیے بغیر، صرف آرڈر بھیجنے والے ویٹر کی اسکرین کے اوپر سبز الرٹ بینر آ جاتا ہے اور ٹیبل سبز بارڈر سے چمکتا ہے',
      'ویٹر کچن سے کھانا اٹھا کر میز پر پیش کرتا ہے اور الرٹ بینر یا دائیں پینل میں <span class="ltr">Mark Food Served</span> پر کلک کرتا ہے',
      '<span class="ltr">Mark Food Served</span> دباتے ہی وہ ٹکٹ شیف کی کچن اسکرین سے ہٹ جاتا ہے اور ٹیبل پر <span class="ltr">FOOD SERVED</span> لکھا آ جاتا ہے'
    ],
    clickHintUr: 'شیف: Mark Cooked Notify Waiter ← ویٹر: کھانا پیش کر کے Mark Food Served پر کلک کرے',
    primaryShot: '09_waiter_specific_ready_alert.png',
    secondaryShot: '08_chef_kds_mark_cooked_notify_waiter.png'
  },
  {
    pageNum: 9,
    badge: 'ڈائن اِن (Dine-In) • مرحلہ 4 (ویٹر بل جنریٹ کرے)',
    badgeColor: 'cyan',
    titleUr: 'کھانا پیش ہونے کے بعد ویٹر کا ٹیبل بل بنانا',
    subtitleUr: 'مہمان کھانا مکمل کر لیں تو ویٹر ایک کلک سے میز کا کچا بل (Guest Check) نکالتا ہے اور کیشیئر کو اطلاع بھیجتا ہے۔',
    bulletsUr: [
      'ویٹر اس ٹیبل پر کلک کر کے دائیں جانب نیچے <span class="ltr">Generate Table Bill</span> بٹن پر کلک کرتا ہے',
      'اسکرین پر ٹیبل کا مکمل بل (<span class="ltr">Table Bill / Guest Check</span>) بمعہ ٹیکس اور سروس چارجز کھل جاتا ہے جسے <span class="ltr">Print Table Bill</span> سے پرنٹ کر کے گاہک کی میز پر رکھا جا سکتا ہے',
      'اس کلک کے ساتھ ہی ٹیبل کا اسٹیٹس <span class="ltr">BILL GENERATED</span> ہو جاتا ہے',
      'اور کیشیئر کے مین بلنگ کاؤنٹر پر خودکار طور پر اس ٹیبل کے بل کی نوٹیفکیشن پٹی آ جاتی ہے'
    ],
    clickHintUr: 'ویٹر کہاں کلک کرے: ٹیبل منتخب کریں ← Generate Table Bill ← Print Table Bill',
    primaryShot: '10_waiter_food_served_stage.png',
    secondaryShot: '11_waiter_generate_table_bill.png'
  },
  {
    pageNum: 10,
    badge: 'ڈائن اِن (Dine-In) • مرحلہ 5 (کیشیئر بل وصولی)',
    badgeColor: 'emerald',
    titleUr: 'کیشیئر کاؤنٹر پر ٹیبل کے بل کی ادائیگی',
    subtitleUr: 'کیشیئر کو ٹیبل ڈھونڈنے کی ضرورت نہیں — اوپر نیلی پٹی میں ایک کلک سے پورا ٹیبل بل کھل جاتا ہے۔',
    bulletsUr: [
      'کیشیئر رجسٹر پر دائیں جانب اوپر <span class="ltr">WAITER GENERATED TABLE BILL</span> کے نیچے <span class="ltr">Pay Table 04</span> بٹن پر کلک کریں',
      'ٹیبل کے تمام کھانے، ویٹر کا نام اور بل کی رقم خودکار لوڈ ہو کر پیمنٹ ونڈو کھل جائے گی',
      'وصول شدہ نقد رقم یا کارڈ منتخب کریں اور <span class="ltr">Complete Sale</span> پر کلک کریں',
      'پرنٹ ہونے والی پکی رسید پر <span class="ltr">DINE IN • TABLE 04</span>، ویٹر کا نام اور کیشیئر کا نام درج ہوتا ہے، اور ٹیبل نئے مہمانوں کے لیے خودکار <span class="ltr">AVAILABLE</span> ہو جاتا ہے'
    ],
    clickHintUr: 'کیشیئر کہاں کلک کرے: Pay Table XX بٹن ← رقم درج کریں ← Complete Sale',
    primaryShot: '12_cashier_table_bill_notification.png',
    secondaryShot: '14_dinein_final_receipt.png'
  },
  {
    pageNum: 11,
    badge: 'سیلز ہسٹری اور ریکارڈ • مرحلہ 6',
    badgeColor: 'indigo',
    titleUr: 'کیشیئر ہسٹری میں ٹیبل نمبر، ویٹر اور ٹیک اوے کا مکمل ریکارڈ',
    subtitleUr: 'ہر بل کے سامنے صاف لکھا ہوتا ہے کہ یہ کس ٹیبل کا ڈائن اِن بل تھا یا ڈائریکٹ ٹیک اوے۔',
    bulletsUr: [
      'بائیں مینو میں <span class="ltr">History</span> (یا ایڈمن ہب میں <span class="ltr">Sales History</span>) پر کلک کریں',
      'ڈائن اِن بلوں کے آگے سبز بیج <span class="ltr">DINE-IN • Table 04</span> اور نیچے ویٹر اور کیشیئر دونوں کا نام نظر آتا ہے',
      'ٹیک اوے بلوں کے آگے نیلا بیج <span class="ltr">TAKEAWAY</span> اور کیشیئر کا نام درج ہوتا ہے',
      'اوپر سرچ باکس میں صرف ٹیبل نمبر (جیسے <span class="ltr">Table 04</span>) یا ویٹر کا نام لکھ کر کسی بھی میز کے تمام بل فوری تلاش اور دوبارہ پرنٹ (<span class="ltr">Reprint</span>) کیے جا سکتے ہیں'
    ],
    clickHintUr: 'کہاں کلک کریں: بائیں مینو میں History ← سرچ میں Table 04 لکھیں ← Details یا Reprint',
    primaryShot: '15_cashier_sales_history_with_table.png',
    secondaryShot: '17_daylight_sales_detail.png'
  }
];

function renderBadge(text: string, color: string = 'indigo'): string {
  const map: Record<string, { bg: string; text: string; border: string }> = {
    indigo: { bg: '#e0e7ff', text: '#3730a3', border: '#c7d2fe' },
    emerald: { bg: '#d1fae5', text: '#065f46', border: '#a7f3d0' },
    amber: { bg: '#fef3c7', text: '#92400e', border: '#fde68a' },
    cyan: { bg: '#cffafe', text: '#155e75', border: '#a5f3fc' }
  };
  const c = map[color] || map.indigo;
  return `<div class="pill-badge ur" style="background:${c.bg};color:${c.text};border:1px solid ${c.border};">${text}</div>`;
}

function buildGuideHtml(): string {
  const logo = logoUri();
  const coverShot = imgUri('09_waiter_specific_ready_alert.png');

  const overviewCards = [
    { title: '1. اسٹاف PIN لاگ اِن', desc: 'کیشیئر، ویٹر، شیف اور ایڈمن کے الگ الگ محفوظ اکاؤنٹس اور خودکار اسکرین روٹنگ۔' },
    { title: '2. ڈائریکٹ ٹیک اوے بلنگ', desc: 'بغیر ٹیبل منتخب کیے کیشیئر آئی ڈی سے سیدھا پارسل آرڈر، بقایا حساب اور فوری رسید۔' },
    { title: '3. ڈلیوری آرڈر موڈ', desc: 'فون نمبر اور گھر کے پتے کے ساتھ ہوم ڈلیوری بلنگ اور رسید پر ڈلیوری باکس۔' },
    { title: '4. لائیو ڈائننگ فلور اور ٹیبلز', desc: 'مین ہال اور فیملی/VIP فلورز پر خالی، مصروف اور بلنگ ٹیبلز کا رنگین نقشہ۔' },
    { title: '5. ویٹر آرڈر اور کچن نوٹس', desc: 'کیٹیگری مینو سے کھانے کا انتخاب، مہمانوں کی تعداد اور فی ڈش کچن ہدایات۔' },
    { title: '6. شیف کچن ڈسپلے (KDS)', desc: 'کچن میں لائیو آرڈر قطار، ٹائمر، Start Cooking اور اضافی آرڈر (+NEW) کی پہچان۔' },
    { title: '7. مخصوص ویٹر کو الرٹ', desc: 'کھانا پکنے پر صرف اسی ویٹر کو گھنٹی اور سبز الرٹ جس نے اس میز کا آرڈر بھیجا تھا۔' },
    { title: '8. کھانا پیش (Food Served)', desc: 'ایک کلک سے کھانا سرو مارک کریں تاکہ کچن اسکرین صاف رہے اور ٹیبل ڈائننگ میں رہے۔' },
    { title: '9. ٹیبل بل (Guest Check)', desc: 'ویٹر کا میز پر پیش کرنے کے لیے کچا بل پرنٹ کرنا اور کیشیئر کو خودکار اطلاع۔' },
    { title: '10. کیشیئر ون کلک سیٹلمنٹ', desc: 'کیشیئر اسکرین پر Pay Table بٹن سے فوری ادائیگی اور ٹیبل دوبارہ خالی (Available)۔' },
    { title: '11. ٹیبل نمبر کے ساتھ سیلز ہسٹری', desc: 'کیشیئر اور ایڈمن ہسٹری میں ہر بل پر ٹیبل نمبر، ویٹر اور ٹیک اوے کی واضح شناخت۔' },
    { title: '12. ملٹی ٹرمینل آف لائن سنک', desc: 'انٹرنیٹ بند ہونے پر بھی لوکل Wi-Fi/LAN پر ویٹر، شیف اور کیشیئر کمپیوٹرز کا فوری رابطہ۔' }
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

  const featurePagesHtml = FEATURE_PAGES.map((fp) => {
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
            <img src="${pUri}" alt="Screen 1" />
          </div>
          <div class="shot-frame secondary-dual">
            <img src="${sUri}" alt="Screen 2" />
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
          <!-- Right Column in RTL (Explanation & Where to Click) -->
          <div class="text-col">
            ${fp.badge ? renderBadge(fp.badge, fp.badgeColor) : ''}
            <h2 class="feat-title ur">${fp.titleUr}</h2>
            <p class="feat-sub ur">${fp.subtitleUr}</p>
            <ul class="bullet-list">
              ${bulletsHtml}
            </ul>
            ${
              fp.clickHintUr
                ? `<div class="click-callout ur"><strong>کلک گائیڈ:</strong> ${fp.clickHintUr}</div>`
                : ''
            }
          </div>

          <!-- Left Column in RTL (Real Application Screenshots) -->
          <div class="visual-col">
            ${visualsHtml}
          </div>
        </div>

        <footer class="page-footer">
          <span class="footer-brand">Billmate POS v1.0.3 — Restaurant User Guide</span>
          <span class="footer-page">${fp.pageNum}</span>
        </footer>
      </section>
    `;
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="ur">
<head>
<meta charset="UTF-8" />
<title>Billmate POS — Restaurant Urdu User Guide</title>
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

  /* DARK COVER & CLOSING PAGES (Matches Reference PDF Cover & Back Page) */
  .dark-page {
    background:
      radial-gradient(circle at 18% 82%, rgba(14, 165, 233, 0.24), transparent 46%),
      radial-gradient(circle at 82% 20%, rgba(99, 102, 241, 0.22), transparent 45%),
      linear-gradient(135deg, #020409 0%, #070d19 58%, #03060d 100%);
    color: #f8fafc;
  }

  /* LIGHT CONTENT PAGES (Matches Reference PDF Clean Alabaster #F4F7FA Spreads) */
  .light-page {
    background: #f4f7fa;
    color: #0f172a;
    padding: 52px 68px 34px 68px;
  }

  /* COVER LAYOUT */
  .cover-wrap {
    flex: 1;
    display: grid;
    grid-template-columns: 1.05fr 1.15fr;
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
    margin-bottom: 6px;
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
    font-size: 56px;
    font-weight: 900;
    line-height: 1.32;
    color: #ffffff;
  }
  .cover-sub {
    font-size: 22px;
    font-weight: 500;
    line-height: 1.75;
    color: #cbd5e1;
    max-width: 560px;
  }
  .cover-pills {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 10px;
    margin-top: 10px;
  }
  .cover-pill {
    padding: 8px 16px;
    border-radius: 999px;
    background: rgba(56, 189, 248, 0.13);
    border: 1px solid rgba(56, 189, 248, 0.35);
    color: #7dd3fc;
    font-size: 14px;
    font-weight: 700;
  }
  .cover-studio {
    margin-top: 22px;
    font-size: 16px;
    font-weight: 700;
    color: #38bdf8;
  }

  /* PAGE 2: 12-CARD OVERVIEW GRID */
  .ov-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    flex-direction: row-reverse;
    margin-bottom: 24px;
  }
  .ov-heading {
    font-size: 38px;
    font-weight: 900;
    color: #0f172a;
  }
  .ov-sub {
    font-size: 17px;
    font-weight: 600;
    color: #475569;
  }
  .ov-grid {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    grid-template-rows: repeat(3, 1fr);
    gap: 18px;
    direction: rtl;
  }
  .ov-card {
    background: #ffffff;
    border: 1px solid #e2e8f0;
    border-radius: 18px;
    padding: 22px 24px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: 0 4px 14px rgba(15, 23, 42, 0.03);
  }
  .ov-title {
    font-size: 19px;
    font-weight: 800;
    color: #0f172a;
  }
  .ov-desc {
    font-size: 14.5px;
    font-weight: 500;
    line-height: 1.7;
    color: #475569;
  }

  /* FEATURE SPREADS (PAGES 3 - 11) */
  .spread-grid {
    flex: 1;
    display: grid;
    grid-template-columns: 1.36fr 0.94fr;
    gap: 42px;
    align-items: center;
  }
  /* Visuals on Left, Urdu Text on Right */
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
    gap: 14px;
  }

  .pill-badge {
    display: inline-block;
    padding: 5px 15px;
    border-radius: 999px;
    font-size: 13.5px;
    font-weight: 800;
  }
  .feat-title {
    font-size: 36px;
    font-weight: 900;
    line-height: 1.42;
    color: #0f172a;
  }
  .feat-sub {
    font-size: 17px;
    font-weight: 500;
    line-height: 1.72;
    color: #475569;
    margin-bottom: 4px;
  }
  .bullet-list {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 13px;
    width: 100%;
    direction: rtl;
  }
  .bullet-item {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    font-size: 15.5px;
    font-weight: 600;
    line-height: 1.72;
    color: #1e293b;
  }
  .chk {
    width: 22px;
    height: 22px;
    flex-shrink: 0;
    margin-top: 5px;
  }
  .click-callout {
    margin-top: 8px;
    width: 100%;
    padding: 12px 16px;
    border-radius: 12px;
    background: #e0f2fe;
    border: 1px solid #bae6fd;
    color: #0c4a6e;
    font-size: 14px;
    font-weight: 700;
    line-height: 1.65;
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
    max-height: 540px;
  }
  .shots-dual {
    width: 100%;
    height: 100%;
    position: relative;
  }
  .primary-dual {
    position: absolute;
    top: 12px;
    left: 0;
    width: 79%;
    z-index: 1;
  }
  .secondary-dual {
    position: absolute;
    bottom: 12px;
    right: 0;
    width: 74%;
    z-index: 2;
    border: 3px solid #334155;
    box-shadow: 0 26px 60px rgba(2, 6, 23, 0.42);
  }

  /* PAGE 12: COMPARISON / WORKFLOW SUMMARY TABLE */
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
    padding: 18px 22px;
    font-size: 16px;
    font-weight: 800;
  }
  .wf-table td {
    padding: 15px 22px;
    font-size: 15px;
    font-weight: 600;
    border-bottom: 1px solid #e2e8f0;
    color: #1e293b;
    line-height: 1.65;
  }
  .wf-table tbody tr:nth-child(even) {
    background: #f8fafc;
  }
  .role-tag {
    display: inline-block;
    padding: 3px 11px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 800;
  }

  /* PAGE 13: CLOSING DARK PAGE */
  .closing-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    padding: 70px 100px 40px 100px;
    gap: 48px;
  }
  .closing-cols {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 72px;
    direction: rtl;
  }
  .closing-h {
    font-size: 40px;
    font-weight: 900;
    color: #ffffff;
    margin-bottom: 22px;
  }
  .closing-list {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .closing-list li {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    font-size: 18px;
    font-weight: 600;
    color: #e2e8f0;
    line-height: 1.7;
  }
  .closing-bar {
    border-top: 1px solid rgba(148, 163, 184, 0.25);
    padding-top: 24px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-direction: row-reverse;
  }

  /* FOOTER */
  .page-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-top: 10px;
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
        <img src="${coverShot}" alt="Billmate POS Restaurant Floor & Alert" />
      </div>
      <div class="cover-text">
        <div class="cover-logo-row">
          <img src="${logo}" alt="Billmate POS" />
          <div style="text-align:right;">
            <div class="cover-en-tag">BILLMATE POS v1.0.3 • RESTAURANT EDITION</div>
            <div class="ur" style="font-size:18px;font-weight:800;color:#e2e8f0;">ریسٹورنٹ یوزر اینڈ ٹریننگ گائیڈ</div>
          </div>
        </div>

        <h1 class="cover-title ur">بل میٹ ریسٹورنٹ<br/>ڈائن اِن اور ٹیک اوے گائیڈ</h1>
        <p class="cover-sub ur">
          ٹیک اوے کی براہِ راست کیشیئر بلنگ اور ڈائن اِن میں ویٹر کے ٹیبل آرڈر سے شیف کچن ڈسپلے، مخصوص ویٹر نوٹیفکیشن، کھانا سرو کرنے اور ٹیبل نمبر کے ساتھ بل کی ادائیگی تک مکمل تصویری رہنمائی۔
        </p>

        <div class="cover-pills">
          <span class="cover-pill ur">ڈائریکٹ ٹیک اوے (کیشیئر ID)</span>
          <span class="cover-pill ur">لائیو ٹیبل اور کچن KOT</span>
          <span class="cover-pill ur">مخصوص ویٹر کک الرٹ</span>
          <span class="cover-pill ur">ٹیبل نمبر سیلز ہسٹری</span>
        </div>

        <div class="cover-studio">Billmate Commercial POS Ecosystem • Complete Staff Manual</div>
      </div>
    </div>
  </section>

  <!-- PAGE 2: 12-CARD COMPLETE OVERVIEW -->
  <section class="page light-page">
    <div>
      <div class="ov-header">
        <h2 class="ov-heading ur">ریسٹورنٹ کا مکمل نظام، ایک ہی سافٹ ویئر میں</h2>
        <span class="ov-sub ur">ٹیک اوے کاؤنٹر، ڈائننگ ہال، کچن اور کیش ریکارڈ کا آسان خلاصہ</span>
      </div>
    </div>

    <div class="ov-grid">
      ${overviewGridHtml}
    </div>

    <footer class="page-footer">
      <span class="footer-brand">Billmate POS v1.0.3 — Restaurant User Guide</span>
      <span class="footer-page">2</span>
    </footer>
  </section>

  <!-- PAGES 3 - 11: STEP-BY-STEP VISUAL GUIDE ("WHERE TO CLICK") -->
  ${featurePagesHtml}

  <!-- PAGE 12: QUICK REFERENCE CHEAT-SHEET TABLE (TAKEAWAY VS DINE-IN STEPS) -->
  <section class="page light-page">
    <div class="ov-header" style="margin-bottom:18px;">
      <h2 class="ov-heading ur">فوری خلاصہ: کس مرحلے پر کون کہاں کلک کرے؟</h2>
      <span class="ov-sub ur">کیشیئر، ویٹر اور شیف کے لیے ایک نظر میں مکمل ورک فلو چارٹ</span>
    </div>

    <div class="table-card">
      <table class="wf-table ur">
        <thead>
          <tr>
            <th>آرڈر کی قسم / مرحلہ</th>
            <th>ذمہ دار اسٹاف</th>
            <th>اسکرین / سیکشن</th>
            <th>کہاں کلک کرنا ہے؟ (Where to Click)</th>
            <th>سسٹم میں کیا نتیجہ نکلے گا؟</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>ٹیک اوے (پارسل)</strong></td>
            <td><span class="role-tag" style="background:#e0e7ff;color:#3730a3;">کیشیئر (Cashier)</span></td>
            <td>مین بلنگ رجسٹر (<span class="ltr">Register</span>)</td>
            <td><span class="ltr">TAKEAWAY</span> ← کھانے منتخب کریں ← <span class="ltr">PAY</span> ← <span class="ltr">Complete Sale</span></td>
            <td>بغیر کسی ٹیبل کے سیدھا کیشیئر ID سے بل اور <span class="ltr">TAKEAWAY</span> رسید پرنٹ۔</td>
          </tr>
          <tr>
            <td><strong>ڈائن اِن • 1. آرڈر لینا</strong></td>
            <td><span class="role-tag" style="background:#cffafe;color:#155e75;">ویٹر (Waiter)</span></td>
            <td>ڈائننگ فلور (<span class="ltr">Floor &amp; Tables</span>)</td>
            <td>خالی ٹیبل کارڈ (مثلاً <span class="ltr">Table 04</span>) ← <span class="ltr">+ Menu Items</span> ← <span class="ltr">Send to Kitchen</span></td>
            <td>ٹیبل <span class="ltr">OCCUPIED</span> ہو جائے گا اور KOT فوری شیف کی اسکرین پر پہنچ جائے گا۔</td>
          </tr>
          <tr>
            <td><strong>ڈائن اِن • 2. کھانا پکانا</strong></td>
            <td><span class="role-tag" style="background:#fef3c7;color:#92400e;">شیف (Chef)</span></td>
            <td>کچن ڈسپلے (<span class="ltr">Kitchen KDS</span>)</td>
            <td>پہلے <span class="ltr">Start Cooking</span> ← تیار ہونے پر <span class="ltr">Mark Cooked — Notify Waiter</span></td>
            <td>صرف اسی ویٹر کو گھنٹی اور سبز الرٹ جائے گا جس نے یہ آرڈر بھیجا تھا۔</td>
          </tr>
          <tr>
            <td><strong>ڈائن اِن • 3. کھانا پیش کرنا</strong></td>
            <td><span class="role-tag" style="background:#cffafe;color:#155e75;">متعلقہ ویٹر</span></td>
            <td>ڈائننگ فلور الرٹ بینر</td>
            <td>سبز الرٹ پٹی یا ٹیبل پینل میں <span class="ltr">Mark Food Served</span> پر کلک کریں</td>
            <td>ٹکٹ شیف کی کچن اسکرین سے ہٹ جائے گا اور ٹیبل پر <span class="ltr">FOOD SERVED</span> آ جائے گا۔</td>
          </tr>
          <tr>
            <td><strong>ڈائن اِن • 4. بل بنانا</strong></td>
            <td><span class="role-tag" style="background:#cffafe;color:#155e75;">متعلقہ ویٹر</span></td>
            <td>ڈائننگ فلور دائیں پینل</td>
            <td>ٹیبل منتخب کریں ← <span class="ltr">Generate Table Bill</span> ← <span class="ltr">Print Table Bill</span></td>
            <td>مہمان کے لیے کچا بل پرنٹ ہوگا اور کیشیئر کاؤنٹر پر ٹیبل بل الرٹ چلا جائے گا۔</td>
          </tr>
          <tr>
            <td><strong>ڈائن اِن • 5. بل کی ادائیگی</strong></td>
            <td><span class="role-tag" style="background:#d1fae5;color:#065f46;">کیشیئر (Cashier)</span></td>
            <td>مین بلنگ رجسٹر (<span class="ltr">Register</span>)</td>
            <td>نیلی پٹی میں <span class="ltr">Pay Table 04</span> ← نقد/کارڈ رقم ← <span class="ltr">Complete Sale</span></td>
            <td>پکی رسید پر <span class="ltr">DINE IN • Table 04</span> چھپے گا اور ٹیبل خودکار خالی ہو جائے گا۔</td>
          </tr>
          <tr>
            <td><strong>ڈائن اِن • 6. ریکارڈ چیک کرنا</strong></td>
            <td><span class="role-tag" style="background:#e0e7ff;color:#3730a3;">کیشیئر / ایڈمن</span></td>
            <td>سیلز ہسٹری (<span class="ltr">History</span>)</td>
            <td>بائیں مینو میں <span class="ltr">History</span> ← سرچ میں <span class="ltr">Table 04</span> لکھیں ← <span class="ltr">Details / Reprint</span></td>
            <td>ہر بل ٹیبل نمبر، ویٹر کے نام اور کیشیئر کے نام کے ساتھ محفوظ نظر آئے گا۔</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="page-footer">
      <span class="footer-brand">Billmate POS v1.0.3 — Restaurant User Guide</span>
      <span class="footer-page">12</span>
    </footer>
  </section>

  <!-- PAGE 13: DARK CLOSING QUICK-START PAGE -->
  <section class="page dark-page">
    <div class="closing-body">
      <div class="closing-cols">
        <div class="ur">
          <h2 class="closing-h">سسٹم چلانے کے لیے کیا درکار ہے؟</h2>
          <ul class="closing-list">
            <li>${CHECK_DARK_SVG}<span>ونڈوز 10 یا ونڈوز 11 کمپیوٹر یا ٹچ پی او ایس ٹرمینل (کیشیئر، ویٹر اور کچن کے لیے ایک یا الگ الگ کمپیوٹرز)</span></li>
            <li>${CHECK_DARK_SVG}<span>بل میٹ ریسٹورنٹ کمرشل لائسنس کی (<span class="ltr">License Key</span>)</span></li>
            <li>${CHECK_DARK_SVG}<span>80mm یا 58mm تھرمل پرنٹر (کاؤنٹر رسید، ٹیبل گیسٹ چیک اور کچن KOT پرچی کے لیے)</span></li>
            <li>${CHECK_DARK_SVG}<span>ملٹی ٹرمینل چلانے کے لیے دکان کا لوکل Wi-Fi یا LAN کیبل (انٹرنیٹ بند ہو تب بھی آپس میں سنک چلتا ہے)</span></li>
          </ul>
        </div>

        <div class="ur">
          <h2 class="closing-h">پہلے دن شروعات کیسے کریں؟</h2>
          <ul class="closing-list">
            <li>${CHECK_DARK_SVG}<span>ایڈمن ہب میں <span class="ltr">Staff Accounts</span> کھول کر اپنے کیشیئر، ویٹرز اور شیف کے PIN اکاؤنٹس بنائیں</span></li>
            <li>${CHECK_DARK_SVG}<span><span class="ltr">Products &amp; Catalog</span> میں اپنے ریسٹورنٹ کے کھانے، کیٹیگریز اور قیمتیں شامل کریں</span></li>
            <li>${CHECK_DARK_SVG}<span><span class="ltr">Restaurant Floor</span> میں اپنے ہالز اور ٹیبل نمبرز (جیسے <span class="ltr">Table 01</span> تا <span class="ltr">Table 15</span>) ترتیب دیں</span></li>
            <li>${CHECK_DARK_SVG}<span>ٹیک اوے کے لیے سیدھا کیشیئر رجسٹر استعمال کریں اور ڈائن اِن کے لیے اس گائیڈ کے مطابق ٹیبل آرڈر شروع کریں!</span></li>
          </ul>
        </div>
      </div>

      <div class="closing-bar">
        <div style="display:flex;align-items:center;gap:14px;flex-direction:row-reverse;">
          <img src="${logo}" alt="Logo" style="width:44px;height:44px;border-radius:10px;" />
          <div class="ur" style="font-size:18px;font-weight:800;color:#38bdf8;">
            بل میٹ پی او ایس (Billmate POS v1.0.3) — جدید ریسٹورنٹ بلنگ اینڈ کچن مینجمنٹ سسٹم
          </div>
        </div>
        <div style="font-size:14px;color:#94a3b8;font-weight:700;">Page 13 of 13</div>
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
  const debugPort = 9355;
  const userDataDir = path.join(ROOT_DIR, 'scratch', `_pdf_profile_${Date.now()}`);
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
    await sleep(2500);

    // Wait for Google Fonts (Noto Sans Arabic & Inter) + all base64 images to finish loading
    await cdp.send('Runtime.evaluate', {
      expression: `Promise.all([document.fonts.ready, ...Array.from(document.images).map(img => img.complete ? Promise.resolve() : new Promise(r => { img.onload = r; img.onerror = r; }))])`,
      awaitPromise: true
    });
    await sleep(800);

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
    console.log(`Generated PDF (${(pdfBuf.length / (1024 * 1024)).toFixed(2)} MB): ${OUT_PDF}`);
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

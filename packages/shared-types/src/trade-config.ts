export type TradeSubverticalProfile =
  | 'SOLAR_SOLUTIONS'
  | 'ELECTRICAL_SANITARY'
  | 'ELECTRONICS_APPLIANCES'
  | 'COMPUTER_LAPTOP';

export interface PaperInvoiceTemplateConfig {
  paperSize: 'A4' | 'A5';
  templateStyle: 'CORPORATE_BLUE' | 'EXECUTIVE_MINIMAL' | 'SOLAR_ENGINEERING' | 'CLASSIC_LEDGER';
  accentColorHex: string;
  logoDataUrl?: string;
  stampDataUrl?: string;
  companyTagline: string;
  ntnNumber: string;
  strnNumber: string;
  bankTitle: string;
  bankName: string;
  accountNumber: string;
  ibanNumber: string;
  raastId: string;
  showTechnicalSpecs: boolean;
  showSerialNumbers: boolean;
  showWarrantyColumn: boolean;
  showUnitColumn: boolean;
  showDiscountColumn: boolean;
  showTaxColumn: boolean;
  showInstallmentSchedule: boolean;
  showGuarantorBlock: boolean;
  showBankPaymentBox: boolean;
  showAntiForgerySeal: boolean;
  showGuillocheWatermark: boolean;
  warrantyTermsText: string;
  footerDisclaimerText: string;
  authorizedSignatoryLabel: string;
}

export interface DefaulterAndReminderSettings {
  gracePeriodDays: number;
  defaulterThresholdDays: number;
  defaulterMissedInstallmentsCount: number;
  lateFeeEnabled: boolean;
  lateFeeType: 'FIXED_PKR' | 'PERCENTAGE';
  lateFeeValue: number;
  blockNewCreditToDefaulters: boolean;
  upcomingReminderDaysBefore: number;
  whatsappUpcomingTemplate: string;
  whatsappDueTodayTemplate: string;
  whatsappOverdueTemplate: string;
  whatsappDefaulterGuarantorTemplate: string;
  whatsappPaymentReceiptTemplate: string;
}

export interface GuarantorInfo {
  name: string;
  phone: string;
  cnic?: string;
  relation?: string;
  address?: string;
}

export const DEFAULT_PAPER_INVOICE_CONFIG: PaperInvoiceTemplateConfig = {
  paperSize: 'A4',
  templateStyle: 'CORPORATE_BLUE',
  accentColorHex: '#1e40af',
  companyTagline: 'Authorized Dealers • Genuine Products • Official Warranty',
  ntnNumber: '',
  strnNumber: '',
  bankTitle: '',
  bankName: '',
  accountNumber: '',
  ibanNumber: '',
  raastId: '',
  showTechnicalSpecs: true,
  showSerialNumbers: true,
  showWarrantyColumn: true,
  showUnitColumn: true,
  showDiscountColumn: true,
  showTaxColumn: false,
  showInstallmentSchedule: true,
  showGuarantorBlock: true,
  showBankPaymentBox: true,
  showAntiForgerySeal: true,
  showGuillocheWatermark: true,
  warrantyTermsText:
    '1. Official brand warranty applies strictly per manufacturer terms & serial number.\n2. Burnt, physically damaged, water-damaged, or voltage-surge items are not covered.\n3. Original cryptographically signed invoice is mandatory for any warranty or return claim.',
  footerDisclaimerText:
    'Digitally signed with Billmate Ed25519 Anti-Forgery Seal. Any alteration to amounts, serials, or paid status invalidates the cryptographic QR signature.',
  authorizedSignatoryLabel: 'Authorized Signature & Stamp'
};

export const DEFAULT_DEFAULTER_SETTINGS: DefaulterAndReminderSettings = {
  gracePeriodDays: 3,
  defaulterThresholdDays: 15,
  defaulterMissedInstallmentsCount: 2,
  lateFeeEnabled: false,
  lateFeeType: 'FIXED_PKR',
  lateFeeValue: 0,
  blockNewCreditToDefaulters: true,
  upcomingReminderDaysBefore: 3,
  whatsappUpcomingTemplate:
    'Assalam-o-Alaikum *{customer_name}*, friendly reminder from *{store_name}*: Installment #{installment_no} of *PKR {amount_due}* for Invoice *{invoice_no}* is due on *{due_date}*. Total remaining balance: PKR {remaining_balance}. JazakAllah!',
  whatsappDueTodayTemplate:
    'Assalam-o-Alaikum *{customer_name}*, your Installment #{installment_no} of *PKR {amount_due}* (Invoice *{invoice_no}*) is *DUE TODAY ({due_date})* at *{store_name}*. Kindly clear payment at the showroom or via bank/Raast transfer and share receipt.',
  whatsappOverdueTemplate:
    'IMPORTANT NOTICE — *{store_name}*: Dear *{customer_name}*, your Installment #{installment_no} of *PKR {amount_due}* for Invoice *{invoice_no}* is *{days_overdue} day(s) OVERDUE* (Due: {due_date}). Outstanding contract balance: *PKR {remaining_balance}*. Please clear immediately to avoid defaulter escalation.',
  whatsappDefaulterGuarantorTemplate:
    'GUARANTOR NOTICE — *{store_name}*: Respected *{guarantor_name}*, installment account *{invoice_no}* of *{customer_name}* (for whom you are recorded as Guarantor) is *{days_overdue} days overdue* with *PKR {overdue_amount}* unpaid. Kindly coordinate immediate settlement.',
  whatsappPaymentReceiptTemplate:
    'PAYMENT RECEIVED — *{store_name}*: Thank you *{customer_name}*! Received *PKR {paid_amount}* against Invoice *{invoice_no}* (Receipt *{receipt_no}*). Remaining Installment Balance: *PKR {remaining_balance}*. Cryptographic Seal: `{verify_code}`'
};

export function normalizeWhatsAppPhone(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0092') && digits.length >= 14) {
    return digits.slice(2);
  }
  if (digits.startsWith('03') && digits.length === 11) {
    return `92${digits.slice(1)}`;
  }
  if (digits.startsWith('3') && digits.length === 10) {
    return `92${digits}`;
  }
  return digits;
}

export function renderWhatsAppTemplate(template: string, vars: Record<string, string | number>): string {
  let out = template;
  for (const [k, v] of Object.entries(vars)) {
    out = out.split(`{${k}}`).join(String(v ?? ''));
  }
  return out;
}

export function buildWhatsAppWebUrl(rawPhone: string, message: string): string {
  const phone = normalizeWhatsAppPhone(rawPhone);
  const encodedText = encodeURIComponent(message);
  return phone
    ? `https://web.whatsapp.com/send?phone=${phone}&text=${encodedText}`
    : `https://web.whatsapp.com/send?text=${encodedText}`;
}

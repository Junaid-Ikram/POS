export type BusinessType =
  | 'restaurant'
  | 'grocery'
  | 'boutique'
  | 'pharmacy'
  | 'computer_laptop'
  | 'electronics_appliances'
  | 'electrical_sanitary'
  | 'solar_inverter'
  | 'trade_electronics'
  | 'general_retail';

export const TRADE_INDEPENDENT_BUSINESS_TYPES: BusinessType[] = [
  'computer_laptop',
  'electronics_appliances',
  'electrical_sanitary',
  'solar_inverter'
];

export const SELECTABLE_BUSINESS_TYPES: BusinessType[] = [
  'restaurant',
  'grocery',
  'boutique',
  'pharmacy',
  'computer_laptop',
  'electronics_appliances',
  'electrical_sanitary',
  'solar_inverter',
  'general_retail'
];

export function isTradeBusinessType(businessType?: string | null): boolean {
  const norm = String(businessType || '').toLowerCase();
  return (
    norm === 'computer_laptop' ||
    norm === 'electronics_appliances' ||
    norm === 'electrical_sanitary' ||
    norm === 'solar_inverter' ||
    norm === 'trade_electronics'
  );
}

export interface BusinessTypeDefinition {
  id: BusinessType;
  label: string;
  subtitle: string;
  iconName: string;
  description: string;
  verticalFeatures: Array<{
    id: string;
    label: string;
    description: string;
  }>;
}

export const CORE_PLATFORM_FEATURES = [
  { id: 'pos', label: 'POS Checkout Engine', description: 'High-speed checkout, barcode parsing, split tender and receipt printing' },
  { id: 'inventory', label: 'Inventory & Stock Control', description: 'Real-time stock ledger, minimum threshold alerts, and valuation' },
  { id: 'reports', label: 'Financial & Sales Analytics', description: 'Daily Z-report, hourly velocity, profit margins, and audit trail' },
  { id: 'customer_credit', label: 'Customer Khata & Udhaar', description: 'Customer credit limits, accounts receivable ledger, and payment tracking' },
  { id: 'multi_counter', label: 'LAN Multi-Till Mesh', description: 'Real-time peer-to-peer transaction synchronization across store registers' }
];

export const BUSINESS_TYPE_DEFINITIONS: Record<BusinessType, BusinessTypeDefinition> = {
  restaurant: {
    id: 'restaurant',
    label: 'Restaurant & Café',
    subtitle: 'Dine-in, takeaway & delivery. Floor maps and kitchen queue.',
    iconName: 'Utensils',
    description: 'Designed for quick-service and full-service dining, cafes, bakeries, and cloud kitchens.',
    verticalFeatures: [
      { id: 'restaurant:tables', label: 'Visual Table Floor Plan', description: 'Interactive table layout, seat capacity, and live occupancy status' },
      { id: 'restaurant:kds', label: 'Kitchen Display System (KDS)', description: 'Real-time order routing to kitchen screens and preparation timers' },
      { id: 'restaurant:order_modes', label: 'Dine-in / Takeaway / Delivery', description: 'Channel-specific billing, delivery rider tracking, and takeaway slips' },
      { id: 'restaurant:split_merge_bills', label: 'Split & Merge Bills', description: 'Seat-level splitting, table bill combination, and item transfers' },
      { id: 'restaurant:table_tracking', label: 'Table-wise Order Tracking', description: 'Course ordering, addition tickets, and guest elapsed time' },
      { id: 'restaurant:chef_queue', label: 'Live Chef Order Queue', description: 'KOT dispatch, dish preparation status, and recipe kitchen notes' }
    ]
  },
  grocery: {
    id: 'grocery',
    label: 'Grocery / Mart',
    subtitle: 'Scan, bill, done — in seconds. High-volume barcode & scale billing.',
    iconName: 'ShoppingBag',
    description: 'Optimized for high-throughput supermarkets, kiryana stores, meat shops, and wholesale cash-and-carry.',
    verticalFeatures: [
      { id: 'grocery:fast_barcode', label: 'Lightning-fast Barcode Scanning', description: 'Rapid sub-15ms multi-barcode continuous scanning engine' },
      { id: 'pricing:bundle_promos', label: 'Bundle & Promotional Offers', description: 'Buy-one-get-one, deal packs, and promotional promotional pricing' },
      { id: 'grocery:scale_weighing', label: 'Weight-based Scale Billing', description: 'Direct RS-232 serial scale readout, tare calibration, and price-per-kg' },
      { id: 'compliance:fbr_invoicing', label: 'One-click FBR Digital Invoicing', description: 'Fiscal invoice numbering, QR generation, and official tax compliance' },
      { id: 'pricing:bulk_tiered_discounts', label: 'Bulk & Tiered Discounts', description: 'Volume price breaks (e.g. carton vs. single unit pricing)' },
      { id: 'inventory:low_stock_alerts', label: 'Low-stock Reorder Alerts', description: 'Automated reorder point notification when fast-moving items run low' }
    ]
  },
  boutique: {
    id: 'boutique',
    label: 'Boutique & Retail',
    subtitle: 'Every size, every colour, tracked. Apparel matrix & alteration tracking.',
    iconName: 'Sparkles',
    description: 'Tailored for apparel, pret wear, designer unstitched lawn, footwear, and accessory stores.',
    verticalFeatures: [
      { id: 'boutique:variant_matrix', label: 'Size × Colour Variant Matrix', description: 'Two-dimensional matrix grids for sizes (S, M, L, XL) and colourways' },
      { id: 'inventory:variant_tracking', label: 'Per-variant Stock Tracking', description: 'Independent inventory quantity tracking per SKU variant' },
      { id: 'boutique:alteration_notes', label: 'Alteration Notes per Order', description: 'Fitting measurements, tailor instructions, and pickup promises' },
      { id: 'pos:exchange_returns', label: 'Exchange & Return Workflow', description: 'Store credit vouchers, size replacement, and exchange ledger' },
      { id: 'boutique:size_guide', label: 'On-screen Sizing & Fit Guide', description: 'Customer fitting reference specifications for Kurtas, shirts, and trousers' },
      { id: 'barcode:variant_barcodes', label: 'Variant-level Barcodes', description: 'Barcode generation and thermal tag printing per apparel variant' }
    ]
  },
  pharmacy: {
    id: 'pharmacy',
    label: 'Pharmacy',
    subtitle: 'Compliant, safe & expiry-aware. Batch depletion & formulary governance.',
    iconName: 'ShieldCheck',
    description: 'Built for medical stores, retail pharmacies, clinics, and hospital dispensaries.',
    verticalFeatures: [
      { id: 'pharmacy:batch_expiry', label: 'Batch & Expiry Date Tracking', description: 'Manufacturer batch lot tracking with mandatory expiry dates' },
      { id: 'inventory:fifo_depletion', label: 'FIFO Batch Depletion Engine', description: 'First-Expiry-First-Out automated deduction on dispense' },
      { id: 'pharmacy:prescription_alerts', label: 'Prescription Requirement Alerts', description: 'Doctor prescription warnings before dispensing antibiotic/Rx items' },
      { id: 'pharmacy:rack_locations', label: 'Rack & Shelf Location System', description: 'Aisle, rack, and shelf coordinates displayed on product lookup' },
      { id: 'pharmacy:near_expiry_discounts', label: 'Near-expiry Markdown Discounts', description: 'Automated clearance discounting for batches within 90 days of expiry' },
      { id: 'pharmacy:controlled_substances', label: 'Controlled-medicine Alerts', description: 'Narcotics and Schedule B/C strict dispensing authorization logs' }
    ]
  },
  computer_laptop: {
    id: 'computer_laptop',
    label: 'Computer & Laptop Shops',
    subtitle: 'Display vs stock unit barcodes, manufacturer serials, double-sell lock, salesman/cashier counter & 3rd-party repairs.',
    iconName: 'Laptop',
    description: 'Dedicated for laptop, desktop, GPU, monitor, SSD/RAM, and IT hardware shops with per-unit barcode tracking, display floor control, salesman-to-cashier counter billing, and 3rd-party repair tickets.',
    verticalFeatures: [
      { id: 'computer_laptop:unit_barcode_display', label: 'Per-Unit Barcode, Serial & Display Floor Control', description: 'Unique unit barcode + manufacturer S/N, In Stock vs On Display gating, strict anti-double-sell lock & warranty lookup' },
      { id: 'computer_laptop:repairs_rma', label: 'Customer & 3rd-Party Repair Tracking', description: 'Barcode-tagged repair tickets, issue description, 3rd-party vendor cost vs customer charge & pickup tracking' },
      { id: 'trade_electronics:stock_inout_dispatch', label: 'Stock In (GRN) & Stock Out Challans', description: 'Separate Stock-In receiving with unit barcodes and Stock-Out / RMA dispatch challans' },
      { id: 'trade_electronics:installments_emi', label: 'Cash or Installment (EMI) Contracts', description: 'Optional down payment, monthly schedules, and guarantor tracking' },
      { id: 'trade_electronics:a4_paper_designer', label: 'A4 / A5 Paper Invoice Designer', description: 'Customizable full-page paper invoices with serials, warranty periods, logo & bank details' },
      { id: 'trade_electronics:signed_antiforgery_invoice', label: 'Ed25519 Anti-Forgery Seal & Scanner Verifier', description: 'Cryptographically signed invoices verifiable via QR/barcode scan or code' }
    ]
  },
  electronics_appliances: {
    id: 'electronics_appliances',
    label: 'Electronic & Home Appliances',
    subtitle: 'ACs, LED TVs, fridges, showroom display tracking, EMI installments, defaulters & signed A4 invoices.',
    iconName: 'Tv',
    description: 'Built for home appliance showrooms and electronics dealers with serial/warranty tracking, salesman-cashier workflow, monthly EMI plans, WhatsApp reminders, and anti-forgery A4 invoices.',
    verticalFeatures: [
      { id: 'trade_electronics:stock_inout_dispatch', label: 'Godown Stock In & Stock Out Challans', description: 'Supplier GRN stock-in, showroom display allocation, and delivery challans' },
      { id: 'trade_electronics:serial_warranty_registry', label: 'Unit Barcode, Serial & Brand Warranty Registry', description: 'Per-unit barcode + serial tracking with anti-double-sell lock and warranty verification' },
      { id: 'trade_electronics:installments_emi', label: 'Flexible Installment (Qist / EMI) Contracts', description: 'Down payment, markup, monthly/custom schedules, and dual guarantor CNIC records' },
      { id: 'trade_electronics:defaulters_whatsapp', label: 'Defaulters Watchlist & WhatsApp Web Reminders', description: 'Configurable grace period & escalation rules with 1-click WhatsApp reminders' },
      { id: 'trade_electronics:a4_paper_designer', label: 'A4 / A5 Paper Invoice Studio', description: 'Full-page commercial invoices, quotations, logo/stamp, and bank IBAN blocks' },
      { id: 'trade_electronics:signed_antiforgery_invoice', label: 'Ed25519 Anti-Forgery Seal & QR Verifier', description: 'Cryptographically signed hash-chained invoices verifiable via scanner' }
    ]
  },
  electrical_sanitary: {
    id: 'electrical_sanitary',
    label: 'Electrical & Sanitary Supplies',
    subtitle: 'Cables, breakers, PPRC/uPVC pipes, contractor site challans, material returns & signed A4 bills.',
    iconName: 'Wrench',
    description: 'Built for electrical stores, sanitary ware showrooms, and contractor supply houses with separate stock-in/out challans, site returns, khata/EMI billing, and anti-forgery paper invoices.',
    verticalFeatures: [
      { id: 'trade_electronics:stock_inout_dispatch', label: 'Godown Stock In & Contractor Site Challans', description: 'Separate Stock-In GRNs, contractor/project site dispatch challans, and unused material returns' },
      { id: 'trade_electronics:serial_warranty_registry', label: 'Unit Barcode & Warranty Tracking', description: 'Barcode tracking for motors, pumps, breakers, geysers, and branded fittings' },
      { id: 'trade_electronics:installments_emi', label: 'Cash, Credit Khata & Installment Billing', description: 'Flexible payment schedules for contractors and project clients' },
      { id: 'trade_electronics:defaulters_whatsapp', label: 'Defaulters & WhatsApp Payment Reminders', description: 'Overdue tracking and 1-click WhatsApp Web payment reminders' },
      { id: 'trade_electronics:a4_paper_designer', label: 'A4 / A5 Paper Invoice & BOQ Quotation Studio', description: 'Customizable full-page paper invoices, BOQ estimates, and delivery challans' },
      { id: 'trade_electronics:signed_antiforgery_invoice', label: 'Ed25519 Anti-Forgery Seal & QR Verifier', description: 'Cryptographically signed paper bills immune to forgery' }
    ]
  },
  solar_inverter: {
    id: 'solar_inverter',
    label: 'Solar Solutions & Inverters',
    subtitle: 'PV panels, hybrid inverters, lithium/tubular batteries, BOQ quotations, 5–25 yr warranties & signed A4 invoices.',
    iconName: 'Sun',
    description: 'Engineered for solar EPC companies and inverter/battery dealers with per-unit barcode & serial tracking, multi-year warranties, BOQ quotations, installments, and anti-forgery signed invoices.',
    verticalFeatures: [
      { id: 'trade_electronics:stock_inout_dispatch', label: 'Godown Stock In & Project Site Dispatch', description: 'Panel/inverter GRN stock-in, EPC site delivery challans, and RMA warranty swaps' },
      { id: 'trade_electronics:serial_warranty_registry', label: 'Panel & Inverter Serial / Warranty Registry', description: 'Per-unit barcode & serial tracking with 5–25 year warranty lookup and double-sell protection' },
      { id: 'trade_electronics:installments_emi', label: 'Cash or Solar Financing (EMI) Contracts', description: 'Flexible installment schedules with down payment, markup, and guarantors' },
      { id: 'trade_electronics:defaulters_whatsapp', label: 'Defaulters & WhatsApp Web Reminders', description: 'Automated overdue escalation and 1-click WhatsApp Web payment reminders' },
      { id: 'trade_electronics:a4_paper_designer', label: 'A4 / A5 Paper Invoice & Solar BOQ Studio', description: 'Engineering-grade BOQ quotations, paper invoices, and site challans' },
      { id: 'trade_electronics:signed_antiforgery_invoice', label: 'Ed25519 Anti-Forgery Seal & QR Verifier', description: 'Cryptographically signed invoices verifiable via QR/barcode scanner' }
    ]
  },
  trade_electronics: {
    id: 'trade_electronics',
    label: 'Legacy Electronic Store (Reassign Required)',
    subtitle: 'Legacy combined type — reassign to Computer/Laptop, Appliances, Electrical/Sanitary, or Solar without data loss.',
    iconName: 'Cpu',
    description: 'Legacy combined electronics & trade vertical kept for backward compatibility. Reassign to one of the 4 independent business types from the Licensing Authority.',
    verticalFeatures: [
      { id: 'trade_electronics:stock_inout_dispatch', label: 'Godown Stock In/Out & Site Dispatch', description: 'Supplier GRN stock-in, contractor/project site challans, site material returns, and RMA warranty swaps' },
      { id: 'trade_electronics:serial_warranty_registry', label: 'Serial / IMEI & Multi-Year Warranty Registry', description: 'Per-unit serial/IMEI lifecycle tracking for inverters, solar panels, laptops, GPUs, and appliances' },
      { id: 'trade_electronics:installments_emi', label: 'Cash or Flexible Installment (Qist / EMI) Contracts', description: 'Optional down payment, markup, monthly/custom EMI schedules, and dual guarantor (Zamin) CNIC records' },
      { id: 'trade_electronics:defaulters_whatsapp', label: 'Defaulters Watchlist & WhatsApp Web Reminders', description: 'Configurable grace period & escalation rules, overdue aging buckets, and 1-click WhatsApp Web reminders' },
      { id: 'trade_electronics:a4_paper_designer', label: 'A4 / A5 Paper Invoice, Quotation & Challan Studio', description: 'Full-page A4/A5 commercial invoices, BOQ quotations, delivery challans, logo/stamp, and bank IBAN blocks' },
      { id: 'trade_electronics:signed_antiforgery_invoice', label: 'Ed25519 Anti-Forgery Signed Invoices & QR Verifier', description: 'Cryptographically signed hash-chained paper invoices that expose any AI or image-edited tampering' }
    ]
  },
  general_retail: {
    id: 'general_retail',
    label: 'General Retail / Services',
    subtitle: 'Electronics, hardware, parts, and general merchandise.',
    iconName: 'Package',
    description: 'For mobile shops, hardware stores, auto parts, stationery, and multi-category retailers.',
    verticalFeatures: [
      { id: 'retail:serial_tracking', label: 'Serial & IMEI Tracking', description: 'Device serial numbers, IMEI recording, and warranty tracking' },
      { id: 'pos:warranty_cards', label: 'Warranty Card Generation', description: 'Customer warranty slip printing with purchase date and terms' },
      { id: 'purchasing:vendor_grn', label: 'Vendor Purchase Orders & GRN', description: 'Supplier purchase orders, receiving ledger, and cost adjustments' },
      { id: 'pricing:dual_tiers', label: 'Wholesale vs. Retail Dual Pricing', description: 'Instant price toggle between retail walk-in and wholesale rates' },
      { id: 'inventory:low_stock_alerts', label: 'Low-stock Reorder Alerts', description: 'Notification thresholds to prevent stockouts on essential items' },
      { id: 'pos:exchange_returns', label: 'Exchange & Return Workflow', description: 'Customer item returns, replacements, and credit note issuance' }
    ]
  }
};

export const OPTIONAL_ENTERPRISE_ADDONS = [
  { id: 'fbr_integration', label: 'FBR Digital Fiscal Invoicing (POS Integration)', description: 'Direct fiscal compliance integration with the Federal Board of Revenue' },
  { id: 'multi_branch', label: 'Cloud Multi-Branch Head-Office Sync', description: 'Head-office central dashboard, inter-branch stock transfers, and consolidated reports' },
  { id: 'purchasing', label: 'Advanced Purchase Orders & Vendor Portal', description: 'Full supplier ledger, AP accounts, and automated purchase requisitions' }
];

/**
 * Resolves the complete list of entitled features for a given business type,
 * automatically including all core platform features, all vertical-specific features,
 * and any optional enterprise add-ons.
 */
export function resolveFeaturesForBusinessType(
  businessType: BusinessType | string,
  optionalAddons: string[] = []
): string[] {
  const normType = (businessType || 'general_retail').toLowerCase() as BusinessType;
  const def = BUSINESS_TYPE_DEFINITIONS[normType] || BUSINESS_TYPE_DEFINITIONS.general_retail;

  // 1. Core platform feature IDs & macro aliases
  const features = new Set<string>([
    'pos',
    'inventory',
    'reports',
    'customer_credit',
    'multi_counter',
    'pos:checkout',
    'reports:financial',
    'shifts:cash_drawer',
    'customer:udhaar',
    'sync:lan_mesh'
  ]);

  // 2. Add macro vertical tag (e.g. 'restaurant', 'computer_laptop', 'solar_inverter')
  features.add(normType);

  // All 4 independent trade business types share the commercial trade capability family
  if (isTradeBusinessType(normType)) {
    features.add('trade_electronics');
    features.add('installment_emi');
    features.add('whatsapp_reminders');
    features.add('paper_invoice_designer');
    features.add('signed_invoices_antiforgery');
  }

  // 3. Add all 6 vertical-specific granular feature IDs
  for (const vf of def.verticalFeatures) {
    features.add(vf.id);
  }

  // 4. Add any explicitly requested enterprise add-ons
  for (const addon of optionalAddons) {
    if (addon) features.add(addon);
  }

  return Array.from(features);
}


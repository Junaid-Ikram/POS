export type BusinessType =
  | 'restaurant'
  | 'grocery'
  | 'boutique'
  | 'pharmacy'
  | 'trade_electronics'
  | 'general_retail';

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
  trade_electronics: {
    id: 'trade_electronics',
    label: 'Electronics, Solar, Computers & Sanitary',
    subtitle: 'Inventory-first stock in/out, installments, WhatsApp reminders & anti-forgery signed A4 invoices.',
    iconName: 'Cpu',
    description: 'Built for electrical & sanitary suppliers, solar energy EPC/dealers, electronics & appliance showrooms, and computer/laptop shops.',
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

  // 2. Add macro vertical tag (e.g. 'restaurant', 'grocery')
  features.add(normType);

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


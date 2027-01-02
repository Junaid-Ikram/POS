export type FeatureId =
  | 'pos'
  | 'inventory'
  | 'purchasing'
  | 'reports'
  | 'multi_counter'
  | 'multi_branch'
  | 'pharmacy'
  | 'grocery'
  | 'boutique'
  | 'restaurant'
  | 'trade_electronics'
  | 'installment_emi'
  | 'whatsapp_reminders'
  | 'paper_invoice_designer'
  | 'signed_invoices_antiforgery'
  | 'customer_credit'
  | 'fbr_integration';

export type UserRole =
  | 'ADMIN'
  | 'OWNER'
  | 'BRANCH_ADMIN'
  | 'MANAGER'
  | 'CASHIER'
  | 'WAITER'
  | 'KITCHEN'
  | 'CHEF'
  | 'PHARMACIST'
  | 'STOCK_CLERK'
  | 'TAILOR'
  | 'SALES_EXEC'
  | 'STOREKEEPER'
  | 'RECOVERY_OFFICER'
  | string;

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

export const BUSINESS_TYPE_DISPLAY_LABELS: Record<BusinessType, string> = {
  restaurant: 'Restaurant & Cafe',
  grocery: 'Grocery / Mart',
  boutique: 'Boutique & Apparel',
  pharmacy: 'Pharmacy & Medical',
  computer_laptop: 'Computer & Laptop Shop',
  electronics_appliances: 'Electronic & Home Appliances',
  electrical_sanitary: 'Electrical & Sanitary Supplies',
  solar_inverter: 'Solar Solutions & Inverters',
  trade_electronics: 'Electronic & Trade Store (Legacy)',
  general_retail: 'General Retail'
};

export interface CreatableRoleOption {
  role: string;
  label: string;
  group: string;
  description: string;
}

const TRADE_STAFF_ROLES: CreatableRoleOption[] = [
  { role: 'ADMIN', label: 'Admin / Proprietor', group: 'Management', description: 'Full access: cost prices, display/stock control, refunds, repairs, settings & reports' },
  { role: 'MANAGER', label: 'Showroom / Branch Manager', group: 'Management', description: 'Operations, stock control, installments, reports & counter oversight' },
  { role: 'SALES_EXEC', label: 'Salesman (Counter)', group: 'Showroom & Counter', description: 'Creates draft sales from On Display items & intake repairs (cost price hidden)' },
  { role: 'CASHIER', label: 'Cashier (Payment Counter)', group: 'Showroom & Counter', description: 'Finalizes salesman draft sales, collects payment, prints signed invoices & verifies seals' },
  { role: 'STOREKEEPER', label: 'Godown Storekeeper', group: 'Warehouse & Stock', description: 'Stock In (GRN), Stock Out challans, unit barcode tagging & display floor allocation' },
  { role: 'RECOVERY_OFFICER', label: 'Installment & Recovery Officer', group: 'Installments & Credit', description: 'Installment collection, WhatsApp reminders & defaulter follow-up' }
];

export const BUSINESS_TYPE_STAFF_ROLES: Record<BusinessType, CreatableRoleOption[]> = {
  restaurant: [
    { role: 'ADMIN', label: 'Admin / Owner', group: 'Management', description: 'Full business control & staff management' },
    { role: 'MANAGER', label: 'Manager', group: 'Management', description: 'Floor supervision, shift control & reports' },
    { role: 'CASHIER', label: 'Cashier', group: 'Front of House', description: 'POS billing, split bills & checkout' },
    { role: 'WAITER', label: 'Waiter', group: 'Front of House', description: 'Floor table orders & customer service' },
    { role: 'KITCHEN', label: 'Kitchen Staff', group: 'Kitchen Team', description: 'KOT queue display & food preparation' },
    { role: 'CHEF', label: 'Chef', group: 'Kitchen Team', description: 'Live order queue, recipe & timers' }
  ],
  grocery: [
    { role: 'ADMIN', label: 'Admin / Owner', group: 'Management', description: 'Full business control, inventory & reports' },
    { role: 'MANAGER', label: 'Manager', group: 'Management', description: 'Floor & shift supervision, stock & reports' },
    { role: 'CASHIER', label: 'Cashier', group: 'Operations', description: 'High-speed barcode scanning & scale billing' },
    { role: 'STOCK_CLERK', label: 'Stock Clerk', group: 'Operations', description: 'Weighing scale, shelf restocking & batches' }
  ],
  boutique: [
    { role: 'ADMIN', label: 'Admin / Owner', group: 'Management', description: 'Full boutique operations & matrix inventory' },
    { role: 'MANAGER', label: 'Manager', group: 'Management', description: 'Store floor & shift supervision' },
    { role: 'CASHIER', label: 'Cashier / Salesperson', group: 'Operations', description: 'Size/colour variants, alterations & sales' },
    { role: 'TAILOR', label: 'Tailor', group: 'Operations', description: 'Alterations, measurements & fitting' }
  ],
  pharmacy: [
    { role: 'ADMIN', label: 'Admin / Owner', group: 'Management', description: 'Full pharmacy governance & formulary control' },
    { role: 'MANAGER', label: 'Manager', group: 'Management', description: 'Pharmacy inventory & shift oversight' },
    { role: 'PHARMACIST', label: 'Pharmacist', group: 'Operations', description: 'Batch expiry checks & prescription dispensing' },
    { role: 'CASHIER', label: 'Counter Cashier', group: 'Operations', description: 'OTC checkout & receipt billing' }
  ],
  computer_laptop: TRADE_STAFF_ROLES,
  electronics_appliances: TRADE_STAFF_ROLES,
  electrical_sanitary: TRADE_STAFF_ROLES,
  solar_inverter: TRADE_STAFF_ROLES,
  trade_electronics: TRADE_STAFF_ROLES,
  general_retail: [
    { role: 'ADMIN', label: 'Admin / Owner', group: 'Management', description: 'Full retail operations, vendors & reports' },
    { role: 'MANAGER', label: 'Manager', group: 'Management', description: 'Shift oversight, inventory & reports' },
    { role: 'CASHIER', label: 'Cashier / Salesperson', group: 'Operations', description: 'Serial/warranty tracking, wholesale/retail billing' },
    { role: 'STOCK_CLERK', label: 'Stock Clerk', group: 'Operations', description: 'GRN receiving & inventory stock counts' }
  ]
};

export function resolveBusinessTypeFromFeatures(features: string[] = [], explicitBusinessType?: string): BusinessType {
  // Specific feature tags signed into the license always take priority over any stale outlet vertical
  if (features.includes('computer_laptop') || features.some((f) => f.startsWith('computer_laptop:'))) return 'computer_laptop';
  if (features.includes('electronics_appliances') || features.some((f) => f.startsWith('electronics_appliances:'))) return 'electronics_appliances';
  if (features.includes('electrical_sanitary') || features.some((f) => f.startsWith('electrical_sanitary:'))) return 'electrical_sanitary';
  if (features.includes('solar_inverter') || features.some((f) => f.startsWith('solar_inverter:'))) return 'solar_inverter';

  const exp = String(explicitBusinessType || '').toLowerCase();
  if (
    exp === 'computer_laptop' ||
    exp === 'electronics_appliances' ||
    exp === 'electrical_sanitary' ||
    exp === 'solar_inverter' ||
    exp === 'restaurant' ||
    exp === 'grocery' ||
    exp === 'boutique' ||
    exp === 'pharmacy' ||
    exp === 'trade_electronics' ||
    exp === 'general_retail'
  ) {
    return exp as BusinessType;
  }
  if (features.includes('restaurant') || features.some((f) => f.startsWith('restaurant:'))) return 'restaurant';
  if (features.includes('grocery') || features.some((f) => f.startsWith('grocery:'))) return 'grocery';
  if (features.includes('boutique') || features.some((f) => f.startsWith('boutique:'))) return 'boutique';
  if (features.includes('pharmacy') || features.some((f) => f.startsWith('pharmacy:'))) return 'pharmacy';
  if (features.includes('trade_electronics') || features.some((f) => f.startsWith('trade_electronics:'))) return 'trade_electronics';
  return 'general_retail';
}

/** Human-readable role labels grouped by vertical */
export const ROLE_LABELS: Record<string, { label: string; group: string; description: string }> = {
  ADMIN: { label: 'Admin / Owner', group: 'Management', description: 'Full business control & configuration' },
  OWNER: { label: 'Owner', group: 'Management', description: 'Business owner with complete access' },
  MANAGER: { label: 'Manager', group: 'Management', description: 'Operational oversight & floor management' },
  BRANCH_ADMIN: { label: 'Supervisor', group: 'Management', description: 'Branch-level management & oversight' },
  CASHIER: { label: 'Cashier', group: 'Operations', description: 'POS terminal operator & billing' },
  WAITER: { label: 'Waiter', group: 'Restaurant Roles', description: 'Floor & table ordering' },
  KITCHEN: { label: 'Kitchen Staff', group: 'Restaurant Roles', description: 'KOT display & food preparation' },
  CHEF: { label: 'Chef', group: 'Restaurant Roles', description: 'Kitchen preparation & recipe dispatch' },
  PHARMACIST: { label: 'Pharmacist', group: 'Pharmacy Roles', description: 'Drug dispensing & controlled medicine' },
  STOCK_CLERK: { label: 'Stock Clerk', group: 'Grocery Roles', description: 'Weighing scale & shelf restocking' },
  TAILOR: { label: 'Tailor', group: 'Boutique Roles', description: 'Alterations, measurements & fitting' },
  SALES_EXEC: { label: 'Sales & Invoicing Executive', group: 'Trade & Electronics', description: 'Quotations, A4 commercial invoices & EMI sales' },
  STOREKEEPER: { label: 'Godown Storekeeper', group: 'Trade & Electronics', description: 'Stock In/Out, site challans & serial/IMEI tracking' },
  RECOVERY_OFFICER: { label: 'Recovery Officer', group: 'Trade & Electronics', description: 'Installment collection, WhatsApp reminders & defaulters' }
};

export interface LicenseFeatureDefinition {
  id: FeatureId;
  name: string;
  category: 'CORE' | 'VERTICAL' | 'ENTERPRISE' | 'INTEGRATION';
  description: string;
  allowedRoles: UserRole[];
}

export const FEATURE_DEFINITIONS: Record<FeatureId, LicenseFeatureDefinition> = {
  pos: {
    id: 'pos',
    name: 'POS Checkout Engine',
    category: 'CORE',
    description: 'High-speed barcode scanning, multi-tender payments, and receipt generation.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'CASHIER', 'PHARMACIST', 'TAILOR']
  },
  inventory: {
    id: 'inventory',
    name: 'Inventory & FIFO Batches',
    category: 'CORE',
    description: 'Stock control, FIFO batch tracking, GRN, and inventory audit logs.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'STOCK_CLERK']
  },
  purchasing: {
    id: 'purchasing',
    name: 'Purchase Orders & Vendors',
    category: 'CORE',
    description: 'Supplier management, vendor cost tracking, and purchase orders.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'STOCK_CLERK']
  },
  reports: {
    id: 'reports',
    name: 'Financial & Sales Reports',
    category: 'CORE',
    description: 'Revenue, gross margins, profit velocity, and audit reports.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER']
  },
  restaurant: {
    id: 'restaurant',
    name: 'Restaurant Floor & KOT',
    category: 'VERTICAL',
    description: 'Floor designer, interactive table map, waiter KOT routing, and table billing.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'CASHIER', 'WAITER', 'KITCHEN', 'CHEF']
  },
  pharmacy: {
    id: 'pharmacy',
    name: 'Pharmacy & Drug Formulary',
    category: 'VERTICAL',
    description: 'Drug formula, strict expiry date gating, and controlled medicine flags.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'CASHIER', 'PHARMACIST']
  },
  grocery: {
    id: 'grocery',
    name: 'Grocery & Weighing Scales',
    category: 'VERTICAL',
    description: 'RS-232 electronic scale integration, weight-based pricing, and tare calibration.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'CASHIER', 'STOCK_CLERK']
  },
  boutique: {
    id: 'boutique',
    name: 'Boutique Matrix Variants',
    category: 'VERTICAL',
    description: 'Matrix variants (Size x Color x Fit) and SKU per variant generation.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'CASHIER', 'TAILOR']
  },
  trade_electronics: {
    id: 'trade_electronics',
    name: 'Trade, Electronics, Solar & Sanitary Suite',
    category: 'VERTICAL',
    description: 'Inventory-first stock in/out, installments, defaulters, WhatsApp reminders & anti-forgery signed A4 invoices.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'SALES_EXEC', 'STOREKEEPER', 'RECOVERY_OFFICER', 'CASHIER']
  },
  installment_emi: {
    id: 'installment_emi',
    name: 'Installment (EMI) Contracts & Guarantors',
    category: 'VERTICAL',
    description: 'Flexible EMI financing schedules, down payments, markup calculation, and guarantor tracking.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'SALES_EXEC', 'RECOVERY_OFFICER']
  },
  whatsapp_reminders: {
    id: 'whatsapp_reminders',
    name: 'Defaulters Engine & WhatsApp Web Reminders',
    category: 'VERTICAL',
    description: 'Automated defaulter escalation, credit blocks, and 1-click WhatsApp Web reminders to customers & guarantors.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'SALES_EXEC', 'RECOVERY_OFFICER']
  },
  paper_invoice_designer: {
    id: 'paper_invoice_designer',
    name: 'A4 / A5 Paper Invoice Studio Designer',
    category: 'VERTICAL',
    description: 'Customizable A4/A5 commercial paper invoice templates, stamp/logo letterhead, and Windows PDF printing.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'SALES_EXEC']
  },
  signed_invoices_antiforgery: {
    id: 'signed_invoices_antiforgery',
    name: 'Ed25519 Anti-Forgery Signed Invoices',
    category: 'VERTICAL',
    description: 'Tamper-evident Ed25519 cryptographic invoice seals, vector guilloche watermarks, and QR verification.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'CASHIER', 'SALES_EXEC', 'STOREKEEPER', 'RECOVERY_OFFICER']
  },
  customer_credit: {
    id: 'customer_credit',
    name: 'Customer Udhaar / Credit',
    category: 'CORE',
    description: 'Customer credit limits, outstanding ledger, and khata statement management.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'CASHIER']
  },
  multi_counter: {
    id: 'multi_counter',
    name: 'LAN Multi-Counter Mesh',
    category: 'ENTERPRISE',
    description: 'Local peer-to-peer zero-cloud multi-terminal register mesh.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER']
  },
  multi_branch: {
    id: 'multi_branch',
    name: 'Cloud Multi-Branch Sync',
    category: 'ENTERPRISE',
    description: 'Encrypted cloud replication and central head-office management.',
    allowedRoles: ['ADMIN', 'OWNER']
  },
  fbr_integration: {
    id: 'fbr_integration',
    name: 'FBR Digital Invoicing',
    category: 'INTEGRATION',
    description: 'FBR STRN fiscal invoice stamping, QR generation, and sync audit.',
    allowedRoles: ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'CASHIER']
  }
};

export const ROLE_DEFAULT_PERMISSIONS: Record<string, string[]> = {
  ADMIN: ['*'],
  OWNER: ['*'],
  BRANCH_ADMIN: ['*'],
  MANAGER: [
    'pos:*',
    'inventory:*',
    'purchasing:*',
    'reports:*',
    'customer:*',
    'shift:*',
    'products:*',
    'restaurant:*',
    'pharmacy:*',
    'boutique:*',
    'grocery:*',
    'trade_electronics:*',
    'staff:manage_non_admin'
  ],
  SALES_EXEC: [
    'trade_electronics:draft_sale',
    'trade_electronics:quotations',
    'trade_electronics:display_units',
    'trade_electronics:repairs_intake',
    'customer:view_khata'
  ],
  STOREKEEPER: [
    'products:manage',
    'inventory:view_stock',
    'inventory:adjust_stock',
    'inventory:grn_restock',
    'purchasing:vendor_grn',
    'trade_electronics:stock_in',
    'trade_electronics:stock_out',
    'trade_electronics:challans',
    'trade_electronics:serials',
    'trade_electronics:repairs_manage'
  ],
  RECOVERY_OFFICER: [
    'trade_electronics:installments',
    'trade_electronics:defaulters',
    'trade_electronics:whatsapp_reminders',
    'trade_electronics:verify_invoice',
    'customer:view_khata',
    'customer:record_payment'
  ],
  CASHIER: [
    'pos:checkout',
    'pos:apply_discount',
    'pos:reprint_receipt',
    'trade_electronics:cashier_finalize',
    'trade_electronics:verify_invoice',
    'trade_electronics:repairs_collect',
    'customer:view_khata',
    'customer:record_payment',
    'shift:open_close',
    'shift:cash_in_out',
    'restaurant:floor_tables',
    'restaurant:take_orders'
  ],
  PHARMACIST: [
    'pos:checkout',
    'pos:apply_discount',
    'pos:reprint_receipt',
    'pharmacy:batch_check',
    'pharmacy:dispense_rx',
    'inventory:view_stock',
    'customer:view_khata',
    'shift:open_close'
  ],
  TAILOR: [
    'pos:checkout',
    'pos:reprint_receipt',
    'boutique:alteration_notes',
    'boutique:size_guide',
    'inventory:view_stock'
  ],
  STOCK_CLERK: [
    'products:manage',
    'inventory:view_stock',
    'inventory:adjust_stock',
    'inventory:grn_restock',
    'purchasing:vendor_grn'
  ],
  WAITER: [
    'restaurant:floor_tables',
    'restaurant:take_orders'
  ],
  KITCHEN: [
    'restaurant:kds_view',
    'restaurant:prep_status'
  ],
  CHEF: [
    'restaurant:kds_view',
    'restaurant:prep_status'
  ]
};

export type PostLoginRoute = 'ADMIN_HUB' | 'ACTIVE_POS' | 'WAITER_FLOOR' | 'KITCHEN_DISPLAY';

export class EntitlementService {
  public static isFeatureLicensed(licensePayload: any, featureId: FeatureId): boolean {
    if (!licensePayload) return false; // Strictly requires valid active commercial license
    const features: string[] = Array.isArray(licensePayload.features) ? licensePayload.features : [];

    // Direct or granular prefix match (e.g. 'pharmacy' matches 'pharmacy' or 'pharmacy:batch_expiry')
    if (features.includes(featureId) || features.some((f) => f.startsWith(`${featureId}:`))) {
      return true;
    }

    // Standard feature aliases from business-type-mapping
    if (featureId === 'purchasing' && features.includes('purchasing:vendor_grn')) return true;
    if (featureId === 'fbr_integration' && features.includes('compliance:fbr_invoicing')) return true;
    if (
      featureId === 'trade_electronics' &&
      (isTradeBusinessType(licensePayload?.business_type) ||
        features.some((f) =>
          ['computer_laptop', 'electronics_appliances', 'electrical_sanitary', 'solar_inverter'].some(
            (t) => f === t || f.startsWith(`${t}:`)
          )
        ))
    ) {
      return true;
    }

    // Business vertical modules (restaurant, grocery, boutique, pharmacy, trade_electronics) must NEVER unlock
    // across unrelated business types even on enterprise tier if a specific vertical is set
    const verticalIds: FeatureId[] = ['restaurant', 'grocery', 'boutique', 'pharmacy', 'trade_electronics'];
    if (verticalIds.includes(featureId)) {
      const hasAnyExplicitVertical =
        isTradeBusinessType(licensePayload?.business_type) ||
        verticalIds.some((v) => features.includes(v) || features.some((f) => f.startsWith(`${v}:`))) ||
        features.includes('general_retail') ||
        features.some((f) => f.startsWith('retail:'));
      if (hasAnyExplicitVertical) {
        return false;
      }
    }

    if (licensePayload.plan === 'enterprise') return true;
    return false;
  }

  public static isRolePermitted(role: UserRole, featureId: FeatureId): boolean {
    const def = FEATURE_DEFINITIONS[featureId];
    if (!def) return false;
    return def.allowedRoles.includes(role);
  }

  public static canAccessModule(licensePayload: any, userRole: UserRole, featureId: FeatureId): boolean {
    const isLicensed = this.isFeatureLicensed(licensePayload, featureId);
    const isPermitted = this.isRolePermitted(userRole, featureId);
    return isLicensed && isPermitted;
  }

  public static getLicensedFeaturesList(licensePayload: any): FeatureId[] {
    if (!licensePayload) return Object.keys(FEATURE_DEFINITIONS) as FeatureId[];
    if (licensePayload.plan === 'enterprise') return Object.keys(FEATURE_DEFINITIONS) as FeatureId[];
    return (licensePayload.features || []) as FeatureId[];
  }

  /** Returns all roles the admin is allowed to create strictly based on the active license's business type */
  public static getCreatableRoles(licensePayload: any): CreatableRoleOption[] {
    const businessType = resolveBusinessTypeFromFeatures(licensePayload?.features, licensePayload?.business_type);
    return BUSINESS_TYPE_STAFF_ROLES[businessType] || BUSINESS_TYPE_STAFF_ROLES.general_retail;
  }

  /** Checks whether a built-in role is entitled under the active license's business type */
  public static isRoleEntitled(licensePayload: any, role: string): boolean {
    if (!role) return false;
    const upper = role.toUpperCase();
    if (upper === 'OWNER' || upper === 'BRANCH_ADMIN') return true;
    const businessType = resolveBusinessTypeFromFeatures(licensePayload?.features, licensePayload?.business_type);
    const allowed = BUSINESS_TYPE_STAFF_ROLES[businessType] || BUSINESS_TYPE_STAFF_ROLES.general_retail;
    return allowed.some((r) => r.role === upper);
  }

  /** Strictly hides Cost Price & Wholesale Margins from Salesmen, Cashiers, Recovery Officers, etc. */
  public static canViewCostPrice(user: any): boolean {
    if (!user) return false;
    const roleUpper = String(user.role || '').toUpperCase();
    return ['ADMIN', 'OWNER', 'BRANCH_ADMIN', 'MANAGER', 'STOREKEEPER', 'STOCK_CLERK'].includes(roleUpper);
  }

  /** Only Admin / Owner / Branch Admin can process unit returns & refunds */
  public static isAdminRole(user: any): boolean {
    if (!user) return false;
    const roleUpper = String(user.role || '').toUpperCase();
    return roleUpper === 'ADMIN' || roleUpper === 'OWNER' || roleUpper === 'BRANCH_ADMIN';
  }

  /** Checks whether an operator user (built-in role OR custom business role) is entitled to sign in */
  public static isUserEntitledToLogin(licensePayload: any, user: any, customRoles: any[] = []): boolean {
    if (!user || !user.role) return false;
    if (this.isRoleEntitled(licensePayload, user.role)) return true;

    // Check if user holds a registered Custom Role for this license
    const matchedCustom = customRoles.find((cr) => cr.name === user.role);
    let perms: string[] = [];
    if (Array.isArray(user.permissions)) {
      perms = user.permissions;
    } else if (typeof user.permissionsJson === 'string') {
      try { perms = JSON.parse(user.permissionsJson); } catch { perms = []; }
    } else if (matchedCustom?.permissionsJson) {
      try { perms = JSON.parse(matchedCustom.permissionsJson); } catch { perms = []; }
    }

    if (!matchedCustom && perms.length === 0) return false;

    // Verify custom role doesn't depend solely on an unlicensed vertical
    const isRestaurant = this.isFeatureLicensed(licensePayload, 'restaurant');
    const isPharmacy = this.isFeatureLicensed(licensePayload, 'pharmacy');
    if (perms.length > 0) {
      const hasAtLeastOneLicensedPerm = perms.some((p) => {
        if (p.startsWith('restaurant:')) return isRestaurant;
        if (p.startsWith('pharmacy:')) return isPharmacy;
        return true;
      });
      return hasAtLeastOneLicensedPerm;
    }
    return Boolean(matchedCustom);
  }

  /** Resolves effective permission array for built-in and custom-role users */
  public static getEffectivePermissions(user: any): string[] {
    if (!user) return [];
    const roleUpper = String(user.role || '').toUpperCase();
    if (roleUpper === 'ADMIN' || roleUpper === 'OWNER' || roleUpper === 'BRANCH_ADMIN') {
      return ['*'];
    }
    const builtInDefaults = ROLE_DEFAULT_PERMISSIONS[roleUpper];
    if (builtInDefaults) {
      return builtInDefaults;
    }
    // Custom Role: strictly use assigned permissions
    if (Array.isArray(user.permissions) && user.permissions.length > 0) {
      return user.permissions;
    }
    if (typeof user.permissionsJson === 'string') {
      try {
        return JSON.parse(user.permissionsJson);
      } catch {
        return [];
      }
    }
    return ['pos:checkout'];
  }

  /** Checks whether a user holds a specific permission (supports wildcard '*' and 'domain:*') */
  public static hasPermission(user: any, requiredPermission: string): boolean {
    const perms = this.getEffectivePermissions(user);
    if (perms.includes('*')) return true;
    if (perms.includes(requiredPermission)) return true;
    const domain = requiredPermission.split(':')[0];
    if (perms.includes(`${domain}:*`) || (domain === 'sale' && perms.includes('pos:*'))) return true;
    return false;
  }

  /** Deterministically resolves where an authenticated operator lands after PIN Sign-In */
  public static resolvePostLoginDestination(licensePayload: any, user: any): {
    route: PostLoginRoute;
    label: string;
    error?: string;
  } {
    const roleUpper = String(user?.role || '').toUpperCase();
    const isRestaurant = this.isFeatureLicensed(licensePayload, 'restaurant');

    // 1. Management, Trade/Dealer Inventory-First Roles & Stock Receiving Console Roles
    const isTradeElectronics = this.isFeatureLicensed(licensePayload, 'trade_electronics');
    if (roleUpper === 'ADMIN' || roleUpper === 'OWNER' || roleUpper === 'BRANCH_ADMIN' || roleUpper === 'MANAGER') {
      return {
        route: 'ADMIN_HUB',
        label: isTradeElectronics ? 'Inventory, Invoicing & Installments Hub' : 'Admin Console'
      };
    }
    if (
      roleUpper === 'STOCK_CLERK' ||
      roleUpper === 'STOREKEEPER' ||
      roleUpper === 'SALES_EXEC' ||
      roleUpper === 'RECOVERY_OFFICER'
    ) {
      return {
        route: 'ADMIN_HUB',
        label: isTradeElectronics ? 'Trade & Inventory Operations Hub' : 'Inventory & GRN Console'
      };
    }
    if (isTradeElectronics && roleUpper === 'CASHIER') {
      return {
        route: 'ADMIN_HUB',
        label: 'Trade Invoicing & Installments Hub'
      };
    }

    // 2. Restaurant Dedicated Roles (Strictly requires Restaurant License!)
    if (roleUpper === 'WAITER') {
      if (!isRestaurant) {
        return { route: 'ACTIVE_POS', label: 'Blocked', error: 'Waiter role requires an active Restaurant license.' };
      }
      return { route: 'WAITER_FLOOR', label: 'Floor & Table KOT' };
    }
    if (roleUpper === 'KITCHEN' || roleUpper === 'CHEF') {
      if (!isRestaurant) {
        return { route: 'ACTIVE_POS', label: 'Blocked', error: 'Chef / Kitchen role requires an active Restaurant license.' };
      }
      return { route: 'KITCHEN_DISPLAY', label: 'Kitchen Display (KDS)' };
    }

    // 3. Built-in Register Roles (CASHIER, PHARMACIST, TAILOR)
    if (roleUpper === 'CASHIER' || roleUpper === 'PHARMACIST' || roleUpper === 'TAILOR') {
      return { route: 'ACTIVE_POS', label: 'POS Register' };
    }

    // 4. Custom Business Roles: route dynamically by assigned permissions!
    const perms = this.getEffectivePermissions(user);
    const canCheckout = this.hasPermission(user, 'pos:checkout');
    const canKds = isRestaurant && (perms.includes('restaurant:kds_view') || perms.includes('restaurant:prep_status'));
    const canFloor = isRestaurant && (perms.includes('restaurant:floor_tables') || perms.includes('restaurant:take_orders'));
    const canInventoryOnly =
      !canCheckout &&
      (perms.includes('inventory:adjust_stock') || perms.includes('inventory:grn_restock') || perms.includes('inventory:view_stock'));

    if (!canCheckout && canKds && !canFloor) {
      return { route: 'KITCHEN_DISPLAY', label: 'Kitchen Display (KDS)' };
    }
    if (!canCheckout && canFloor) {
      return { route: 'WAITER_FLOOR', label: 'Floor & Table KOT' };
    }
    if (canInventoryOnly) {
      return { route: 'ADMIN_HUB', label: 'Inventory & Stock Console' };
    }
    return { route: 'ACTIVE_POS', label: 'POS Register' };
  }

  /** Enforces both License Feature Entitlement AND User Role/Permission Gating on Back-Office Tabs */
  public static canUserAccessAdminTab(licensePayload: any, user: any, tabId: string): boolean {
    if (!user) return false;
    const roleUpper = String(user.role || '').toUpperCase();
    const isAdmin = roleUpper === 'ADMIN' || roleUpper === 'OWNER' || roleUpper === 'BRANCH_ADMIN';
    const isManager = roleUpper === 'MANAGER';
    const isStockClerk = roleUpper === 'STOCK_CLERK';

    const TRADE_TABS = [
      'TRADE_HUB',
      'TRADE_INVOICING',
      'TRADE_STOCK_IN',
      'TRADE_STOCK_OUT',
      'TRADE_UNITS',
      'TRADE_REPAIRS',
      'TRADE_INSTALLMENTS',
      'TRADE_DEFAULTERS',
      'TRADE_WHATSAPP',
      'TRADE_INVOICE_DESIGNER',
      'TRADE_SEAL_VERIFIER',
      'TRADE_SETTINGS'
    ];

    const isTrade = this.isFeatureLicensed(licensePayload, 'trade_electronics');
    const resolvedBizType = resolveBusinessTypeFromFeatures(licensePayload?.features, licensePayload?.business_type);

    // License-level vertical checks first
    if (tabId === 'BOUTIQUE' && !this.isFeatureLicensed(licensePayload, 'boutique')) return false;
    if (tabId === 'PHARMACY' && !this.isFeatureLicensed(licensePayload, 'pharmacy')) return false;
    if (tabId === 'RESTAURANT' && !this.isFeatureLicensed(licensePayload, 'restaurant')) return false;
    if (TRADE_TABS.includes(tabId) && !isTrade) return false;
    // Electrical & Sanitary shops deal in bulk pipes/cables/fittings, not 3rd-party laptop repairs or display serial units
    if (tabId === 'TRADE_REPAIRS' && resolvedBizType === 'electrical_sanitary' && roleUpper !== 'SUPER_ADMIN') return false;
    if (tabId === 'TRADE_REPAIRS' && resolvedBizType === 'solar_inverter' && roleUpper !== 'SUPER_ADMIN') return false;
    if (tabId === 'TRADE_UNITS' && resolvedBizType === 'electrical_sanitary') return false;
    // Trade / Computer shops use dedicated Stock In (GRN), Stock Out & Display/Units tabs + A4 printer — hide duplicate grocery Inventory & thermal Hardware tabs
    if (isTrade && (tabId === 'INVENTORY' || tabId === 'HARDWARE')) return false;
    if (tabId === 'INVENTORY' && !this.isFeatureLicensed(licensePayload, 'inventory')) return false;
    if (tabId === 'PURCHASING' && !this.isFeatureLicensed(licensePayload, 'purchasing')) return false;
    if (tabId === 'CUSTOMERS' && !this.isFeatureLicensed(licensePayload, 'customer_credit')) return false;
    if (tabId === 'REPORTS' && !this.isFeatureLicensed(licensePayload, 'reports')) return false;

    if (isAdmin) return true;

    if (isManager) {
      // Managers can access operational & reporting tabs, EXCEPT terminal system settings & trade policy settings
      return tabId !== 'SETTINGS' && tabId !== 'TRADE_SETTINGS';
    }

    if (isStockClerk || roleUpper === 'STOREKEEPER') {
      return [
        'TRADE_STOCK_IN',
        'TRADE_STOCK_OUT',
        'TRADE_UNITS',
        'TRADE_REPAIRS',
        'PRODUCTS',
        'INVENTORY',
        'PURCHASING',
        'PHARMACY',
        'BOUTIQUE'
      ].includes(tabId);
    }

    if (roleUpper === 'SALES_EXEC') {
      // Salesman: creates Draft Sales at counter, views ON DISPLAY units, logs repair intake, views customers (NO cost price, NO payment finalization, NO settings/reports)
      return ['TRADE_INVOICING', 'TRADE_UNITS', 'TRADE_REPAIRS', 'CUSTOMERS'].includes(tabId);
    }

    if (roleUpper === 'RECOVERY_OFFICER') {
      return ['TRADE_INSTALLMENTS', 'TRADE_DEFAULTERS', 'TRADE_WHATSAPP', 'TRADE_SEAL_VERIFIER', 'CUSTOMERS', 'SALES'].includes(tabId);
    }

    if (roleUpper === 'CASHIER' && this.isFeatureLicensed(licensePayload, 'trade_electronics')) {
      // Cashier in trade shops: finalizes Salesman Draft Sales, takes payment & prints final invoice, verifies invoice seals, views Sales History, collects repair/khata payments
      return ['TRADE_INVOICING', 'TRADE_SEAL_VERIFIER', 'TRADE_REPAIRS', 'SALES', 'CUSTOMERS'].includes(tabId);
    }

    // Cashiers, Pharmacists, Tailors & Custom Roles opening back-office modal from POS:
    switch (tabId) {
      case 'SALES':
        return this.hasPermission(user, 'pos:checkout') || this.hasPermission(user, 'pos:reprint_receipt') || this.hasPermission(user, 'pos:process_refund');
      case 'CUSTOMERS':
        return this.hasPermission(user, 'customer:view_khata') || this.hasPermission(user, 'customer:record_payment');
      case 'PHARMACY':
        return roleUpper === 'PHARMACIST' || this.hasPermission(user, 'pharmacy:batch_check');
      case 'BOUTIQUE':
        return roleUpper === 'TAILOR' || this.hasPermission(user, 'boutique:size_guide');
      case 'INVENTORY':
        return (
          this.hasPermission(user, 'inventory:view_stock') ||
          this.hasPermission(user, 'inventory:adjust_stock') ||
          this.hasPermission(user, 'inventory:grn_restock')
        );
      case 'PURCHASING':
        return this.hasPermission(user, 'inventory:grn_restock') || this.hasPermission(user, 'purchasing:vendor_grn');
      case 'PRODUCTS':
        return this.hasPermission(user, 'products:manage');
      default:
        // STAFF, SETTINGS, REPORTS, HARDWARE, OVERVIEW strictly blocked for counter staff
        return false;
    }
  }
}

import React, { useState, useEffect, useMemo } from 'react';
import {
  Store,
  CheckCircle,
  AlertTriangle,
  Save,
  Palette,
  Check,
  Database,
  RefreshCw,
  Download,
  Upload,
  RotateCcw,
  Monitor,
  Info,
  X,
  Percent,
  Receipt,
  Plus,
  Trash2,
  Edit,
  Coins,
  Sliders,
  Image as ImageIcon,
  Layers,
  Tag,
  Lock,
  ShieldCheck,
  KeyRound
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { EntitlementService } from '../../services/entitlement.ts';
import { THEME_OPTIONS, getStoredTheme, applyTheme, type AppTheme } from '../ThemeSwitcher.tsx';
import { AboutAndUpdatesModal } from '../AboutAndUpdatesModal.tsx';
import { ReceiptPaperView } from '../ReceiptPaperView.tsx';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import {
  DEFAULT_RECEIPT_TEMPLATE_CONFIG,
  getLicenseDefaultReceiptConfig,
  normalizeBusinessVertical,
  resolveReceiptPaperWidthMm,
  TaxType,
  type BusinessBillVertical,
  type CustomPosCharge,
  type ReceiptCustomField,
  type ReceiptPaperSize,
  type ReceiptTemplateConfig
} from '../../../../../../packages/shared-types/src/index.ts';

interface StoreSettingsTabProps {
  storeId?: string;
  licensePayload?: any;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const VERTICAL_LABELS: Record<BusinessBillVertical, string> = {
  BOUTIQUE: 'Boutique & Apparel License',
  PHARMACY: 'Pharmacy & Healthcare License',
  RESTAURANT: 'Restaurant & Hospitality License',
  GROCERY: 'Grocery & Supermarket License',
  GENERAL_RETAIL: 'Commercial Retail License'
};

export const StoreSettingsTab: React.FC<StoreSettingsTabProps> = ({ storeId, licensePayload }) => {
  const activeStoreId = storeId || 'store_default';
  const isTradeLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'trade_electronics');
  const [activeSection, setActiveSection] = useState<
    'PROFILE' | 'TAX_CHARGES' | 'RECEIPT' | 'APPEARANCE' | 'BACKUPS' | 'UPDATES'
  >('PROFILE');

  // 1. Store Profile
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [storeVertical, setStoreVertical] = useState<string>('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [taxRegistrationNumber, setTaxRegistrationNumber] = useState('');
  const [shiftMode, setShiftMode] = useState<'DISABLED' | 'SINGLE_DAILY' | 'MULTIPLE_CASHIERS'>('DISABLED');

  const activeBusinessVertical: BusinessBillVertical = useMemo(
    () =>
      normalizeBusinessVertical(
        licensePayload?.business_type || storeVertical,
        Array.isArray(licensePayload?.features) ? licensePayload.features : undefined
      ),
    [licensePayload, storeVertical]
  );

  // 2. Taxes & Custom POS Charges
  const [taxRates, setTaxRates] = useState<any[]>([]);
  const [defaultTaxRateId, setDefaultTaxRateId] = useState<string>('');
  const [roundToNearestRupee, setRoundToNearestRupee] = useState<boolean>(false);
  const [allowCashierToggleCharges, setAllowCashierToggleCharges] = useState<boolean>(false);
  const [posCharges, setPosCharges] = useState<CustomPosCharge[]>([]);

  // Tax Rate Form
  const [editingTaxId, setEditingTaxId] = useState<string | null>(null);
  const [taxNameInput, setTaxNameInput] = useState<string>('');
  const [taxPercentInput, setTaxPercentInput] = useState<string>('18');
  const [taxTypeInput, setTaxTypeInput] = useState<TaxType>(TaxType.TAX_EXCLUSIVE);

  // Custom POS Charge Form
  const [editingChargeId, setEditingChargeId] = useState<string | null>(null);
  const [chargeNameInput, setChargeNameInput] = useState<string>('');
  const [chargeTypeInput, setChargeTypeInput] = useState<'FIXED' | 'PERCENTAGE'>('FIXED');
  const [chargeAmountInput, setChargeAmountInput] = useState<string>('1');
  const [chargeScopeInput, setChargeScopeInput] = useState<string>('ALL');

  // 3. Receipt Customization
  const [receiptHeader, setReceiptHeader] = useState('');
  const [receiptFooter, setReceiptFooter] = useState('');
  const [receiptConfig, setReceiptConfig] = useState<ReceiptTemplateConfig>(() =>
    getLicenseDefaultReceiptConfig(
      licensePayload?.business_type,
      Array.isArray(licensePayload?.features) ? licensePayload.features : undefined
    )
  );
  const [newCustomFieldLabel, setNewCustomFieldLabel] = useState('');
  const [newCustomFieldValue, setNewCustomFieldValue] = useState('');
  const [newCustomFieldPos, setNewCustomFieldPos] = useState<'HEADER' | 'FOOTER'>('FOOTER');
  const [previewMultiItems, setPreviewMultiItems] = useState<boolean>(true);

  // 4. Appearance & Startup
  const [selectedTheme, setSelectedTheme] = useState<AppTheme>(getStoredTheme);
  const [openAtLogin, setOpenAtLogin] = useState(false);

  // 5. Backups
  const [backups, setBackups] = useState<any[]>([]);
  const [isBackupBusy, setIsBackupBusy] = useState(false);
  const [confirmRestoreTarget, setConfirmRestoreTarget] = useState<any | null>(null);
  const [showExportPasswordModal, setShowExportPasswordModal] = useState(false);
  const [exportPassword, setExportPassword] = useState('');
  const [exportPasswordConfirm, setExportPasswordConfirm] = useState('');
  const [exportModalError, setExportModalError] = useState<string | null>(null);

  const [showImportPasswordModal, setShowImportPasswordModal] = useState(false);
  const [pendingImportFile, setPendingImportFile] = useState<{
    filePath: string;
    fileName: string;
    sizeBytes?: number;
    headerPreview?: any;
  } | null>(null);
  const [importPassword, setImportPassword] = useState('');
  const [importModalError, setImportModalError] = useState<string | null>(null);

  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const notify = (type: 'success' | 'error', text: string) => {
    setMessage({ type, text });
    setTimeout(() => {
      setMessage((curr) => (curr?.text === text ? null : curr));
    }, 5000);
  };

  useEffect(() => {
    const handleThemeChange = (e: any) => {
      if (e.detail?.theme) setSelectedTheme(e.detail.theme);
    };
    window.addEventListener('billmate:theme-changed', handleThemeChange);
    return () => window.removeEventListener('billmate:theme-changed', handleThemeChange);
  }, []);

  const loadData = async () => {
    try {
      const [s, txs, startup, bk] = await Promise.all([
        POSBridge.settings.get(activeStoreId),
        POSBridge.products.getTaxRates(activeStoreId),
        (POSBridge as any).system.getStartupSettings(),
        (POSBridge as any).system.listBackups()
      ]);
      if (Array.isArray(txs)) {
        setTaxRates(txs);
      }
      if (s) {
        setName(s.name || '');
        setCode(s.code || '');
        setStoreVertical(s.vertical || '');
        setPhone(s.phone || '');
        setAddress(s.address || '');
        setCity(s.city || '');
        setTaxRegistrationNumber(s.taxRegistrationNumber || '');
        setShiftMode(s.shiftMode || 'DISABLED');
        setDefaultTaxRateId(s.defaultTaxRateId || '');
        setRoundToNearestRupee(Boolean(s.roundToNearestRupee));
        setAllowCashierToggleCharges(Boolean(s.allowCashierToggleCharges));
        setPosCharges(Array.isArray(s.posCharges) ? s.posCharges : []);
        setReceiptHeader(s.receiptHeader || s.name || '');
        setReceiptFooter(s.receiptFooter || 'Thank you for your business! Items returnable within 7 days with receipt.');

        const licBaseline = getLicenseDefaultReceiptConfig(
          licensePayload?.business_type || s.vertical,
          Array.isArray(licensePayload?.features) ? licensePayload.features : undefined
        );
        const isSavedForBusiness = Boolean(s.receiptConfig?.isCustomizedByBusiness);
        setReceiptConfig(
          isSavedForBusiness
            ? {
                ...DEFAULT_RECEIPT_TEMPLATE_CONFIG,
                ...licBaseline,
                ...(s.receiptConfig || {}),
                businessVertical: licBaseline.businessVertical,
                customFields: Array.isArray(s.receiptConfig?.customFields) ? s.receiptConfig.customFields : []
              }
            : {
                ...DEFAULT_RECEIPT_TEMPLATE_CONFIG,
                ...(s.receiptConfig || {}),
                ...licBaseline,
                enableBarcodePrinting:
                  s.receiptConfig?.enableBarcodePrinting !== undefined
                    ? Boolean(s.receiptConfig.enableBarcodePrinting)
                    : Boolean(s.enableBarcodePrinting ?? licBaseline.enableBarcodePrinting)
              }
        );
      }
      if (startup) {
        setOpenAtLogin(Boolean(startup.openAtLogin));
      }
      if (Array.isArray(bk)) {
        setBackups(bk);
      }
    } catch {
      // Handled gracefully
    }
  };

  useEffect(() => {
    loadData();
    window.addEventListener('billmate:sync-replicated', loadData);
    return () => window.removeEventListener('billmate:sync-replicated', loadData);
  }, [activeStoreId]);

  const persistAllStoreSettings = async (
    overrides?: Partial<{
      defaultTaxRateId: string;
      roundToNearestRupee: boolean;
      allowCashierToggleCharges: boolean;
      posCharges: CustomPosCharge[];
      receiptConfig: ReceiptTemplateConfig;
      markReceiptCustomized?: boolean;
    }>,
    successText?: string
  ) => {
    try {
      const baseCfg = overrides?.receiptConfig ?? receiptConfig;
      const nextReceiptCfg: ReceiptTemplateConfig = {
        ...baseCfg,
        businessVertical: activeBusinessVertical,
        isCustomizedByBusiness:
          overrides?.markReceiptCustomized !== undefined
            ? overrides.markReceiptCustomized
            : Boolean(baseCfg.isCustomizedByBusiness)
      };

      const res = await POSBridge.settings.update(activeStoreId, {
        name,
        code,
        vertical: activeBusinessVertical,
        phone,
        address,
        city,
        taxRegistrationNumber,
        shiftMode,
        receiptHeader,
        receiptFooter,
        enableBarcodePrinting: nextReceiptCfg.enableBarcodePrinting,
        defaultTaxRateId: overrides?.defaultTaxRateId !== undefined ? overrides.defaultTaxRateId : defaultTaxRateId,
        roundToNearestRupee: overrides?.roundToNearestRupee !== undefined ? overrides.roundToNearestRupee : roundToNearestRupee,
        allowCashierToggleCharges:
          overrides?.allowCashierToggleCharges !== undefined ? overrides.allowCashierToggleCharges : allowCashierToggleCharges,
        posCharges: overrides?.posCharges !== undefined ? overrides.posCharges : posCharges,
        receiptConfig: nextReceiptCfg,
        applyToAllBusinessBranches: true
      });
      if (res.success) {
        if (res.data?.receiptConfig) {
          setReceiptConfig(res.data.receiptConfig);
        } else {
          setReceiptConfig(nextReceiptCfg);
        }
        window.dispatchEvent(new CustomEvent('billmate:settings-updated'));
        if (successText) notify('success', successText);
      } else {
        notify('error', res.error || 'Failed to update store configuration.');
      }
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistAllStoreSettings(undefined, 'Store profile and branch details saved.');
  };

  // --- Tax Rate Handlers ---
  const handleSaveTaxRate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = taxNameInput.trim();
    if (!cleanName) return;
    const pct = Math.max(0, Math.min(100, parseFloat(taxPercentInput) || 0));
    const bps = taxTypeInput === TaxType.EXEMPT ? 0 : Math.round(pct * 100);

    if (editingTaxId) {
      const res = await POSBridge.products.updateTaxRate(editingTaxId, {
        name: cleanName,
        rateBasisPoints: bps,
        taxType: bps === 0 ? TaxType.EXEMPT : taxTypeInput
      });
      if (res?.success) {
        notify('success', `Updated tax rate "${cleanName}".`);
      } else {
        notify('error', res?.error || 'Could not update tax rate.');
        return;
      }
    } else {
      const res = await POSBridge.products.createTaxRate({
        storeId: activeStoreId,
        name: cleanName,
        rateBasisPoints: bps,
        taxType: bps === 0 ? TaxType.EXEMPT : taxTypeInput
      });
      if (res?.success) {
        const created = res.data;
        notify('success', `Created custom tax rate "${cleanName}" (${pct}%).`);
        if (created?.id && !defaultTaxRateId && bps > 0) {
          setDefaultTaxRateId(created.id);
          await persistAllStoreSettings({ defaultTaxRateId: created.id });
        }
      } else {
        notify('error', res?.error || 'Could not create tax rate.');
        return;
      }
    }

    setEditingTaxId(null);
    setTaxNameInput('');
    setTaxPercentInput('18');
    setTaxTypeInput(TaxType.TAX_EXCLUSIVE);
    const refreshed = await POSBridge.products.getTaxRates(activeStoreId);
    setTaxRates(Array.isArray(refreshed) ? refreshed : []);
    window.dispatchEvent(new CustomEvent('billmate:settings-updated'));
  };

  const handleQuickCreateTax = async (presetName: string, pct: number, type: TaxType) => {
    const res = await POSBridge.products.createTaxRate({
      storeId: activeStoreId,
      name: presetName,
      rateBasisPoints: Math.round(pct * 100),
      taxType: type
    });
    if (res?.success) {
      const refreshed = await POSBridge.products.getTaxRates(activeStoreId);
      setTaxRates(Array.isArray(refreshed) ? refreshed : []);
      if (res.data?.id && pct > 0) {
        setDefaultTaxRateId(res.data.id);
        await persistAllStoreSettings({ defaultTaxRateId: res.data.id }, `Added and selected "${presetName}" as store default tax.`);
      } else {
        notify('success', `Added "${presetName}".`);
      }
    }
  };

  const handleDeleteTaxRate = async (rate: any) => {
    const res = await POSBridge.products.deleteTaxRate(rate.id);
    if (res?.success) {
      const nextDefault = defaultTaxRateId === rate.id ? '' : defaultTaxRateId;
      if (defaultTaxRateId === rate.id) {
        setDefaultTaxRateId('');
      }
      const refreshed = await POSBridge.products.getTaxRates(activeStoreId);
      setTaxRates(Array.isArray(refreshed) ? refreshed : []);
      window.dispatchEvent(new CustomEvent('billmate:settings-updated'));
      notify('success', `Removed tax rate "${rate.name}".`);
      if (nextDefault !== defaultTaxRateId) {
        await persistAllStoreSettings({ defaultTaxRateId: '' });
      }
    }
  };

  // --- Custom POS Charge Handlers ---
  const handleSavePosCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = chargeNameInput.trim();
    if (!cleanName) return;
    const rawVal = Math.max(0, parseFloat(chargeAmountInput) || 0);
    const storedValue = chargeTypeInput === 'FIXED' ? Money.toCents(rawVal) : rawVal;
    const orderModes: Array<'ALL' | 'WALK_IN' | 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY'> = [
      chargeScopeInput as 'ALL' | 'WALK_IN' | 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY'
    ];

    let nextCharges: CustomPosCharge[];
    if (editingChargeId) {
      nextCharges = posCharges.map((c) =>
        c.id === editingChargeId
          ? {
              ...c,
              name: cleanName,
              type: chargeTypeInput,
              value: storedValue,
              orderModes
            }
          : c
      );
    } else {
      const newCharge: CustomPosCharge = {
        id: `chg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        type: chargeTypeInput,
        value: storedValue,
        enabled: true,
        orderModes
      };
      nextCharges = [...posCharges, newCharge];
    }

    setPosCharges(nextCharges);
    setEditingChargeId(null);
    setChargeNameInput('');
    setChargeAmountInput('1');
    setChargeTypeInput('FIXED');
    setChargeScopeInput('ALL');
    await persistAllStoreSettings(
      { posCharges: nextCharges },
      editingChargeId ? `Updated POS charge "${cleanName}".` : `Added custom POS charge "${cleanName}".`
    );
  };

  const handleQuickAddPosCharge = async (presetName: string, type: 'FIXED' | 'PERCENTAGE', valRupeesOrPct: number) => {
    const newCharge: CustomPosCharge = {
      id: `chg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: presetName,
      type,
      value: type === 'FIXED' ? Money.toCents(valRupeesOrPct) : valRupeesOrPct,
      enabled: true,
      orderModes: ['ALL']
    };
    const nextCharges = [...posCharges, newCharge];
    setPosCharges(nextCharges);
    await persistAllStoreSettings({ posCharges: nextCharges }, `Added "${presetName}" to customer bills.`);
  };

  const handleToggleChargeEnabled = async (id: string) => {
    const nextCharges = posCharges.map((c) => (c.id === id ? { ...c, enabled: !c.enabled } : c));
    setPosCharges(nextCharges);
    await persistAllStoreSettings({ posCharges: nextCharges });
  };

  const handleDeleteCharge = async (id: string) => {
    const target = posCharges.find((c) => c.id === id);
    const nextCharges = posCharges.filter((c) => c.id !== id);
    setPosCharges(nextCharges);
    await persistAllStoreSettings({ posCharges: nextCharges }, `Removed "${target?.name || 'POS charge'}".`);
  };

  // --- Receipt Designer Helpers ---
  const updateReceiptField = <K extends keyof ReceiptTemplateConfig>(key: K, val: ReceiptTemplateConfig[K]) => {
    setReceiptConfig((prev) => ({ ...prev, [key]: val }));
  };

  const handleLogoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1.5 * 1024 * 1024) {
      notify('error', 'Logo image should be smaller than 1.5 MB for fast thermal rendering and sync.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateReceiptField('customLogoDataUrl', reader.result);
        updateReceiptField('showStoreLogo', true);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAddCustomField = () => {
    if (!newCustomFieldLabel.trim() && !newCustomFieldValue.trim()) return;
    const item: ReceiptCustomField = {
      id: `cf_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      label: newCustomFieldLabel.trim(),
      value: newCustomFieldValue.trim(),
      position: newCustomFieldPos,
      enabled: true
    };
    updateReceiptField('customFields', [...(receiptConfig.customFields || []), item]);
    setNewCustomFieldLabel('');
    setNewCustomFieldValue('');
  };

  const handleToggleCustomField = (id: string) => {
    updateReceiptField(
      'customFields',
      (receiptConfig.customFields || []).map((f) => (f.id === id ? { ...f, enabled: !f.enabled } : f))
    );
  };

  const handleDeleteCustomField = (id: string) => {
    updateReceiptField(
      'customFields',
      (receiptConfig.customFields || []).filter((f) => f.id !== id)
    );
  };

  // --- License-Tailored Sample Sale for Live Preview ---
  const previewSaleData = useMemo(() => {
    const itemsByVertical: Record<BusinessBillVertical, any[]> = {
      BOUTIQUE: [
        {
          name: 'KURTA (XL / Navy Blue)',
          sku: 'KURTA-XL-NAV',
          barcode: '8964131107891',
          quantity: 2,
          unit: 'PIECE',
          unitPriceCents: 280000,
          netAmountCents: 560000,
          size: 'XL',
          color: 'Navy Blue',
          fabric: '100% Egyptian Cotton',
          notes: 'Shorten sleeve length by 0.5 inch'
        },
        {
          name: 'KURTA (S / Jet Black)',
          sku: 'KURTA-S-BLK',
          barcode: '8964131107892',
          quantity: 1,
          unit: 'PIECE',
          unitPriceCents: 280000,
          netAmountCents: 280000,
          size: 'S',
          color: 'Jet Black',
          fabric: '100% Egyptian Cotton'
        },
        {
          name: 'PASHMINA SHAWL (Free Size / Maroon)',
          sku: 'SHAWL-FS-MAR',
          barcode: '8964131107899',
          quantity: 1,
          unit: 'PIECE',
          unitPriceCents: 420000,
          discountCents: 20000,
          netAmountCents: 400000,
          size: 'Free Size',
          color: 'Maroon',
          fabric: 'Pure Kashmiri Wool'
        },
        {
          name: 'EMBROIDERED WAISTCOAT (L / Charcoal)',
          sku: 'WST-L-CHR',
          barcode: '8964131107905',
          quantity: 1,
          unit: 'PIECE',
          unitPriceCents: 350000,
          netAmountCents: 350000,
          size: 'L',
          color: 'Charcoal',
          fabric: ' Karandi Jamawar'
        }
      ],
      PHARMACY: [
        {
          name: 'Augmentin 625mg Tablets (14s)',
          sku: 'MED-AUG-625',
          quantity: 2,
          unit: 'BOX',
          unitPriceCents: 64000,
          netAmountCents: 128000,
          genericFormula: 'Amoxicillin + Clavulanic Acid',
          strength: '625mg',
          dosageForm: 'Tablets',
          batchNumber: 'B-2026-884',
          expiryDate: '2028-09-30'
        },
        {
          name: 'Panadol Extend 665mg',
          sku: 'MED-PAN-665',
          quantity: 1,
          unit: 'BOX',
          unitPriceCents: 22000,
          netAmountCents: 22000,
          genericFormula: 'Paracetamol',
          strength: '665mg',
          dosageForm: 'Tablets',
          batchNumber: 'B-2026-109',
          expiryDate: '2028-11-15'
        },
        {
          name: 'Hydryllin Cough Syrup 120ml',
          sku: 'MED-HYD-120',
          quantity: 1,
          unit: 'BOTTLE',
          unitPriceCents: 18500,
          netAmountCents: 18500,
          genericFormula: 'Aminophylline + Diphenhydramine',
          strength: '120ml',
          dosageForm: 'Syrup',
          batchNumber: 'B-2026-341',
          expiryDate: '2027-12-01'
        }
      ],
      RESTAURANT: [
        {
          name: 'Mutton Karahi (Full Deshi Ghee)',
          sku: 'MAIN-MK-FULL',
          quantity: 1,
          unit: 'PIECE',
          unitPriceCents: 340000,
          netAmountCents: 340000,
          notes: 'Medium spice, ginger garnish'
        },
        {
          name: 'Chicken Malai Boti Platter',
          sku: 'BBQ-MB-01',
          quantity: 2,
          unit: 'PIECE',
          unitPriceCents: 95000,
          netAmountCents: 190000
        },
        {
          name: 'Garlic Roghni Naan',
          sku: 'BRD-GAR-04',
          quantity: 4,
          unit: 'PIECE',
          unitPriceCents: 14000,
          netAmountCents: 56000
        },
        {
          name: 'Fresh Mint Margarita',
          sku: 'BEV-MM-02',
          quantity: 2,
          unit: 'PIECE',
          unitPriceCents: 32000,
          netAmountCents: 64000
        }
      ],
      GROCERY: [
        {
          name: 'Super Kernel Basmati Rice',
          sku: 'GRC-RICE-KG',
          barcode: '8964000112233',
          quantity: 2.5,
          unit: 'KG',
          unitPriceCents: 38000,
          netAmountCents: 95000
        },
        {
          name: 'Olpers Full Cream Milk 1.5L (Bundle)',
          sku: 'GRC-OLP-15L',
          barcode: '8964000445566',
          quantity: 3,
          unit: 'PACK',
          unitPriceCents: 42000,
          discountCents: 11000,
          netAmountCents: 115000
        },
        {
          name: 'Shan Bombay Biryani Masala 60g',
          sku: 'GRC-SHN-BBM',
          barcode: '8964000778899',
          quantity: 2,
          unit: 'PACK',
          unitPriceCents: 14500,
          netAmountCents: 29000
        }
      ],
      GENERAL_RETAIL: [
        {
          name: 'Wireless Barcode Scanner 2D Pro',
          sku: 'ELEC-SCN-2D',
          barcode: '8964550011223',
          quantity: 1,
          unit: 'PIECE',
          unitPriceCents: 850000,
          netAmountCents: 850000,
          serialNumber: 'SN-2026-994812',
          warrantyDays: 365
        },
        {
          name: 'USB-C PD 65W Fast Charger',
          sku: 'ELEC-CHG-65W',
          barcode: '8964550099881',
          quantity: 1,
          unit: 'PIECE',
          unitPriceCents: 320000,
          discountCents: 20000,
          netAmountCents: 300000,
          serialNumber: 'SN-65W-44102',
          warrantyDays: 180
        }
      ]
    };

    const fullItems = itemsByVertical[activeBusinessVertical] || itemsByVertical.GENERAL_RETAIL;
    const items = previewMultiItems ? fullItems : [fullItems[0]];
    const subtotalCents = items.reduce((s, it) => s + Math.round(it.unitPriceCents * it.quantity), 0);
    const discountCents = items.reduce((s, it) => s + (it.discountCents || 0), 0);
    const netSubtotal = Math.max(0, subtotalCents - discountCents);

    const selectedTax = taxRates.find((r) => r.id === defaultTaxRateId);
    const bps = selectedTax ? Number(selectedTax.rateBasisPoints || 0) : 0;
    const taxMode: TaxType = selectedTax?.taxType || TaxType.EXEMPT;
    let taxCents = 0;
    let exclusiveTaxCents = 0;
    if (bps > 0 && taxMode === TaxType.TAX_EXCLUSIVE) {
      taxCents = Math.round((netSubtotal * bps) / 10000);
      exclusiveTaxCents = taxCents;
    } else if (bps > 0 && taxMode === TaxType.TAX_INCLUSIVE) {
      taxCents = Math.round(netSubtotal - (netSubtotal * 10000) / (10000 + bps));
    }

    const appliedCharges = posCharges
      .filter((c) => c.enabled)
      .map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        value: c.value,
        amountCents: c.type === 'FIXED' ? Math.round(c.value) : Math.round((netSubtotal * c.value) / 100)
      }));

    const posChargesCents = appliedCharges.reduce((s, c) => s + c.amountCents, 0);
    const rawTotal = netSubtotal + exclusiveTaxCents + posChargesCents;
    const totalCents = roundToNearestRupee ? Math.round(rawTotal / 100) * 100 : rawTotal;
    const roundedCents = totalCents - rawTotal;
    const cashPaid = Math.ceil((totalCents + 50000) / 100000) * 100000;
    const changeCents = Math.max(0, cashPaid - totalCents);

    return {
      invoiceNumber: 'INV-2026-0482',
      createdAt: new Date().toISOString(),
      registerId: 'REG-01',
      cashierName: name || 'Alkaram Advisor',
      orderMode: activeBusinessVertical === 'RESTAURANT' ? 'DINE_IN' : 'WALK_IN',
      tableLabel: activeBusinessVertical === 'RESTAURANT' ? 'Table T-04 (Main Hall)' : undefined,
      customerName: 'Ayesha Malik',
      customerPhone: '0300-5551234',
      customerLoyaltyPoints: 420,
      rxReference: activeBusinessVertical === 'PHARMACY' ? 'Dr. Salman Ahmed (Rx #8812)' : undefined,
      items,
      subtotalCents,
      discountCents,
      taxCents,
      isInclusiveTax: taxMode === TaxType.TAX_INCLUSIVE && bps > 0,
      posChargesCents,
      appliedCharges,
      roundedCents,
      totalCents,
      payments: [{ method: 'CASH', amountCents: cashPaid }],
      changeCents
    };
  }, [activeBusinessVertical, previewMultiItems, taxRates, defaultTaxRateId, posCharges, roundToNearestRupee, name]);

  const handleToggleOpenAtLogin = async (checked: boolean) => {
    setOpenAtLogin(checked);
    const res = await (POSBridge as any).system.setStartupSettings({ openAtLogin: checked });
    if (res?.success) {
      notify(
        'success',
        checked
          ? 'Billmate POS will now start automatically when Windows signs in.'
          : 'Automatic Windows startup disabled.'
      );
    }
  };

  const handleCreateSnapshot = async () => {
    setIsBackupBusy(true);
    setMessage(null);
    try {
      const res = await (POSBridge as any).system.createBackup('manual-snapshot');
      if (res?.success) {
        notify('success', `Database backup created: ${res.backup?.fileName}`);
        const list = await (POSBridge as any).system.listBackups();
        setBackups(Array.isArray(list) ? list : []);
      } else {
        notify('error', res?.error || 'Could not create backup.');
      }
    } finally {
      setIsBackupBusy(false);
    }
  };

  const handleExportBackupFile = () => {
    setExportPassword('');
    setExportPasswordConfirm('');
    setExportModalError(null);
    setShowExportPasswordModal(true);
  };

  const executeEncryptedExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setExportModalError(null);
    if (!exportPassword || exportPassword.trim().length < 8) {
      setExportModalError('Export password must be at least 8 characters long.');
      return;
    }
    if (exportPassword !== exportPasswordConfirm) {
      setExportModalError('Export password and confirmation do not match.');
      return;
    }

    setIsBackupBusy(true);
    setMessage(null);
    try {
      const res = await (POSBridge as any).system.exportBackupDialog(exportPassword);
      if (res?.canceled) {
        return;
      }
      if (res?.success) {
        setShowExportPasswordModal(false);
        setExportPassword('');
        setExportPasswordConfirm('');
        notify('success', `Password-encrypted backup (.bmtbak) exported successfully.`);
        const list = await (POSBridge as any).system.listBackups();
        setBackups(Array.isArray(list) ? list : []);
      } else {
        setExportModalError(res?.error || 'Encrypted export failed.');
      }
    } finally {
      setIsBackupBusy(false);
    }
  };

  const handleImportRestoreFile = async () => {
    setIsBackupBusy(true);
    setMessage(null);
    try {
      const picked = await (POSBridge as any).system.selectBackupArchiveForImport();
      if (picked?.canceled) return;
      if (!picked?.success || !picked?.filePath) {
        notify('error', picked?.error || 'Could not select backup file.');
        return;
      }
      setPendingImportFile({
        filePath: picked.filePath,
        fileName: picked.fileName || 'backup.bmtbak',
        sizeBytes: picked.sizeBytes,
        headerPreview: picked.headerPreview
      });
      setImportPassword('');
      setImportModalError(null);
      setShowImportPasswordModal(true);
    } finally {
      setIsBackupBusy(false);
    }
  };

  const executeEncryptedImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingImportFile) return;
    setImportModalError(null);
    if (!importPassword) {
      setImportModalError('Enter the password that was set when this backup was exported.');
      return;
    }

    setIsBackupBusy(true);
    setMessage(null);
    try {
      const res = await (POSBridge as any).system.importBackupArchive(pendingImportFile.filePath, importPassword);
      if (res?.success) {
        setShowImportPasswordModal(false);
        setPendingImportFile(null);
        setImportPassword('');
        notify(
          'success',
          'Encrypted backup verified and restored cleanly. A pre-restore safety snapshot of your previous state was saved automatically.'
        );
        await loadData();
      } else {
        setImportModalError(
          res?.error || 'Decryption or ownership verification failed. Security violation recorded.'
        );
      }
    } finally {
      setIsBackupBusy(false);
    }
  };

  const executeRestoreSnapshot = async () => {
    if (!confirmRestoreTarget) return;
    setIsBackupBusy(true);
    setMessage(null);
    try {
      const res = await (POSBridge as any).system.restoreBackup(confirmRestoreTarget.id);
      setConfirmRestoreTarget(null);
      if (res?.success) {
        notify('success', `Database restored from ${confirmRestoreTarget.fileName}. Pre-restore safety snapshot preserved.`);
        await loadData();
      } else {
        notify('error', res?.error || 'Failed to restore snapshot.');
      }
    } finally {
      setIsBackupBusy(false);
    }
  };

  const activePaperMm = resolveReceiptPaperWidthMm(receiptConfig);

  return (
    <div style={{ maxWidth: '1320px', display: 'flex', flexDirection: 'column', gap: '16px', paddingBottom: '28px' }}>
      {/* Sub-navigation bar */}
      <div style={{
        display: 'flex',
        gap: '6px',
        flexWrap: 'wrap',
        padding: '6px',
        borderRadius: '11px',
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-subtle)',
        width: 'fit-content'
      }}>
        {[
          { id: 'PROFILE', label: 'Store Profile', icon: <Store size={14} /> },
          { id: 'TAX_CHARGES', label: 'Taxes & POS Charges', icon: <Percent size={14} /> },
          ...(!isTradeLicensed ? [{ id: 'RECEIPT', label: 'Bill / Receipt Designer', icon: <Receipt size={14} /> }] : []),
          { id: 'APPEARANCE', label: 'Themes & Startup', icon: <Palette size={14} /> },
          { id: 'BACKUPS', label: 'Data Backups', icon: <Database size={14} /> },
          { id: 'UPDATES', label: 'Updates & About', icon: <Info size={14} /> }
        ].map((tab) => {
          const active = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveSection(tab.id as any);
                setMessage(null);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                padding: '8px 14px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: active ? 'var(--accent-indigo)' : 'transparent',
                color: active ? '#ffffff' : 'var(--text-secondary)',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                transition: 'all 0.15s ease'
              }}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {message && (
        <div style={{
          backgroundColor: message.type === 'success' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
          border: `1px solid ${message.type === 'success' ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
          borderRadius: '9px',
          padding: '10px 14px',
          color: message.type === 'success' ? 'var(--accent-emerald)' : 'var(--accent-rose)',
          fontSize: '12px',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px'
        }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            {message.type === 'success' ? <CheckCircle size={15} /> : <AlertTriangle size={15} />}
            <span>{message.text}</span>
          </span>
          <button type="button" onClick={() => setMessage(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', display: 'inline-flex' }}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* ========================================================================
          1. STORE PROFILE
          ======================================================================== */}
      {activeSection === 'PROFILE' && (
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '20px' }}>
            <Store size={19} color="var(--accent-cyan)" />
            <h3 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
              Store Profile, Tax Registration & Shift Protocol
            </h3>
          </div>

          <form onSubmit={handleSaveProfile}>
            <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '14px' }}>
              <div className="form-group">
                <label className="form-label">Store Legal Business Name *</label>
                <input
                  type="text"
                  required
                  className="form-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Store Code / Branch ID *</label>
                <input
                  type="text"
                  required
                  className="form-input mono"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
              <div className="form-group">
                <label className="form-label">Contact Phone</label>
                <input
                  type="text"
                  className="form-input mono"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Tax NTN / STRN Registration</label>
                <input
                  type="text"
                  placeholder="e.g. NTN 4129384-7"
                  className="form-input mono"
                  value={taxRegistrationNumber}
                  onChange={(e) => setTaxRegistrationNumber(e.target.value)}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '14px' }}>
              <div className="form-group">
                <label className="form-label">Physical Address</label>
                <input
                  type="text"
                  className="form-input"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">City</label>
                <input
                  type="text"
                  className="form-input"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Cash Drawer Shift Protocol</label>
              <select
                className="form-select"
                value={shiftMode}
                onChange={(e) => setShiftMode(e.target.value as any)}
              >
                <option value="MULTIPLE_CASHIERS">Multiple Cashiers / Per-Shift Drawer Floating</option>
                <option value="SINGLE_DAILY">Single Daily Store Shift</option>
                <option value="DISABLED">Continuous (No Shift Float Enforcement)</option>
              </select>
            </div>

            <div style={{ marginTop: '8px' }}>
              <button type="submit" className="btn-primary" style={{ padding: '10px 24px', fontWeight: 700 }}>
                <Save size={14} />
                <span>Save Store Profile</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ========================================================================
          2. CUSTOM TAXES & CUSTOM POS CHARGES
          ======================================================================== */}
      {activeSection === 'TAX_CHARGES' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {/* Section A: Custom Tax Configuration */}
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Percent size={18} color="var(--accent-indigo)" />
                  <h3 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                    Custom Tax Configuration
                  </h3>
                </div>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '4px 0 0' }}>
                  Configure custom tax rates and choose the active default tax applied automatically to customer bills. Select "No Default Tax (0%)" if your store does not charge tax.
                </p>
              </div>

              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button type="button" className="btn-secondary" style={{ fontSize: '11px', padding: '6px 10px' }} onClick={() => handleQuickCreateTax('GST 18%', 18, TaxType.TAX_EXCLUSIVE)}>
                  + GST 18%
                </button>
                <button type="button" className="btn-secondary" style={{ fontSize: '11px', padding: '6px 10px' }} onClick={() => handleQuickCreateTax('PRA / POS Tax 16%', 16, TaxType.TAX_EXCLUSIVE)}>
                  + PRA 16%
                </button>
                <button type="button" className="btn-secondary" style={{ fontSize: '11px', padding: '6px 10px' }} onClick={() => handleQuickCreateTax('Retail GST 5%', 5, TaxType.TAX_EXCLUSIVE)}>
                  + Retail 5%
                </button>
                <button type="button" className="btn-secondary" style={{ fontSize: '11px', padding: '6px 10px' }} onClick={() => handleQuickCreateTax('Tax Exempt (0%)', 0, TaxType.EXEMPT)}>
                  + Exempt 0%
                </button>
              </div>
            </div>

            {/* Store-wide Default Tax Selector & Rounding */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: '1.3fr 1fr',
              gap: '16px',
              padding: '14px 16px',
              borderRadius: '10px',
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-subtle)',
              alignItems: 'center'
            }}>
              <div>
                <label className="form-label" style={{ marginBottom: '6px' }}>Active Store Default Tax Rate</label>
                <select
                  className="form-select"
                  value={defaultTaxRateId}
                  onChange={async (e) => {
                    const nextId = e.target.value;
                    setDefaultTaxRateId(nextId);
                    await persistAllStoreSettings(
                      { defaultTaxRateId: nextId },
                      nextId ? 'Updated default store tax rate.' : 'Cleared default store tax (0% tax on untagged items).'
                    );
                  }}
                >
                  <option value="">No Default Tax (0% — Do not charge tax)</option>
                  {taxRates.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.name} — {((tr.rateBasisPoints || 0) / 100).toFixed(2).replace(/\.00$/, '')}% (
                      {tr.taxType === TaxType.TAX_INCLUSIVE ? 'Inclusive in Price' : tr.taxType === TaxType.EXEMPT || !tr.rateBasisPoints ? 'Exempt' : 'Added to Bill'})
                    </option>
                  ))}
                </select>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', paddingTop: '14px' }}>
                <input
                  type="checkbox"
                  checked={roundToNearestRupee}
                  onChange={async (e) => {
                    const checked = e.target.checked;
                    setRoundToNearestRupee(checked);
                    await persistAllStoreSettings({ roundToNearestRupee: checked }, 'Updated bill rupee rounding preference.');
                  }}
                  style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                />
                <div>
                  <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-primary)' }}>
                    Round Payable Bill to Nearest Rupee
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    Eliminates fractional paisa decimals when percentage tax or discounts apply
                  </div>
                </div>
              </label>
            </div>

            {/* Add / Edit Custom Tax Rate Form */}
            <form onSubmit={handleSaveTaxRate} style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.8fr 1.2fr auto', gap: '10px', alignItems: 'end' }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">{editingTaxId ? 'Edit Tax Name' : 'New Custom Tax Name'}</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Custom Sales Tax or FBR GST"
                  className="form-input"
                  value={taxNameInput}
                  onChange={(e) => setTaxNameInput(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Tax Rate (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  required
                  disabled={taxTypeInput === TaxType.EXEMPT}
                  className="form-input mono"
                  value={taxTypeInput === TaxType.EXEMPT ? '0' : taxPercentInput}
                  onChange={(e) => setTaxPercentInput(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Calculation Mode</label>
                <select
                  className="form-select"
                  value={taxTypeInput}
                  onChange={(e) => setTaxTypeInput(e.target.value as TaxType)}
                >
                  <option value={TaxType.TAX_EXCLUSIVE}>Tax Exclusive (Added on top of price)</option>
                  <option value={TaxType.TAX_INCLUSIVE}>Tax Inclusive (Already inside price)</option>
                  <option value={TaxType.EXEMPT}>Tax Exempt (0%)</option>
                </select>
              </div>

              <div style={{ display: 'flex', gap: '6px' }}>
                <button type="submit" className="btn-primary" style={{ height: '38px', padding: '0 16px', fontWeight: 700 }}>
                  <Plus size={14} />
                  <span>{editingTaxId ? 'Update Tax' : 'Add Tax Rate'}</span>
                </button>
                {editingTaxId && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ height: '38px' }}
                    onClick={() => {
                      setEditingTaxId(null);
                      setTaxNameInput('');
                      setTaxPercentInput('18');
                      setTaxTypeInput(TaxType.TAX_EXCLUSIVE);
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>

            {/* Configured Tax Rates Table */}
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Tax Name</th>
                    <th>Rate (%)</th>
                    <th>Mode</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {taxRates.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>
                        No custom tax rates created yet. Bills currently carry Rs. 0.00 tax. Use the form or quick buttons above to add one.
                      </td>
                    </tr>
                  ) : (
                    taxRates.map((tr) => {
                      const isDefault = defaultTaxRateId === tr.id;
                      const pct = ((tr.rateBasisPoints || 0) / 100).toFixed(2).replace(/\.00$/, '');
                      return (
                        <tr key={tr.id}>
                          <td style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{tr.name}</td>
                          <td className="mono" style={{ fontWeight: 700 }}>{pct}%</td>
                          <td>
                            <span className="badge badge-info">
                              {tr.taxType === TaxType.TAX_INCLUSIVE
                                ? 'INCLUSIVE'
                                : tr.taxType === TaxType.EXEMPT || !tr.rateBasisPoints
                                ? 'EXEMPT'
                                : 'EXCLUSIVE'}
                            </span>
                          </td>
                          <td>
                            {isDefault ? (
                              <span className="badge badge-success">STORE DEFAULT</span>
                            ) : (
                              <button
                                type="button"
                                className="btn-secondary"
                                style={{ padding: '3px 8px', fontSize: '10.5px' }}
                                onClick={async () => {
                                  setDefaultTaxRateId(tr.id);
                                  await persistAllStoreSettings({ defaultTaxRateId: tr.id }, `"${tr.name}" is now the active store default tax.`);
                                }}
                              >
                                Set as Default
                              </button>
                            )}
                          </td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: '4px 10px', fontSize: '11px', marginRight: '6px' }}
                              onClick={() => {
                                setEditingTaxId(tr.id);
                                setTaxNameInput(tr.name);
                                setTaxPercentInput(String((tr.rateBasisPoints || 0) / 100));
                                setTaxTypeInput(tr.taxType || (tr.rateBasisPoints > 0 ? TaxType.TAX_EXCLUSIVE : TaxType.EXEMPT));
                              }}
                            >
                              <Edit size={12} /> Edit
                            </button>
                            <button
                              type="button"
                              className="btn-danger"
                              style={{ padding: '4px 10px', fontSize: '11px' }}
                              onClick={() => handleDeleteTaxRate(tr)}
                            >
                              <Trash2 size={12} /> Delete
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section B: Custom POS Charges */}
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Coins size={18} color="var(--accent-cyan)" />
                  <h3 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                    Custom POS Charges & Automatic Bill Fees
                  </h3>
                </div>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '4px 0 0' }}>
                  Configure fixed or percentage POS charges (for example, PKR 1 POS Fee, FBR POS Service Fee, or Carrier Bag Fee) automatically added to every customer bill.
                </p>
              </div>

              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ fontSize: '11px', padding: '6px 10px' }}
                  onClick={() => handleQuickAddPosCharge('POS Service Fee', 'FIXED', 1)}
                >
                  + Add PKR 1 POS Fee
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ fontSize: '11px', padding: '6px 10px' }}
                  onClick={() => handleQuickAddPosCharge('Carrier Bag Fee', 'FIXED', 10)}
                >
                  + Add PKR 10 Bag Fee
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ fontSize: '11px', padding: '6px 10px' }}
                  onClick={() => handleQuickAddPosCharge('Service Charge', 'PERCENTAGE', 5)}
                >
                  + Add 5% Service Charge
                </button>
              </div>
            </div>

            {/* Add / Edit Custom Charge Form */}
            <form onSubmit={handleSavePosCharge} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1.1fr 0.8fr 1fr auto', gap: '10px', alignItems: 'end' }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">{editingChargeId ? 'Edit Charge Label' : 'Charge Label on Bill'}</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. POS Fee or FBR POS Charge"
                  className="form-input"
                  value={chargeNameInput}
                  onChange={(e) => setChargeNameInput(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Charge Type</label>
                <select
                  className="form-select"
                  value={chargeTypeInput}
                  onChange={(e) => setChargeTypeInput(e.target.value as any)}
                >
                  <option value="FIXED">Fixed Amount (PKR)</option>
                  <option value="PERCENTAGE">Percentage of Subtotal (%)</option>
                </select>
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">{chargeTypeInput === 'FIXED' ? 'Amount (PKR)' : 'Rate (%)'}</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  className="form-input mono"
                  value={chargeAmountInput}
                  onChange={(e) => setChargeAmountInput(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Applies To</label>
                <select
                  className="form-select"
                  value={chargeScopeInput}
                  onChange={(e) => setChargeScopeInput(e.target.value)}
                >
                  <option value="ALL">All Customer Bills</option>
                  <option value="WALK_IN">Walk-In Counter Only</option>
                  <option value="DINE_IN">Dine-In Only</option>
                  <option value="TAKEAWAY">Takeaway Only</option>
                  <option value="DELIVERY">Delivery Only</option>
                </select>
              </div>

              <div style={{ display: 'flex', gap: '6px' }}>
                <button type="submit" className="btn-primary" style={{ height: '38px', padding: '0 16px', fontWeight: 700 }}>
                  <Plus size={14} />
                  <span>{editingChargeId ? 'Update' : 'Add Charge'}</span>
                </button>
                {editingChargeId && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ height: '38px' }}
                    onClick={() => {
                      setEditingChargeId(null);
                      setChargeNameInput('');
                      setChargeAmountInput('1');
                      setChargeTypeInput('FIXED');
                      setChargeScopeInput('ALL');
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>

            {/* Cashier Optional Toggle Preference */}
            <label style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '9px',
              fontSize: '12.5px',
              fontWeight: 600,
              color: 'var(--text-primary)',
              cursor: 'pointer'
            }}>
              <input
                type="checkbox"
                checked={allowCashierToggleCharges}
                onChange={async (e) => {
                  const checked = e.target.checked;
                  setAllowCashierToggleCharges(checked);
                  await persistAllStoreSettings({ allowCashierToggleCharges: checked }, 'Updated cashier POS charge toggle permission.');
                }}
              />
              <span>Allow cashiers to uncheck optional POS charges (such as bag or delivery fees) during checkout</span>
            </label>

            {/* Configured POS Charges List */}
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Active</th>
                    <th>Charge Name</th>
                    <th>Type</th>
                    <th>Value</th>
                    <th>Order Scope</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {posCharges.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>
                        No custom POS charges configured. Click "+ Add PKR 1 POS Fee" or enter a custom charge above to automatically include it on bills.
                      </td>
                    </tr>
                  ) : (
                    posCharges.map((chg) => (
                      <tr key={chg.id}>
                        <td>
                          <input
                            type="checkbox"
                            checked={chg.enabled}
                            onChange={() => handleToggleChargeEnabled(chg.id)}
                            style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                          />
                        </td>
                        <td style={{ fontWeight: 700, color: chg.enabled ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                          {chg.name}
                        </td>
                        <td>
                          <span className="badge badge-info">
                            {chg.type === 'FIXED' ? 'FIXED PKR' : 'PERCENTAGE'}
                          </span>
                        </td>
                        <td className="mono" style={{ fontWeight: 800, color: 'var(--price-text)' }}>
                          {chg.type === 'FIXED' ? Money.formatPKR(chg.value) : `${chg.value}%`}
                        </td>
                        <td style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                          {chg.orderModes && chg.orderModes.length > 0 && !chg.orderModes.includes('ALL') ? chg.orderModes.join(', ') : 'All Orders'}
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: '4px 10px', fontSize: '11px', marginRight: '6px' }}
                            onClick={() => {
                              setEditingChargeId(chg.id);
                              setChargeNameInput(chg.name);
                              setChargeTypeInput(chg.type);
                              setChargeAmountInput(
                                chg.type === 'FIXED' ? String(Money.toRupees(chg.value)) : String(chg.value)
                              );
                              setChargeScopeInput(chg.orderModes?.[0] || 'ALL');
                            }}
                          >
                            <Edit size={12} /> Edit
                          </button>
                          <button
                            type="button"
                            className="btn-danger"
                            style={{ padding: '4px 10px', fontSize: '11px' }}
                            onClick={() => handleDeleteCharge(chg.id)}
                          >
                            <Trash2 size={12} /> Remove
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================
          3. LICENSE-SPECIFIC BILL / RECEIPT DESIGNER + VARIABLE SIZE + LIVE PREVIEW
          ======================================================================== */}
      {activeSection === 'RECEIPT' && (
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(480px, 1.25fr) minmax(360px, 1fr)',
          gap: '18px',
          alignItems: 'start'
        }}>
          {/* Left Column: Rich Customization Controls */}
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
            {/* Top Banner: Active Business License Scope + Save Button */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <Receipt size={18} color="var(--accent-indigo)" />
                  <h3 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                    Business Bill & Receipt Studio
                  </h3>
                  <span className="badge badge-info">{VERTICAL_LABELS[activeBusinessVertical]}</span>
                  {receiptConfig.isCustomizedByBusiness && (
                    <span className="badge badge-success">SAVED FOR THIS BUSINESS</span>
                  )}
                </div>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '5px 0 0' }}>
                  Tailored specifically for <strong>{name || licensePayload?.business_name || 'your licensed business'}</strong>. Saving locks in this exact format across all registers and reprints for this business license.
                </p>
              </div>

              <button
                type="button"
                className="btn-primary"
                style={{ padding: '9px 18px', fontWeight: 800 }}
                onClick={() =>
                  persistAllStoreSettings(
                    { markReceiptCustomized: true },
                    `Bill format saved for ${name || 'this business'} (${VERTICAL_LABELS[activeBusinessVertical]}).`
                  )
                }
              >
                <Save size={14} />
                <span>Save Format for Business</span>
              </button>
            </div>

            {/* Panel 1: Variable Size, Paper Width, Font & Visual Style */}
            <div style={{ padding: '14px 16px', borderRadius: '10px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-accent)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  <Sliders size={14} color="var(--accent-indigo)" />
                  <span>Variable Bill Size, Width & Typography</span>
                </div>
                <span className="mono" style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-cyan)' }}>
                  Active Width: {activePaperMm}mm • Auto-Expanding Height
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1.2fr 0.8fr', gap: '12px', alignItems: 'end' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Paper Size Preset</label>
                  <select
                    className="form-select"
                    value={receiptConfig.paperSize}
                    onChange={(e) => {
                      const nextSize = e.target.value as ReceiptPaperSize;
                      const widthMap: Record<ReceiptPaperSize, number> = {
                        '58MM': 58,
                        '72MM': 72,
                        '80MM': 80,
                        '112MM': 112,
                        A5: 148,
                        A4: 210,
                        CUSTOM: receiptConfig.customPaperWidthMm || 80
                      };
                      setReceiptConfig((prev) => ({
                        ...prev,
                        paperSize: nextSize,
                        customPaperWidthMm: widthMap[nextSize]
                      }));
                    }}
                  >
                    <option value="58MM">58mm Compact Thermal</option>
                    <option value="72MM">72mm Medium Thermal</option>
                    <option value="80MM">80mm Standard Thermal</option>
                    <option value="112MM">112mm Wide Thermal</option>
                    <option value="A5">A5 Half-Sheet Retail Invoice (148mm)</option>
                    <option value="A4">A4 Full Tax / Business Invoice (210mm)</option>
                    <option value="CUSTOM">Custom Variable Width (mm)</option>
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Variable Width Slider ({activePaperMm} mm)</label>
                  <input
                    type="range"
                    min={48}
                    max={210}
                    step={2}
                    value={activePaperMm}
                    onChange={(e) => {
                      const mm = Number(e.target.value);
                      setReceiptConfig((prev) => ({
                        ...prev,
                        paperSize: 'CUSTOM',
                        customPaperWidthMm: mm
                      }));
                    }}
                    style={{ width: '100%', cursor: 'pointer', accentColor: 'var(--accent-indigo)' }}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Exact Width (mm)</label>
                  <input
                    type="number"
                    min={48}
                    max={210}
                    className="form-input mono"
                    value={activePaperMm}
                    onChange={(e) => {
                      const mm = Math.max(48, Math.min(210, Number(e.target.value) || 80));
                      setReceiptConfig((prev) => ({
                        ...prev,
                        paperSize: 'CUSTOM',
                        customPaperWidthMm: mm
                      }));
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Font Style</label>
                  <select
                    className="form-select"
                    value={receiptConfig.fontFamily}
                    onChange={(e) => updateReceiptField('fontFamily', e.target.value as any)}
                  >
                    <option value="MONOSPACE">Thermal Monospace</option>
                    <option value="SANS">Modern Clean Sans</option>
                    <option value="SERIF">Editorial Serif</option>
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Font Size ({receiptConfig.fontSizePx || 12}px)</label>
                  <input
                    type="range"
                    min={9}
                    max={16}
                    step={0.5}
                    value={receiptConfig.fontSizePx || 12}
                    onChange={(e) => updateReceiptField('fontSizePx', Number(e.target.value))}
                    style={{ width: '100%', marginTop: '10px', cursor: 'pointer', accentColor: 'var(--accent-indigo)' }}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Spacing Density</label>
                  <select
                    className="form-select"
                    value={receiptConfig.contentDensity}
                    onChange={(e) => updateReceiptField('contentDensity', e.target.value as any)}
                  >
                    <option value="COMPACT">Compact (Paper Saver)</option>
                    <option value="STANDARD">Standard Balanced</option>
                    <option value="SPACIOUS">Spacious Luxury</option>
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Divider Style</label>
                  <select
                    className="form-select"
                    value={receiptConfig.dividerStyle}
                    onChange={(e) => updateReceiptField('dividerStyle', e.target.value as any)}
                  >
                    <option value="DASHED">Dashed Thermal</option>
                    <option value="DOTTED">Fine Dotted</option>
                    <option value="SOLID">Clean Solid Line</option>
                    <option value="DOUBLE">Double Rule</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Panel 2: Business Branding, Custom Logo Upload & Header Alignment */}
            <div style={{ padding: '14px 16px', borderRadius: '10px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                <ImageIcon size={14} color="var(--accent-cyan)" />
                <span>Business Logo, Store Title & Header Layout</span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <label className="btn-secondary" style={{ cursor: 'pointer', padding: '6px 12px', fontSize: '11.5px' }}>
                    <Upload size={13} />
                    <span>Upload Custom Business Logo</span>
                    <input type="file" accept="image/*" onChange={handleLogoFileUpload} style={{ display: 'none' }} />
                  </label>
                  {receiptConfig.customLogoDataUrl && (
                    <button
                      type="button"
                      className="btn-danger"
                      style={{ padding: '6px 10px', fontSize: '11px' }}
                      onClick={() => updateReceiptField('customLogoDataUrl', undefined)}
                    >
                      <Trash2 size={12} /> Use Default Emblem
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11.5px' }}>
                    <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Logo Size:</span>
                    <input
                      type="range"
                      min={20}
                      max={96}
                      value={receiptConfig.logoSizePx || 34}
                      onChange={(e) => updateReceiptField('logoSizePx', Number(e.target.value))}
                      style={{ width: '80px', cursor: 'pointer', accentColor: 'var(--accent-indigo)' }}
                    />
                  </div>
                  <select
                    className="form-select"
                    style={{ width: '145px', padding: '6px 10px', fontSize: '11.5px' }}
                    value={receiptConfig.headerAlignment}
                    onChange={(e) => updateReceiptField('headerAlignment', e.target.value as any)}
                  >
                    <option value="CENTER">Centered Header</option>
                    <option value="LEFT">Left-Aligned Header</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Store Title on Bill</label>
                  <input type="text" className="form-input" value={receiptHeader} onChange={(e) => setReceiptHeader(e.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Tagline / Subtitle</label>
                  <input
                    type="text"
                    placeholder="e.g. Bespoke Pret & Menswear"
                    className="form-input"
                    value={receiptConfig.headerTagline}
                    onChange={(e) => updateReceiptField('headerTagline', e.target.value)}
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Bill Badge Heading</label>
                  <input
                    type="text"
                    placeholder="e.g. BOUTIQUE CASH MEMO"
                    className="form-input"
                    value={receiptConfig.receiptTitle}
                    onChange={(e) => updateReceiptField('receiptTitle', e.target.value)}
                  />
                </div>
              </div>
            </div>

            {/* Panel 3: License-Specific Vertical Bill Features (Strictly Scoped to Active Business License!) */}
            <div style={{ padding: '14px 16px', borderRadius: '10px', backgroundColor: 'var(--accent-soft)', border: '1px solid var(--border-accent)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                <Layers size={14} color="var(--accent-indigo)" />
                <span>{VERTICAL_LABELS[activeBusinessVertical]} — Industry-Specific Bill Fields</span>
              </div>

              {activeBusinessVertical === 'BOUTIQUE' && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 14px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showBoutiqueSizeColor} onChange={(e) => updateReceiptField('showBoutiqueSizeColor', e.target.checked)} />
                      <span>Show Garment Size & Colour Combination Line</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showBoutiqueFabric} onChange={(e) => updateReceiptField('showBoutiqueFabric', e.target.checked)} />
                      <span>Show Fabric / Material Composition</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showBoutiqueAlterationNotes} onChange={(e) => updateReceiptField('showBoutiqueAlterationNotes', e.target.checked)} />
                      <span>Show Tailor / Alteration Measurements Note</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showBoutiqueTrialPolicy} onChange={(e) => updateReceiptField('showBoutiqueTrialPolicy', e.target.checked)} />
                      <span>Show Bordered Tag & Exchange Policy Box</span>
                    </label>
                  </div>
                  {receiptConfig.showBoutiqueTrialPolicy && (
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Boutique Exchange & Price-Tag Policy Notice</label>
                      <input
                        type="text"
                        className="form-input"
                        value={receiptConfig.boutiqueExchangePolicyText}
                        onChange={(e) => updateReceiptField('boutiqueExchangePolicyText', e.target.value)}
                      />
                    </div>
                  )}
                </>
              )}

              {activeBusinessVertical === 'PHARMACY' && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 14px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showPharmacyDrugLicense} onChange={(e) => updateReceiptField('showPharmacyDrugLicense', e.target.checked)} />
                      <span>Show Form-9 / Form-10 Drug Sale License #</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showPharmacyBatchExpiry} onChange={(e) => updateReceiptField('showPharmacyBatchExpiry', e.target.checked)} />
                      <span>Show Batch # & Expiry Date per Medicine</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showPharmacyGenericFormula} onChange={(e) => updateReceiptField('showPharmacyGenericFormula', e.target.checked)} />
                      <span>Show Generic Formula & Strength</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showPharmacyDoctorRx} onChange={(e) => updateReceiptField('showPharmacyDoctorRx', e.target.checked)} />
                      <span>Show Prescribing Doctor / Rx Reference</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showPharmacySafetyNotice} onChange={(e) => updateReceiptField('showPharmacySafetyNotice', e.target.checked)} />
                      <span>Show Cold-Chain & Non-Returnable Advisory</span>
                    </label>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: '10px' }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Drug Sale License #</label>
                      <input
                        type="text"
                        placeholder="e.g. Form-9 Lic # ISL-44921"
                        className="form-input mono"
                        value={receiptConfig.pharmacyDrugLicenseNumber}
                        onChange={(e) => updateReceiptField('pharmacyDrugLicenseNumber', e.target.value)}
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Pharmacist Advisory Box Text</label>
                      <input
                        type="text"
                        className="form-input"
                        value={receiptConfig.pharmacySafetyNoticeText}
                        onChange={(e) => updateReceiptField('pharmacySafetyNoticeText', e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}

              {activeBusinessVertical === 'RESTAURANT' && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 14px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showRestaurantOrderBanner} onChange={(e) => updateReceiptField('showRestaurantOrderBanner', e.target.checked)} />
                      <span>Show Prominent Dine-In / Takeaway / Delivery Banner</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showRestaurantTableServer} onChange={(e) => updateReceiptField('showRestaurantTableServer', e.target.checked)} />
                      <span>Show Table Number & Floor Info</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showRestaurantDeliveryBox} onChange={(e) => updateReceiptField('showRestaurantDeliveryBox', e.target.checked)} />
                      <span>Show Delivery Customer Phone & Address Box</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                      <input type="checkbox" checked={receiptConfig.showRestaurantPrepNotes} onChange={(e) => updateReceiptField('showRestaurantPrepNotes', e.target.checked)} />
                      <span>Show Kitchen / Spice Preparation Modifiers</span>
                    </label>
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Hospitality Greeting Line</label>
                    <input
                      type="text"
                      className="form-input"
                      value={receiptConfig.restaurantHospitalityNote}
                      onChange={(e) => updateReceiptField('restaurantHospitalityNote', e.target.value)}
                    />
                  </div>
                </>
              )}

              {activeBusinessVertical === 'GROCERY' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 14px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                    <input type="checkbox" checked={receiptConfig.showGroceryWeightDetails} onChange={(e) => updateReceiptField('showGroceryWeightDetails', e.target.checked)} />
                    <span>Show Scale Weight Breakdown (kg × Rate/kg)</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                    <input type="checkbox" checked={receiptConfig.showGrocerySavingsBox} onChange={(e) => updateReceiptField('showGrocerySavingsBox', e.target.checked)} />
                    <span>Show Highlighted "Total Savings on This Bill" Box</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                    <input type="checkbox" checked={receiptConfig.showGroceryLoyaltySummary} onChange={(e) => updateReceiptField('showGroceryLoyaltySummary', e.target.checked)} />
                    <span>Show Member Loyalty Points Summary</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                    <input type="checkbox" checked={receiptConfig.showLineNumbers} onChange={(e) => updateReceiptField('showLineNumbers', e.target.checked)} />
                    <span>Number Every Line Item (1, 2, 3...)</span>
                  </label>
                </div>
              )}

              {activeBusinessVertical === 'GENERAL_RETAIL' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 14px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                    <input type="checkbox" checked={receiptConfig.showRetailSerialImei} onChange={(e) => updateReceiptField('showRetailSerialImei', e.target.checked)} />
                    <span>Show Serial Number / IMEI on Bill</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                    <input type="checkbox" checked={receiptConfig.showRetailWarrantyCard} onChange={(e) => updateReceiptField('showRetailWarrantyCard', e.target.checked)} />
                    <span>Show Warranty Duration Badge</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                    <input type="checkbox" checked={receiptConfig.showSignatureBox} onChange={(e) => updateReceiptField('showSignatureBox', e.target.checked)} />
                    <span>Show Customer & Dealer Signature Box</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                    <input type="checkbox" checked={receiptConfig.showLineNumbers} onChange={(e) => updateReceiptField('showLineNumbers', e.target.checked)} />
                    <span>Number Every Line Item (1, 2, 3...)</span>
                  </label>
                </div>
              )}
            </div>

            {/* Panel 4: Customizable Bill Field Labels */}
            <div style={{ padding: '14px 16px', borderRadius: '10px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                <Tag size={14} color="var(--accent-cyan)" />
                <span>Custom Field & Column Labels</span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Invoice # Label</label>
                  <input type="text" className="form-input" value={receiptConfig.invoiceLabel} onChange={(e) => updateReceiptField('invoiceLabel', e.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Operator / Staff Label</label>
                  <input type="text" className="form-input" value={receiptConfig.cashierLabel} onChange={(e) => updateReceiptField('cashierLabel', e.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Customer / Client Label</label>
                  <input type="text" className="form-input" value={receiptConfig.customerLabel} onChange={(e) => updateReceiptField('customerLabel', e.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Item Column Heading</label>
                  <input type="text" className="form-input" value={receiptConfig.itemColumnLabel} onChange={(e) => updateReceiptField('itemColumnLabel', e.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Tax Row Label</label>
                  <input type="text" className="form-input" value={receiptConfig.taxLabel} onChange={(e) => updateReceiptField('taxLabel', e.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Grand Total Label</label>
                  <input type="text" className="form-input" value={receiptConfig.totalLabel} onChange={(e) => updateReceiptField('totalLabel', e.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Cash Paid Label</label>
                  <input type="text" className="form-input" value={receiptConfig.paidLabel} onChange={(e) => updateReceiptField('paidLabel', e.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Change Returned Label</label>
                  <input type="text" className="form-input" value={receiptConfig.changeLabel} onChange={(e) => updateReceiptField('changeLabel', e.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">QR Caption / Custom URL</label>
                  <input
                    type="text"
                    placeholder="Optional Instagram / Web URL"
                    className="form-input"
                    value={receiptConfig.qrCustomText}
                    onChange={(e) => updateReceiptField('qrCustomText', e.target.value)}
                  />
                </div>
              </div>
            </div>

            {/* Panel 5: Add Custom Dynamic Header / Footer Lines */}
            <div style={{ padding: '14px 16px', borderRadius: '10px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Custom Extra Bill Fields (Social Media, WhatsApp, Timings, Branches)
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '0.9fr 1.3fr 0.8fr auto', gap: '8px', alignItems: 'end' }}>
                <div>
                  <label className="form-label">Field Label</label>
                  <input
                    type="text"
                    placeholder="e.g. WhatsApp or Instagram"
                    className="form-input"
                    value={newCustomFieldLabel}
                    onChange={(e) => setNewCustomFieldLabel(e.target.value)}
                  />
                </div>
                <div>
                  <label className="form-label">Field Value / Text</label>
                  <input
                    type="text"
                    placeholder="e.g. @alkaram.studio | 0300-1234567"
                    className="form-input"
                    value={newCustomFieldValue}
                    onChange={(e) => setNewCustomFieldValue(e.target.value)}
                  />
                </div>
                <div>
                  <label className="form-label">Placement</label>
                  <select className="form-select" value={newCustomFieldPos} onChange={(e) => setNewCustomFieldPos(e.target.value as any)}>
                    <option value="HEADER">Header Area</option>
                    <option value="FOOTER">Footer Area</option>
                  </select>
                </div>
                <button type="button" className="btn-secondary" style={{ height: '38px' }} onClick={handleAddCustomField}>
                  <Plus size={14} /> Add Line
                </button>
              </div>

              {(receiptConfig.customFields || []).length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px' }}>
                  {(receiptConfig.customFields || []).map((cf) => (
                    <div
                      key={cf.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '6px 10px',
                        borderRadius: '6px',
                        backgroundColor: 'var(--bg-card)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: '12px'
                      }}
                    >
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                        <input type="checkbox" checked={cf.enabled} onChange={() => handleToggleCustomField(cf.id)} />
                        <span className="badge badge-info" style={{ fontSize: '9.5px' }}>{cf.position}</span>
                        <span>
                          {cf.label ? <strong>{cf.label}: </strong> : null}
                          {cf.value}
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomField(cf.id)}
                        style={{ background: 'none', border: 'none', color: 'var(--accent-rose)', cursor: 'pointer', display: 'flex' }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Panel 6: Granular Field Visibility Checkboxes */}
            {[
              {
                groupTitle: 'Store Header & Branding Visibility',
                items: [
                  { key: 'showStoreLogo', label: 'Show Store Emblem / Uploaded Logo' },
                  { key: 'showStoreAddress', label: 'Show Store Physical Address' },
                  { key: 'showStorePhone', label: 'Show Contact Phone Number' },
                  { key: 'showTaxRegistration', label: 'Show Tax NTN / STRN Number' }
                ]
              },
              {
                groupTitle: 'Invoice & Customer Metadata Visibility',
                items: [
                  { key: 'showInvoiceNumber', label: 'Show Invoice / Memo Number' },
                  { key: 'showDateTime', label: 'Show Transaction Date & Time' },
                  { key: 'showRegisterId', label: 'Show Counter Register ID' },
                  { key: 'showCashierName', label: 'Show Operator / Staff Name' },
                  { key: 'showOrderType', label: 'Show Order Type Line' },
                  { key: 'showCustomerInfo', label: 'Show Customer / Client Details' }
                ]
              },
              {
                groupTitle: 'Itemized Product Table Visibility',
                items: [
                  { key: 'showLineNumbers', label: 'Show Item Row Numbers (1, 2, 3...)' },
                  { key: 'showUnitPrice', label: 'Show Quantity × Unit Rate Breakdown' },
                  { key: 'showItemSku', label: 'Show Product / Variant SKU Code' },
                  { key: 'showItemBarcode', label: 'Show Item Barcode (EAN)' },
                  { key: 'showLineDiscounts', label: 'Show Line-Item Discounts' },
                  { key: 'showItemNotesAndWarranty', label: 'Show Notes / Serial / Warranty' },
                  { key: 'showTotalItemsCount', label: 'Show Total Items & Total Qty Summary' }
                ]
              },
              {
                groupTitle: 'Totals, Taxes, POS Charges & Cash Change Visibility',
                items: [
                  { key: 'showSubtotal', label: 'Show Merchandise Subtotal' },
                  { key: 'showDiscountRow', label: 'Show Discount Row' },
                  { key: 'showSavingsBanner', label: 'Show "Total Savings" Callout Banner' },
                  { key: 'showTaxRow', label: 'Show Tax Row on Bill' },
                  { key: 'hideZeroTax', label: 'Hide Tax Row When Tax is Rs. 0.00' },
                  { key: 'showPosChargesRow', label: 'Show Custom POS Charges Row' },
                  { key: 'showPaymentBreakdown', label: 'Show Payment Tender Breakdown' },
                  { key: 'showChangeReturned', label: 'Show Cash Change Returned' },
                  { key: 'alwaysShowChangeRow', label: 'Show Change Row Even When Rs. 0.00' },
                  { key: 'showSignatureBox', label: 'Show Signature & Stamp Lines' }
                ]
              },
              {
                groupTitle: 'Footer, Barcodes & Print Automation',
                items: [
                  { key: 'showFooterNote', label: 'Show Footer / Return Policy Note' },
                  { key: 'enableBarcodePrinting', label: 'Print Scannable Invoice Barcode' },
                  { key: 'showQrCode', label: 'Print Verification / Social QR Code' },
                  { key: 'showPoweredBy', label: 'Show "Software by Billmate POS"' },
                  { key: 'autoPrintOnCheckout', label: 'Auto-Print on Thermal Printer at Checkout' }
                ]
              }
            ].map((section) => (
              <div
                key={section.groupTitle}
                style={{
                  padding: '12px 14px',
                  borderRadius: '10px',
                  backgroundColor: 'var(--bg-surface-elevated)',
                  border: '1px solid var(--border-subtle)'
                }}
              >
                <div style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-primary)', marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  {section.groupTitle}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 14px' }}>
                  {section.items.map((opt) => {
                    const k = opt.key as keyof ReceiptTemplateConfig;
                    return (
                      <label
                        key={opt.key}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          fontSize: '12px',
                          fontWeight: 600,
                          color: 'var(--text-secondary)',
                          cursor: 'pointer'
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(receiptConfig[k])}
                          onChange={(e) => updateReceiptField(k, e.target.checked as any)}
                        />
                        <span>{opt.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Footer / Return Policy Text</label>
              <textarea
                rows={2}
                className="form-input"
                style={{ resize: 'vertical' }}
                value={receiptFooter}
                onChange={(e) => setReceiptFooter(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  setReceiptConfig(
                    getLicenseDefaultReceiptConfig(
                      licensePayload?.business_type || storeVertical,
                      Array.isArray(licensePayload?.features) ? licensePayload.features : undefined
                    )
                  )
                }
              >
                <RotateCcw size={13} /> Reset to Recommended {VERTICAL_LABELS[activeBusinessVertical]} Template
              </button>
              <button
                type="button"
                className="btn-primary"
                style={{ padding: '10px 24px', fontWeight: 800 }}
                onClick={() =>
                  persistAllStoreSettings(
                    { markReceiptCustomized: true },
                    `Bill format saved for ${name || 'this business'} (${VERTICAL_LABELS[activeBusinessVertical]}).`
                  )
                }
              >
                <Save size={14} /> Save Format for Business
              </button>
            </div>
          </div>

          {/* Right Column: Live Variable-Size & Multi-Item Scrollable Preview */}
          <div style={{
            position: 'sticky',
            top: '0',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '12px',
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            maxHeight: 'calc(100vh - 140px)'
          }}>
            <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <div>
                <div style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-primary)' }}>
                  Live Bill Preview ({activePaperMm}mm)
                </div>
                <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                  {VERTICAL_LABELS[activeBusinessVertical]}
                </div>
              </div>

              <div style={{ display: 'flex', gap: '4px' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{
                    padding: '4px 9px',
                    fontSize: '10.5px',
                    borderColor: !previewMultiItems ? 'var(--accent-indigo)' : undefined,
                    color: !previewMultiItems ? 'var(--accent-text)' : undefined
                  }}
                  onClick={() => setPreviewMultiItems(false)}
                >
                  1 Item
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{
                    padding: '4px 9px',
                    fontSize: '10.5px',
                    borderColor: previewMultiItems ? 'var(--accent-indigo)' : undefined,
                    color: previewMultiItems ? 'var(--accent-text)' : undefined
                  }}
                  onClick={() => setPreviewMultiItems(true)}
                >
                  Multi-Item ({previewSaleData.items.length})
                </button>
              </div>
            </div>

            {/* Pure Block Scroll Container so Multi-Item & Variable-Size Bills NEVER Clip */}
            <div style={{
              flex: '1 1 auto',
              minHeight: 0,
              overflowY: 'auto',
              overflowX: 'auto',
              padding: '12px 8px 20px 8px',
              backgroundColor: 'var(--bg-surface)',
              borderRadius: '8px',
              border: '1px solid var(--border-subtle)'
            }}>
              <ReceiptPaperView
                config={receiptConfig}
                businessVertical={activeBusinessVertical}
                storeInfo={{
                  name,
                  receiptHeader,
                  receiptFooter,
                  address,
                  city,
                  phone,
                  taxRegistrationNumber
                }}
                sale={previewSaleData}
              />
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================
          4. APPEARANCE & WINDOWS STARTUP
          ======================================================================== */}
      {activeSection === 'APPEARANCE' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '24px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
              <Palette size={17} color="var(--accent-indigo)" />
              <h4 style={{ fontSize: '14px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                Terminal Appearance & Color Theme
              </h4>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
              Choose the visual environment calibrated for your checkout counter lighting conditions. All cards, charts, modals, and tables adapt dynamically.
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '10px' }}>
              {THEME_OPTIONS.map((theme) => {
                const isSelected = selectedTheme === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => {
                      setSelectedTheme(theme.id);
                      applyTheme(theme.id);
                    }}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      padding: '14px 10px',
                      borderRadius: '10px',
                      border: isSelected ? '2px solid var(--accent-indigo)' : '1px solid var(--border-subtle)',
                      backgroundColor: isSelected ? 'var(--bg-surface-elevated)' : 'var(--bg-surface)',
                      cursor: 'pointer',
                      position: 'relative',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div
                      style={{
                        width: '34px',
                        height: '34px',
                        borderRadius: '50%',
                        backgroundColor: theme.previewBg,
                        border: `2px solid ${theme.previewAccent}`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: '8px',
                        boxShadow: '0 2px 8px rgba(0,0,0,0.2)'
                      }}
                    >
                      <span style={{ color: theme.previewAccent }}>{theme.icon}</span>
                    </div>
                    <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-primary)', textAlign: 'center' }}>
                      {theme.name}
                    </div>
                    <div style={{ fontSize: '9.5px', color: 'var(--text-muted)', textAlign: 'center', marginTop: '2px' }}>
                      {theme.category}
                    </div>
                    {isSelected && (
                      <div style={{ position: 'absolute', top: '7px', right: '7px' }}>
                        <Check size={13} color="var(--accent-indigo)" />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '22px 24px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
              <Monitor size={17} color="var(--accent-cyan)" />
              <h4 style={{ fontSize: '14px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                Desktop Startup & Counter Kiosk Behavior
              </h4>
            </div>

            <label style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '16px',
              padding: '14px 16px',
              borderRadius: '10px',
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-subtle)',
              cursor: 'pointer'
            }}>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-primary)' }}>
                  Start Billmate POS automatically with Windows
                </div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', marginTop: '3px' }}>
                  Automatically launches the POS terminal when the counter PC boots into Windows so cashiers are immediately ready to check out customers.
                </div>
              </div>
              <input
                type="checkbox"
                checked={openAtLogin}
                onChange={(e) => handleToggleOpenAtLogin(e.target.checked)}
                style={{ width: '18px', height: '18px', cursor: 'pointer' }}
              />
            </label>
          </div>
        </div>
      )}

      {/* ========================================================================
          5. DATA BACKUP & RECOVERY
          ======================================================================== */}
      {activeSection === 'BACKUPS' && (
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Database size={18} color="var(--accent-emerald)" />
                <h3 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                  Encrypted Database Snapshots & License-Isolated Recovery
                </h3>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '4px 0 0' }}>
                All snapshots are AES-256-GCM encrypted, cryptographically bound to this business license, and automatically created before updates or restores.
              </p>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button type="button" className="btn-primary" disabled={isBackupBusy} onClick={handleCreateSnapshot}>
                <RefreshCw size={14} />
                <span>Create Snapshot Now</span>
              </button>
              <button type="button" className="btn-secondary" disabled={isBackupBusy} onClick={handleExportBackupFile}>
                <Lock size={14} />
                <span>Export Encrypted (.bmtbak)</span>
              </button>
              <button type="button" className="btn-secondary" disabled={isBackupBusy} onClick={handleImportRestoreFile}>
                <Upload size={14} />
                <span>Import Encrypted (.bmtbak)</span>
              </button>
            </div>
          </div>

          {/* Security & License Isolation Callout */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
            gap: '10px',
            padding: '12px 14px',
            borderRadius: '10px',
            backgroundColor: 'var(--bg-surface-elevated)',
            border: '1px solid var(--border-subtle)',
            fontSize: '11.5px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--text-secondary)' }}>
              <ShieldCheck size={15} color="var(--accent-emerald)" />
              <div>
                <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>AES-256-GCM + DPAPI Vault</div>
                <div>Tamper-authenticated storage</div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--text-secondary)' }}>
              <KeyRound size={15} color="var(--accent-indigo)" />
              <div>
                <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>Isolated Business Scope</div>
                <div className="mono" style={{ fontSize: '10.5px' }}>
                  {licensePayload?.business_name || name || 'Authorized Business'} ({licensePayload?.license_id ? `${String(licensePayload.license_id).slice(0, 14)}...` : 'Active License'})
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--text-secondary)' }}>
              <Lock size={15} color="var(--accent-cyan)" />
              <div>
                <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>Password-Protected Exports</div>
                <div>scrypt KDF + ownership verification</div>
              </div>
            </div>
          </div>

          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Snapshot Archive</th>
                  <th>Reason / Trigger</th>
                  <th>Protection</th>
                  <th>App Version</th>
                  <th style={{ textAlign: 'right' }}>Size</th>
                  <th>Created At</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {backups.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '28px', color: 'var(--text-muted)' }}>
                      No local backup snapshots created for this business license yet. Click "Create Snapshot Now" to save an encrypted point-in-time recovery snapshot.
                    </td>
                  </tr>
                ) : (
                  backups.map((b) => (
                    <tr key={b.id}>
                      <td className="mono" style={{ fontSize: '11.5px', fontWeight: 700 }}>{b.fileName}</td>
                      <td>
                        <span className="badge badge-info">{b.reason}</span>
                      </td>
                      <td>
                        <span className="badge badge-success" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <Lock size={10} /> {b.encrypted === false ? 'VERIFIED' : 'AES-256-GCM'}
                        </span>
                      </td>
                      <td className="mono">v{b.appVersion}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{formatBytes(b.sizeBytes)}</td>
                      <td className="mono" style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                        {new Date(b.createdAt).toLocaleString()}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: '4px 10px', fontSize: '11px' }}
                          onClick={() => setConfirmRestoreTarget(b)}
                        >
                          <RotateCcw size={12} /> Restore
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================================
          6. SOFTWARE UPDATES & ABOUT
          ======================================================================== */}
      {activeSection === 'UPDATES' && (
        <AboutAndUpdatesModal embedded licensePayload={licensePayload} />
      )}

      {showExportPasswordModal && (
        <div className="modal-overlay" style={{ zIndex: 9850 }}>
          <div className="modal-content" style={{ maxWidth: '480px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Lock size={16} color="var(--accent-indigo)" />
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>Export Password-Encrypted Backup</h3>
              </div>
              <button type="button" onClick={() => setShowExportPasswordModal(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex' }}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={executeEncryptedExport} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Set an encryption password (minimum 8 characters) for this backup archive (<span className="mono">.bmtbak</span>). The archive is encrypted with <strong>scrypt + AES-256-GCM</strong> and cryptographically bound to <strong>{licensePayload?.business_name || name || 'this business license'}</strong>.
              </p>

              {exportModalError && (
                <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.35)', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <AlertTriangle size={14} />
                  <span>{exportModalError}</span>
                </div>
              )}

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Export Encryption Password *</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  autoFocus
                  placeholder="Minimum 8 characters"
                  className="form-input"
                  value={exportPassword}
                  onChange={(e) => setExportPassword(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Confirm Encryption Password *</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  placeholder="Re-enter password"
                  className="form-input"
                  value={exportPasswordConfirm}
                  onChange={(e) => setExportPasswordConfirm(e.target.value)}
                />
              </div>

              <div className="modal-footer" style={{ padding: 0, marginTop: '6px' }}>
                <button type="button" className="btn-secondary" onClick={() => setShowExportPasswordModal(false)}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={isBackupBusy}>
                  <Lock size={13} />
                  <span>{isBackupBusy ? 'Encrypting...' : 'Choose Destination & Export'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showImportPasswordModal && pendingImportFile && (
        <div className="modal-overlay" style={{ zIndex: 9850 }}>
          <div className="modal-content" style={{ maxWidth: '500px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldCheck size={16} color="var(--accent-emerald)" />
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>Verify & Import Encrypted Backup</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowImportPasswordModal(false);
                  setPendingImportFile(null);
                  setImportPassword('');
                }}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex' }}
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={executeEncryptedImport} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)', fontSize: '11.5px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div><strong>Selected Archive:</strong> <span className="mono">{pendingImportFile.fileName}</span></div>
                {pendingImportFile.sizeBytes ? <div><strong>Archive Size:</strong> <span className="mono">{formatBytes(pendingImportFile.sizeBytes)}</span></div> : null}
                {pendingImportFile.headerPreview?.createdAt ? (
                  <div><strong>Exported At:</strong> <span className="mono">{new Date(pendingImportFile.headerPreview.createdAt).toLocaleString()}</span></div>
                ) : null}
              </div>

              <p style={{ margin: 0, fontSize: '11.5px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Billmate POS will verify the password, AES-256-GCM integrity tag, schema compatibility, and matching license ownership before creating a pre-restore safety snapshot. Unauthorized or tampered files are rejected and reported to the Licensing Authority.
              </p>

              {importModalError && (
                <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.35)', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                  <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '1px' }} />
                  <span>{importModalError}</span>
                </div>
              )}

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Backup Decryption Password *</label>
                <input
                  type="password"
                  required
                  autoFocus
                  placeholder="Enter export password"
                  className="form-input"
                  value={importPassword}
                  onChange={(e) => setImportPassword(e.target.value)}
                />
              </div>

              <div className="modal-footer" style={{ padding: 0, marginTop: '6px' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setShowImportPasswordModal(false);
                    setPendingImportFile(null);
                    setImportPassword('');
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={isBackupBusy}>
                  <RotateCcw size={13} />
                  <span>{isBackupBusy ? 'Verifying & Restoring...' : 'Verify & Restore Backup'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmRestoreTarget && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '460px' }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>Confirm Database Rollback</h3>
              <button type="button" onClick={() => setConfirmRestoreTarget(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex' }}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ marginTop: 0, fontSize: '12.5px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Restore local POS database to snapshot <strong className="mono">{confirmRestoreTarget.fileName}</strong>?
                Billmate POS will automatically save a pre-restore safety backup of your current state first so nothing is lost.
              </p>
              <div className="modal-footer" style={{ padding: 0, marginTop: '14px' }}>
                <button type="button" className="btn-secondary" onClick={() => setConfirmRestoreTarget(null)}>Cancel</button>
                <button type="button" className="btn-primary" disabled={isBackupBusy} onClick={executeRestoreSnapshot}>
                  {isBackupBusy ? 'Restoring...' : 'Restore Snapshot'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

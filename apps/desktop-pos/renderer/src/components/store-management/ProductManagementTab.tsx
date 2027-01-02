import React, { useState, useEffect, useMemo } from 'react';
import {
  Package,
  Search,
  Plus,
  Edit,
  X,
  Barcode,
  Scan,
  Pill,
  Layers,
  Palette,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  Zap,
  Check,
  Scale,
  Tag,
  FileSpreadsheet,
  Printer,
  Calendar,
  Trash2,
  Cpu,
  ShieldCheck
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import {
  BUSINESS_TYPE_DISPLAY_LABELS,
  EntitlementService,
  resolveBusinessTypeFromFeatures
} from '../../services/entitlement.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import {
  generateValidEan13Barcode,
  renderBarcodeSvgMarkup
} from '../../../../../../packages/domain/src/barcode-svg.ts';
import { useBarcodeScannerGun } from '../../hooks/useBarcodeScannerGun.ts';
import { BulkBarcodeScanModal } from './BulkBarcodeScanModal.tsx';
import { BulkFileImportModal } from './BulkFileImportModal.tsx';
import { BarcodeStickerPrintModal, type StickerProductInput } from './BarcodeStickerPrintModal.tsx';
import {
  BOUTIQUE_FABRICS,
  ColorSwatch,
  STANDARD_SIZE_GROUPS,
  addCustomColor,
  getAllPaletteColors,
  removeCustomColor,
  resolveColorHex
} from '../../utils/boutique-colors.ts';

interface ProductManagementTabProps {
  user?: any;
  storeId?: string;
  licensePayload?: any;
  onNavigateToPharmacy?: () => void;
}

type SizeGroupKey = keyof typeof STANDARD_SIZE_GROUPS;

type ComputerHardwareItemType =
  | 'LAPTOP'
  | 'DESKTOP'
  | 'GPU'
  | 'MONITOR'
  | 'STORAGE_RAM'
  | 'COMPONENT'
  | 'ACCESSORY';

interface StructuredHardwareSpecs {
  itemType: ComputerHardwareItemType;
  brand: string;
  condition: string;
  cpu: string;
  ram: string;
  storage: string;
  gpu: string;
  display: string;
  extras: string;
}

const HW_SPEC_MARKER = '__BM_HW_SPECS__:';

const BRAND_PRESETS_BY_BIZ: Record<string, string[]> = {
  computer_laptop: ['Lenovo', 'HP', 'Dell', 'Apple', 'ASUS', 'MSI', 'Acer', 'NVIDIA', 'AMD', 'Samsung', 'Kingston', 'Corsair'],
  electronics_appliances: ['Gree', 'Haier', 'Dawlance', 'PEL', 'TCL', 'Samsung', 'LG', 'Kenwood', 'Orient'],
  electrical_sanitary: ['Pakistan Cables', 'Fast Cables', 'Schneider', 'ABB', 'Popular Pipes', 'Master', 'Faisal', 'Sonex'],
  solar_inverter: ['Jinko', 'Longi', 'Canadian Solar', 'JA Solar', 'Inverex', 'GoodWe', 'Solis', 'Growatt', 'Narada', 'Pylontech']
};

function inferHardwareTypeFromCategoryName(catName: string): ComputerHardwareItemType {
  const low = (catName || '').toLowerCase();
  if (low.includes('laptop') || low.includes('notebook')) return 'LAPTOP';
  if (low.includes('desktop') || low.includes('workstation')) return 'DESKTOP';
  if (low.includes('gpu') || low.includes('graphic')) return 'GPU';
  if (low.includes('monitor') || low.includes('display')) return 'MONITOR';
  if (low.includes('ram') || low.includes('ssd') || low.includes('storage')) return 'STORAGE_RAM';
  if (low.includes('cpu') || low.includes('board')) return 'COMPONENT';
  if (low.includes('peripheral') || low.includes('accessor')) return 'ACCESSORY';
  return 'LAPTOP';
}

function composeStructuredTechnicalSpecs(bizType: string, s: StructuredHardwareSpecs, manualFallback: string): string {
  const parts: string[] = [];
  if (s.brand.trim()) parts.push(s.brand.trim());
  if (bizType === 'computer_laptop') {
    if (s.condition.trim()) parts.push(s.condition.trim());
    if (s.cpu.trim()) parts.push(s.cpu.trim());
    if (s.ram.trim()) parts.push(s.ram.trim());
    if (s.storage.trim()) parts.push(s.storage.trim());
    if (s.gpu.trim()) parts.push(s.gpu.trim());
    if (s.display.trim()) parts.push(s.display.trim());
    if (s.extras.trim()) parts.push(s.extras.trim());
  } else {
    if (s.cpu.trim()) parts.push(s.cpu.trim());
    if (s.ram.trim()) parts.push(s.ram.trim());
    if (s.storage.trim()) parts.push(s.storage.trim());
    if (s.extras.trim()) parts.push(s.extras.trim());
  }
  return parts.length > 0 ? parts.join(' • ') : manualFallback.trim();
}

function parseStructuredSpecsFromDescription(desc?: string | null): StructuredHardwareSpecs | null {
  if (!desc || !desc.includes(HW_SPEC_MARKER)) return null;
  const idx = desc.indexOf(HW_SPEC_MARKER);
  const rawJson = desc.slice(idx + HW_SPEC_MARKER.length).trim();
  try {
    const parsed = JSON.parse(rawJson);
    if (parsed && typeof parsed === 'object') {
      return {
        itemType: parsed.itemType || 'LAPTOP',
        brand: parsed.brand || '',
        condition: parsed.condition || 'Brand New (Box Pack)',
        cpu: parsed.cpu || '',
        ram: parsed.ram || '',
        storage: parsed.storage || '',
        gpu: parsed.gpu || '',
        display: parsed.display || '',
        extras: parsed.extras || ''
      };
    }
  } catch {
    // Fallback to plain technicalSpecs
  }
  return null;
}

interface MedicineVariantDraft {
  id?: string;
  key: string;
  dosageForm: string;
  strength: string;
  packSize: string;
  batchNumber: string;
  expiryDate: string;
  costPriceRupees: number;
  sellingPriceRupees: number;
  currentStock: number;
  sku: string;
  barcode: string;
}

function comboKey(size: string, color: string): string {
  return `${size.trim()}|||${color.trim()}`;
}

export const ProductManagementTab: React.FC<ProductManagementTabProps> = ({
  user,
  storeId,
  licensePayload,
  onNavigateToPharmacy
}) => {
  const activeStoreId = storeId || user?.storeId;
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [brands, setBrands] = useState<any[]>([]);
  const [taxRates, setTaxRates] = useState<any[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  // Quick Barcode Scan State (Scanner Gun support)
  const [quickScanInput, setQuickScanInput] = useState('');
  const [quickScanNotice, setQuickScanNotice] = useState<string | null>(null);

  // Edit / Add Modal + Bulk Scanner & Bulk File Import + Barcode Sticker Print Modals
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isBulkScanOpen, setIsBulkScanOpen] = useState(false);
  const [bulkScanSeedBarcode, setBulkScanSeedBarcode] = useState<string | null>(null);
  const [isBulkImportOpen, setIsBulkImportOpen] = useState(false);
  const [stickerModalProducts, setStickerModalProducts] = useState<StickerProductInput[] | null>(null);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [generatingRowId, setGeneratingRowId] = useState<string | null>(null);
  const [storeDisplayName, setStoreDisplayName] = useState<string>('');
  const [editingProduct, setEditingProduct] = useState<any | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Strict License Vertical Flags
  const isPharmacyLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'pharmacy');
  const isGroceryLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'grocery');
  const isBoutiqueLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'boutique');
  const isRestaurantLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'restaurant');
  const isTradeLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'trade_electronics');
  const activeBusinessType = resolveBusinessTypeFromFeatures(licensePayload?.features, licensePayload?.business_type);
  const canViewCostPrice = EntitlementService.canViewCostPrice(user);
  const isGeneralRetail =
    !isPharmacyLicensed &&
    !isGroceryLicensed &&
    !isBoutiqueLicensed &&
    !isRestaurantLicensed &&
    !isTradeLicensed;

  // Core Form State
  const [name, setName] = useState('');
  const [urduName, setUrduName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [brandId, setBrandId] = useState('');
  const [taxRateId, setTaxRateId] = useState('');
  const [unit, setUnit] = useState<string>('PIECE');
  const [costPriceRupees, setCostPriceRupees] = useState<number>(0);
  const [sellingPriceRupees, setSellingPriceRupees] = useState<number>(0);
  const [initialStock, setInitialStock] = useState<number>(0);
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(10);

  // Boutique Apparel, Custom Colours & Per-Combination Matrix State
  const [fabric, setFabric] = useState<string>('100% Egyptian Cotton');
  const [useVariantMatrix, setUseVariantMatrix] = useState<boolean>(false);
  const [sizeGroup, setSizeGroup] = useState<SizeGroupKey>('ALPHA');
  const [customSizes, setCustomSizes] = useState<string[]>([]);
  const [newSizeInput, setNewSizeInput] = useState<string>('');
  const [selectedSizes, setSelectedSizes] = useState<string[]>(['S', 'M', 'L']);
  const [paletteColors, setPaletteColors] = useState<ColorSwatch[]>(() => getAllPaletteColors(activeStoreId));
  const [selectedColors, setSelectedColors] = useState<string[]>(['Jet Black', 'Crisp White']);
  const [customColorName, setCustomColorName] = useState<string>('');
  const [customColorHex, setCustomColorHex] = useState<string>('#c084fc');
  // Per-(Size, Colour) stock map: missing or 0 => Out of Stock!
  const [combinationStockMap, setCombinationStockMap] = useState<Record<string, number>>({});
  const [existingVariantMetaMap, setExistingVariantMetaMap] = useState<Record<string, { id?: string; sku?: string; barcode?: string }>>({});
  // Quick individual combination adder ("Small / Black = 5")
  const [quickComboSize, setQuickComboSize] = useState<string>('S');
  const [quickComboColor, setQuickComboColor] = useState<string>('Jet Black');
  const [quickComboQty, setQuickComboQty] = useState<number>(5);
  const [matrixFillQty, setMatrixFillQty] = useState<number>(5);

  // Pharmacy-only state (strictly gated by isPharmacyLicensed)
  const [isMedicineProduct, setIsMedicineProduct] = useState(false);
  const [genericFormula, setGenericFormula] = useState('');
  const [strength, setStrength] = useState('');
  const [dosageForm, setDosageForm] = useState('Tablets');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [requiresPrescription, setRequiresPrescription] = useState(false);
  const [isControlledMedicine, setIsControlledMedicine] = useState(false);
  const [rackLocation, setRackLocation] = useState('');
  const [nearExpiryDiscountPct, setNearExpiryDiscountPct] = useState<number>(0);
  const [showMedicineDetails, setShowMedicineDetails] = useState(true);
  const [useMedicineVariants, setUseMedicineVariants] = useState<boolean>(false);
  const [medicineVariants, setMedicineVariants] = useState<MedicineVariantDraft[]>([]);

  // Grocery, Trade & General Retail fields
  const [isWeighingScale, setIsWeighingScale] = useState(false);
  const [trackProductExpiry, setTrackProductExpiry] = useState<boolean>(false);
  const [wholesalePriceRupees, setWholesalePriceRupees] = useState<number>(0);
  const [serialTrackingEnabled, setSerialTrackingEnabled] = useState<boolean>(false);
  const [warrantyDays, setWarrantyDays] = useState<number>(0);
  const [modelNumber, setModelNumber] = useState<string>('');
  const [technicalSpecs, setTechnicalSpecs] = useState<string>('');
  const [bundlePromo, setBundlePromo] = useState<string>('');
  const [bulkTier, setBulkTier] = useState<string>('');

  // Structured Hardware / Trade Specification State
  const [hwItemType, setHwItemType] = useState<ComputerHardwareItemType>('LAPTOP');
  const [hwBrand, setHwBrand] = useState<string>('');
  const [hwCondition, setHwCondition] = useState<string>('Brand New (Box Pack)');
  const [hwCpu, setHwCpu] = useState<string>('');
  const [hwRam, setHwRam] = useState<string>('');
  const [hwStorage, setHwStorage] = useState<string>('');
  const [hwGpu, setHwGpu] = useState<string>('');
  const [hwDisplay, setHwDisplay] = useState<string>('');
  const [hwExtras, setHwExtras] = useState<string>('');
  const [initialUnitPlacement, setInitialUnitPlacement] = useState<'ON_DISPLAY' | 'IN_STOCK'>('ON_DISPLAY');
  const [initialSerialsInput, setInitialSerialsInput] = useState<string>('');

  const [isLoading, setIsLoading] = useState(false);

  // New Category inline creation state
  const [isAddingCategory, setIsAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [isCreatingCategory, setIsCreatingCategory] = useState(false);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [prods, cats, brds, txs, st] = await Promise.all([
        POSBridge.products.listAll({
          storeId: activeStoreId,
          search: searchQuery,
          categoryId: selectedCategory,
          lowStockOnly
        }),
        (POSBridge.products.getCategories as any)(activeStoreId),
        (POSBridge.products.getBrands as any)(activeStoreId),
        (POSBridge.products.getTaxRates as any)(activeStoreId),
        POSBridge.settings.get(activeStoreId).catch(() => null)
      ]);
      setProducts(prods);
      setSelectedProductIds((prev) => {
        if (prev.length === 0) return prev;
        const valid = new Set(prods.map((p: any) => p.id));
        return prev.filter((id) => valid.has(id));
      });
      if (st?.name) setStoreDisplayName(st.name);
      setCategories(cats);
      setBrands(brds);
      setTaxRates(txs);
      const allVars = prods.flatMap((p: any) => p.variants || []);
      setPaletteColors(getAllPaletteColors(activeStoreId, allVars));
      if (cats.length > 0 && !categoryId) setCategoryId(cats[0].id);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    window.addEventListener('billmate:sync-replicated', loadData);
    return () => window.removeEventListener('billmate:sync-replicated', loadData);
  }, [searchQuery, selectedCategory, lowStockOnly, activeStoreId]);

  const handleCreateCategory = async () => {
    if (!newCategoryName.trim()) return;
    setIsCreatingCategory(true);
    setFormError(null);
    try {
      const res = await POSBridge.products.createCategory({
        storeId: activeStoreId,
        name: newCategoryName.trim(),
        code: newCategoryName.trim().toUpperCase().slice(0, 4)
      });
      const created = res?.data || res;
      const refreshedCats = await (POSBridge.products.getCategories as any)(activeStoreId);
      setCategories(refreshedCats);
      if (created?.id) {
        setCategoryId(created.id);
      } else if (refreshedCats.length > 0) {
        setCategoryId(refreshedCats[refreshedCats.length - 1].id);
      }
      setNewCategoryName('');
      setIsAddingCategory(false);
    } catch (err: any) {
      setFormError(`Error creating category: ${err.message}`);
    } finally {
      setIsCreatingCategory(false);
    }
  };

  const routeScannedBarcodeInProductMgmt = async (rawCode: string) => {
    const code = (rawCode || '').trim();
    if (!code) return;

    const matchedInDb =
      (await POSBridge.products.lookupBarcode(code, activeStoreId)) ||
      products.find((p) => p.barcode === code || p.sku?.toUpperCase() === code.toUpperCase());

    if (matchedInDb) {
      const fullProduct =
        (matchedInDb.id ? await POSBridge.products.getById(matchedInDb.id) : null) || matchedInDb;
      setQuickScanNotice(`Existing barcode "${code}" matched "${fullProduct.name}". Opening product editor.`);
      setTimeout(() => setQuickScanNotice(null), 4000);
      setQuickScanInput('');
      handleOpenEdit(fullProduct);
    } else {
      setQuickScanNotice(`Captured new barcode "${code}" — opened Bulk Barcode Scan Queue for continuous scanning.`);
      setTimeout(() => setQuickScanNotice(null), 4000);
      setQuickScanInput('');
      setBulkScanSeedBarcode(code);
      setIsBulkScanOpen(true);
    }
  };

  // Hands-free USB / Bluetooth HID barcode gun listener on Product Management screen
  useBarcodeScannerGun({
    enabled: !isModalOpen && !isBulkScanOpen && !isBulkImportOpen && !stickerModalProducts,
    interceptHardwareBurstInInputs: false,
    onScan: (scannedCode) => {
      routeScannedBarcodeInProductMgmt(scannedCode);
    }
  });

  const handleQuickBarcodeScan = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = quickScanInput.trim();
    if (!code) return;
    await routeScannedBarcodeInProductMgmt(code);
  };

  const generateRandomBarcode = () => {
    return generateValidEan13Barcode('8964');
  };

  const handleRequestUniqueBarcode = async () => {
    try {
      const res = await POSBridge.products.generateBarcode(activeStoreId);
      if (res?.success && res.barcode) {
        setBarcode(res.barcode);
        return;
      }
    } catch {
      /* fallback */
    }
    setBarcode(generateRandomBarcode());
  };

  const handleAssignBarcodeOnRow = async (p: any) => {
    setGeneratingRowId(p.id);
    try {
      const res = await POSBridge.products.assignGeneratedBarcode(p.id, activeStoreId);
      if (res?.success && res.barcode) {
        setQuickScanNotice(`Generated & linked unique EAN-13 barcode ${res.barcode} for "${p.name}".`);
        setTimeout(() => setQuickScanNotice(null), 4000);
        await loadData();
      }
    } finally {
      setGeneratingRowId(null);
    }
  };

  type SellingWeightMode = 'UNIT' | '1KG' | '500G' | 'CUSTOM_WEIGHT';
  const currentWeightMode: SellingWeightMode = isWeighingScale
    ? 'CUSTOM_WEIGHT'
    : unit === 'KG'
      ? '1KG'
      : unit === '500G'
        ? '500G'
        : 'UNIT';

  const handleSelectWeightMode = (mode: SellingWeightMode) => {
    if (mode === 'UNIT') {
      setUnit('PIECE');
      setIsWeighingScale(false);
    } else if (mode === '1KG') {
      setUnit('KG');
      setIsWeighingScale(false);
    } else if (mode === '500G') {
      setUnit('500G');
      setIsWeighingScale(false);
    } else {
      setUnit('KG');
      setIsWeighingScale(true);
    }
  };

  const formatProductUnitBadge = (p: any): string => {
    if (p.isWeighingScale) return 'Custom Weight (kg)';
    const u = String(p.unit || 'PIECE').toUpperCase();
    if (u === 'KG') return '1 kg';
    if (u === '500G') return '500 g';
    if (u === 'PIECE') return 'Per Unit';
    return u;
  };

  const availableSizeChoices = useMemo(() => {
    const base = [...STANDARD_SIZE_GROUPS[sizeGroup]];
    const merged = new Set<string>([...base, ...customSizes, ...selectedSizes]);
    return Array.from(merged);
  }, [sizeGroup, customSizes, selectedSizes]);

  // Active stocked combinations summary
  const stockedCombinations = useMemo(() => {
    const entries: { size: string; color: string; qty: number; hex: string }[] = [];
    for (const sz of selectedSizes) {
      for (const col of selectedColors) {
        const key = comboKey(sz, col);
        const qty = Math.max(0, Number(combinationStockMap[key] || 0));
        if (qty > 0 || existingVariantMetaMap[key]?.id) {
          entries.push({
            size: sz,
            color: col,
            qty,
            hex: resolveColorHex(col, undefined, paletteColors)
          });
        }
      }
    }
    return entries;
  }, [selectedSizes, selectedColors, combinationStockMap, existingVariantMetaMap, paletteColors]);

  const totalVariantStock = useMemo(() => {
    let sum = 0;
    for (const sz of selectedSizes) {
      for (const col of selectedColors) {
        sum += Math.max(0, Number(combinationStockMap[comboKey(sz, col)] || 0));
      }
    }
    return sum;
  }, [selectedSizes, selectedColors, combinationStockMap]);

  const totalMedicineVariantStock = useMemo(
    () => medicineVariants.reduce((sum, v) => sum + Math.max(0, Number(v.currentStock || 0)), 0),
    [medicineVariants]
  );

  const createMedicineVariantDraft = (preset?: Partial<MedicineVariantDraft>, idxHint: number = medicineVariants.length + 1): MedicineVariantDraft => {
    const defaultExp = new Date();
    defaultExp.setMonth(defaultExp.getMonth() + 24);
    return {
      id: preset?.id,
      key: `mvar_${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${idxHint}`,
      dosageForm: preset?.dosageForm || 'Tablets',
      strength: preset?.strength || '500mg',
      packSize: preset?.packSize || '',
      batchNumber: preset?.batchNumber || `LOT-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`,
      expiryDate: preset?.expiryDate || expiryDate || defaultExp.toISOString().split('T')[0],
      costPriceRupees: preset?.costPriceRupees ?? (costPriceRupees || 100),
      sellingPriceRupees: preset?.sellingPriceRupees ?? (sellingPriceRupees || 150),
      currentStock: preset?.currentStock ?? 20,
      sku: preset?.sku || `${sku || 'MED'}-V${idxHint}`,
      barcode: preset?.barcode || generateRandomBarcode()
    };
  };

  const handleAddMedicineVariantRow = (preset?: Partial<MedicineVariantDraft>) => {
    setMedicineVariants((prev) => [...prev, createMedicineVariantDraft(preset, prev.length + 1)]);
  };

  const handleUpdateMedicineVariantRow = (key: string, patch: Partial<MedicineVariantDraft>) => {
    setMedicineVariants((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const handleRemoveMedicineVariantRow = (key: string) => {
    setMedicineVariants((prev) => prev.filter((row) => row.key !== key));
  };

  const handleAddCustomColor = () => {
    const clean = customColorName.trim();
    if (!clean) return;
    const updated = addCustomColor({ name: clean, hex: customColorHex }, activeStoreId);
    setPaletteColors(updated);
    if (!selectedColors.includes(clean)) {
      setSelectedColors((prev) => [...prev, clean]);
    }
    setQuickComboColor(clean);
    setCustomColorName('');
  };

  const handleDeleteCustomColor = (colName: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = removeCustomColor(colName, activeStoreId);
    setPaletteColors(updated);
    setSelectedColors((prev) => prev.filter((c) => c !== colName));
  };

  const handleAddCustomSize = () => {
    const clean = newSizeInput.trim();
    if (!clean) return;
    if (!customSizes.includes(clean)) {
      setCustomSizes((prev) => [...prev, clean]);
    }
    if (!selectedSizes.includes(clean)) {
      setSelectedSizes((prev) => [...prev, clean]);
    }
    setQuickComboSize(clean);
    setNewSizeInput('');
  };

  const toggleSizeSelection = (sz: string) => {
    setSelectedSizes((prev) =>
      prev.includes(sz) ? prev.filter((s) => s !== sz) : [...prev, sz]
    );
  };

  const toggleColorSelection = (colName: string) => {
    setSelectedColors((prev) =>
      prev.includes(colName) ? prev.filter((c) => c !== colName) : [...prev, colName]
    );
  };

  const setCellQty = (sz: string, col: string, qty: number) => {
    const clamped = Math.max(0, Math.floor(Number(qty) || 0));
    setCombinationStockMap((prev) => ({
      ...prev,
      [comboKey(sz, col)]: clamped
    }));
  };

  const handleQuickAddCombination = () => {
    const sz = quickComboSize.trim();
    const col = quickComboColor.trim();
    if (!sz || !col) return;
    if (!selectedSizes.includes(sz)) {
      setSelectedSizes((prev) => [...prev, sz]);
    }
    if (!selectedColors.includes(col)) {
      setSelectedColors((prev) => [...prev, col]);
    }
    setCellQty(sz, col, Math.max(0, quickComboQty));
  };

  const handleFillSelectedMatrix = (qty: number) => {
    const next = { ...combinationStockMap };
    for (const sz of selectedSizes) {
      for (const col of selectedColors) {
        next[comboKey(sz, col)] = Math.max(0, qty);
      }
    }
    setCombinationStockMap(next);
  };

  const handleOpenAdd = (scannedBarcode?: string) => {
    setEditingProduct(null);
    setFormError(null);
    setName('');
    setUrduName('');
    setBarcode(scannedBarcode || generateRandomBarcode());
    if (!scannedBarcode) {
      POSBridge.products.generateBarcode(activeStoreId).then((res) => {
        if (res?.success && res.barcode) setBarcode(res.barcode);
      }).catch(() => {});
    }
    setSku(`SKU-${Date.now().toString().slice(-6)}`);
    setCostPriceRupees(activeBusinessType === 'computer_laptop' ? 85000 : isBoutiqueLicensed ? 1800 : 100);
    setSellingPriceRupees(activeBusinessType === 'computer_laptop' ? 98000 : isBoutiqueLicensed ? 2800 : 150);
    setInitialStock(activeBusinessType === 'computer_laptop' ? 1 : isTradeLicensed ? 5 : 20);
    setLowStockThreshold(activeBusinessType === 'computer_laptop' ? 2 : 10);
    setTaxRateId('');
    setUnit('PIECE');
    setIsWeighingScale(false);

    // Boutique defaults
    setFabric('100% Egyptian Cotton');
    setUseVariantMatrix(isBoutiqueLicensed);
    setSizeGroup('ALPHA');
    setSelectedSizes(['S', 'M', 'L']);
    setSelectedColors(['Jet Black', 'Crisp White']);
    setCombinationStockMap({});
    setExistingVariantMetaMap({});
    setQuickComboSize('S');
    setQuickComboColor('Jet Black');
    setQuickComboQty(5);
    setPaletteColors(getAllPaletteColors(activeStoreId, products.flatMap((p) => p.variants || [])));

    // Pharmacy & Perishable Expiry defaults
    setIsMedicineProduct(isPharmacyLicensed);
    setTrackProductExpiry(isPharmacyLicensed);
    setIsControlledMedicine(false);
    setGenericFormula('');
    setStrength('');
    setDosageForm('Tablets');
    setBatchNumber(`LOT-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`);
    const futureExp = new Date();
    futureExp.setMonth(futureExp.getMonth() + (isPharmacyLicensed ? 24 : 6));
    setExpiryDate(futureExp.toISOString().split('T')[0]);
    setRequiresPrescription(false);
    setRackLocation('');
    setNearExpiryDiscountPct(0);
    setShowMedicineDetails(isPharmacyLicensed);
    setUseMedicineVariants(false);
    setMedicineVariants([
      createMedicineVariantDraft({ dosageForm: 'Tablets', strength: '500mg', expiryDate: futureExp.toISOString().split('T')[0] }, 1),
      createMedicineVariantDraft({ dosageForm: 'Syrup', strength: '120mg/5ml', packSize: '60ml', expiryDate: futureExp.toISOString().split('T')[0] }, 2)
    ]);

    // Grocery, Trade & General Retail defaults
    setWholesalePriceRupees(0);
    setSerialTrackingEnabled(
      activeBusinessType === 'computer_laptop' ||
      activeBusinessType === 'electronics_appliances' ||
      activeBusinessType === 'solar_inverter'
    );
    setWarrantyDays(isTradeLicensed ? 365 : 0);
    setModelNumber('');
    setTechnicalSpecs('');
    setHwItemType(categories[0] ? inferHardwareTypeFromCategoryName(categories[0].name) : 'LAPTOP');
    setHwBrand('');
    setHwCondition('Brand New (Box Pack)');
    setHwCpu('');
    setHwRam('');
    setHwStorage('');
    setHwGpu('');
    setHwDisplay('');
    setHwExtras('');
    setInitialUnitPlacement('ON_DISPLAY');
    setInitialSerialsInput('');
    setBundlePromo('');
    setBulkTier('');

    if (categories.length > 0) {
      setCategoryId(categories[0].id);
    }
    setIsAddingCategory(false);
    setNewCategoryName('');
    setIsModalOpen(true);
  };

  const handleOpenEdit = (p: any) => {
    setEditingProduct(p);
    setFormError(null);
    setName(p.name);
    setUrduName(p.urduName || '');
    setSku(p.sku);
    setBarcode(p.barcode);
    setCategoryId(p.categoryId || (categories[0]?.id ?? ''));
    setBrandId(p.brandId || '');
    setTaxRateId(p.taxRateId || '');
    setUnit(p.unit || 'PIECE');
    setCostPriceRupees(Money.toRupees(p.costPriceCents));
    setSellingPriceRupees(Money.toRupees(p.sellingPriceCents));
    setInitialStock(p.currentStock || 0);
    setLowStockThreshold(p.lowStockThreshold || 10);
    setIsWeighingScale(Boolean(p.isWeighingScale));

    // Hydrate Boutique variants OR Pharmacy medicine strength/form variants
    const prodVars: any[] = Array.isArray(p.variants) ? p.variants : [];
    const updatedPalette = getAllPaletteColors(activeStoreId, prodVars);
    setPaletteColors(updatedPalette);
    setFabric(p.fabric || '100% Egyptian Cotton');
    const hasVarItems = prodVars.length > 0;
    const isPharmacyVarProduct =
      isPharmacyLicensed &&
      hasVarItems &&
      prodVars.some((v) => v.dosageForm || v.strength || v.expiryDate || (!v.size && !v.color));

    setUseVariantMatrix(isBoutiqueLicensed && hasVarItems);
    setUseMedicineVariants(isPharmacyVarProduct);

    if (isPharmacyVarProduct) {
      setMedicineVariants(
        prodVars.map((v, idx) => ({
          id: v.id,
          key: `mvar_existing_${v.id || idx}`,
          dosageForm: v.dosageForm || 'Tablets',
          strength: v.strength || v.variantName || '',
          packSize: v.packSize || '',
          batchNumber: v.batchNumber || `LOT-${v.sku || p.sku}`,
          expiryDate: v.expiryDate ? String(v.expiryDate).split('T')[0] : '',
          costPriceRupees: Money.toRupees(v.costPriceCents ?? p.costPriceCents ?? 0),
          sellingPriceRupees: Money.toRupees(v.sellingPriceCents ?? p.sellingPriceCents ?? 0),
          currentStock: Math.max(0, Number(v.currentStock ?? 0)),
          sku: v.sku || `${p.sku}-V${idx + 1}`,
          barcode: v.barcode || generateRandomBarcode()
        }))
      );
    } else {
      const defExp = new Date();
      defExp.setMonth(defExp.getMonth() + 24);
      setMedicineVariants([
        createMedicineVariantDraft({ dosageForm: 'Tablets', strength: '500mg', expiryDate: defExp.toISOString().split('T')[0] }, 1)
      ]);
    }

    if (isBoutiqueLicensed && hasVarItems) {
      const sizesSet = new Set<string>();
      const colorsSet = new Set<string>();
      const stockMap: Record<string, number> = {};
      const metaMap: Record<string, { id?: string; sku?: string; barcode?: string }> = {};

      for (const v of prodVars) {
        const sz = (v.size || v.variantName?.split('/')[0]?.trim() || 'Standard').trim();
        const parts = (v.variantName || '').split('/');
        const col = (v.color || (parts.length > 1 ? parts[1].trim() : 'Standard')).trim();
        sizesSet.add(sz);
        colorsSet.add(col);
        const k = comboKey(sz, col);
        stockMap[k] = Math.max(0, Number(v.currentStock || 0));
        metaMap[k] = { id: v.id, sku: v.sku, barcode: v.barcode };
      }
      const sArr = Array.from(sizesSet);
      const cArr = Array.from(colorsSet);
      setSelectedSizes(sArr);
      setSelectedColors(cArr);
      setCombinationStockMap(stockMap);
      setExistingVariantMetaMap(metaMap);
      if (sArr[0]) setQuickComboSize(sArr[0]);
      if (cArr[0]) setQuickComboColor(cArr[0]);
    } else {
      setSelectedSizes(['S', 'M', 'L']);
      setSelectedColors(['Jet Black', 'Crisp White']);
      setCombinationStockMap({});
      setExistingVariantMetaMap({});
    }

    // Pharmacy details & universal perishable expiry hydration
    const hasExistingExpiry = Boolean((p.batches && p.batches.length > 0) || p.expiryDate || isPharmacyVarProduct);
    const isMed = isPharmacyLicensed && Boolean(p.isControlledMedicine || p.requiresPrescription || p.genericFormula || hasExistingExpiry);
    setIsMedicineProduct(isMed);
    setTrackProductExpiry(isPharmacyLicensed ? isMed : hasExistingExpiry);
    setIsControlledMedicine(Boolean(p.isControlledMedicine));
    setGenericFormula(p.genericFormula || '');
    setStrength(p.strength || '');
    setDosageForm(p.dosageForm || 'Tablets');
    if (p.batches && p.batches.length > 0) {
      setBatchNumber(p.batches[0].batchNumber || '');
      setExpiryDate(p.batches[0].expiryDate ? p.batches[0].expiryDate.split('T')[0] : '');
    } else if (p.expiryDate) {
      setBatchNumber(`LOT-${p.sku || 'ITEM'}`);
      setExpiryDate(String(p.expiryDate).split('T')[0]);
    } else {
      setBatchNumber(`LOT-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`);
      const futureExp = new Date();
      futureExp.setMonth(futureExp.getMonth() + (isPharmacyLicensed ? 24 : 6));
      setExpiryDate(futureExp.toISOString().split('T')[0]);
    }
    setRequiresPrescription(Boolean(p.requiresPrescription || p.isControlledMedicine));
    setRackLocation(p.rackLocation || '');
    setNearExpiryDiscountPct(p.nearExpiryDiscountPct || 0);
    setWholesalePriceRupees(p.wholesalePriceCents ? Money.toRupees(p.wholesalePriceCents) : 0);
    setSerialTrackingEnabled(Boolean(p.serialTrackingEnabled));
    setWarrantyDays(p.warrantyDays || 0);
    setModelNumber(p.modelNumber || '');
    const cleanTech = String(p.technicalSpecs || '').split(HW_SPEC_MARKER)[0].trim();
    const parsedHw = parseStructuredSpecsFromDescription(p.description) || parseStructuredSpecsFromDescription(p.technicalSpecs);
    if (parsedHw) {
      setHwItemType(parsedHw.itemType);
      setHwBrand(parsedHw.brand);
      setHwCondition(parsedHw.condition);
      setHwCpu(parsedHw.cpu);
      setHwRam(parsedHw.ram);
      setHwStorage(parsedHw.storage);
      setHwGpu(parsedHw.gpu);
      setHwDisplay(parsedHw.display);
      setHwExtras(parsedHw.extras);
      setTechnicalSpecs(cleanTech);
    } else {
      const matchedCat = categories.find((c) => c.id === p.categoryId);
      setHwItemType(matchedCat ? inferHardwareTypeFromCategoryName(matchedCat.name) : 'LAPTOP');
      setHwBrand('');
      setHwCondition('Brand New (Box Pack)');
      setHwCpu('');
      setHwRam('');
      setHwStorage('');
      setHwGpu('');
      setHwDisplay('');
      setHwExtras(cleanTech || String(p.description || '').split(HW_SPEC_MARKER)[0].trim());
      setTechnicalSpecs(cleanTech);
    }
    setInitialSerialsInput('');
    setBundlePromo(typeof p.bundlePromo === 'string' ? p.bundlePromo : '');
    setBulkTier(typeof p.bulkTier === 'string' ? p.bulkTier : '');
    setShowMedicineDetails(isMed);

    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim() || !sku.trim() || !barcode.trim()) return;

    const cleanBaseSku = sku.trim();
    const costCents = Money.toCents(costPriceRupees);
    const sellCents = Money.toCents(sellingPriceRupees);

    // Build Size x Colour variants when Boutique matrix mode is active
    let builtVariants: any[] | undefined = undefined;
    if (isBoutiqueLicensed && useVariantMatrix) {
      const list: any[] = [];
      let vIdx = 1;
      for (const sz of selectedSizes) {
        for (const col of selectedColors) {
          const k = comboKey(sz, col);
          const qty = Math.max(0, Number(combinationStockMap[k] || 0));
          const existingMeta = existingVariantMetaMap[k];
          // Only create/keep combinations that were stocked (> 0) or existed previously
          if (qty > 0 || existingMeta?.id) {
            const colCode = col.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || `C${vIdx}`;
            const szCode = sz.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || `S${vIdx}`;
            const hex = resolveColorHex(col, undefined, paletteColors);
            list.push({
              id: existingMeta?.id,
              sku: existingMeta?.sku || `${cleanBaseSku}-${szCode}-${colCode}`,
              barcode: existingMeta?.barcode || generateRandomBarcode(),
              variantName: `${sz} / ${col}`,
              size: sz,
              color: col,
              colorHex: hex,
              costPriceCents: costCents,
              sellingPriceCents: sellCents,
              initialStock: qty,
              currentStock: qty
            });
            vIdx++;
          }
        }
      }

      if (list.length === 0) {
        setFormError('Please assign stock (> 0) to at least one Size × Colour combination, or uncheck Size & Colour Matrix Inventory.');
        return;
      }
      builtVariants = list;
    } else if (isPharmacyLicensed && isMedicineProduct && useMedicineVariants) {
      if (medicineVariants.length === 0) {
        setFormError('Please add at least one medicine strength/form variant (e.g., 500mg Tablets or 120mg/5ml Syrup), or disable Multi-Variant Mode.');
        return;
      }
      const list: any[] = [];
      for (let i = 0; i < medicineVariants.length; i++) {
        const mv = medicineVariants[i];
        const cleanStrength = mv.strength.trim();
        const cleanForm = mv.dosageForm.trim() || 'Tablets';
        const cleanExp = mv.expiryDate.trim().slice(0, 10);
        if (!cleanStrength) {
          setFormError(`Variant #${i + 1}: Please enter a Strength / Concentration (e.g., 250mg, 500mg, or 120mg/5ml).`);
          return;
        }
        if (!cleanExp) {
          setFormError(`Variant #${i + 1} (${cleanStrength} ${cleanForm}): Expiry Date is required for every medicine variant.`);
          return;
        }
        const cleanPack = mv.packSize.trim();
        const vLabel = [cleanStrength, cleanForm, cleanPack ? `(${cleanPack})` : ''].filter(Boolean).join(' ');
        const varUnit =
          cleanForm.toLowerCase().includes('syrup') ||
          cleanForm.toLowerCase().includes('suspension') ||
          cleanForm.toLowerCase().includes('drop')
            ? 'BOTTLE'
            : 'BOX';
        list.push({
          id: mv.id,
          sku: (mv.sku || `${cleanBaseSku}-${cleanStrength.replace(/[^A-Za-z0-9]/g, '').toUpperCase()}-${i + 1}`).trim(),
          barcode: (mv.barcode || generateRandomBarcode()).trim(),
          variantName: vLabel,
          dosageForm: cleanForm,
          strength: cleanStrength,
          packSize: cleanPack || undefined,
          unit: varUnit,
          batchNumber: mv.batchNumber.trim() || `LOT-${cleanBaseSku}-${i + 1}`,
          expiryDate: cleanExp,
          costPriceCents: Money.toCents(Number(mv.costPriceRupees) || 0),
          sellingPriceCents: Money.toCents(Number(mv.sellingPriceRupees) || 0),
          initialStock: Math.max(0, Number(mv.currentStock) || 0),
          currentStock: Math.max(0, Number(mv.currentStock) || 0)
        });
      }
      builtVariants = list;
    }

    try {
      const effectiveMed = isPharmacyLicensed && isMedicineProduct;
      const hasPharmacyMultiVariants = Boolean(effectiveMed && useMedicineVariants && builtVariants && builtVariants.length > 0);
      const shouldSaveExpiryBatch = Boolean(
        !hasPharmacyMultiVariants &&
          (effectiveMed || (!isPharmacyLicensed && !isBoutiqueLicensed && !isTradeLicensed && trackProductExpiry)) &&
          expiryDate &&
          expiryDate.trim()
      );
      const effectiveInitialStock = builtVariants
        ? builtVariants.reduce((sum, v) => sum + (v.currentStock || 0), 0)
        : initialStock;

      const cleanExpiryYmd = expiryDate ? expiryDate.trim().slice(0, 10) : '';
      const expiryBatches = shouldSaveExpiryBatch
        ? [
            {
              batchNumber: batchNumber.trim() || `LOT-${cleanBaseSku}`,
              expiryDate: cleanExpiryYmd,
              quantity: Math.max(effectiveInitialStock, 1),
              remainingQty: Math.max(effectiveInitialStock, 1),
              costPriceCents: costCents
            }
          ]
        : [];

      const resolvedUnit = isWeighingScale ? 'KG' : (unit || 'PIECE');

      const structuredHwObj: StructuredHardwareSpecs = {
        itemType: hwItemType,
        brand: hwBrand.trim(),
        condition: activeBusinessType === 'computer_laptop' ? hwCondition : '',
        cpu: hwCpu.trim(),
        ram: hwRam.trim(),
        storage: hwStorage.trim(),
        gpu: hwGpu.trim(),
        display: hwDisplay.trim(),
        extras: hwExtras.trim()
      };
      const composedTechSpecs = isTradeLicensed
        ? composeStructuredTechnicalSpecs(activeBusinessType, structuredHwObj, technicalSpecs)
        : '';
      const structuredDescPayload = isTradeLicensed
        ? `${composedTechSpecs ? `${composedTechSpecs}\n` : ''}${HW_SPEC_MARKER}${JSON.stringify(structuredHwObj)}`
        : undefined;

      const parsedInitialSerials = initialSerialsInput
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const effectiveCreateStock =
        !editingProduct && isTradeLicensed && serialTrackingEnabled && parsedInitialSerials.length > effectiveInitialStock
          ? parsedInitialSerials.length
          : effectiveInitialStock;
      const shouldRegisterTrackedUnitsOnCreate =
        !editingProduct &&
        isTradeLicensed &&
        serialTrackingEnabled &&
        effectiveCreateStock > 0 &&
        activeBusinessType !== 'electrical_sanitary';

      const payload: any = {
        name: name.trim(),
        urduName: !isTradeLicensed ? (urduName.trim() || undefined) : undefined,
        sku: cleanBaseSku,
        barcode: barcode.trim(),
        categoryId: categoryId || undefined,
        brandId: brandId || undefined,
        taxRateId: taxRateId || undefined,
        unit: resolvedUnit as any,
        costPriceCents: hasPharmacyMultiVariants ? builtVariants![0].costPriceCents : costCents,
        sellingPriceCents: hasPharmacyMultiVariants ? builtVariants![0].sellingPriceCents : sellCents,
        wholesalePriceCents: (isGeneralRetail || isTradeLicensed) && wholesalePriceRupees > 0 ? Money.toCents(wholesalePriceRupees) : 0,
        lowStockThreshold,
        currentStock: shouldRegisterTrackedUnitsOnCreate ? 0 : effectiveCreateStock,
        fabric: isBoutiqueLicensed ? (fabric.trim() || undefined) : undefined,
        modelNumber: isTradeLicensed ? (modelNumber.trim() || undefined) : undefined,
        technicalSpecs: isTradeLicensed ? (composedTechSpecs || undefined) : undefined,
        hasVariants: Boolean(builtVariants && builtVariants.length > 0),
        variants: isBoutiqueLicensed || isPharmacyLicensed ? (builtVariants || []) : undefined,
        isWeighingScale: !isBoutiqueLicensed && !isTradeLicensed ? Boolean(isWeighingScale) : false,
        serialTrackingEnabled: (isGeneralRetail || isTradeLicensed) ? serialTrackingEnabled : false,
        warrantyDays: (isGeneralRetail || isTradeLicensed) && warrantyDays > 0 ? warrantyDays : 0,
        bundlePromo: isGroceryLicensed ? (bundlePromo.trim() || undefined) : undefined,
        bulkTier: isGroceryLicensed ? (bulkTier.trim() || undefined) : undefined,
        rackLocation: isPharmacyLicensed ? (rackLocation.trim() || undefined) : undefined,
        nearExpiryDiscountPct: effectiveMed && nearExpiryDiscountPct > 0 ? nearExpiryDiscountPct : 0,
        isControlledMedicine: effectiveMed ? isControlledMedicine : false,
        description: isTradeLicensed
          ? structuredDescPayload
          : effectiveMed
            ? hasPharmacyMultiVariants
              ? [
                  genericFormula.trim() ? `Generic: ${genericFormula.trim()}` : '',
                  `Variants: ${builtVariants!.map((v) => v.variantName).join(', ')}`
                ]
                  .filter(Boolean)
                  .join(' | ')
              : genericFormula
                ? `Generic: ${genericFormula.trim()} | Strength: ${strength.trim()} | Form: ${dosageForm}`
                : undefined
            : undefined,
        genericFormula: effectiveMed ? genericFormula.trim() || undefined : undefined,
        strength: effectiveMed && !hasPharmacyMultiVariants ? strength.trim() || undefined : undefined,
        dosageForm: effectiveMed && !hasPharmacyMultiVariants ? dosageForm : undefined,
        requiresPrescription: effectiveMed ? requiresPrescription : false,
        hasBatches: shouldSaveExpiryBatch || hasPharmacyMultiVariants,
        batches: hasPharmacyMultiVariants ? undefined : expiryBatches,
        expiryDate: hasPharmacyMultiVariants ? undefined : shouldSaveExpiryBatch ? cleanExpiryYmd : ''
      };

      if (editingProduct) {
        const updRes = await POSBridge.products.update(editingProduct.id, payload);
        if (updRes && updRes.success === false) {
          throw new Error(updRes.error || 'Failed to update product.');
        }
      } else {
        const createRes = await POSBridge.products.create({
          ...payload,
          storeId: activeStoreId,
          initialStock: shouldRegisterTrackedUnitsOnCreate ? 0 : effectiveCreateStock
        });
        if (createRes && createRes.success === false) {
          throw new Error(createRes.error || 'Failed to create product.');
        }
        const createdProdId = createRes?.data?.id || createRes?.id;
        if (shouldRegisterTrackedUnitsOnCreate && createdProdId) {
          const stockInRes = await POSBridge.trade.stockIn({
            storeId: activeStoreId,
            userId: user?.id,
            productId: createdProdId,
            quantity: effectiveCreateStock,
            unitCostCents: costCents,
            newSellingPriceCents: sellCents,
            purchaseRef: 'INITIAL-CATALOG',
            serialNumbers: parsedInitialSerials,
            initialStatus: initialUnitPlacement,
            autoGenerateUnitBarcodes: true,
            warrantyDays: warrantyDays > 0 ? warrantyDays : 0,
            notes: `Initial stock added on catalog creation (${initialUnitPlacement === 'ON_DISPLAY' ? 'On Display' : 'In Stock'})`
          });
          if (stockInRes && stockInRes.success === false) {
            throw new Error(stockInRes.error || 'Product created, but unit serial/barcode registration failed.');
          }
        }
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('billmate:products-updated'));
      }
      setIsModalOpen(false);
      loadData();
    } catch (err: any) {
      setFormError(`Error saving product: ${err.message}`);
    }
  };

  const namePlaceholder =
    activeBusinessType === 'computer_laptop'
      ? 'e.g. Lenovo ThinkPad T14 Gen 4, HP EliteBook 840 G8, or ASUS RTX 4060'
      : activeBusinessType === 'electronics_appliances'
        ? 'e.g. Gree 1.5 Ton Fairy DC Inverter AC or Samsung 55" 4K QLED TV'
        : activeBusinessType === 'electrical_sanitary'
          ? 'e.g. Pakistan Cables 7/29 Pure Copper Coil or Popular 25mm PPRC Pipe'
          : activeBusinessType === 'solar_inverter' || isTradeLicensed
            ? 'e.g. Jinko 585W N-Type Bifacial Panel or Inverex Nitrox 6kW Hybrid Inverter'
            : isBoutiqueLicensed
              ? "e.g. Men's Embroidered Cotton Kurta or Silk Dupatta"
              : isPharmacyLicensed
                ? 'e.g. Panadol Extra 500mg or Surgical Mask Box'
                : isGroceryLicensed
                  ? 'e.g. Super Kernel Basmati Rice 5kg'
                  : isRestaurantLicensed
                    ? 'e.g. Chicken Karahi (Full) or Mint Margarita'
                    : 'e.g. Wireless Keyboard or Power Adapter';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '14px' }}>
      {/* Pharmacy Guidance Banner (Strictly Pharmacy License Only) */}
      {isPharmacyLicensed && (
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '12px 18px',
          backgroundColor: 'var(--accent-soft)',
          border: '1px solid var(--border-accent)',
          borderRadius: '10px',
          fontSize: '12px',
          gap: '12px',
          flexWrap: 'wrap'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--text-primary)' }}>
            <Pill size={16} color="var(--accent-indigo)" />
            <span>
              <strong>Pharmacy & Healthcare Store:</strong> Manage both retail healthcare goods and registered medicines with batch numbers & expiry dates.
            </span>
          </div>
          {onNavigateToPharmacy && (
            <button
              type="button"
              onClick={onNavigateToPharmacy}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--accent-cyan)',
                fontSize: '11.5px',
                fontWeight: 700,
                cursor: 'pointer',
                textDecoration: 'underline'
              }}
            >
              Open Drug Formulary & DRAP Schedule →
            </button>
          )}
        </div>
      )}

      {/* Quick Scan Notice Toast */}
      {quickScanNotice && (
        <div style={{
          padding: '10px 16px',
          backgroundColor: 'rgba(16, 185, 129, 0.14)',
          border: '1px solid rgba(16, 185, 129, 0.35)',
          borderRadius: '10px',
          color: 'var(--accent-emerald)',
          fontSize: '12px',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: '8px'
        }}>
          <Scan size={15} />
          <span>{quickScanNotice}</span>
        </div>
      )}

      {/* Clean, Un-Clustered Search, Barcode Scanner & Actions Bar */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '12px',
        padding: '12px 16px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '12px',
        flexWrap: 'wrap',
        boxShadow: 'var(--shadow-card)'
      }}>
        {/* Left: Search + Category Filter */}
        <div style={{ display: 'flex', gap: '10px', flex: '1 1 360px', minWidth: '260px', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1 1 220px' }}>
            <Search size={15} color="var(--text-muted)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              placeholder={
                isTradeLicensed
                  ? 'Search by Product, Brand, Model #, CPU/RAM/SSD Specs, SKU, or Barcode...'
                  : 'Search products by Name, Urdu, SKU, or Barcode...'
              }
              className="form-input"
              style={{ paddingLeft: '36px', height: '38px' }}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <select
            className="form-select"
            style={{ width: '175px', height: '38px' }}
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
          >
            <option value="ALL">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>

        {/* Right: Quick Barcode Gun + Bulk Scan + File Import + Low Stock Filter + Add Product CTA */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginLeft: 'auto' }}>
          <form onSubmit={handleQuickBarcodeScan} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <div style={{ position: 'relative', width: '190px' }}>
              <Scan size={14} color="var(--accent-indigo)" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                type="text"
                data-barcode-input="true"
                placeholder="Scan Barcode Anywhere..."
                className="form-input mono"
                style={{ paddingLeft: '32px', fontSize: '11.5px', height: '38px', borderColor: 'var(--border-accent)' }}
                value={quickScanInput}
                onChange={(e) => setQuickScanInput(e.target.value)}
              />
            </div>
          </form>

          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setBulkScanSeedBarcode(null);
              setIsBulkScanOpen(true);
            }}
            style={{
              height: '38px',
              padding: '0 13px',
              fontSize: '12px',
              fontWeight: 700,
              borderColor: 'rgba(6, 182, 212, 0.38)',
              color: 'var(--accent-cyan)'
            }}
            title="Continuously scan multiple product barcodes to create or restock items in bulk"
          >
            <Barcode size={15} />
            <span>Bulk Scan Entry</span>
          </button>

          <button
            type="button"
            className="btn-secondary"
            onClick={() => setIsBulkImportOpen(true)}
            style={{
              height: '38px',
              padding: '0 13px',
              fontSize: '12px',
              fontWeight: 700,
              borderColor: 'var(--border-accent)'
            }}
            title="Import products in bulk from Excel (.xlsx, .xls) or CSV files"
          >
            <FileSpreadsheet size={15} />
            <span>Import Excel / CSV</span>
          </button>

          {products.length > 0 && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                const targets =
                  selectedProductIds.length > 0
                    ? products.filter((p) => selectedProductIds.includes(p.id))
                    : products.slice(0, 25);
                if (targets.length > 0) {
                  setStickerModalProducts(targets);
                }
              }}
              style={{
                height: '38px',
                padding: '0 13px',
                fontSize: '12px',
                fontWeight: 700,
                borderColor: selectedProductIds.length > 0 ? 'rgba(99, 102, 241, 0.55)' : 'var(--border-subtle)',
                color: selectedProductIds.length > 0 ? 'var(--accent-indigo)' : 'var(--text-primary)'
              }}
              title="Print barcode stickers in bulk for selected products (or current catalog view)"
            >
              <Printer size={15} />
              <span>
                {selectedProductIds.length > 0
                  ? `Print Stickers (${selectedProductIds.length})`
                  : 'Bulk Print Stickers'}
              </span>
            </button>
          )}

          <label style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '7px',
            fontSize: '12px',
            cursor: 'pointer',
            padding: '0 11px',
            height: '38px',
            borderRadius: '8px',
            backgroundColor: lowStockOnly ? 'rgba(239, 68, 68, 0.1)' : 'var(--bg-surface-elevated)',
            border: `1px solid ${lowStockOnly ? 'rgba(239, 68, 68, 0.35)' : 'var(--border-subtle)'}`,
            whiteSpace: 'nowrap'
          }}>
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(e) => setLowStockOnly(e.target.checked)}
            />
            <span style={{ color: lowStockOnly ? 'var(--accent-rose)' : 'var(--text-secondary)', fontWeight: 600 }}>
              Low Stock
            </span>
          </label>

          <button
            type="button"
            className="btn-primary"
            onClick={() => handleOpenAdd()}
            style={{ height: '38px', padding: '0 15px', fontSize: '12.5px', fontWeight: 700 }}
          >
            <Plus size={15} />
            <span>Add Product</span>
          </button>
        </div>
      </div>

      {/* Products Catalog Table */}
      <div className="table-container" style={{ flex: 1, overflowY: 'auto' }}>
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: '36px' }}>
                <input
                  type="checkbox"
                  checked={products.length > 0 && selectedProductIds.length === products.length}
                  onChange={() => {
                    if (selectedProductIds.length === products.length) {
                      setSelectedProductIds([]);
                    } else {
                      setSelectedProductIds(products.map((p) => p.id));
                    }
                  }}
                  title="Select products for bulk barcode sticker printing"
                />
              </th>
              <th>Product</th>
              <th>SKU / Barcode</th>
              <th>Unit / Scale</th>
              {canViewCostPrice && <th style={{ textAlign: 'right' }}>Cost Price</th>}
              <th style={{ textAlign: 'right' }}>Selling Price</th>
              {canViewCostPrice && <th style={{ textAlign: 'right' }}>Gross Margin</th>}
              <th style={{ textAlign: 'center' }}>Stock Level</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={canViewCostPrice ? 9 : 7} style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--text-muted)' }}>
                  Loading catalog products...
                </td>
              </tr>
            ) : products.length === 0 ? (
              <tr>
                <td colSpan={canViewCostPrice ? 9 : 7} style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--text-muted)' }}>
                  No products found. Scan a product's barcode above or click "+ Add New Product" to start building your catalog.
                </td>
              </tr>
            ) : (
              products.map((p) => {
                const margin = p.sellingPriceCents > 0
                  ? (((p.sellingPriceCents - p.costPriceCents) / p.sellingPriceCents) * 100).toFixed(1)
                  : '0.0';
                const isLow = p.currentStock <= (p.lowStockThreshold || 10);
                const isMedicine = isPharmacyLicensed && Boolean(p.isControlledMedicine || p.genericFormula || p.batches?.length > 0);
                const varList: any[] = Array.isArray(p.variants) ? p.variants : [];
                const uniqueColors: string[] = Array.from(
                  new Set(varList.map((v) => (v.color || v.variantName?.split('/')[1]?.trim() || '')).filter(Boolean))
                );
                const isChecked = selectedProductIds.includes(p.id);
                const needsGeneratedBarcode = !p.barcode || p.barcode === p.sku || String(p.barcode).startsWith('SKU-');

                return (
                  <tr key={p.id} style={isChecked ? { backgroundColor: 'rgba(99, 102, 241, 0.06)' } : undefined}>
                    <td>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() =>
                          setSelectedProductIds((prev) =>
                            prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                          )
                        }
                      />
                    </td>
                    <td style={{ minWidth: '220px' }}>
                      <div style={{ fontWeight: 700, fontSize: '13.5px', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {isMedicine ? <Pill size={14} color="var(--accent-indigo)" /> : null}
                        <span>{p.name}</span>
                      </div>
                      {p.urduName && !isTradeLicensed && (
                        <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                          {p.urduName}
                        </div>
                      )}
                      {isTradeLicensed && (p.modelNumber || p.technicalSpecs) && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px' }}>
                          {p.modelNumber && (
                            <span
                              className="mono"
                              style={{
                                fontSize: '10px',
                                fontWeight: 700,
                                padding: '1px 6px',
                                borderRadius: '4px',
                                backgroundColor: 'rgba(99, 102, 241, 0.12)',
                                color: 'var(--accent-indigo)',
                                border: '1px solid rgba(99, 102, 241, 0.28)'
                              }}
                            >
                              Model: {p.modelNumber}
                            </span>
                          )}
                          {p.technicalSpecs &&
                            String(p.technicalSpecs)
                              .split(HW_SPEC_MARKER)[0]
                              .split('•')
                              .map((s: string) => s.trim())
                              .filter(Boolean)
                              .slice(0, 6)
                              .map((chip: string, cIdx: number) => (
                                <span
                                  key={cIdx}
                                  style={{
                                    fontSize: '10.5px',
                                    fontWeight: 600,
                                    padding: '1px 7px',
                                    borderRadius: '4px',
                                    backgroundColor: 'var(--bg-surface-elevated)',
                                    color: 'var(--text-secondary)',
                                    border: '1px solid var(--border-subtle)'
                                  }}
                                >
                                  {chip}
                                </span>
                              ))}
                        </div>
                      )}
                      {isPharmacyLicensed && p.genericFormula && (
                        <div style={{ fontSize: '11px', color: 'var(--accent-text)', fontStyle: 'italic', marginTop: '2px' }}>
                          {p.genericFormula} {p.strength ? `• ${p.strength}` : ''}
                        </div>
                      )}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                        {p.expiryDate && (
                          <span
                            className="mono"
                            style={{
                              fontSize: '10px',
                              fontWeight: 700,
                              padding: '1px 7px',
                              borderRadius: '4px',
                              backgroundColor:
                                p.expiryStatus === 'EXPIRED'
                                  ? 'rgba(239, 68, 68, 0.14)'
                                  : p.expiryStatus === 'EXPIRING_CRITICAL' || p.expiryStatus === 'EXPIRING_SOON'
                                    ? 'rgba(245, 158, 11, 0.14)'
                                    : 'rgba(16, 185, 129, 0.12)',
                              color:
                                p.expiryStatus === 'EXPIRED'
                                  ? 'var(--accent-rose)'
                                  : p.expiryStatus === 'EXPIRING_CRITICAL' || p.expiryStatus === 'EXPIRING_SOON'
                                    ? 'var(--accent-amber)'
                                    : 'var(--accent-emerald)',
                              border: '1px solid currentColor'
                            }}
                          >
                            {p.expiryStatus === 'EXPIRED'
                              ? `EXPIRED (${p.expiryDate})`
                              : p.daysUntilExpiry !== undefined && p.daysUntilExpiry <= 30
                                ? `Exp in ${p.daysUntilExpiry}d (${p.expiryDate})`
                                : `Exp: ${p.expiryDate}`}
                          </span>
                        )}
                        {p.fabric && (
                          <span style={{
                            fontSize: '10.5px',
                            color: 'var(--accent-text)',
                            backgroundColor: 'var(--accent-soft)',
                            border: '1px solid var(--border-accent)',
                            padding: '1px 7px',
                            borderRadius: '4px',
                            fontWeight: 600
                          }}>
                            Fabric: {p.fabric}
                          </span>
                        )}
                        {varList.length > 0 && (
                          <span style={{
                            fontSize: '10.5px',
                            color: 'var(--text-secondary)',
                            backgroundColor: 'var(--bg-surface-elevated)',
                            border: '1px solid var(--border-subtle)',
                            padding: '1px 7px',
                            borderRadius: '4px',
                            fontWeight: 600,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            flexWrap: 'wrap'
                          }}>
                            <Layers size={11} color="var(--accent-indigo)" />
                            {isPharmacyLicensed ? (
                              <span>
                                {varList.length} Variants:{' '}
                                {varList
                                  .slice(0, 3)
                                  .map((v: any) => v.variantName)
                                  .join(', ')}
                                {varList.length > 3 ? ` +${varList.length - 3}` : ''}
                              </span>
                            ) : (
                              <>
                                <span>{varList.length} Combinations</span>
                                {uniqueColors.slice(0, 5).map((col) => {
                                  const sample = varList.find((v) => (v.color || v.variantName?.split('/')[1]?.trim()) === col);
                                  const hex = resolveColorHex(col, sample?.colorHex, paletteColors);
                                  return (
                                    <span
                                      key={col}
                                      title={col}
                                      style={{
                                        width: '9px',
                                        height: '9px',
                                        borderRadius: '50%',
                                        backgroundColor: hex,
                                        border: '1px solid var(--border-strong)'
                                      }}
                                    />
                                  );
                                })}
                              </>
                            )}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div className="mono" style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)' }}>{p.sku}</div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
                        <span className="mono" style={{ fontSize: '10.5px', color: needsGeneratedBarcode ? 'var(--accent-amber)' : 'var(--text-muted)' }}>
                          {p.barcode || 'No Barcode'}
                        </span>
                        {needsGeneratedBarcode && (
                          <button
                            type="button"
                            disabled={generatingRowId === p.id}
                            onClick={() => handleAssignBarcodeOnRow(p)}
                            style={{
                              background: 'none',
                              border: '1px solid var(--border-accent)',
                              borderRadius: '4px',
                              padding: '1px 6px',
                              fontSize: '10px',
                              fontWeight: 700,
                              color: 'var(--accent-indigo)',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px'
                            }}
                            title="Generate and link a unique 13-digit EAN-13 barcode for this loose/unbarcoded item"
                          >
                            <Zap size={10} />
                            <span>{generatingRowId === p.id ? '...' : 'Generate'}</span>
                          </button>
                        )}
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <span
                        className="badge"
                        style={{
                          backgroundColor: p.isWeighingScale ? 'rgba(16, 185, 129, 0.12)' : 'var(--bg-surface-elevated)',
                          color: p.isWeighingScale ? 'var(--accent-emerald)' : 'var(--text-secondary)',
                          border: `1px solid ${p.isWeighingScale ? 'rgba(16, 185, 129, 0.35)' : 'var(--border-subtle)'}`
                        }}
                      >
                        {formatProductUnitBadge(p)}
                      </span>
                    </td>
                    {canViewCostPrice && (
                      <td className="mono" style={{ textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--text-secondary)', fontWeight: 600 }}>
                        {Money.formatPKR(p.costPriceCents)}
                      </td>
                    )}
                    <td className="mono" style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700, color: 'var(--price-text)' }}>
                      {Money.formatPKR(p.sellingPriceCents)}
                      {p.isWeighingScale ? <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}> /kg</span> : ''}
                    </td>
                    {canViewCostPrice && (
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <span className="mono" style={{ color: Number(margin) > 20 ? 'var(--accent-emerald)' : 'var(--accent-amber)', fontWeight: 700, fontSize: '12px' }}>
                          {margin}%
                        </span>
                      </td>
                    )}
                    <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                      <span className={`badge ${p.currentStock <= 0 ? 'badge-danger' : isLow ? 'badge-warning' : 'badge-success'}`}>
                        {p.currentStock <= 0
                          ? 'OUT OF STOCK'
                          : `${p.currentStock} ${p.isWeighingScale || String(p.unit).toUpperCase() === 'KG' ? 'kg' : 'IN STOCK'}`}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: '6px 10px', fontSize: '11.5px' }}
                          title="Print barcode sticker(s) for this product"
                          onClick={() => setStickerModalProducts([p])}
                        >
                          <Printer size={13} />
                          <span>Sticker</span>
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: '6px 12px', fontSize: '11.5px' }}
                          onClick={() => handleOpenEdit(p)}
                        >
                          <Edit size={13} />
                          <span>Edit</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Product Modal */}
      {isModalOpen && (
        <div className="modal-backdrop">
          <div className="modal-container" style={{ maxWidth: isTradeLicensed || isBoutiqueLicensed || (isPharmacyLicensed && useMedicineVariants) ? '860px' : '660px', width: '100%', maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{
                  width: '34px',
                  height: '34px',
                  borderRadius: '9px',
                  backgroundColor: 'var(--accent-soft)',
                  border: '1px solid var(--border-accent)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--accent-indigo)'
                }}>
                  <Package size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: 'var(--text-primary)' }}>
                    {editingProduct ? 'Edit Product' : 'Add New Product'}
                  </h3>
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    {isTradeLicensed
                      ? `${BUSINESS_TYPE_DISPLAY_LABELS[activeBusinessType] || 'Trade & Electronics'} Catalog`
                      : isBoutiqueLicensed
                      ? 'Boutique Apparel & Accessories Catalog'
                      : isPharmacyLicensed
                      ? 'Pharmacy & Healthcare Catalog'
                      : isGroceryLicensed
                      ? 'Grocery & Supermarket Catalog'
                      : isRestaurantLicensed
                      ? 'Restaurant & Café Menu Item'
                      : 'Retail Catalog Item'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSave} className="modal-body" style={{ flex: 1, overflowY: 'auto' }}>
              {formError && (
                <div style={{
                  marginBottom: '14px',
                  padding: '10px 14px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.35)',
                  color: 'var(--accent-rose)',
                  fontSize: '12px',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}>
                  <AlertCircle size={15} />
                  <span>{formError}</span>
                </div>
              )}

              {/* Product Name + Brand (for Trade/Computer) OR Urdu Name (for Retail/Grocery/Boutique/Restaurant) */}
              {isTradeLicensed ? (
                <div style={{ marginBottom: '12px' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1.45fr 0.9fr 0.85fr', gap: '12px' }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">
                        {activeBusinessType === 'computer_laptop' ? 'Product / Laptop / Part Name *' : 'Product / Item Name *'}
                      </label>
                      <input
                        type="text"
                        required
                        placeholder={namePlaceholder}
                        className="form-input"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        autoFocus
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Brand / Manufacturer</label>
                      <input
                        type="text"
                        placeholder={
                          activeBusinessType === 'computer_laptop'
                            ? 'e.g. Lenovo, HP, Dell, ASUS'
                            : activeBusinessType === 'electronics_appliances'
                              ? 'e.g. Gree, Haier, Samsung'
                              : activeBusinessType === 'electrical_sanitary'
                                ? 'e.g. Pakistan Cables, Popular'
                                : 'e.g. Jinko, Inverex, GoodWe'
                        }
                        className="form-input"
                        value={hwBrand}
                        onChange={(e) => setHwBrand(e.target.value)}
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Model / Part #</label>
                      <input
                        type="text"
                        placeholder={
                          activeBusinessType === 'computer_laptop'
                            ? 'e.g. T14-G4 / RTX4060-O8G'
                            : activeBusinessType === 'electronics_appliances'
                              ? 'e.g. GS-18FITH / QA55Q60'
                              : activeBusinessType === 'electrical_sanitary'
                                ? 'e.g. 7/29-90M / PN20-25MM'
                                : 'e.g. JKM585N / NITROX-6KW'
                        }
                        className="form-input mono"
                        value={modelNumber}
                        onChange={(e) => setModelNumber(e.target.value)}
                      />
                    </div>
                  </div>
                  {/* Quick 1-Click Brand Pills */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap', marginTop: '7px' }}>
                    <span style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)' }}>Quick Brand:</span>
                    {(BRAND_PRESETS_BY_BIZ[activeBusinessType] || BRAND_PRESETS_BY_BIZ.computer_laptop).map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setHwBrand(b)}
                        style={{
                          padding: '2px 8px',
                          borderRadius: '999px',
                          fontSize: '10.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: hwBrand.toLowerCase() === b.toLowerCase() ? '1.5px solid var(--accent-indigo)' : '1px solid var(--border-subtle)',
                          backgroundColor: hwBrand.toLowerCase() === b.toLowerCase() ? 'var(--accent-soft)' : 'var(--bg-surface-elevated)',
                          color: hwBrand.toLowerCase() === b.toLowerCase() ? 'var(--accent-indigo)' : 'var(--text-secondary)'
                        }}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '14px' }}>
                  <div className="form-group">
                    <label className="form-label">Product Name (English) *</label>
                    <input
                      type="text"
                      required
                      placeholder={namePlaceholder}
                      className="form-input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      autoFocus
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label">Urdu / Regional Name</label>
                    <input
                      type="text"
                      placeholder={isBoutiqueLicensed ? 'مثلاً کاٹن کرتا' : 'اردو نام'}
                      className="form-input"
                      value={urduName}
                      onChange={(e) => setUrduName(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {/* SKU, Barcode & Category */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr 1.2fr', gap: '14px' }}>
                <div className="form-group">
                  <label className="form-label">SKU *</label>
                  <input
                    type="text"
                    required
                    className="form-input mono"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <label className="form-label" style={{ margin: 0 }}>Barcode *</label>
                    <button
                      type="button"
                      onClick={handleRequestUniqueBarcode}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--accent-indigo)',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        padding: 0,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                      title="Generate unique checksum-valid 13-digit EAN-13 barcode for loose/unbarcoded items"
                    >
                      <Zap size={11} /> Generate Unique Barcode
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    placeholder="Scan or click Generate Unique Barcode"
                    className="form-input mono"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                  />
                  {barcode && barcode.trim().length >= 4 && (
                    <div
                      style={{
                        marginTop: '6px',
                        padding: '4px 8px',
                        borderRadius: '6px',
                        backgroundColor: '#ffffff',
                        border: '1px solid var(--border-subtle)',
                        height: '38px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                      title="Live scannable barcode preview"
                      dangerouslySetInnerHTML={{
                        __html: (() => {
                          try {
                            return renderBarcodeSvgMarkup(barcode.trim(), {
                              height: 20,
                              moduleWidth: 1.2,
                              quietZoneModules: 6,
                              showText: true,
                              fontSize: 8
                            });
                          } catch {
                            return '';
                          }
                        })()
                      }}
                    />
                  )}
                </div>

                <div className="form-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <label className="form-label" style={{ margin: 0 }}>Category *</label>
                    <button
                      type="button"
                      onClick={() => setIsAddingCategory((prev) => !prev)}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--accent-indigo)',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        padding: 0,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                    >
                      {isAddingCategory ? <><X size={11} /> Cancel</> : '+ New Category'}
                    </button>
                  </div>

                  {isAddingCategory && (
                    <div style={{ display: 'flex', gap: '6px', marginBottom: '8px' }}>
                      <input
                        type="text"
                        placeholder={isBoutiqueLicensed ? 'e.g. Unstitched Lawn' : 'e.g. Beverages'}
                        className="form-input"
                        style={{ fontSize: '12px', padding: '6px 10px' }}
                        value={newCategoryName}
                        onChange={(e) => setNewCategoryName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleCreateCategory();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn-primary"
                        style={{ padding: '6px 12px', fontSize: '11px' }}
                        onClick={handleCreateCategory}
                        disabled={isCreatingCategory || !newCategoryName.trim()}
                      >
                        {isCreatingCategory ? '...' : 'Add'}
                      </button>
                    </div>
                  )}

                  <select
                    className="form-select"
                    value={categoryId}
                    onChange={(e) => {
                      if (e.target.value === '__ADD_NEW__') {
                        setIsAddingCategory(true);
                      } else {
                        const nextCatId = e.target.value;
                        setCategoryId(nextCatId);
                        if (activeBusinessType === 'computer_laptop') {
                          const catObj = categories.find((c) => c.id === nextCatId);
                          if (catObj) {
                            setHwItemType(inferHardwareTypeFromCategoryName(catObj.name));
                          }
                        }
                      }
                    }}
                  >
                    {categories.length === 0 && (
                      <option value="">No categories — click + New Category above</option>
                    )}
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                    <option value="__ADD_NEW__">+ Create New Category...</option>
                  </select>
                </div>
              </div>

              {/* Trade / Engineering Unit Selector OR Retail Weight Scale Selector */}
              {isTradeLicensed ? (
                <div
                  style={{
                    marginBottom: '14px',
                    padding: '12px 14px',
                    borderRadius: '10px',
                    backgroundColor: 'var(--bg-surface-elevated)',
                    border: '1px solid var(--border-subtle)'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
                    <label className="form-label" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <Cpu size={13} color="var(--accent-indigo)" />
                      <span>Unit of Measure</span>
                    </label>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      {activeBusinessType === 'computer_laptop' || activeBusinessType === 'electronics_appliances'
                        ? 'Individual hardware units, complete sets, boxes & cartons'
                        : activeBusinessType === 'electrical_sanitary'
                          ? 'Piece items, cable coils, metres, pipe lengths & cartons'
                          : 'Solar panels, inverters, complete kW systems & cable metres'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {(activeBusinessType === 'computer_laptop' || activeBusinessType === 'electronics_appliances'
                      ? [
                          { id: 'PIECE', label: 'Piece / Unit' },
                          { id: 'SET', label: 'Complete Set / System' },
                          { id: 'BOX', label: 'Box / Pack' },
                          { id: 'CARTON', label: 'Carton' }
                        ]
                      : activeBusinessType === 'electrical_sanitary'
                        ? [
                            { id: 'PIECE', label: 'Piece / Unit' },
                            { id: 'COIL', label: 'Cable Coil (90m)' },
                            { id: 'METRE', label: 'Metre (m)' },
                            { id: 'FOOT', label: 'Foot / Pipe (ft)' },
                            { id: 'BOX', label: 'Box / Pack' },
                            { id: 'CARTON', label: 'Carton' }
                          ]
                        : [
                            { id: 'PIECE', label: 'Piece / Unit' },
                            { id: 'SET', label: 'Complete System / Set' },
                            { id: 'KW', label: 'Kilowatt (kW)' },
                            { id: 'METRE', label: 'DC Cable Metre (m)' },
                            { id: 'BOX', label: 'Box / Pack' }
                          ]
                    ).map((u) => {
                      const active = unit === u.id;
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            setIsWeighingScale(false);
                            setUnit(u.id);
                          }}
                          style={{
                            padding: '6px 11px',
                            borderRadius: '7px',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: active ? '2px solid var(--accent-indigo)' : '1px solid var(--border-subtle)',
                            backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                            color: active ? 'var(--text-primary)' : 'var(--text-secondary)'
                          }}
                        >
                          {u.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : !isBoutiqueLicensed ? (
                <div
                  style={{
                    marginBottom: '14px',
                    padding: '12px 14px',
                    borderRadius: '10px',
                    backgroundColor: 'var(--bg-surface-elevated)',
                    border: '1px solid var(--border-subtle)'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
                    <label className="form-label" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <Scale size={13} color="var(--accent-emerald)" />
                      <span>Selling Unit / Weight Scale</span>
                    </label>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      {currentWeightMode === 'CUSTOM_WEIGHT'
                        ? 'Loose item sold by custom weight at checkout (e.g. 250g, 750g, 1.5kg, or by PKR amount)'
                        : currentWeightMode === '1KG'
                          ? 'Fixed 1 kg pack or unit'
                          : currentWeightMode === '500G'
                            ? 'Fixed 500 g pack or portion'
                            : 'Standard countable unit / item'}
                    </span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
                    {(
                      [
                        { id: 'UNIT', title: 'Per Unit / Piece', sub: 'Countable item' },
                        { id: '1KG', title: '1 kg', sub: 'Fixed 1 kg pack' },
                        { id: '500G', title: '500 g', sub: 'Fixed 500 g pack' },
                        { id: 'CUSTOM_WEIGHT', title: 'Custom Weight', sub: 'Loose / Scale (kg/g)' }
                      ] as Array<{ id: SellingWeightMode; title: string; sub: string }>
                    ).map((opt) => {
                      const active = currentWeightMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleSelectWeightMode(opt.id)}
                          style={{
                            padding: '8px 10px',
                            borderRadius: '8px',
                            textAlign: 'left',
                            cursor: 'pointer',
                            border: active ? '2px solid var(--accent-indigo)' : '1px solid var(--border-subtle)',
                            backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '2px'
                          }}
                        >
                          <div style={{ fontSize: '12px', fontWeight: 800, color: active ? 'var(--text-primary)' : 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span>{opt.title}</span>
                            {active && <Check size={12} color="var(--accent-indigo)" />}
                          </div>
                          <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{opt.sub}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* ========================================================================
                  STRUCTURED HARDWARE & TECHNICAL SPECIFICATIONS (RIGHT ABOVE PRICING!)
                  ======================================================================== */}
              {isTradeLicensed && (
                <div
                  style={{
                    marginBottom: '14px',
                    padding: '14px 16px',
                    borderRadius: '11px',
                    border: '1.5px solid rgba(99, 102, 241, 0.38)',
                    backgroundColor: 'var(--accent-soft)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '11px'
                  }}
                >
                  {activeBusinessType === 'computer_laptop' ? (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                        <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '7px' }}>
                          <Cpu size={16} color="var(--accent-indigo)" />
                          <span>Laptop &amp; PC Hardware Specifications</span>
                        </div>
                        <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                          {(['Brand New (Box Pack)', 'Used / Imported (A+)', 'Open Box', 'Refurbished'] as const).map((cond) => (
                            <button
                              key={cond}
                              type="button"
                              onClick={() => setHwCondition(cond)}
                              style={{
                                padding: '3px 9px',
                                borderRadius: '999px',
                                fontSize: '10.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                border: hwCondition === cond ? '1.5px solid var(--accent-indigo)' : '1px solid var(--border-subtle)',
                                backgroundColor: hwCondition === cond ? 'var(--accent-indigo)' : 'var(--bg-card)',
                                color: hwCondition === cond ? '#ffffff' : 'var(--text-secondary)'
                              }}
                            >
                              {cond}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Hardware Item Type Selector */}
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        {(
                          [
                            { id: 'LAPTOP', label: 'Laptop / Notebook' },
                            { id: 'DESKTOP', label: 'Desktop / Workstation' },
                            { id: 'GPU', label: 'Graphics Card (GPU)' },
                            { id: 'MONITOR', label: 'Monitor / Display' },
                            { id: 'STORAGE_RAM', label: 'RAM / SSD / Storage' },
                            { id: 'COMPONENT', label: 'CPU / Motherboard / PSU' },
                            { id: 'ACCESSORY', label: 'Peripheral / Accessory' }
                          ] as const
                        ).map((ht) => (
                          <button
                            key={ht.id}
                            type="button"
                            onClick={() => setHwItemType(ht.id)}
                            style={{
                              padding: '5px 10px',
                              borderRadius: '7px',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: hwItemType === ht.id ? '2px solid var(--accent-indigo)' : '1px solid var(--border-subtle)',
                              backgroundColor: hwItemType === ht.id ? 'var(--bg-card)' : 'var(--bg-surface-elevated)',
                              color: hwItemType === ht.id ? 'var(--accent-indigo)' : 'var(--text-secondary)'
                            }}
                          >
                            {ht.label}
                          </button>
                        ))}
                      </div>

                      {(hwItemType === 'LAPTOP' || hwItemType === 'DESKTOP') && (
                        <>
                          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr', gap: '10px' }}>
                            <div>
                              <label className="form-label" style={{ fontSize: '11px' }}>Processor (CPU &amp; Generation) *</label>
                              <input
                                type="text"
                                className="form-input"
                                style={{ fontSize: '12px' }}
                                placeholder="e.g. Core i7-1365U (13th Gen) / Ryzen 7 / M3"
                                value={hwCpu}
                                onChange={(e) => setHwCpu(e.target.value)}
                              />
                            </div>
                            <div>
                              <label className="form-label" style={{ fontSize: '11px' }}>RAM (Capacity &amp; Type)</label>
                              <input
                                type="text"
                                className="form-input"
                                style={{ fontSize: '12px' }}
                                placeholder="e.g. 16GB DDR5"
                                value={hwRam}
                                onChange={(e) => setHwRam(e.target.value)}
                              />
                              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '4px' }}>
                                {['8GB DDR4', '16GB DDR4', '16GB DDR5', '32GB DDR5'].map((r) => (
                                  <button key={r} type="button" onClick={() => setHwRam(r)} style={{ fontSize: '9.5px', padding: '1px 6px', borderRadius: '4px', border: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)', cursor: 'pointer' }}>{r}</button>
                                ))}
                              </div>
                            </div>
                            <div>
                              <label className="form-label" style={{ fontSize: '11px' }}>Storage (SSD / NVMe / HDD)</label>
                              <input
                                type="text"
                                className="form-input"
                                style={{ fontSize: '12px' }}
                                placeholder="e.g. 512GB NVMe SSD"
                                value={hwStorage}
                                onChange={(e) => setHwStorage(e.target.value)}
                              />
                              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '4px' }}>
                                {['256GB NVMe', '512GB NVMe', '1TB NVMe', '2TB NVMe'].map((st) => (
                                  <button key={st} type="button" onClick={() => setHwStorage(st)} style={{ fontSize: '9.5px', padding: '1px 6px', borderRadius: '4px', border: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)', cursor: 'pointer' }}>{st}</button>
                                ))}
                              </div>
                            </div>
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.2fr', gap: '10px' }}>
                            <div>
                              <label className="form-label" style={{ fontSize: '11px' }}>Graphics (GPU / VRAM)</label>
                              <input
                                type="text"
                                className="form-input"
                                style={{ fontSize: '12px' }}
                                placeholder="e.g. Intel Iris Xe / RTX 4060 8GB"
                                value={hwGpu}
                                onChange={(e) => setHwGpu(e.target.value)}
                              />
                            </div>
                            <div>
                              <label className="form-label" style={{ fontSize: '11px' }}>
                                {hwItemType === 'LAPTOP' ? 'Display / Screen Size' : 'Casing & Power Supply (PSU)'}
                              </label>
                              <input
                                type="text"
                                className="form-input"
                                style={{ fontSize: '12px' }}
                                placeholder={hwItemType === 'LAPTOP' ? 'e.g. 14" FHD+ IPS Touch / 15.6" 144Hz' : 'e.g. Lian Li Mesh • 750W 80+ Gold'}
                                value={hwDisplay}
                                onChange={(e) => setHwDisplay(e.target.value)}
                              />
                            </div>
                            <div>
                              <label className="form-label" style={{ fontSize: '11px' }}>OS / Battery / Keyboard / Color</label>
                              <input
                                type="text"
                                className="form-input"
                                style={{ fontSize: '12px' }}
                                placeholder="e.g. Win 11 Pro • Backlit KB • Fingerprint"
                                value={hwExtras}
                                onChange={(e) => setHwExtras(e.target.value)}
                              />
                            </div>
                          </div>
                        </>
                      )}

                      {hwItemType === 'GPU' && (
                        <div style={{ display: 'grid', gridTemplateColumns: '1.1fr 0.9fr 1fr 1fr', gap: '10px' }}>
                          <div>
                            <label className="form-label" style={{ fontSize: '11px' }}>GPU Chipset *</label>
                            <input type="text" className="form-input" style={{ fontSize: '12px' }} placeholder="e.g. GeForce RTX 4060 Ti" value={hwCpu} onChange={(e) => setHwCpu(e.target.value)} />
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '11px' }}>VRAM Memory</label>
                            <input type="text" className="form-input" style={{ fontSize: '12px' }} placeholder="e.g. 8GB GDDR6 / 16GB" value={hwRam} onChange={(e) => setHwRam(e.target.value)} />
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '11px' }}>Cooling / Edition</label>
                            <input type="text" className="form-input" style={{ fontSize: '12px' }} placeholder="e.g. Triple Fan Gaming OC" value={hwDisplay} onChange={(e) => setHwDisplay(e.target.value)} />
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '11px' }}>Bus / Power Connector</label>
                            <input type="text" className="form-input" style={{ fontSize: '12px' }} placeholder="e.g. PCIe 4.0 • 8-Pin • 650W" value={hwExtras} onChange={(e) => setHwExtras(e.target.value)} />
                          </div>
                        </div>
                      )}

                      {hwItemType === 'MONITOR' && (
                        <div style={{ display: 'grid', gridTemplateColumns: '0.8fr 1fr 1.1fr 1.1fr', gap: '10px' }}>
                          <div>
                            <label className="form-label" style={{ fontSize: '11px' }}>Screen Size *</label>
                            <input type="text" className="form-input" style={{ fontSize: '12px' }} placeholder='e.g. 27" / 24" / 32"' value={hwDisplay} onChange={(e) => setHwDisplay(e.target.value)} />
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '11px' }}>Resolution</label>
                            <input type="text" className="form-input" style={{ fontSize: '12px' }} placeholder="e.g. 2K QHD (2560x1440)" value={hwCpu} onChange={(e) => setHwCpu(e.target.value)} />
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '11px' }}>Refresh Rate &amp; Panel</label>
                            <input type="text" className="form-input" style={{ fontSize: '12px' }} placeholder="e.g. 165Hz Fast IPS / 1ms" value={hwRam} onChange={(e) => setHwRam(e.target.value)} />
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '11px' }}>Ports &amp; Stand</label>
                            <input type="text" className="form-input" style={{ fontSize: '12px' }} placeholder="e.g. HDMI 2.1 + DP • Height Adj" value={hwExtras} onChange={(e) => setHwExtras(e.target.value)} />
                          </div>
                        </div>
                      )}

                      {(hwItemType === 'STORAGE_RAM' || hwItemType === 'COMPONENT' || hwItemType === 'ACCESSORY') && (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1.1fr', gap: '10px' }}>
                          <div>
                            <label className="form-label" style={{ fontSize: '11px' }}>Capacity / Socket / Type *</label>
                            <input type="text" className="form-input" style={{ fontSize: '12px' }} placeholder="e.g. 1TB NVMe / 16GB DDR5 / AM5" value={hwCpu} onChange={(e) => setHwCpu(e.target.value)} />
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '11px' }}>Speed / Wattage / Rating</label>
                            <input type="text" className="form-input" style={{ fontSize: '12px' }} placeholder="e.g. 7000 MB/s / 5600MHz / 750W" value={hwRam} onChange={(e) => setHwRam(e.target.value)} />
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '11px' }}>Form Factor / Interface</label>
                            <input type="text" className="form-input" style={{ fontSize: '12px' }} placeholder="e.g. M.2 2280 / SODIMM / USB-C" value={hwStorage} onChange={(e) => setHwStorage(e.target.value)} />
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '11px' }}>Extra Details / Color</label>
                            <input type="text" className="form-input" style={{ fontSize: '12px' }} placeholder="e.g. Heatsink / Wireless RGB" value={hwExtras} onChange={(e) => setHwExtras(e.target.value)} />
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '7px' }}>
                        <Cpu size={16} color="var(--accent-indigo)" />
                        <span>
                          {activeBusinessType === 'electronics_appliances'
                            ? 'Appliance Capacity & Technical Specifications'
                            : activeBusinessType === 'electrical_sanitary'
                              ? 'Cable / Pipe Gauge, Material & Specifications'
                              : 'Solar / Inverter Capacity & Technical Specifications'}
                        </span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1.1fr', gap: '10px' }}>
                        <div>
                          <label className="form-label" style={{ fontSize: '11px' }}>
                            {activeBusinessType === 'electronics_appliances' ? 'Capacity / Screen Size' : activeBusinessType === 'electrical_sanitary' ? 'Gauge / Size / Rating' : 'Wattage / kW Rating'}
                          </label>
                          <input
                            type="text"
                            className="form-input"
                            style={{ fontSize: '12px' }}
                            placeholder={activeBusinessType === 'electronics_appliances' ? 'e.g. 1.5 Ton / 55-inch / 16 Cu.Ft' : activeBusinessType === 'electrical_sanitary' ? 'e.g. 7/29 / 25mm / 32A' : 'e.g. 585W / 6kW / 51.2V 100Ah'}
                            value={hwCpu}
                            onChange={(e) => setHwCpu(e.target.value)}
                          />
                        </div>
                        <div>
                          <label className="form-label" style={{ fontSize: '11px' }}>
                            {activeBusinessType === 'electronics_appliances' ? 'Technology / Series' : activeBusinessType === 'electrical_sanitary' ? 'Material / Grade' : 'Cell / Inverter Type'}
                          </label>
                          <input
                            type="text"
                            className="form-input"
                            style={{ fontSize: '12px' }}
                            placeholder={activeBusinessType === 'electronics_appliances' ? 'e.g. DC Inverter T3 / 4K QLED' : activeBusinessType === 'electrical_sanitary' ? 'e.g. 99.9% Pure Copper / PN-20' : 'e.g. N-Type Bifacial / Dual MPPT IP65'}
                            value={hwRam}
                            onChange={(e) => setHwRam(e.target.value)}
                          />
                        </div>
                        <div>
                          <label className="form-label" style={{ fontSize: '11px' }}>Voltage / Standard</label>
                          <input
                            type="text"
                            className="form-input"
                            style={{ fontSize: '12px' }}
                            placeholder={activeBusinessType === 'electrical_sanitary' ? 'e.g. 450/750V / Hot & Cold' : 'e.g. 220V / 48V LiFePO4'}
                            value={hwStorage}
                            onChange={(e) => setHwStorage(e.target.value)}
                          />
                        </div>
                        <div>
                          <label className="form-label" style={{ fontSize: '11px' }}>Additional Invoice Specs</label>
                          <input
                            type="text"
                            className="form-input"
                            style={{ fontSize: '12px' }}
                            placeholder="Printed on A4 Invoice & Quotations"
                            value={hwExtras}
                            onChange={(e) => setHwExtras(e.target.value)}
                          />
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Pricing, Stock & Tax Rate */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1.15fr', gap: '12px' }}>
                <div className="form-group">
                  <label className="form-label">
                    {currentWeightMode === 'CUSTOM_WEIGHT' || currentWeightMode === '1KG'
                      ? 'Cost Price (per 1 kg) *'
                      : currentWeightMode === '500G'
                        ? 'Cost Price (per 500 g) *'
                        : 'Cost Price (PKR) *'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    className="form-input mono"
                    value={costPriceRupees}
                    onChange={(e) => setCostPriceRupees(Number(e.target.value))}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">
                    {currentWeightMode === 'CUSTOM_WEIGHT' || currentWeightMode === '1KG'
                      ? 'Selling Price (per 1 kg) *'
                      : currentWeightMode === '500G'
                        ? 'Selling Price (per 500 g) *'
                        : 'Selling Price (PKR) *'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    className="form-input mono"
                    style={{ fontWeight: 700, color: 'var(--price-text)' }}
                    value={sellingPriceRupees}
                    onChange={(e) => setSellingPriceRupees(Number(e.target.value))}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">
                    {isBoutiqueLicensed && useVariantMatrix
                      ? 'Matrix Stock'
                      : isPharmacyLicensed && isMedicineProduct && useMedicineVariants
                        ? 'Variant Stock'
                        : currentWeightMode === 'CUSTOM_WEIGHT'
                          ? 'Total Loose Stock (kg) *'
                          : currentWeightMode === '1KG'
                            ? 'Stock (1 kg packs) *'
                            : currentWeightMode === '500G'
                              ? 'Stock (500 g packs) *'
                              : 'Stock Quantity *'}
                  </label>
                  {isBoutiqueLicensed && useVariantMatrix ? (
                    <div
                      className="form-input mono"
                      style={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        color: totalVariantStock > 0 ? 'var(--accent-emerald)' : 'var(--accent-rose)',
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between'
                      }}
                    >
                      <span>{totalVariantStock} Units</span>
                      <span style={{ fontSize: '10px', fontFamily: 'var(--font-sans)', color: 'var(--text-muted)', fontWeight: 600 }}>
                        {stockedCombinations.filter((c) => c.qty > 0).length} combos
                      </span>
                    </div>
                  ) : isPharmacyLicensed && isMedicineProduct && useMedicineVariants ? (
                    <div
                      className="form-input mono"
                      style={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        color: totalMedicineVariantStock > 0 ? 'var(--accent-emerald)' : 'var(--accent-rose)',
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between'
                      }}
                    >
                      <span>{totalMedicineVariantStock} Units</span>
                      <span style={{ fontSize: '10px', fontFamily: 'var(--font-sans)', color: 'var(--text-muted)', fontWeight: 600 }}>
                        {medicineVariants.length} variants
                      </span>
                    </div>
                  ) : (
                    <input
                      type="number"
                      min="0"
                      step={currentWeightMode === 'CUSTOM_WEIGHT' ? '0.001' : '1'}
                      required
                      className="form-input mono"
                      value={initialStock}
                      onChange={(e) => setInitialStock(Number(e.target.value))}
                    />
                  )}
                </div>

                <div className="form-group">
                  <label className="form-label">Tax Rule</label>
                  <select
                    className="form-select"
                    value={taxRateId}
                    onChange={(e) => setTaxRateId(e.target.value)}
                  >
                    <option value="">Store Default Tax</option>
                    {taxRates.map((tr: any) => (
                      <option key={tr.id} value={tr.id}>
                        {tr.name} ({((tr.rateBasisPoints || 0) / 100).toFixed(2).replace(/\.00$/, '')}%)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* ========================================================================
                  BOUTIQUE & APPAREL LICENSE ONLY: Fabric, Custom Colours & Size×Colour Matrix
                  ======================================================================== */}
              {isBoutiqueLicensed && (
                <div style={{
                  marginTop: '6px',
                  marginBottom: '16px',
                  padding: '16px',
                  borderRadius: '12px',
                  border: '1px solid var(--border-accent)',
                  backgroundColor: 'var(--accent-soft)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Layers size={16} color="var(--accent-indigo)" />
                      <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-primary)' }}>
                        Boutique Apparel, Custom Colours & Size × Colour Stock
                      </span>
                    </div>

                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 700, color: 'var(--accent-text)', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={useVariantMatrix}
                        onChange={(e) => setUseVariantMatrix(e.target.checked)}
                      />
                      <span>Manage Stock by Size & Colour Combinations</span>
                    </label>
                  </div>

                  {/* Fabric / Material Field */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label">Fabric / Material Preset</label>
                      <select
                        className="form-select"
                        value={BOUTIQUE_FABRICS.includes(fabric) ? fabric : '__CUSTOM__'}
                        onChange={(e) => {
                          if (e.target.value !== '__CUSTOM__') setFabric(e.target.value);
                        }}
                      >
                        {BOUTIQUE_FABRICS.map((f) => (
                          <option key={f} value={f}>{f}</option>
                        ))}
                        <option value="__CUSTOM__">Custom Fabric / Material...</option>
                      </select>
                    </div>
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label">Custom Fabric Description</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="e.g. Organza Silk 3-Piece"
                        value={fabric}
                        onChange={(e) => setFabric(e.target.value)}
                      />
                    </div>
                  </div>

                  {useVariantMatrix && (
                    <>
                      {/* 1. Sizes Selector + Custom Size */}
                      <div style={{
                        padding: '12px 14px',
                        borderRadius: '10px',
                        backgroundColor: 'var(--bg-card)',
                        border: '1px solid var(--border-subtle)'
                      }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
                          <span className="form-label" style={{ margin: 0 }}>1. Select Available Sizes</span>
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                            {(
                              [
                                ['ALPHA', 'Alpha (XS–3XL)'],
                                ['NUMERIC', 'Numeric (36–46)'],
                                ['WAIST', 'Waist (28–40)'],
                                ['KIDS', 'Kids'],
                                ['FREE', 'Free / Unstitched']
                              ] as [SizeGroupKey, string][]
                            ).map(([key, label]) => (
                              <button
                                key={key}
                                type="button"
                                onClick={() => setSizeGroup(key)}
                                style={{
                                  padding: '3px 8px',
                                  fontSize: '10.5px',
                                  fontWeight: 700,
                                  borderRadius: '5px',
                                  border: '1px solid var(--border-subtle)',
                                  backgroundColor: sizeGroup === key ? 'var(--accent-indigo)' : 'var(--bg-surface-elevated)',
                                  color: sizeGroup === key ? '#ffffff' : 'var(--text-secondary)',
                                  cursor: 'pointer'
                                }}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: '7px', flexWrap: 'wrap', alignItems: 'center' }}>
                          {availableSizeChoices.map((sz) => {
                            const active = selectedSizes.includes(sz);
                            return (
                              <button
                                key={sz}
                                type="button"
                                onClick={() => toggleSizeSelection(sz)}
                                style={{
                                  padding: '5px 11px',
                                  borderRadius: '7px',
                                  border: active ? '2px solid var(--accent-indigo)' : '1px solid var(--border-strong)',
                                  backgroundColor: active ? 'var(--accent-soft-strong)' : 'var(--bg-surface-elevated)',
                                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                                  fontSize: '12px',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px'
                                }}
                              >
                                <span>{sz}</span>
                                {active && <Check size={12} color="var(--accent-indigo)" />}
                              </button>
                            );
                          })}

                          <div style={{ display: 'inline-flex', gap: '5px', marginLeft: 'auto' }}>
                            <input
                              type="text"
                              placeholder="+ Custom size (e.g. 48)"
                              className="form-input"
                              style={{ width: '150px', height: '31px', fontSize: '11.5px', padding: '4px 8px' }}
                              value={newSizeInput}
                              onChange={(e) => setNewSizeInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleAddCustomSize();
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ height: '31px', padding: '0 10px', fontSize: '11px' }}
                              onClick={handleAddCustomSize}
                            >
                              Add Size
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* 2. Colours & Custom Shade Creator */}
                      <div style={{
                        padding: '12px 14px',
                        borderRadius: '10px',
                        backgroundColor: 'var(--bg-card)',
                        border: '1px solid var(--border-subtle)'
                      }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
                          <span className="form-label" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <Palette size={13} color="var(--accent-indigo)" />
                            2. Select Colours or Add Custom Shade
                          </span>

                          {/* Custom Colour Creator */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <input
                              type="color"
                              value={customColorHex}
                              onChange={(e) => setCustomColorHex(e.target.value)}
                              title="Pick exact colour shade"
                              style={{
                                width: '30px',
                                height: '30px',
                                padding: '2px',
                                borderRadius: '6px',
                                border: '1px solid var(--border-strong)',
                                backgroundColor: 'var(--input-bg)',
                                cursor: 'pointer'
                              }}
                            />
                            <input
                              type="text"
                              placeholder="Custom shade (e.g. Pistachio, Champagne)"
                              className="form-input"
                              style={{ width: '215px', height: '30px', fontSize: '11.5px', padding: '4px 9px' }}
                              value={customColorName}
                              onChange={(e) => setCustomColorName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleAddCustomColor();
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="btn-primary"
                              style={{ height: '30px', padding: '0 11px', fontSize: '11px' }}
                              onClick={handleAddCustomColor}
                              disabled={!customColorName.trim()}
                            >
                              <Plus size={13} /> Add Custom Colour
                            </button>
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: '7px', flexWrap: 'wrap' }}>
                          {paletteColors.map((col) => {
                            const active = selectedColors.includes(col.name);
                            return (
                              <button
                                key={col.name}
                                type="button"
                                onClick={() => toggleColorSelection(col.name)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '7px',
                                  padding: '5px 10px',
                                  borderRadius: '7px',
                                  border: active ? '2px solid var(--accent-indigo)' : '1px solid var(--border-strong)',
                                  backgroundColor: active ? 'var(--accent-soft-strong)' : 'var(--bg-surface-elevated)',
                                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                                  fontSize: '11.5px',
                                  fontWeight: 600,
                                  cursor: 'pointer'
                                }}
                              >
                                <span style={{
                                  width: '12px',
                                  height: '12px',
                                  borderRadius: '50%',
                                  backgroundColor: col.hex,
                                  border: '1px solid var(--border-strong)',
                                  flexShrink: 0
                                }} />
                                <span>{col.name}</span>
                                {active && <Check size={12} color="var(--accent-indigo)" />}
                                {col.isCustom && (
                                  <span
                                    onClick={(e) => handleDeleteCustomColor(col.name, e)}
                                    title="Remove custom shade from saved palette"
                                    style={{ marginLeft: '2px', color: 'var(--text-muted)', fontSize: '11px', lineHeight: 1 }}
                                  >
                                    ×
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* 3. Individual Size × Colour Quantity Matrix */}
                      <div style={{
                        padding: '12px 14px',
                        borderRadius: '10px',
                        backgroundColor: 'var(--bg-card)',
                        border: '1px solid var(--border-subtle)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px'
                      }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                          <div>
                            <span className="form-label" style={{ margin: 0 }}>
                              3. Assign Stock per Size × Colour Combination
                            </span>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                              Enter stock for available combinations (e.g. S/Black = 5, M/White = 8). Any combination left at <strong>0</strong> is automatically <strong>Out of Stock</strong>.
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <input
                              type="number"
                              min="0"
                              className="form-input mono"
                              style={{ width: '64px', height: '29px', fontSize: '11.5px', padding: '2px 6px', textAlign: 'center' }}
                              value={matrixFillQty}
                              onChange={(e) => setMatrixFillQty(Number(e.target.value))}
                            />
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ height: '29px', padding: '0 9px', fontSize: '11px' }}
                              onClick={() => handleFillSelectedMatrix(matrixFillQty)}
                            >
                              Fill Grid
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ height: '29px', padding: '0 9px', fontSize: '11px', color: 'var(--accent-rose)' }}
                              onClick={() => handleFillSelectedMatrix(0)}
                            >
                              Clear (0)
                            </button>
                          </div>
                        </div>

                        {/* Quick Single Combination Adder */}
                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          flexWrap: 'wrap',
                          padding: '8px 10px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-inset)',
                          border: '1px solid var(--border-subtle)'
                        }}>
                          <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-secondary)' }}>Quick Set Pair:</span>
                          <select
                            className="form-select"
                            style={{ width: '110px', height: '30px', fontSize: '11.5px', padding: '3px 8px' }}
                            value={quickComboSize}
                            onChange={(e) => setQuickComboSize(e.target.value)}
                          >
                            {availableSizeChoices.map((sz) => (
                              <option key={sz} value={sz}>{sz}</option>
                            ))}
                          </select>
                          <select
                            className="form-select"
                            style={{ width: '150px', height: '30px', fontSize: '11.5px', padding: '3px 8px' }}
                            value={quickComboColor}
                            onChange={(e) => setQuickComboColor(e.target.value)}
                          >
                            {paletteColors.map((c) => (
                              <option key={c.name} value={c.name}>{c.name}</option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min="0"
                            className="form-input mono"
                            style={{ width: '74px', height: '30px', fontSize: '12px', padding: '3px 8px', textAlign: 'center' }}
                            value={quickComboQty}
                            onChange={(e) => setQuickComboQty(Number(e.target.value))}
                          />
                          <button
                            type="button"
                            className="btn-primary"
                            style={{ height: '30px', padding: '0 12px', fontSize: '11px' }}
                            onClick={handleQuickAddCombination}
                          >
                            + Set Qty
                          </button>
                        </div>

                        {/* Interactive 2D Size × Colour Quantity Grid */}
                        {selectedSizes.length > 0 && selectedColors.length > 0 ? (
                          <div style={{ overflowX: 'auto', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                            <table className="data-table" style={{ fontSize: '12px' }}>
                              <thead>
                                <tr>
                                  <th style={{ padding: '9px 12px' }}>Size \ Colour</th>
                                  {selectedColors.map((col) => {
                                    const hex = resolveColorHex(col, undefined, paletteColors);
                                    return (
                                      <th key={col} style={{ padding: '9px 12px', textAlign: 'center' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                          <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: hex, border: '1px solid var(--border-strong)' }} />
                                          <span>{col}</span>
                                        </span>
                                      </th>
                                    );
                                  })}
                                </tr>
                              </thead>
                              <tbody>
                                {selectedSizes.map((sz) => (
                                  <tr key={sz}>
                                    <td style={{ padding: '8px 12px', fontWeight: 800, color: 'var(--accent-text)', whiteSpace: 'nowrap' }}>
                                      {sz}
                                    </td>
                                    {selectedColors.map((col) => {
                                      const qty = Math.max(0, Number(combinationStockMap[comboKey(sz, col)] || 0));
                                      return (
                                        <td key={col} style={{ padding: '7px 10px', textAlign: 'center' }}>
                                          <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                                            <input
                                              type="number"
                                              min="0"
                                              className="form-input mono"
                                              style={{
                                                width: '72px',
                                                height: '30px',
                                                padding: '3px 6px',
                                                textAlign: 'center',
                                                fontWeight: 700,
                                                fontSize: '12px',
                                                borderColor: qty > 0 ? 'rgba(16, 185, 129, 0.45)' : 'var(--border-subtle)',
                                                color: qty > 0 ? 'var(--accent-emerald)' : 'var(--text-muted)'
                                              }}
                                              value={qty}
                                              onChange={(e) => setCellQty(sz, col, Number(e.target.value))}
                                            />
                                            <span style={{ fontSize: '9.5px', fontWeight: 600, color: qty > 0 ? 'var(--accent-emerald)' : 'var(--text-muted)' }}>
                                              {qty > 0 ? 'In Stock' : 'Out of Stock'}
                                            </span>
                                          </div>
                                        </td>
                                      );
                                    })}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <div style={{ fontSize: '12px', color: 'var(--text-muted)', textAlign: 'center', padding: '12px' }}>
                            Select at least one Size and one Colour above to assign quantities.
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* ========================================================================
                  PHARMACY LICENSE ONLY: Pharmaceutical & Medicine Tracking Card
                  ======================================================================== */}
              {isPharmacyLicensed && (
                <div style={{
                  marginTop: '8px',
                  marginBottom: '14px',
                  border: '1px solid var(--border-accent)',
                  borderRadius: '10px',
                  backgroundColor: 'var(--accent-soft)',
                  padding: '14px'
                }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      cursor: 'pointer'
                    }}
                    onClick={() => setShowMedicineDetails((prev) => !prev)}
                  >
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', margin: 0 }}>
                      <input
                        type="checkbox"
                        checked={isMedicineProduct}
                        onChange={(e) => {
                          e.stopPropagation();
                          setIsMedicineProduct(e.target.checked);
                          if (e.target.checked) setShowMedicineDetails(true);
                        }}
                      />
                      <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Pill size={14} color="var(--accent-indigo)" />
                        Pharmaceutical / Medicine Tracking (Batch, Expiry, Formula)
                      </span>
                    </label>
                    {showMedicineDetails ? <ChevronUp size={16} color="var(--text-muted)" /> : <ChevronDown size={16} color="var(--text-muted)" />}
                  </div>

                  {isMedicineProduct && showMedicineDetails && (
                    <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '12px', paddingTop: '12px', borderTop: '1px solid var(--border-subtle)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', padding: '8px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                        <div>
                          <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)' }}>
                            Multiple Strengths / Dosage Forms (mg, ml, Tablets, Syrups, Injections)
                          </div>
                          <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                            Enable when one medicine brand is sold in multiple mg strengths or forms (e.g., 250mg Syrup + 500mg Tablets), each with its own batch, expiry date, price &amp; stock.
                          </div>
                        </div>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 700, color: 'var(--accent-indigo)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                          <input
                            type="checkbox"
                            checked={useMedicineVariants}
                            onChange={(e) => {
                              setUseMedicineVariants(e.target.checked);
                              if (e.target.checked && medicineVariants.length === 0) {
                                handleAddMedicineVariantRow({ dosageForm: 'Tablets', strength: '500mg' });
                              }
                            }}
                          />
                          <span>Manage Medicine Variants</span>
                        </label>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: useMedicineVariants ? '1fr' : '1.4fr 1fr', gap: '10px' }}>
                        <div className="form-group" style={{ margin: 0 }}>
                          <label className="form-label" style={{ fontSize: '11px' }}>Generic Formula (Active Substance)</label>
                          <input
                            type="text"
                            placeholder="e.g. Amoxicillin / Paracetamol"
                            className="form-input"
                            style={{ fontSize: '12px' }}
                            value={genericFormula}
                            onChange={(e) => setGenericFormula(e.target.value)}
                          />
                        </div>

                        {!useMedicineVariants && (
                          <div className="form-group" style={{ margin: 0 }}>
                            <label className="form-label" style={{ fontSize: '11px' }}>Strength / Dosage</label>
                            <input
                              type="text"
                              placeholder="e.g. 500mg or 120mg/5ml"
                              className="form-input"
                              style={{ fontSize: '12px' }}
                              value={strength}
                              onChange={(e) => setStrength(e.target.value)}
                            />
                          </div>
                        )}
                      </div>

                      {!useMedicineVariants ? (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                          <div className="form-group" style={{ margin: 0 }}>
                            <label className="form-label" style={{ fontSize: '11px' }}>Dosage Form</label>
                            <select
                              className="form-select"
                              style={{ fontSize: '12px' }}
                              value={dosageForm}
                              onChange={(e) => setDosageForm(e.target.value)}
                            >
                              <option value="Tablets">Tablets</option>
                              <option value="Capsules">Capsules</option>
                              <option value="Syrup">Syrup</option>
                              <option value="Suspension">Suspension</option>
                              <option value="Injection">Injection</option>
                              <option value="Ointment">Cream / Ointment</option>
                              <option value="Drops">Eye / Ear Drops</option>
                              <option value="Inhaler">Inhaler</option>
                              <option value="Sachet">Sachet / Powder</option>
                            </select>
                          </div>

                          <div className="form-group" style={{ margin: 0 }}>
                            <label className="form-label" style={{ fontSize: '11px' }}>Batch Number *</label>
                            <input
                              type="text"
                              required={isMedicineProduct && !useMedicineVariants}
                              placeholder="e.g. B-2026-99"
                              className="form-input mono"
                              style={{ fontSize: '12px' }}
                              value={batchNumber}
                              onChange={(e) => setBatchNumber(e.target.value)}
                            />
                          </div>

                          <div className="form-group" style={{ margin: 0 }}>
                            <label className="form-label" style={{ fontSize: '11px' }}>Expiry Date *</label>
                            <input
                              type="date"
                              required={isMedicineProduct && !useMedicineVariants}
                              className="form-input mono"
                              style={{ fontSize: '12px' }}
                              value={expiryDate}
                              onChange={(e) => setExpiryDate(e.target.value)}
                            />
                          </div>
                        </div>
                      ) : (
                        <div style={{ padding: '12px', borderRadius: '10px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                            <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-primary)' }}>
                              Strengths, Forms &amp; Per-Variant Batch Expiry ({medicineVariants.length})
                            </span>
                            <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                              {[
                                { label: '+ 250mg Tab', dosageForm: 'Tablets', strength: '250mg' },
                                { label: '+ 500mg Tab', dosageForm: 'Tablets', strength: '500mg' },
                                { label: '+ 120mg/5ml Syrup', dosageForm: 'Syrup', strength: '120mg/5ml', packSize: '60ml' },
                                { label: '+ 250mg/5ml Susp', dosageForm: 'Suspension', strength: '250mg/5ml', packSize: '90ml' },
                                { label: '+ 500mg Inj', dosageForm: 'Injection', strength: '500mg', packSize: '1 Vial' }
                              ].map((preset) => (
                                <button
                                  key={preset.label}
                                  type="button"
                                  className="btn-secondary"
                                  style={{ padding: '3px 8px', fontSize: '10.5px', fontWeight: 700 }}
                                  onClick={() => handleAddMedicineVariantRow(preset)}
                                >
                                  {preset.label}
                                </button>
                              ))}
                              <button
                                type="button"
                                className="btn-primary"
                                style={{ padding: '3px 9px', fontSize: '10.5px', fontWeight: 700 }}
                                onClick={() => handleAddMedicineVariantRow({ dosageForm: 'Tablets', strength: '' })}
                              >
                                <Plus size={11} /> Custom Variant
                              </button>
                            </div>
                          </div>

                          <div className="table-container" style={{ overflowX: 'auto' }}>
                            <table className="data-table" style={{ fontSize: '11.5px' }}>
                              <thead>
                                <tr>
                                  <th>Form</th>
                                  <th>Strength (mg / ml) *</th>
                                  <th>Pack</th>
                                  <th>Batch #</th>
                                  <th>Expiry Date *</th>
                                  <th>Cost</th>
                                  <th>Price *</th>
                                  <th>Stock</th>
                                  <th>Barcode</th>
                                  <th></th>
                                </tr>
                              </thead>
                              <tbody>
                                {medicineVariants.map((mv) => (
                                  <tr key={mv.key}>
                                    <td>
                                      <select
                                        className="form-select"
                                        style={{ minWidth: '105px', height: '30px', fontSize: '11px', padding: '2px 6px' }}
                                        value={mv.dosageForm}
                                        onChange={(e) => handleUpdateMedicineVariantRow(mv.key, { dosageForm: e.target.value })}
                                      >
                                        <option value="Tablets">Tablets</option>
                                        <option value="Capsules">Capsules</option>
                                        <option value="Syrup">Syrup</option>
                                        <option value="Suspension">Suspension</option>
                                        <option value="Injection">Injection</option>
                                        <option value="Drops">Drops</option>
                                        <option value="Ointment">Ointment</option>
                                        <option value="Sachet">Sachet</option>
                                        <option value="Inhaler">Inhaler</option>
                                      </select>
                                    </td>
                                    <td>
                                      <input
                                        type="text"
                                        required
                                        placeholder="e.g. 500mg"
                                        className="form-input"
                                        style={{ minWidth: '96px', height: '30px', fontSize: '11.5px', padding: '2px 7px' }}
                                        value={mv.strength}
                                        onChange={(e) => handleUpdateMedicineVariantRow(mv.key, { strength: e.target.value })}
                                      />
                                    </td>
                                    <td>
                                      <input
                                        type="text"
                                        placeholder="e.g. 60ml"
                                        className="form-input"
                                        style={{ width: '74px', height: '30px', fontSize: '11px', padding: '2px 6px' }}
                                        value={mv.packSize}
                                        onChange={(e) => handleUpdateMedicineVariantRow(mv.key, { packSize: e.target.value })}
                                      />
                                    </td>
                                    <td>
                                      <input
                                        type="text"
                                        placeholder="LOT-01"
                                        className="form-input mono"
                                        style={{ width: '92px', height: '30px', fontSize: '11px', padding: '2px 6px' }}
                                        value={mv.batchNumber}
                                        onChange={(e) => handleUpdateMedicineVariantRow(mv.key, { batchNumber: e.target.value })}
                                      />
                                    </td>
                                    <td>
                                      <input
                                        type="date"
                                        required
                                        className="form-input mono"
                                        style={{ minWidth: '124px', height: '30px', fontSize: '11px', padding: '2px 6px' }}
                                        value={mv.expiryDate}
                                        onChange={(e) => handleUpdateMedicineVariantRow(mv.key, { expiryDate: e.target.value })}
                                      />
                                    </td>
                                    <td>
                                      <input
                                        type="number"
                                        min="0"
                                        step="any"
                                        className="form-input mono"
                                        style={{ width: '72px', height: '30px', fontSize: '11px', padding: '2px 6px' }}
                                        value={mv.costPriceRupees}
                                        onChange={(e) => handleUpdateMedicineVariantRow(mv.key, { costPriceRupees: Number(e.target.value) })}
                                      />
                                    </td>
                                    <td>
                                      <input
                                        type="number"
                                        min="0"
                                        step="any"
                                        required
                                        className="form-input mono"
                                        style={{ width: '76px', height: '30px', fontSize: '11px', fontWeight: 700, padding: '2px 6px' }}
                                        value={mv.sellingPriceRupees}
                                        onChange={(e) => handleUpdateMedicineVariantRow(mv.key, { sellingPriceRupees: Number(e.target.value) })}
                                      />
                                    </td>
                                    <td>
                                      <input
                                        type="number"
                                        min="0"
                                        className="form-input mono"
                                        style={{ width: '64px', height: '30px', fontSize: '11px', fontWeight: 700, padding: '2px 6px' }}
                                        value={mv.currentStock}
                                        onChange={(e) => handleUpdateMedicineVariantRow(mv.key, { currentStock: Number(e.target.value) })}
                                      />
                                    </td>
                                    <td>
                                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                        <input
                                          type="text"
                                          className="form-input mono"
                                          style={{ width: '116px', height: '30px', fontSize: '10.5px', padding: '2px 6px' }}
                                          value={mv.barcode}
                                          onChange={(e) => handleUpdateMedicineVariantRow(mv.key, { barcode: e.target.value })}
                                        />
                                        <button
                                          type="button"
                                          className="btn-secondary"
                                          style={{ height: '30px', padding: '0 6px' }}
                                          title="Generate unique EAN-13 barcode for this variant"
                                          onClick={() => handleUpdateMedicineVariantRow(mv.key, { barcode: generateRandomBarcode() })}
                                        >
                                          <Zap size={11} />
                                        </button>
                                      </div>
                                    </td>
                                    <td>
                                      {medicineVariants.length > 1 && (
                                        <button
                                          type="button"
                                          onClick={() => handleRemoveMedicineVariantRow(mv.key)}
                                          style={{ background: 'none', border: 'none', color: 'var(--accent-rose)', cursor: 'pointer', padding: '4px' }}
                                          title="Remove variant"
                                        >
                                          <Trash2 size={13} />
                                        </button>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px', alignItems: 'end' }}>
                        <div className="form-group" style={{ margin: 0 }}>
                          <label className="form-label" style={{ fontSize: '11px' }}>Rack / Shelf Location</label>
                          <input
                            type="text"
                            placeholder="e.g. A-12"
                            className="form-input mono"
                            style={{ fontSize: '12px' }}
                            value={rackLocation}
                            onChange={(e) => setRackLocation(e.target.value)}
                          />
                        </div>
                        <div className="form-group" style={{ margin: 0 }}>
                          <label className="form-label" style={{ fontSize: '11px' }}>Near-Expiry Discount (%)</label>
                          <input
                            type="number"
                            min="0"
                            max="90"
                            className="form-input mono"
                            style={{ fontSize: '12px' }}
                            value={nearExpiryDiscountPct}
                            onChange={(e) => setNearExpiryDiscountPct(Number(e.target.value))}
                          />
                        </div>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', cursor: 'pointer', paddingBottom: '8px' }}>
                          <input
                            type="checkbox"
                            checked={requiresPrescription}
                            onChange={(e) => setRequiresPrescription(e.target.checked)}
                          />
                          <span style={{ color: 'var(--accent-rose)', fontWeight: 700 }}>Requires Rx</span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ========================================================================
                  PERISHABLE EXPIRY TRACKING (Grocery, Supermarket, Restaurant & Retail)
                  ======================================================================== */}
              {!isPharmacyLicensed && !isBoutiqueLicensed && !isTradeLicensed && (
                <div
                  style={{
                    marginBottom: '14px',
                    padding: '12px 14px',
                    borderRadius: '10px',
                    border: '1px solid rgba(245, 158, 11, 0.32)',
                    backgroundColor: 'rgba(245, 158, 11, 0.05)'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer', margin: 0 }}>
                      <input
                        type="checkbox"
                        checked={trackProductExpiry}
                        onChange={(e) => setTrackProductExpiry(e.target.checked)}
                      />
                      <span style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-primary)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <Calendar size={14} color="var(--accent-amber)" />
                        <span>Track Product Expiry Date &amp; Expiry Notifications</span>
                      </span>
                    </label>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      Triggers automatic header bell alerts &amp; blocks expired checkout
                    </span>
                  </div>

                  {trackProductExpiry && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginTop: '10px' }}>
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>Expiry Date *</label>
                        <input
                          type="date"
                          required={trackProductExpiry}
                          className="form-input mono"
                          style={{ fontSize: '12px' }}
                          value={expiryDate}
                          onChange={(e) => setExpiryDate(e.target.value)}
                        />
                      </div>
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>Batch / Lot Number (Optional)</label>
                        <input
                          type="text"
                          placeholder="e.g. LOT-2026-01"
                          className="form-input mono"
                          style={{ fontSize: '12px' }}
                          value={batchNumber}
                          onChange={(e) => setBatchNumber(e.target.value)}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ========================================================================
                  GROCERY & MART LICENSE ONLY: Bundle Promos & Bulk Tiers
                  ======================================================================== */}
              {isGroceryLicensed && (
                <div style={{ marginBottom: '14px', padding: '14px', border: '1px solid rgba(16, 185, 129, 0.3)', borderRadius: '10px', backgroundColor: 'rgba(16, 185, 129, 0.05)' }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--accent-emerald)', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Tag size={14} /> Multi-Buy Bundle Promos &amp; Bulk Quantity Tiers (Optional)
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', alignItems: 'end' }}>
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label" style={{ fontSize: '11px' }}>Bundle Promo (Qty:TotalPKR)</label>
                      <input type="text" placeholder="e.g. 3:400" className="form-input mono" style={{ fontSize: '12px' }} value={bundlePromo} onChange={(e) => setBundlePromo(e.target.value)} />
                    </div>
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label" style={{ fontSize: '11px' }}>Bulk Tier (MinQty:UnitPKR)</label>
                      <input type="text" placeholder="e.g. 12:130" className="form-input mono" style={{ fontSize: '12px' }} value={bulkTier} onChange={(e) => setBulkTier(e.target.value)} />
                    </div>
                  </div>
                </div>
              )}

              {/* ========================================================================
                  TRADE, ELECTRONICS, SOLAR, COMPUTERS & SANITARY: Display Placement, Serials & Warranty
                  ======================================================================== */}
              {isTradeLicensed && (
                <div style={{ marginBottom: '14px', padding: '14px', border: '1px solid var(--border-subtle)', borderRadius: '10px', backgroundColor: 'var(--bg-surface-elevated)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <ShieldCheck size={15} color="var(--accent-indigo)" />
                      <span>
                        {activeBusinessType === 'computer_laptop'
                          ? 'Unit Barcodes, Showroom Display Placement & Warranty'
                          : 'Serial Tracking, Trade Pricing & Warranty'}
                      </span>
                    </div>
                    {activeBusinessType !== 'electrical_sanitary' && (
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: 'var(--accent-text)', cursor: 'pointer' }}>
                        <input type="checkbox" checked={serialTrackingEnabled} onChange={(e) => setSerialTrackingEnabled(e.target.checked)} />
                        <span>Track Per-Unit Barcode &amp; Manufacturer Serial #</span>
                      </label>
                    )}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: !editingProduct && serialTrackingEnabled && activeBusinessType !== 'electrical_sanitary' ? '1.15fr 1fr 1fr' : '1fr 1fr', gap: '10px' }}>
                    {!editingProduct && serialTrackingEnabled && activeBusinessType !== 'electrical_sanitary' && (
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '11px' }}>Initial Stock Placement</label>
                        <select
                          className="form-select"
                          style={{ fontSize: '12px' }}
                          value={initialUnitPlacement}
                          onChange={(e) => setInitialUnitPlacement(e.target.value as 'ON_DISPLAY' | 'IN_STOCK')}
                        >
                          <option value="ON_DISPLAY">On Display (Showroom — Ready for Salesmen)</option>
                          <option value="IN_STOCK">In Stock (Backroom — Hidden from Salesmen)</option>
                        </select>
                      </div>
                    )}
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label" style={{ fontSize: '11px' }}>
                        {activeBusinessType === 'electrical_sanitary' ? 'Contractor / Trade Price (PKR)' : 'Dealer / Wholesale Price (PKR)'}
                      </label>
                      <input
                        type="number"
                        min="0"
                        className="form-input mono"
                        style={{ fontSize: '12px' }}
                        value={wholesalePriceRupees}
                        onChange={(e) => setWholesalePriceRupees(Number(e.target.value))}
                      />
                    </div>
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label" style={{ fontSize: '11px' }}>Warranty Period (Days)</label>
                      <input
                        type="number"
                        min="0"
                        placeholder="e.g. 365"
                        className="form-input mono"
                        style={{ fontSize: '12px' }}
                        value={warrantyDays}
                        onChange={(e) => setWarrantyDays(Number(e.target.value))}
                      />
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)' }}>Quick Warranty:</span>
                    {(activeBusinessType === 'computer_laptop'
                      ? [
                          { label: 'No Warranty', days: 0 },
                          { label: '7 Days Check', days: 7 },
                          { label: '15 Days Check', days: 15 },
                          { label: '1 Month', days: 30 },
                          { label: '6 Months', days: 180 },
                          { label: '1 Year Official', days: 365 },
                          { label: '2 Years', days: 730 },
                          { label: '3 Years (GPU/SSD/Monitor)', days: 1095 }
                        ]
                      : activeBusinessType === 'electronics_appliances'
                        ? [
                            { label: 'No Warranty', days: 0 },
                            { label: '1 Year Parts', days: 365 },
                            { label: '2 Years', days: 730 },
                            { label: '3 Years PCB', days: 1095 },
                            { label: '5 Years Compressor', days: 1825 },
                            { label: '10 Years Inverter Comp.', days: 3650 }
                          ]
                        : activeBusinessType === 'electrical_sanitary'
                          ? [
                              { label: 'No Warranty', days: 0 },
                              { label: '6 Months', days: 180 },
                              { label: '1 Year', days: 365 },
                              { label: '5 Years', days: 1825 },
                              { label: '10 Years (Pipes/Fittings)', days: 3650 }
                            ]
                          : [
                              { label: 'No Warranty', days: 0 },
                              { label: '1 Year', days: 365 },
                              { label: '5 Years (Inverter/Battery)', days: 1825 },
                              { label: '10 Years (Lithium/Product)', days: 3650 },
                              { label: '12 Years (PV Panel)', days: 4380 }
                            ]
                    ).map((preset) => (
                      <button
                        key={preset.days}
                        type="button"
                        className="btn-secondary"
                        style={{
                          padding: '3px 8px',
                          fontSize: '10.5px',
                          fontWeight: 700,
                          borderColor: warrantyDays === preset.days ? 'var(--accent-indigo)' : 'var(--border-subtle)',
                          color: warrantyDays === preset.days ? 'var(--accent-indigo)' : 'var(--text-secondary)'
                        }}
                        onClick={() => setWarrantyDays(preset.days)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  {!editingProduct && serialTrackingEnabled && initialStock > 0 && activeBusinessType !== 'electrical_sanitary' && (
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label" style={{ fontSize: '11px' }}>
                        Manufacturer Serial Numbers for {initialStock} Initial Unit(s) (Optional — Unique Unit Codes &amp; Barcodes Auto-Generated)
                      </label>
                      <input
                        type="text"
                        className="form-input mono"
                        style={{ fontSize: '12px' }}
                        placeholder="Scan or type manufacturer S/N (comma-separated), or leave blank to auto-generate unique unit barcodes..."
                        value={initialSerialsInput}
                        onChange={(e) => setInitialSerialsInput(e.target.value)}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* ========================================================================
                  GENERAL RETAIL LICENSE ONLY: Wholesale Price, Serial/IMEI & Warranty
                  ======================================================================== */}
              {isGeneralRetail && (
                <div style={{ marginBottom: '14px', padding: '14px', border: '1px solid rgba(6, 182, 212, 0.3)', borderRadius: '10px', backgroundColor: 'rgba(6, 182, 212, 0.05)' }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--accent-cyan)', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Tag size={14} /> Wholesale Tier, Serial/IMEI & Warranty Card
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px', alignItems: 'end' }}>
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label" style={{ fontSize: '11px' }}>Wholesale Price (PKR)</label>
                      <input type="number" min="0" className="form-input mono" style={{ fontSize: '12px' }} value={wholesalePriceRupees} onChange={(e) => setWholesalePriceRupees(Number(e.target.value))} />
                    </div>
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label" style={{ fontSize: '11px' }}>Warranty Period (Days)</label>
                      <input type="number" min="0" placeholder="e.g. 365" className="form-input mono" style={{ fontSize: '12px' }} value={warrantyDays} onChange={(e) => setWarrantyDays(Number(e.target.value))} />
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', paddingBottom: '8px' }}>
                      <input type="checkbox" checked={serialTrackingEnabled} onChange={(e) => setSerialTrackingEnabled(e.target.checked)} />
                      <span>Track Serial / IMEI</span>
                    </label>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginTop: '18px', paddingTop: '14px', borderTop: '1px solid var(--border-subtle)', flexWrap: 'wrap' }}>
                <div>
                  {editingProduct && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        setIsModalOpen(false);
                        setStickerModalProducts([
                          {
                            id: editingProduct.id,
                            name: name.trim() || editingProduct.name,
                            sku: sku.trim() || editingProduct.sku,
                            barcode: barcode.trim() || editingProduct.barcode,
                            sellingPriceCents: Money.toCents(sellingPriceRupees),
                            unit: isWeighingScale ? 'KG' : unit,
                            isWeighingScale,
                            currentStock: initialStock
                          }
                        ]);
                      }}
                    >
                      <Printer size={14} />
                      <span>Print Barcode Sticker</span>
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button type="button" className="btn-secondary" onClick={() => setIsModalOpen(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary" style={{ padding: '9px 22px', fontWeight: 700 }}>
                    {editingProduct ? 'Update Product' : 'Save Product'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Continuous Multi-Product Bulk Barcode Scanner Modal */}
      <BulkBarcodeScanModal
        isOpen={isBulkScanOpen}
        onClose={() => {
          setIsBulkScanOpen(false);
          setBulkScanSeedBarcode(null);
        }}
        storeId={activeStoreId}
        categories={categories}
        initialBarcode={bulkScanSeedBarcode}
        onSaved={() => {
          loadData();
        }}
        onOpenExistingInEditor={(prod) => {
          handleOpenEdit(prod);
        }}
      />

      {/* Bulk Product Import via Excel (.xlsx, .xls) & CSV Wizard */}
      <BulkFileImportModal
        isOpen={isBulkImportOpen}
        onClose={() => setIsBulkImportOpen(false)}
        storeId={activeStoreId}
        vertical={
          isTradeLicensed
            ? 'TRADE_ELECTRONICS'
            : isPharmacyLicensed
            ? 'PHARMACY'
            : isBoutiqueLicensed
            ? 'BOUTIQUE'
            : isRestaurantLicensed
            ? 'RESTAURANT'
            : isGroceryLicensed
            ? 'GROCERY'
            : 'GENERAL_RETAIL'
        }
        onImported={() => {
          loadData();
        }}
      />

      {/* Individual & Bulk Thermal Barcode Sticker Print Modal */}
      <BarcodeStickerPrintModal
        isOpen={Boolean(stickerModalProducts && stickerModalProducts.length > 0)}
        products={stickerModalProducts || []}
        storeId={activeStoreId}
        storeName={storeDisplayName}
        onClose={() => setStickerModalProducts(null)}
        onProductBarcodeUpdated={() => {
          loadData();
        }}
      />
    </div>
  );
};

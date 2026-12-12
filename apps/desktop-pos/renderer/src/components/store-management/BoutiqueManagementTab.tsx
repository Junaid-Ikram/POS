import React, { useState, useEffect, useMemo } from 'react';
import {
  Layers,
  Sparkles,
  Plus,
  Search,
  Sliders,
  Scissors,
  Trash2,
  RotateCcw,
  X,
  Boxes,
  AlertTriangle,
  Save,
  Palette,
  Check,
  Zap
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import {
  BOUTIQUE_FABRICS,
  ColorSwatch,
  STANDARD_SIZE_GROUPS,
  addCustomColor,
  getAllPaletteColors,
  removeCustomColor,
  resolveColorHex
} from '../../utils/boutique-colors.ts';

type SizeTypeKey = 'ALPHA' | 'NUMERIC' | 'WAIST' | 'KIDS' | 'FREE';

interface PresetLine {
  title: string;
  name: string;
  urduName: string;
  prefix: string;
  fabric: string;
  sizeType: SizeTypeKey;
  sizes: string[];
  colors: string[];
  costRupees: number;
  sellRupees: number;
  stockPerCell: number;
  badge: string;
}

const PRESET_LINES: PresetLine[] = [
  {
    title: "Men's Premium Cotton Kurta",
    name: "Men's Premium Cotton Kurta",
    urduName: 'مردانہ پریمیم کاٹن کرتا',
    prefix: 'KURTA-MEN',
    fabric: '100% Egyptian Cotton',
    sizeType: 'ALPHA',
    sizes: ['XS', 'S', 'M', 'L', 'XL'],
    colors: ['Jet Black', 'Navy Blue', 'Maroon', 'Off-White', 'Emerald Green'],
    costRupees: 1800,
    sellRupees: 2800,
    stockPerCell: 12,
    badge: '25 Variations'
  },
  {
    title: "Women's 3-Piece Lawn Suit",
    name: "Women's 3-Piece Embroidered Lawn Suit",
    urduName: 'خواتین تھری پیس ایمبرائیڈڈ لان سوٹ',
    prefix: 'SUIT-LAWN',
    fabric: 'Swiss Lawn (3-Piece)',
    sizeType: 'ALPHA',
    sizes: ['S', 'M', 'L', 'XL'],
    colors: ['Dusty Pink', 'Sky Blue', 'Mustard Yellow', 'Plum Purple'],
    costRupees: 3500,
    sellRupees: 5800,
    stockPerCell: 10,
    badge: '16 Variations'
  },
  {
    title: "Men's Slim-Fit Formal Shirt",
    name: "Men's Slim-Fit Formal Shirt",
    urduName: 'مردانہ فارمل قمیض',
    prefix: 'SHIRT-SLIM',
    fabric: 'Linen Blend',
    sizeType: 'NUMERIC',
    sizes: ['38', '39', '40', '42', '44'],
    colors: ['Sky Blue', 'Crisp White', 'Charcoal Grey', 'Navy Blue'],
    costRupees: 1600,
    sellRupees: 3200,
    stockPerCell: 9,
    badge: '20 Variations'
  },
  {
    title: 'Embroidered Velvet Waistcoat',
    name: 'Embroidered Velvet Waistcoat',
    urduName: 'مخملی کڑھائی والی واسکٹ',
    prefix: 'WAIST-VELVET',
    fabric: 'Micro Velvet (Embroidered)',
    sizeType: 'NUMERIC',
    sizes: ['38', '40', '42', '44'],
    colors: ['Jet Black', 'Maroon', 'Navy Blue', 'Plum Purple'],
    costRupees: 2800,
    sellRupees: 4800,
    stockPerCell: 8,
    badge: '16 Variations'
  },
  {
    title: "Women's Printed Jacquard Kurti",
    name: "Women's Printed Jacquard Kurti",
    urduName: 'خواتین پرنٹڈ جیکارڈ کرتی',
    prefix: 'KURTI-JACQ',
    fabric: 'Pure Silk / Jacquard',
    sizeType: 'ALPHA',
    sizes: ['XS', 'S', 'M', 'L', 'XL'],
    colors: ['Mustard Yellow', 'Dusty Pink', 'Emerald Green', 'Off-White'],
    costRupees: 1400,
    sellRupees: 2600,
    stockPerCell: 10,
    badge: '20 Variations'
  },
  {
    title: "Men's Stretch Denim Pants",
    name: "Men's Stretch Denim Pants",
    urduName: 'مردانہ جینز پینٹ',
    prefix: 'DENIM-MENS',
    fabric: 'Stretch Denim',
    sizeType: 'WAIST',
    sizes: ['30', '32', '34', '36', '38'],
    colors: ['Navy Blue', 'Jet Black', 'Charcoal Grey'],
    costRupees: 1500,
    sellRupees: 2400,
    stockPerCell: 11,
    badge: '15 Variations'
  },
  {
    title: 'Pure Pashmina Shawl',
    name: 'Pure Pashmina Embroidered Shawl',
    urduName: 'پشمینہ کشمیری شال',
    prefix: 'SHAWL-PASH',
    fabric: 'Pure Kashmiri Pashmina',
    sizeType: 'FREE',
    sizes: ['Free Size'],
    colors: ['Jet Black', 'Maroon', 'Off-White', 'Emerald Green'],
    costRupees: 5500,
    sellRupees: 9500,
    stockPerCell: 11,
    badge: '4 Variations'
  }
];

function comboKey(sz: string, col: string): string {
  return `${sz.trim()}|||${col.trim()}`;
}

export const BoutiqueManagementTab: React.FC<{ storeId?: string }> = ({ storeId }) => {
  const [activeSubTab, setActiveSubTab] = useState<'CATALOG' | 'GENERATOR' | 'SIZING'>('CATALOG');
  const [products, setProducts] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [paletteColors, setPaletteColors] = useState<ColorSwatch[]>(() => getAllPaletteColors(storeId));
  const [customColorName, setCustomColorName] = useState('');
  const [customColorHex, setCustomColorHex] = useState('#e879f9');
  const [customSizes, setCustomSizes] = useState<string[]>([]);
  const [customSizeInput, setCustomSizeInput] = useState('');

  // In-Theme Confirmation Modal State
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    confirmLabel?: string;
    isDanger?: boolean;
    onConfirm: () => void;
  } | null>(null);

  // Variant Stock Editor Modal State
  const [editingStockProduct, setEditingStockProduct] = useState<any | null>(null);
  const [variantStockMap, setVariantStockMap] = useState<{ [variantId: string]: number }>({});
  const [bulkFillValue, setBulkFillValue] = useState<number>(10);
  const [isSavingStock, setIsSavingStock] = useState(false);
  // Add new combination directly inside Stock Editor Modal
  const [modalNewSize, setModalNewSize] = useState<string>('M');
  const [modalNewColor, setModalNewColor] = useState<string>('Jet Black');
  const [modalNewColorHex, setModalNewColorHex] = useState<string>('#111827');
  const [modalNewStock, setModalNewStock] = useState<number>(5);

  // Sizing & Fit Charts State
  const [sizingCharts, setSizingCharts] = useState<any[]>([]);
  const [selectedChartId, setSelectedChartId] = useState<string>('chart_kurta_men');
  const [activeChartData, setActiveChartData] = useState<any | null>(null);
  const [isSavingChart, setIsSavingChart] = useState(false);
  const [isAddingNewChart, setIsAddingNewChart] = useState(false);
  const [newChartGarmentType, setNewChartGarmentType] = useState('');
  const [newChartTitle, setNewChartTitle] = useState('');

  // Generator form state
  const [garmentName, setGarmentName] = useState('');
  const [garmentUrdu, setGarmentUrdu] = useState('');
  const [skuPrefix, setSkuPrefix] = useState('');
  const [fabric, setFabric] = useState('100% Egyptian Cotton');
  const [sizeType, setSizeType] = useState<SizeTypeKey>('ALPHA');
  const [selectedSizes, setSelectedSizes] = useState<string[]>(['S', 'M', 'L', 'XL']);
  const [selectedColors, setSelectedColors] = useState<string[]>(['Navy Blue', 'Jet Black', 'Maroon']);
  const [costPriceRupees, setCostPriceRupees] = useState<number>(1800);
  const [sellingPriceRupees, setSellingPriceRupees] = useState<number>(2800);
  const [stockPerCell, setStockPerCell] = useState<number>(10);
  // Individual Size × Colour stock overrides inside Generator (defaults to 0 = Out of Stock when cleared, or prefilled)
  const [generatorCellStocks, setGeneratorCellStocks] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const sz of ['S', 'M', 'L', 'XL']) {
      for (const col of ['Navy Blue', 'Jet Black', 'Maroon']) {
        init[comboKey(sz, col)] = 10;
      }
    }
    return init;
  });

  const loadData = async () => {
    setIsLoading(true);
    try {
      const all: any[] = await POSBridge.products.listAll({ storeId, search: searchQuery });
      const apparelOnly = all.filter(
        (p: any) =>
          (p.categoryName || '').toLowerCase().includes('apparel') ||
          (p.variants && p.variants.length > 0) ||
          p.fabric
      );
      setProducts(apparelOnly);
      const allVars = all.flatMap((p: any) => p.variants || []);
      setPaletteColors(getAllPaletteColors(storeId, allVars));

      const charts = await POSBridge.sizing.getCharts(storeId);
      setSizingCharts(charts);
      if (charts.length > 0) {
        const found = charts.find((c: any) => c.id === selectedChartId) || charts[0];
        setSelectedChartId(found.id);
        setActiveChartData(JSON.parse(JSON.stringify(found)));
      }
    } catch {
      // Fallback
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    window.addEventListener('billmate:sync-replicated', loadData);
    return () => window.removeEventListener('billmate:sync-replicated', loadData);
  }, [searchQuery, storeId]);

  useEffect(() => {
    if (sizingCharts.length > 0) {
      const found = sizingCharts.find((c: any) => c.id === selectedChartId) || sizingCharts[0];
      if (found) {
        setActiveChartData(JSON.parse(JSON.stringify(found)));
      }
    }
  }, [selectedChartId, sizingCharts]);

  const activeSizeList = useMemo(() => {
    const base = [...STANDARD_SIZE_GROUPS[sizeType]];
    return Array.from(new Set([...base, ...customSizes]));
  }, [sizeType, customSizes]);

  const toggleSize = (sz: string) => {
    if (selectedSizes.includes(sz)) {
      setSelectedSizes(selectedSizes.filter((s) => s !== sz));
    } else {
      setSelectedSizes([...selectedSizes, sz]);
    }
  };

  const toggleColor = (col: string) => {
    if (selectedColors.includes(col)) {
      setSelectedColors(selectedColors.filter((c) => c !== col));
    } else {
      setSelectedColors([...selectedColors, col]);
    }
  };

  const handleCreateCustomShade = () => {
    const clean = customColorName.trim();
    if (!clean) return;
    const updated = addCustomColor({ name: clean, hex: customColorHex }, storeId);
    setPaletteColors(updated);
    if (!selectedColors.includes(clean)) {
      setSelectedColors((prev) => [...prev, clean]);
    }
    setCustomColorName('');
    setMessage({ type: 'success', text: `Added custom colour shade "${clean}" (${customColorHex}) to your store palette!` });
  };

  const handleRemoveCustomShade = (nameToRemove: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = removeCustomColor(nameToRemove, storeId);
    setPaletteColors(updated);
    setSelectedColors((prev) => prev.filter((c) => c !== nameToRemove));
  };

  const handleCreateCustomSize = () => {
    const clean = customSizeInput.trim();
    if (!clean) return;
    if (!customSizes.includes(clean)) {
      setCustomSizes((prev) => [...prev, clean]);
    }
    if (!selectedSizes.includes(clean)) {
      setSelectedSizes((prev) => [...prev, clean]);
    }
    setCustomSizeInput('');
  };

  const setGeneratorCellStock = (sz: string, col: string, qty: number) => {
    const clamped = Math.max(0, Math.floor(Number(qty) || 0));
    setGeneratorCellStocks((prev) => ({
      ...prev,
      [comboKey(sz, col)]: clamped
    }));
  };

  const fillGeneratorGrid = (qty: number) => {
    const next = { ...generatorCellStocks };
    for (const sz of selectedSizes) {
      for (const col of selectedColors) {
        next[comboKey(sz, col)] = Math.max(0, qty);
      }
    }
    setGeneratorCellStocks(next);
  };

  const loadPreset = (preset: PresetLine) => {
    setGarmentName(preset.name);
    setGarmentUrdu(preset.urduName);
    setSkuPrefix(preset.prefix);
    setFabric(preset.fabric);
    setSizeType(preset.sizeType);
    setSelectedSizes(preset.sizes);
    setSelectedColors(preset.colors);
    setCostPriceRupees(preset.costRupees);
    setSellingPriceRupees(preset.sellRupees);
    setStockPerCell(preset.stockPerCell);
    const nextStocks: Record<string, number> = {};
    for (const sz of preset.sizes) {
      for (const col of preset.colors) {
        nextStocks[comboKey(sz, col)] = preset.stockPerCell;
      }
    }
    setGeneratorCellStocks(nextStocks);
    setActiveSubTab('GENERATOR');
    setMessage({ type: 'success', text: `Loaded preset "${preset.title}". Adjust individual Size × Colour quantities below and save.` });
  };

  const generatorSummary = useMemo(() => {
    let stockedCount = 0;
    let totalUnits = 0;
    for (const sz of selectedSizes) {
      for (const col of selectedColors) {
        const q = Math.max(0, Number(generatorCellStocks[comboKey(sz, col)] ?? 0));
        if (q > 0) {
          stockedCount++;
          totalUnits += q;
        }
      }
    }
    return {
      totalCells: selectedSizes.length * selectedColors.length,
      stockedCount,
      totalUnits
    };
  }, [selectedSizes, selectedColors, generatorCellStocks]);

  const handleGenerateMatrix = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!garmentName.trim()) {
      setMessage({ type: 'error', text: 'Please enter a garment name.' });
      return;
    }
    if (selectedSizes.length === 0 || selectedColors.length === 0) {
      setMessage({ type: 'error', text: 'Select at least 1 size and 1 colour for the matrix.' });
      return;
    }

    const prefix = skuPrefix.trim() || garmentName.replace(/[^A-Za-z0-9]/g, '').slice(0, 5).toUpperCase();
    const costCents = Math.round(costPriceRupees * 100);
    const sellingCents = Math.round(sellingPriceRupees * 100);

    // Only instantiate combinations with stock > 0 so un-stocked combinations are automatically Out of Stock
    const generatedVariants: any[] = [];
    let variantIndex = 1;

    for (const sz of selectedSizes) {
      for (const col of selectedColors) {
        const cellQty = Math.max(0, Number(generatorCellStocks[comboKey(sz, col)] ?? 0));
        if (cellQty <= 0) continue;

        const colCode = col.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || `C${variantIndex}`;
        const szCode = sz.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || `S${variantIndex}`;
        const varSku = `${prefix}-${szCode}-${colCode}`;
        const varBarcode = `8964${Math.floor(100000000 + Math.random() * 900000000)}`;
        const hex = resolveColorHex(col, undefined, paletteColors);

        generatedVariants.push({
          id: `var_${Date.now()}_${variantIndex++}`,
          sku: varSku,
          barcode: varBarcode,
          variantName: `${sz} / ${col}`,
          size: sz,
          color: col,
          colorHex: hex,
          sellingPriceCents: sellingCents,
          costPriceCents: costCents,
          initialStock: cellQty,
          currentStock: cellQty
        });
      }
    }

    if (generatedVariants.length === 0) {
      setMessage({ type: 'error', text: 'Assign a quantity greater than 0 to at least one Size × Colour combination.' });
      return;
    }

    const totalGeneratedStock = generatedVariants.reduce((sum, v) => sum + (v.currentStock || 0), 0);

    const newProduct = {
      storeId,
      sku: prefix,
      barcode: `8964${Math.floor(100000000 + Math.random() * 900000000)}`,
      name: garmentName.trim(),
      urduName: garmentUrdu.trim() || undefined,
      categoryName: 'Apparel',
      unit: 'PIECE',
      fabric,
      costPriceCents: costCents,
      sellingPriceCents: sellingCents,
      initialStock: totalGeneratedStock,
      hasVariants: true,
      taxRateBasisPoints: 1600,
      variants: generatedVariants
    };

    try {
      await POSBridge.products.create(newProduct as any);
      setMessage({
        type: 'success',
        text: `Saved "${garmentName}" with ${generatedVariants.length} stocked Size × Colour combinations (${totalGeneratedStock} units total; un-added combinations are Out of Stock)!`
      });

      setGarmentName('');
      setGarmentUrdu('');
      setSkuPrefix('');
      setActiveSubTab('CATALOG');
      loadData();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to generate matrix.' });
    }
  };

  const handleOpenStockEditor = (product: any) => {
    setEditingStockProduct(product);
    const stockMap: { [variantId: string]: number } = {};
    if (product.variants) {
      product.variants.forEach((v: any) => {
        stockMap[v.id] = v.currentStock || 0;
      });
    }
    setVariantStockMap(stockMap);
    setModalNewSize('M');
    setModalNewColor(paletteColors[0]?.name || 'Jet Black');
    setModalNewColorHex(paletteColors[0]?.hex || '#111827');
    setModalNewStock(5);
  };

  const handleAddCombinationInsideModal = async () => {
    if (!editingStockProduct) return;
    const sz = modalNewSize.trim();
    const col = modalNewColor.trim();
    if (!sz || !col) return;

    const updatedPalette = addCustomColor({ name: col, hex: modalNewColorHex }, storeId);
    setPaletteColors(updatedPalette);

    // Check if combination already exists on this product
    const existingVar = (editingStockProduct.variants || []).find((v: any) => {
      const vSz = (v.size || v.variantName?.split('/')[0]?.trim() || '').toLowerCase();
      const vCol = (v.color || v.variantName?.split('/')[1]?.trim() || '').toLowerCase();
      return vSz === sz.toLowerCase() && vCol === col.toLowerCase();
    });

    if (existingVar) {
      setVariantStockMap((prev) => ({
        ...prev,
        [existingVar.id]: Math.max(0, modalNewStock)
      }));
      return;
    }

    try {
      const colCode = col.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'CLR';
      const szCode = sz.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || 'SZ';
      const refreshed = await (POSBridge.products as any).addVariant(editingStockProduct.id, {
        sku: `${editingStockProduct.sku}-${szCode}-${colCode}-${Date.now().toString().slice(-3)}`,
        variantName: `${sz} / ${col}`,
        size: sz,
        color: col,
        colorHex: modalNewColorHex,
        costPriceCents: editingStockProduct.costPriceCents,
        sellingPriceCents: editingStockProduct.sellingPriceCents,
        currentStock: Math.max(0, modalNewStock)
      });
      const updatedProd = refreshed?.data || refreshed;
      if (updatedProd?.variants) {
        setEditingStockProduct(updatedProd);
        const nextMap: Record<string, number> = { ...variantStockMap };
        for (const v of updatedProd.variants) {
          if (nextMap[v.id] === undefined) {
            nextMap[v.id] = v.currentStock || 0;
          }
        }
        setVariantStockMap(nextMap);
      }
      loadData();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to add combination.' });
    }
  };

  const handleVariantStockChange = (variantId: string, val: number) => {
    setVariantStockMap((prev) => ({
      ...prev,
      [variantId]: Math.max(0, val)
    }));
  };

  const handleBulkAdjust = (delta: number) => {
    setVariantStockMap((prev) => {
      const next: { [id: string]: number } = {};
      Object.keys(prev).forEach((id) => {
        next[id] = Math.max(0, prev[id] + delta);
      });
      return next;
    });
  };

  const handleBulkSet = (targetVal: number) => {
    setVariantStockMap((prev) => {
      const next: { [id: string]: number } = {};
      Object.keys(prev).forEach((id) => {
        next[id] = Math.max(0, targetVal);
      });
      return next;
    });
  };

  const handleSaveVariantStock = async () => {
    if (!editingStockProduct) return;
    setIsSavingStock(true);
    try {
      const updates = Object.entries(variantStockMap).map(([variantId, newStock]) => ({
        variantId,
        newStock,
        currentStock: newStock
      }));

      await POSBridge.products.bulkUpdateVariantStock(editingStockProduct.id, updates as any);
      setMessage({
        type: 'success',
        text: `Updated per-combination stock for "${editingStockProduct.name}".`
      });
      setEditingStockProduct(null);
      loadData();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to update variant stock.' });
    } finally {
      setIsSavingStock(false);
    }
  };

  const promptDeleteProduct = (product: any) => {
    setConfirmDialog({
      isOpen: true,
      title: `Delete Garment Line "${product.name}"?`,
      description: `This will permanently remove "${product.name}" and all ${product.variants?.length || 0} associated size & colour variations from the system.`,
      confirmLabel: 'Delete Garment Line',
      isDanger: true,
      onConfirm: async () => {
        try {
          await POSBridge.products.delete(product.id);
          setMessage({ type: 'success', text: `Product "${product.name}" removed from catalog.` });
          loadData();
        } catch (err: any) {
          setMessage({ type: 'error', text: err.message || 'Failed to delete product.' });
        } finally {
          setConfirmDialog(null);
        }
      }
    });
  };

  const promptResetToDefaultSeed = () => {
    setConfirmDialog({
      isOpen: true,
      title: 'Restore Default 7 Pakistani Boutique Lines?',
      description: 'This will restore the standard 7 Pakistani apparel lines (Kurtas, Lawn Suits, Formal Shirts, Waistcoats, Kurtis, Denim, Shawls) into your catalog.',
      confirmLabel: 'Restore Default Lines',
      isDanger: false,
      onConfirm: async () => {
        try {
          await (POSBridge.products as any).resetCatalogToDefaults?.();
          setMessage({ type: 'success', text: 'Catalog restored to default Pakistani Boutique lines!' });
          loadData();
        } catch (err: any) {
          setMessage({ type: 'error', text: err.message || 'Failed to reset catalog.' });
        } finally {
          setConfirmDialog(null);
        }
      }
    });
  };

  // Sizing Chart Management Handlers
  const handleChartCellChange = (rowIndex: number, field: string, val: string) => {
    if (!activeChartData) return;
    const updatedRows = [...activeChartData.rows];
    updatedRows[rowIndex] = {
      ...updatedRows[rowIndex],
      [field]: val
    };
    setActiveChartData({
      ...activeChartData,
      rows: updatedRows
    });
  };

  const handleAddMeasurementRow = () => {
    if (!activeChartData) return;
    const newRow = {
      id: `row_${Date.now()}`,
      sizeLabel: 'Custom Size',
      col1: '40"',
      col2: '18"',
      col3: '40"',
      col4: '32"',
      col5: '24"'
    };
    setActiveChartData({
      ...activeChartData,
      rows: [...activeChartData.rows, newRow]
    });
  };

  const handleDeleteMeasurementRow = (rowIndex: number) => {
    if (!activeChartData) return;
    const updatedRows = activeChartData.rows.filter((_: any, idx: number) => idx !== rowIndex);
    setActiveChartData({
      ...activeChartData,
      rows: updatedRows
    });
  };

  const handleSaveSizingChart = async () => {
    if (!activeChartData) return;
    setIsSavingChart(true);
    try {
      await POSBridge.sizing.saveChart(activeChartData);
      setMessage({ type: 'success', text: `Saved custom fit specifications for "${activeChartData.title}"!` });
      const charts = await POSBridge.sizing.getCharts(storeId);
      setSizingCharts(charts);
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to save sizing chart.' });
    } finally {
      setIsSavingChart(false);
    }
  };

  const handleCreateCustomGarmentChart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChartGarmentType.trim() || !newChartTitle.trim()) return;
    try {
      const res = await POSBridge.sizing.addChart({
        garmentType: newChartGarmentType.trim(),
        title: newChartTitle.trim(),
        columns: ['Size', 'Chest (Inches)', 'Shoulder (Inches)', 'Length (Inches)', 'Waist (Inches)', 'Sleeve (Inches)'],
        rows: [
          { id: `row_${Date.now()}_1`, sizeLabel: 'Small (S)', col1: '38"', col2: '17.5"', col3: '39"', col4: '30"', col5: '24"' },
          { id: `row_${Date.now()}_2`, sizeLabel: 'Medium (M)', col1: '40"', col2: '18.5"', col3: '41"', col4: '32"', col5: '24.5"' },
          { id: `row_${Date.now()}_3`, sizeLabel: 'Large (L)', col1: '43"', col2: '19.5"', col3: '43"', col4: '34"', col5: '25"' }
        ]
      });
      setMessage({ type: 'success', text: `Created new garment sizing chart "${newChartTitle}"!` });
      setIsAddingNewChart(false);
      setNewChartGarmentType('');
      setNewChartTitle('');
      const charts = await POSBridge.sizing.getCharts(storeId);
      setSizingCharts(charts);
      if (res?.data?.id) setSelectedChartId(res.data.id);
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to add custom chart.' });
    }
  };

  const promptResetSizingCharts = () => {
    setConfirmDialog({
      isOpen: true,
      title: 'Reset Sizing Charts to Default?',
      description: 'This will restore standard Pakistani sizing & fit specification charts for Kurtas, Lawn Suits, Formal Shirts, and Trousers.',
      confirmLabel: 'Reset Sizing Specifications',
      isDanger: false,
      onConfirm: async () => {
        try {
          await (POSBridge.sizing as any).resetToDefaults?.();
          setMessage({ type: 'success', text: 'Sizing charts reset to standard specifications.' });
          loadData();
        } catch (err: any) {
          setMessage({ type: 'error', text: err.message });
        } finally {
          setConfirmDialog(null);
        }
      }
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '16px' }}>
      {/* 1. Header: Subtab Navigation & Action Buttons (Wraps cleanly without clipping) */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div className="subtab-nav" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn-subtab ${activeSubTab === 'CATALOG' ? 'active' : ''}`}
            onClick={() => setActiveSubTab('CATALOG')}
          >
            <Layers size={14} /> Apparel Matrix Catalog ({products.length})
          </button>
          <button
            type="button"
            className={`btn-subtab ${activeSubTab === 'GENERATOR' ? 'active' : ''}`}
            onClick={() => setActiveSubTab('GENERATOR')}
          >
            <Sparkles size={14} /> 2D Matrix Generator
          </button>
          <button
            type="button"
            className={`btn-subtab ${activeSubTab === 'SIZING' ? 'active' : ''}`}
            onClick={() => setActiveSubTab('SIZING')}
          >
            <Scissors size={14} /> Sizing & Fit Charts ({sizingCharts.length})
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {activeSubTab === 'SIZING' ? (
            <>
              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: '11.5px', padding: '7px 12px' }}
                onClick={promptResetSizingCharts}
              >
                <RotateCcw size={13} /> Reset Sizing Defaults
              </button>
              <button
                type="button"
                className="btn-primary"
                style={{ fontSize: '12px', padding: '7px 14px' }}
                onClick={() => setIsAddingNewChart(true)}
              >
                <Plus size={14} /> New Garment Fit Chart
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: '11.5px', padding: '7px 12px' }}
                onClick={promptResetToDefaultSeed}
              >
                <RotateCcw size={13} /> Reset Default Lines
              </button>

              {activeSubTab === 'CATALOG' && (
                <button
                  type="button"
                  className="btn-primary"
                  style={{ fontSize: '12px', padding: '7px 14px' }}
                  onClick={() => setActiveSubTab('GENERATOR')}
                >
                  <Plus size={14} /> New Apparel Matrix Item
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* 2. Quick Apparel Presets Bar */}
      {activeSubTab !== 'SIZING' && (
        <div style={{
          padding: '10px 14px',
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '12px',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          overflowX: 'auto',
          boxShadow: 'var(--shadow-card)'
        }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            color: 'var(--accent-text)',
            fontSize: '11px',
            fontWeight: 800,
            textTransform: 'uppercase',
            letterSpacing: '0.04em',
            paddingRight: '10px',
            borderRight: '1px solid var(--border-subtle)',
            whiteSpace: 'nowrap'
          }}>
            <Boxes size={14} color="var(--accent-indigo)" />
            <span>Quick Apparel Presets:</span>
          </div>

          <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '2px' }}>
            {PRESET_LINES.map((pr) => (
              <button
                key={pr.prefix}
                type="button"
                onClick={() => loadPreset(pr)}
                className="btn-secondary"
                style={{
                  padding: '5px 11px',
                  fontSize: '11.5px',
                  borderRadius: '7px'
                }}
                title={`Click to load ${pr.name}`}
              >
                <span>{pr.title}</span>
                <span style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  color: 'var(--accent-cyan)',
                  padding: '1px 6px',
                  backgroundColor: 'rgba(6, 182, 212, 0.12)',
                  border: '1px solid rgba(6, 182, 212, 0.25)',
                  borderRadius: '4px'
                }}>
                  {pr.badge}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {message && (
        <div
          style={{
            padding: '10px 16px',
            borderRadius: '10px',
            fontSize: '12px',
            backgroundColor: message.type === 'success' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
            border: `1px solid ${message.type === 'success' ? 'rgba(16, 185, 129, 0.32)' : 'rgba(239, 68, 68, 0.32)'}`,
            color: message.type === 'success' ? 'var(--accent-emerald)' : 'var(--accent-rose)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px'
          }}
        >
          <span style={{ fontWeight: 600 }}>{message.text}</span>
          <button type="button" onClick={() => setMessage(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: '14px', padding: '0 4px', display: 'inline-flex', alignItems: 'center' }}>
            <X size={15} />
          </button>
        </div>
      )}

      {/* 3. Apparel Matrix Catalog Subtab */}
      {activeSubTab === 'CATALOG' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', flex: 1, overflowY: 'auto' }}>
          <div style={{ position: 'relative', width: '100%' }}>
            <Search size={15} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              type="text"
              placeholder="Search apparel lines by name, fabric or SKU..."
              className="form-input"
              style={{ paddingLeft: '36px', height: '40px' }}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(380px, 1fr))', gap: '16px', alignContent: 'start' }}>
            {products.map((p) => {
              const varList: any[] = p.variants || [];
              const uniqueSizes = Array.from(new Set(varList.map((v: any) => v.size || v.variantName?.split('/')[0]?.trim()).filter(Boolean)));
              const uniqueColors = Array.from(new Set(varList.map((v: any) => v.color || v.variantName?.split('/')[1]?.trim()).filter(Boolean)));

              return (
                <div
                  key={p.id}
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '14px',
                    padding: '18px 20px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '14px',
                    boxShadow: 'var(--shadow-card)',
                    transition: 'border-color 0.15s ease'
                  }}
                >
                  <div>
                    {/* Title + Price Row */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '15.5px', fontWeight: 800, color: 'var(--text-primary)', lineHeight: '1.3' }}>
                          {p.name}
                        </div>
                        {p.urduName && (
                          <div style={{
                            fontSize: '13px',
                            color: 'var(--text-secondary)',
                            marginTop: '2px',
                            lineHeight: '1.5'
                          }}>
                            {p.urduName}
                          </div>
                        )}
                      </div>

                      <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <span className="mono" style={{ fontSize: '16px', fontWeight: 800, color: 'var(--price-text)' }}>
                          {Money.formatPKR(p.sellingPriceCents)}
                        </span>
                      </div>
                    </div>

                    {/* Fabric & SKU Micro-Badges */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
                      <span style={{
                        fontSize: '11px',
                        padding: '3px 9px',
                        borderRadius: '5px',
                        backgroundColor: 'var(--accent-soft)',
                        border: '1px solid var(--border-accent)',
                        color: 'var(--accent-text)',
                        fontWeight: 600
                      }}>
                        Fabric: <strong>{p.fabric || 'Cotton Lawn'}</strong>
                      </span>

                      <span className="mono" style={{
                        fontSize: '11px',
                        padding: '3px 9px',
                        borderRadius: '5px',
                        backgroundColor: 'var(--bg-surface-elevated)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-secondary)',
                        fontWeight: 600
                      }}>
                        SKU: {p.sku}
                      </span>
                    </div>

                    {/* Matrix Attributes Summary */}
                    <div style={{
                      marginTop: '14px',
                      padding: '11px 14px',
                      backgroundColor: 'var(--bg-inset)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: '10px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px'
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11.5px', gap: '8px' }}>
                        <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Sizes ({uniqueSizes.length}):</span>
                        <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          {uniqueSizes.map((sz: any) => (
                            <span
                              key={sz}
                              style={{
                                fontSize: '10.5px',
                                fontWeight: 700,
                                padding: '2px 7px',
                                borderRadius: '5px',
                                backgroundColor: 'var(--bg-surface-elevated)',
                                border: '1px solid var(--border-subtle)',
                                color: 'var(--text-primary)'
                              }}
                            >
                              {sz}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11.5px', gap: '8px' }}>
                        <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Colours ({uniqueColors.length}):</span>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          {uniqueColors.length === 0 ? (
                            <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>Standard</span>
                          ) : (
                            uniqueColors.map((col: any) => {
                              const sample = varList.find((v: any) => (v.color || v.variantName?.split('/')[1]?.trim()) === col);
                              const hex = resolveColorHex(col, sample?.colorHex, paletteColors);
                              return (
                                <span
                                  key={col}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    fontSize: '10.5px',
                                    fontWeight: 600,
                                    color: 'var(--text-primary)',
                                    backgroundColor: 'var(--bg-surface-elevated)',
                                    border: '1px solid var(--border-subtle)',
                                    padding: '2px 7px',
                                    borderRadius: '5px'
                                  }}
                                >
                                  <span style={{ width: '9px', height: '9px', borderRadius: '50%', backgroundColor: hex, border: '1px solid var(--border-strong)' }} />
                                  <span>{col}</span>
                                </span>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Variations Breakdown Chips */}
                    {varList.length > 0 && (
                      <div style={{ marginTop: '14px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                          <span style={{ fontSize: '10.5px', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 700, letterSpacing: '0.04em' }}>
                            Stocked Combinations ({varList.length}):
                          </span>
                          <span className="badge badge-success">
                            Total Stock: {p.currentStock} Units
                          </span>
                        </div>

                        <div style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: '6px',
                          maxHeight: '116px',
                          overflowY: 'auto',
                          padding: '8px',
                          backgroundColor: 'var(--bg-inset)',
                          borderRadius: '8px',
                          border: '1px solid var(--border-subtle)'
                        }}>
                          {varList.map((v: any) => {
                            const isLow = (v.currentStock || 0) <= 0;
                            const colName = v.color || v.variantName?.split('/')[1]?.trim();
                            const hex = resolveColorHex(colName, v.colorHex, paletteColors);
                            return (
                              <span
                                key={v.id}
                                style={{
                                  fontSize: '11px',
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  backgroundColor: isLow ? 'rgba(239, 68, 68, 0.08)' : 'var(--bg-surface-elevated)',
                                  border: isLow ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid var(--border-subtle)',
                                  color: isLow ? 'var(--accent-rose)' : 'var(--text-primary)',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px'
                                }}
                                title={`SKU: ${v.sku} • Stock: ${v.currentStock}`}
                              >
                                <span style={{
                                  width: '9px',
                                  height: '9px',
                                  borderRadius: '50%',
                                  backgroundColor: hex,
                                  border: '1px solid var(--border-strong)',
                                  flexShrink: 0
                                }} />
                                <span style={{ fontWeight: 600 }}>{v.variantName}</span>
                                <span style={{ color: isLow ? 'var(--accent-rose)' : 'var(--accent-emerald)', fontWeight: 700 }}>
                                  ({isLow ? 'Out of Stock' : `${v.currentStock} in stock`})
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Card Actions */}
                  <div style={{ paddingTop: '12px', borderTop: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ fontSize: '12px', padding: '8px 14px', flex: 1 }}
                      onClick={() => handleOpenStockEditor(p)}
                    >
                      <Sliders size={14} /> Manage Combination Stock ({varList.length})
                    </button>

                    <button
                      type="button"
                      className="btn-danger"
                      style={{ padding: '8px 11px' }}
                      onClick={() => promptDeleteProduct(p)}
                      title="Delete apparel line"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. 2D Matrix Generator Subtab (with Custom Colours + Per-Combination Stock Matrix) */}
      {activeSubTab === 'GENERATOR' && (
        <div style={{ flex: 1, overflowY: 'auto' }}>
          <form
            onSubmit={handleGenerateMatrix}
            style={{
              padding: '24px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '14px',
              maxWidth: '960px',
              boxShadow: 'var(--shadow-card)'
            }}
          >
            <div style={{ marginBottom: '18px', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '12px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: 800, margin: 0, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Sparkles size={18} color="var(--accent-indigo)" /> Generate Apparel Size × Colour Inventory Matrix
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '4px 0 0' }}>
                Select sizes, pick or add custom colour shades, and assign exact stock quantities for each Size × Colour combination. Unstocked combinations (0) are automatically treated as Out of Stock.
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '16px', marginBottom: '14px' }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Garment / Dress Name *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Men's Embroidered Linen Kurta"
                  value={garmentName}
                  onChange={(e) => setGarmentName(e.target.value)}
                  required
                />
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Garment Urdu Title</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="مثلاً مردانہ کڑھائی والا کرتا"
                  value={garmentUrdu}
                  onChange={(e) => setGarmentUrdu(e.target.value)}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px', marginBottom: '18px' }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">SKU Prefix</label>
                <input
                  type="text"
                  className="form-input mono"
                  placeholder="e.g. KURTA-EMB"
                  value={skuPrefix}
                  onChange={(e) => setSkuPrefix(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Fabric / Material</label>
                <select className="form-select" value={fabric} onChange={(e) => setFabric(e.target.value)}>
                  {BOUTIQUE_FABRICS.map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Base Cost (Rs.)</label>
                <input
                  type="number"
                  min="0"
                  className="form-input mono"
                  value={costPriceRupees}
                  onChange={(e) => setCostPriceRupees(Number(e.target.value))}
                />
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Retail Price (Rs.)</label>
                <input
                  type="number"
                  min="0"
                  className="form-input mono"
                  style={{ fontWeight: 700, color: 'var(--price-text)' }}
                  value={sellingPriceRupees}
                  onChange={(e) => setSellingPriceRupees(Number(e.target.value))}
                />
              </div>
            </div>

            {/* 1. Size Dimension Attributes */}
            <div style={{ marginBottom: '16px', padding: '16px', backgroundColor: 'var(--bg-inset)', border: '1px solid var(--border-subtle)', borderRadius: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <label className="form-label" style={{ margin: 0 }}>1. Size Dimension Grid</label>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {(
                    [
                      ['ALPHA', 'Alpha (XS–3XL)', ['XS', 'S', 'M', 'L', 'XL']],
                      ['NUMERIC', 'Shirt Sizes (36–46)', ['38', '39', '40', '42', '44']],
                      ['WAIST', 'Waist (28–40)', ['30', '32', '34', '36', '38']],
                      ['KIDS', 'Kids Sizes', ['4-5Y', '6-7Y', '8-9Y']],
                      ['FREE', 'Free / Unstitched', ['Free Size']]
                    ] as [SizeTypeKey, string, string[]][]
                  ).map(([key, label, defaults]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => { setSizeType(key); setSelectedSizes(defaults); }}
                      style={{
                        padding: '4px 10px',
                        fontSize: '11px',
                        fontWeight: 700,
                        borderRadius: '6px',
                        border: '1px solid var(--border-subtle)',
                        backgroundColor: sizeType === key ? 'var(--accent-indigo)' : 'var(--bg-surface-elevated)',
                        color: sizeType === key ? '#ffffff' : 'var(--text-secondary)',
                        cursor: 'pointer'
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                {activeSizeList.map((sz) => {
                  const isSelected = selectedSizes.includes(sz);
                  return (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => toggleSize(sz)}
                      style={{
                        minWidth: '52px',
                        padding: '7px 13px',
                        borderRadius: '7px',
                        border: isSelected ? '2px solid var(--accent-indigo)' : '1px solid var(--border-strong)',
                        backgroundColor: isSelected ? 'var(--accent-soft-strong)' : 'var(--bg-surface-elevated)',
                        color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                        fontWeight: 700,
                        fontSize: '12.5px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '5px'
                      }}
                    >
                      <span>{sz}</span>
                      {isSelected && <Check size={13} color="var(--accent-indigo)" />}
                    </button>
                  );
                })}

                <div style={{ display: 'inline-flex', gap: '6px', marginLeft: 'auto' }}>
                  <input
                    type="text"
                    placeholder="+ Custom size (e.g. 48)"
                    className="form-input"
                    style={{ width: '165px', height: '34px', fontSize: '12px' }}
                    value={customSizeInput}
                    onChange={(e) => setCustomSizeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCreateCustomSize();
                      }
                    }}
                  />
                  <button type="button" className="btn-secondary" style={{ height: '34px', padding: '0 12px' }} onClick={handleCreateCustomSize}>
                    Add Size
                  </button>
                </div>
              </div>
            </div>

            {/* 2. Colour Palette & Custom Colour Shade Creator */}
            <div style={{ marginBottom: '16px', padding: '16px', backgroundColor: 'var(--bg-inset)', border: '1px solid var(--border-subtle)', borderRadius: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <label className="form-label" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <Palette size={14} color="var(--accent-indigo)" />
                  2. Colour Palette & Custom Shades
                </label>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    type="color"
                    value={customColorHex}
                    onChange={(e) => setCustomColorHex(e.target.value)}
                    title="Pick exact colour shade"
                    style={{
                      width: '34px',
                      height: '34px',
                      padding: '2px',
                      borderRadius: '7px',
                      border: '1px solid var(--border-strong)',
                      backgroundColor: 'var(--input-bg)',
                      cursor: 'pointer'
                    }}
                  />
                  <input
                    type="text"
                    placeholder="Custom colour name (e.g. Ice Lilac, Pistachio)"
                    className="form-input"
                    style={{ width: '250px', height: '34px', fontSize: '12px' }}
                    value={customColorName}
                    onChange={(e) => setCustomColorName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCreateCustomShade();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ height: '34px', padding: '0 14px', fontSize: '12px' }}
                    onClick={handleCreateCustomShade}
                    disabled={!customColorName.trim()}
                  >
                    <Plus size={14} /> Add Custom Colour
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {paletteColors.map((col) => {
                  const isSelected = selectedColors.includes(col.name);
                  return (
                    <button
                      key={col.name}
                      type="button"
                      onClick={() => toggleColor(col.name)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '6px 12px',
                        borderRadius: '7px',
                        border: isSelected ? '2px solid var(--accent-indigo)' : '1px solid var(--border-strong)',
                        backgroundColor: isSelected ? 'var(--accent-soft-strong)' : 'var(--bg-surface-elevated)',
                        color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      <span style={{ width: '13px', height: '13px', borderRadius: '50%', backgroundColor: col.hex, border: '1px solid var(--border-strong)' }} />
                      <span>{col.name}</span>
                      {isSelected && <Check size={13} color="var(--accent-indigo)" />}
                      {col.isCustom && (
                        <span
                          onClick={(e) => handleRemoveCustomShade(col.name, e)}
                          title="Delete custom shade"
                          style={{ marginLeft: '2px', color: 'var(--text-muted)', fontSize: '12px' }}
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
            <div style={{ marginBottom: '20px', padding: '16px', backgroundColor: 'var(--bg-inset)', border: '1px solid var(--border-subtle)', borderRadius: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <div>
                  <label className="form-label" style={{ margin: 0 }}>3. Per-Combination Stock Matrix (Size × Colour)</label>
                  <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                    Assign exact stock to each available Size × Colour combination. Leave unavailable combinations at <strong>0</strong> so they are automatically marked <strong>Out of Stock</strong>.
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>Bulk Qty:</span>
                  <input
                    type="number"
                    min="0"
                    className="form-input mono"
                    style={{ width: '72px', height: '32px', textAlign: 'center', padding: '4px 8px' }}
                    value={stockPerCell}
                    onChange={(e) => setStockPerCell(Number(e.target.value))}
                  />
                  <button type="button" className="btn-secondary" style={{ height: '32px', padding: '0 12px' }} onClick={() => fillGeneratorGrid(stockPerCell)}>
                    Fill All Cells
                  </button>
                  <button type="button" className="btn-secondary" style={{ height: '32px', padding: '0 12px', color: 'var(--accent-rose)' }} onClick={() => fillGeneratorGrid(0)}>
                    Clear All (0)
                  </button>
                </div>
              </div>

              {selectedSizes.length > 0 && selectedColors.length > 0 ? (
                <div className="table-container" style={{ marginBottom: '12px' }}>
                  <table className="data-table" style={{ fontSize: '12px' }}>
                    <thead>
                      <tr>
                        <th style={{ padding: '10px 14px' }}>Size \ Colour</th>
                        {selectedColors.map((col) => {
                          const hex = resolveColorHex(col, undefined, paletteColors);
                          return (
                            <th key={col} style={{ padding: '10px 14px', textAlign: 'center' }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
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
                          <td style={{ padding: '9px 14px', fontWeight: 800, color: 'var(--accent-text)', whiteSpace: 'nowrap' }}>
                            {sz}
                          </td>
                          {selectedColors.map((col) => {
                            const qty = Math.max(0, Number(generatorCellStocks[comboKey(sz, col)] ?? 0));
                            return (
                              <td key={col} style={{ padding: '8px 10px', textAlign: 'center' }}>
                                <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                                  <input
                                    type="number"
                                    min="0"
                                    className="form-input mono"
                                    style={{
                                      width: '74px',
                                      height: '32px',
                                      padding: '4px 6px',
                                      textAlign: 'center',
                                      fontWeight: 700,
                                      borderColor: qty > 0 ? 'rgba(16, 185, 129, 0.45)' : 'var(--border-subtle)',
                                      color: qty > 0 ? 'var(--accent-emerald)' : 'var(--text-muted)'
                                    }}
                                    value={qty}
                                    onChange={(e) => setGeneratorCellStock(sz, col, Number(e.target.value))}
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
              ) : null}

              <div style={{
                padding: '12px 16px',
                borderRadius: '8px',
                backgroundColor: 'var(--accent-soft)',
                border: '1px solid var(--border-accent)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '10px'
              }}>
                <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-primary)' }}>
                  Stocked Combinations: <span style={{ color: 'var(--accent-indigo)' }}>{generatorSummary.stockedCount}</span> of {generatorSummary.totalCells} ({generatorSummary.totalCells - generatorSummary.stockedCount} Out of Stock)
                </div>
                <div className="mono" style={{ fontSize: '13px', fontWeight: 800, color: 'var(--accent-emerald)' }}>
                  Total Units: {generatorSummary.totalUnits}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button type="button" className="btn-secondary" onClick={() => setActiveSubTab('CATALOG')}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" style={{ padding: '10px 24px', fontSize: '13px', fontWeight: 700 }}>
                <Zap size={14} /> Save Apparel Matrix ({generatorSummary.stockedCount} Combinations)
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 5. Custom Editable Sizing & Fit Charts Subtab */}
      {activeSubTab === 'SIZING' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', flex: 1, overflowY: 'auto' }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            padding: '10px 14px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '12px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflowX: 'auto', flex: 1 }}>
              <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', whiteSpace: 'nowrap' }}>
                Garment Fit Chart:
              </span>
              {sizingCharts.map((ch) => {
                const isActive = ch.id === selectedChartId;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setSelectedChartId(ch.id)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '7px',
                      border: isActive ? '1px solid var(--accent-indigo)' : '1px solid var(--border-subtle)',
                      backgroundColor: isActive ? 'var(--accent-soft-strong)' : 'var(--bg-surface-elevated)',
                      color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                      fontSize: '11.5px',
                      fontWeight: isActive ? 700 : 500,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {ch.garmentType || ch.title}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="btn-secondary"
              style={{ fontSize: '11.5px', padding: '6px 12px' }}
              onClick={() => setIsAddingNewChart(true)}
            >
              <Plus size={13} /> Add Category Chart
            </button>
          </div>

          {activeChartData && (
            <div style={{
              padding: '20px 24px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '14px',
              boxShadow: 'var(--shadow-card)',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      className="form-input"
                      style={{ fontSize: '15px', fontWeight: 800, width: '360px', maxWidth: '100%', height: '36px' }}
                      value={activeChartData.title}
                      onChange={(e) => setActiveChartData({ ...activeChartData, title: e.target.value })}
                      placeholder="Chart Title..."
                    />
                    <span className="badge badge-success">Editable Matrix Fit</span>
                  </div>
                  {activeChartData.urduTitle && (
                    <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                      {activeChartData.urduTitle}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: '11.5px', padding: '7px 12px' }}
                    onClick={handleAddMeasurementRow}
                  >
                    <Plus size={13} /> Add Size Row
                  </button>

                  <button
                    type="button"
                    className="btn-primary"
                    style={{ fontSize: '11.5px', padding: '7px 16px', fontWeight: 700 }}
                    onClick={handleSaveSizingChart}
                    disabled={isSavingChart}
                  >
                    <Save size={13} /> {isSavingChart ? 'Saving...' : 'Save Fit Chart Changes'}
                  </button>
                </div>
              </div>

              <div className="table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      {(activeChartData.columns || ['Size', 'Chest (Inches)', 'Shoulder (Inches)', 'Length (Inches)', 'Waist (Inches)', 'Sleeve (Inches)']).map((col: string, cIdx: number) => (
                        <th key={cIdx}>{col}</th>
                      ))}
                      <th style={{ textAlign: 'center', width: '70px' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(activeChartData.rows || []).map((row: any, rIdx: number) => (
                      <tr key={row.id || rIdx}>
                        <td>
                          <input
                            type="text"
                            className="form-input"
                            style={{ padding: '6px 10px', fontSize: '12px', fontWeight: 700, color: 'var(--accent-text)', width: '140px' }}
                            value={row.sizeLabel || ''}
                            onChange={(e) => handleChartCellChange(rIdx, 'sizeLabel', e.target.value)}
                          />
                        </td>
                        {(['col1', 'col2', 'col3', 'col4', 'col5'] as const).map((colKey) => (
                          <td key={colKey}>
                            <input
                              type="text"
                              className="form-input"
                              style={{ padding: '6px 10px', fontSize: '12px', width: '110px' }}
                              value={row[colKey] || ''}
                              onChange={(e) => handleChartCellChange(rIdx, colKey, e.target.value)}
                            />
                          </td>
                        ))}
                        <td style={{ textAlign: 'center' }}>
                          <button
                            type="button"
                            onClick={() => handleDeleteMeasurementRow(rIdx)}
                            style={{ background: 'none', border: 'none', color: 'var(--accent-rose)', cursor: 'pointer', padding: '4px' }}
                            title="Delete measurement row"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 6. Variant Stock Editor Modal (with Add Missing Size/Colour Combination) */}
      {editingStockProduct && (
        <div className="modal-overlay" style={{ zIndex: 1000 }}>
          <div className="modal-content" style={{ maxWidth: '940px', width: '94vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}>
            <div className="modal-header">
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 800, margin: 0, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Sliders size={18} color="var(--accent-indigo)" />
                  Manage Size × Colour Stock: {editingStockProduct.name}
                </h3>
                <p style={{ fontSize: '11.5px', color: 'var(--text-muted)', margin: '2px 0 0' }}>
                  SKU: <code className="mono">{editingStockProduct.sku}</code> • {(editingStockProduct.variants || []).length} Configured Combinations
                </p>
              </div>

              <button
                type="button"
                onClick={() => setEditingStockProduct(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Bulk Adjust + Add New Combination Toolbar */}
            <div style={{
              padding: '12px 22px',
              backgroundColor: 'var(--bg-inset)',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-secondary)' }}>Quick Modifiers:</span>
                  <button type="button" className="btn-secondary" style={{ fontSize: '11px', padding: '4px 10px' }} onClick={() => handleBulkAdjust(+5)}>+5 All</button>
                  <button type="button" className="btn-secondary" style={{ fontSize: '11px', padding: '4px 10px' }} onClick={() => handleBulkAdjust(+10)}>+10 All</button>
                  <button type="button" className="btn-danger" style={{ fontSize: '11px', padding: '4px 10px' }} onClick={() => handleBulkSet(0)}>Zero All</button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Set All To:</span>
                  <input
                    type="number"
                    min="0"
                    className="form-input mono"
                    style={{ width: '68px', height: '30px', padding: '4px 8px', textAlign: 'center' }}
                    value={bulkFillValue}
                    onChange={(e) => setBulkFillValue(Number(e.target.value))}
                  />
                  <button type="button" className="btn-secondary" style={{ fontSize: '11px', padding: '5px 10px' }} onClick={() => handleBulkSet(bulkFillValue)}>
                    Apply All
                  </button>
                </div>
              </div>

              {/* Add Missing Size / Custom Colour Combination */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
                paddingTop: '8px',
                borderTop: '1px dashed var(--border-subtle)'
              }}>
                <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--accent-text)' }}>+ Add Combination:</span>
                <input
                  type="text"
                  placeholder="Size (e.g. S, M, 40)"
                  className="form-input"
                  style={{ width: '130px', height: '31px', fontSize: '12px', padding: '4px 8px' }}
                  value={modalNewSize}
                  onChange={(e) => setModalNewSize(e.target.value)}
                />
                <input
                  type="color"
                  value={modalNewColorHex}
                  onChange={(e) => setModalNewColorHex(e.target.value)}
                  title="Pick colour shade"
                  style={{ width: '31px', height: '31px', padding: '2px', borderRadius: '6px', border: '1px solid var(--border-strong)', backgroundColor: 'var(--input-bg)', cursor: 'pointer' }}
                />
                <input
                  type="text"
                  list="boutique-palette-list"
                  placeholder="Colour / Custom Shade"
                  className="form-input"
                  style={{ width: '180px', height: '31px', fontSize: '12px', padding: '4px 8px' }}
                  value={modalNewColor}
                  onChange={(e) => {
                    setModalNewColor(e.target.value);
                    const found = paletteColors.find((c) => c.name.toLowerCase() === e.target.value.trim().toLowerCase());
                    if (found) setModalNewColorHex(found.hex);
                  }}
                />
                <datalist id="boutique-palette-list">
                  {paletteColors.map((c) => (
                    <option key={c.name} value={c.name} />
                  ))}
                </datalist>
                <input
                  type="number"
                  min="0"
                  placeholder="Qty"
                  className="form-input mono"
                  style={{ width: '76px', height: '31px', fontSize: '12px', padding: '4px 8px', textAlign: 'center' }}
                  value={modalNewStock}
                  onChange={(e) => setModalNewStock(Number(e.target.value))}
                />
                <button type="button" className="btn-primary" style={{ height: '31px', padding: '0 12px', fontSize: '11.5px' }} onClick={handleAddCombinationInsideModal}>
                  <Plus size={13} /> Add Pair
                </button>
              </div>
            </div>

            {/* Matrix Variant Cells Grid */}
            <div style={{ padding: '20px 22px', overflowY: 'auto', flex: 1 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(255px, 1fr))', gap: '12px' }}>
                {(editingStockProduct.variants || []).map((v: any) => {
                  const currentVal = variantStockMap[v.id] !== undefined ? variantStockMap[v.id] : (v.currentStock || 0);
                  const isOutOfStock = currentVal <= 0;
                  const colName = v.color || v.variantName?.split('/')[1]?.trim();
                  const hex = resolveColorHex(colName, v.colorHex, paletteColors);

                  return (
                    <div
                      key={v.id}
                      style={{
                        padding: '13px 14px',
                        borderRadius: '10px',
                        backgroundColor: 'var(--bg-card)',
                        border: isOutOfStock ? '1px solid rgba(239, 68, 68, 0.35)' : '1px solid var(--border-subtle)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                          <span style={{
                            width: '13px',
                            height: '13px',
                            borderRadius: '50%',
                            backgroundColor: hex,
                            border: '1px solid var(--border-strong)',
                            flexShrink: 0
                          }} />
                          <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-primary)' }}>
                            {v.variantName}
                          </span>
                        </div>

                        <span style={{ fontSize: '10px', color: 'var(--text-muted)' }} className="mono">
                          {v.sku}
                        </span>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '2px' }}>
                        <span style={{ fontSize: '11px', fontWeight: 600, color: isOutOfStock ? 'var(--accent-rose)' : 'var(--text-muted)' }}>
                          {isOutOfStock ? 'Out of Stock' : 'Stock Units:'}
                        </span>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <button
                            type="button"
                            onClick={() => handleVariantStockChange(v.id, currentVal - 1)}
                            className="btn-secondary"
                            style={{ width: '28px', height: '28px', padding: 0, fontWeight: 800 }}
                          >
                            -
                          </button>

                          <input
                            type="number"
                            min="0"
                            className="form-input mono"
                            style={{
                              width: '62px',
                              height: '28px',
                              padding: '2px 6px',
                              color: currentVal === 0 ? 'var(--accent-rose)' : 'var(--accent-emerald)',
                              fontWeight: 800,
                              textAlign: 'center'
                            }}
                            value={currentVal}
                            onChange={(e) => handleVariantStockChange(v.id, Number(e.target.value))}
                          />

                          <button
                            type="button"
                            onClick={() => handleVariantStockChange(v.id, currentVal + 1)}
                            className="btn-secondary"
                            style={{ width: '28px', height: '28px', padding: 0, fontWeight: 800 }}
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
              <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
                New Total Stock: <strong style={{ color: 'var(--accent-emerald)' }}>{Object.values(variantStockMap).reduce((sum, val) => sum + (val || 0), 0)} Units</strong>
              </div>

              <div style={{ display: 'flex', gap: '10px' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setEditingStockProduct(null)}
                  disabled={isSavingStock}
                >
                  Cancel
                </button>

                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleSaveVariantStock}
                  disabled={isSavingStock}
                  style={{ padding: '8px 20px', fontSize: '13px', fontWeight: 700 }}
                >
                  {isSavingStock ? 'Saving...' : <><Check size={15} /> Save Variant Stock</>}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 7. In-Theme Confirmation Modal Overlay */}
      {confirmDialog && confirmDialog.isOpen && (
        <div className="modal-overlay" style={{ zIndex: 1100 }}>
          <div className="modal-content" style={{ maxWidth: '520px', padding: '24px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div style={{
                width: '42px',
                height: '42px',
                borderRadius: '10px',
                backgroundColor: confirmDialog.isDanger ? 'rgba(239, 68, 68, 0.14)' : 'var(--accent-soft)',
                border: confirmDialog.isDanger ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid var(--border-accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}>
                {confirmDialog.isDanger ? <AlertTriangle size={22} color="var(--accent-rose)" /> : <RotateCcw size={22} color="var(--accent-indigo)" />}
              </div>

              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                  {confirmDialog.title}
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '4px 0 0', lineHeight: '1.45' }}>
                  {confirmDialog.description}
                </p>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '18px' }}>
              <button type="button" className="btn-secondary" onClick={() => setConfirmDialog(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={confirmDialog.isDanger ? 'btn-danger' : 'btn-primary'}
                onClick={confirmDialog.onConfirm}
                style={{ padding: '8px 20px', fontWeight: 700 }}
              >
                {confirmDialog.confirmLabel || 'Confirm Action'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 8. Add New Garment Fit Category Chart Modal */}
      {isAddingNewChart && (
        <div className="modal-overlay" style={{ zIndex: 1050 }}>
          <form onSubmit={handleCreateCustomGarmentChart} className="modal-content" style={{ maxWidth: '520px', padding: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: 800, margin: 0, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Plus size={18} color="var(--accent-indigo)" />
                Add New Garment Sizing Chart
              </h3>
              <button
                type="button"
                onClick={() => setIsAddingNewChart(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            <div className="form-group">
              <label className="form-label">Garment Category / Short Label *</label>
              <input
                type="text"
                className="form-input"
                placeholder="e.g. Women's Formal Abayas"
                value={newChartGarmentType}
                onChange={(e) => setNewChartGarmentType(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label className="form-label">Full Chart Specification Title *</label>
              <input
                type="text"
                className="form-input"
                placeholder="e.g. Designer Abaya & Kaftan Sizing Specification"
                value={newChartTitle}
                onChange={(e) => setNewChartTitle(e.target.value)}
                required
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '16px' }}>
              <button type="button" className="btn-secondary" onClick={() => setIsAddingNewChart(false)}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" style={{ padding: '8px 20px', fontWeight: 700 }}>
                Create Sizing Chart
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

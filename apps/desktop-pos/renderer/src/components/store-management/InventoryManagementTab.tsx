import React, { useState, useEffect, useMemo } from 'react';
import {
  Layers,
  Plus,
  CheckCircle,
  AlertTriangle,
  Palette,
  ArrowRightLeft,
  ClipboardCheck,
  PackagePlus,
  History,
  ShieldAlert,
  GitMerge,
  Wifi,
  WifiOff,
  Lock,
  X
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { EntitlementService } from '../../services/entitlement.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import { useBarcodeScannerGun } from '../../hooks/useBarcodeScannerGun.ts';
import {
  STANDARD_SIZE_GROUPS,
  addCustomColor,
  getAllPaletteColors,
  resolveColorHex,
  type ColorSwatch
} from '../../utils/boutique-colors.ts';

interface InventoryManagementTabProps {
  user?: any;
  storeId?: string;
  branches?: any[];
  licensePayload?: any;
}

function extractVarSize(v: any): string {
  return (v?.size || v?.variantName?.split('/')[0]?.trim() || 'Standard').trim();
}

function extractVarColor(v: any): string {
  const parts = (v?.variantName || '').split('/');
  return (v?.color || (parts.length > 1 ? parts[1].trim() : 'Standard')).trim();
}

export const InventoryManagementTab: React.FC<InventoryManagementTabProps> = ({
  user,
  storeId,
  branches = [],
  licensePayload
}) => {
  const activeStoreId = storeId || user?.storeId;
  const isBoutiqueLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'boutique');
  const isPharmacyLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'pharmacy');
  const isGroceryLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'grocery');
  const showBatchesSubTab = isPharmacyLicensed || isGroceryLicensed;

  const [activeSubTab, setActiveSubTab] = useState<'ADJUST' | 'GRN' | 'TRANSFER' | 'BATCHES' | 'CONFLICTS' | 'LEDGER'>('ADJUST');
  const [products, setProducts] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [conflicts, setConflicts] = useState<any[]>([]);
  const [conflictAuditLogs, setConflictAuditLogs] = useState<any[]>([]);
  const [conflictStatusFilter, setConflictStatusFilter] = useState<'ACTIVE' | 'RESOLVED' | 'ALL'>('ACTIVE');
  const [resolvingConflict, setResolvingConflict] = useState<any | null>(null);
  const [resolutionAction, setResolutionAction] = useState<'PHYSICAL_RECOUNT' | 'RESTOCK_BACKFILL' | 'CANCEL_REFUND_OFFLINE_SALE'>('RESTOCK_BACKFILL');
  const [verifiedStockInput, setVerifiedStockInput] = useState<number>(0);
  const [restockBackfillInput, setRestockBackfillInput] = useState<number>(0);
  const [adminDecisionInput, setAdminDecisionInput] = useState<string>('');
  const [resolutionNotesInput, setResolutionNotesInput] = useState<string>('');
  const [preventLocalOversell, setPreventLocalOversell] = useState<boolean>(true);
  const [terminalSafetyBufferQty, setTerminalSafetyBufferQty] = useState<number>(0);
  const [paletteColors, setPaletteColors] = useState<ColorSwatch[]>(() => getAllPaletteColors(activeStoreId));

  // Custom Size / Colour quick creation inline inside Stock Adjustment & GRN
  const [customSizeInput, setCustomSizeInput] = useState('');
  const [customColorName, setCustomColorName] = useState('');
  const [customColorHex, setCustomColorHex] = useState('#6366f1');
  const [extraSizes, setExtraSizes] = useState<string[]>([]);

  // Adjustment Form
  const [adjustProductId, setAdjustProductId] = useState('');
  const [adjustSize, setAdjustSize] = useState<string>('S');
  const [adjustColor, setAdjustColor] = useState<string>('Jet Black');
  const [adjustDelta, setAdjustDelta] = useState<number>(-1);
  const [adjustReason, setAdjustReason] = useState('Damaged goods / physical audit');

  // GRN Form
  const [grnInvoice, setGrnInvoice] = useState(`GRN-${Date.now().toString().slice(-6)}`);
  const [grnProductId, setGrnProductId] = useState('');
  const [grnSize, setGrnSize] = useState<string>('S');
  const [grnColor, setGrnColor] = useState<string>('Jet Black');
  const [grnQty, setGrnQty] = useState<number>(10);
  const [grnUnitCostRupees, setGrnUnitCostRupees] = useState<number>(100);
  const [grnBatchNumber, setGrnBatchNumber] = useState('');
  const [grnExpiryDate, setGrnExpiryDate] = useState('');
  const [grnNotes, setGrnNotes] = useState('Vendor shipment receipt');

  // Inter-Branch Transfer Form
  const [transferProductId, setTransferProductId] = useState('');
  const [transferVariantId, setTransferVariantId] = useState('');
  const [transferTargetStoreId, setTransferTargetStoreId] = useState('');
  const [transferQty, setTransferQty] = useState<number>(5);
  const [transferNotes, setTransferNotes] = useState('Inter-branch stock transfer');

  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const syncDefaultVariantSelection = (prod: any, mode: 'ADJUST' | 'GRN' | 'TRANSFER') => {
    const vars: any[] = prod?.variants || [];
    if (vars.length > 0) {
      const firstStocked = vars.find((v) => (v.currentStock || 0) > 0) || vars[0];
      const sz = extractVarSize(firstStocked);
      const col = extractVarColor(firstStocked);
      if (mode === 'ADJUST') {
        setAdjustSize(sz);
        setAdjustColor(col);
      } else if (mode === 'GRN') {
        setGrnSize(sz);
        setGrnColor(col);
        setGrnUnitCostRupees(Money.toRupees(prod.costPriceCents || 10000));
      } else if (mode === 'TRANSFER') {
        setTransferVariantId(firstStocked.id);
      }
    } else if (mode === 'GRN' && prod) {
      setGrnUnitCostRupees(Money.toRupees(prod.costPriceCents || 10000));
    }
  };

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [prods, bts, movs, cnfs, caud, storeCfg] = await Promise.all([
        POSBridge.products.listAll({ storeId: activeStoreId }),
        POSBridge.inventory.getBatches({ storeId: activeStoreId }),
        POSBridge.inventory.getMovementLedger(undefined, 80, activeStoreId),
        (POSBridge.inventory as any).getConflicts
          ? (POSBridge.inventory as any).getConflicts({ storeId: activeStoreId, status: 'ALL' })
          : Promise.resolve([]),
        (POSBridge.inventory as any).getConflictAuditHistory
          ? (POSBridge.inventory as any).getConflictAuditHistory(undefined, activeStoreId)
          : Promise.resolve([]),
        POSBridge.settings.get(activeStoreId)
      ]);
      const list = prods || [];
      setProducts(list);
      setBatches(bts || []);
      setMovements(movs || []);
      setConflicts(Array.isArray(cnfs) ? cnfs : []);
      setConflictAuditLogs(Array.isArray(caud) ? caud : []);
      if (storeCfg) {
        setPreventLocalOversell(storeCfg.preventLocalOversell !== undefined ? Boolean(storeCfg.preventLocalOversell) : true);
        setTerminalSafetyBufferQty(Number(storeCfg.terminalSafetyBufferQty || 0));
      }
      const allVars = list.flatMap((p: any) => p.variants || []);
      setPaletteColors(getAllPaletteColors(activeStoreId, allVars));

      if (list.length > 0) {
        if (!adjustProductId) {
          setAdjustProductId(list[0].id);
          syncDefaultVariantSelection(list[0], 'ADJUST');
        }
        if (!grnProductId) {
          setGrnProductId(list[0].id);
          syncDefaultVariantSelection(list[0], 'GRN');
        }
        if (!transferProductId) {
          setTransferProductId(list[0].id);
          syncDefaultVariantSelection(list[0], 'TRANSFER');
        }
      }
      const otherBranches = branches.filter((b) => b.id !== activeStoreId);
      if (otherBranches.length > 0 && !transferTargetStoreId) {
        setTransferTargetStoreId(otherBranches[0].id);
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    window.addEventListener('billmate:sync-replicated', loadData);
    window.addEventListener('billmate:products-updated', loadData);
    return () => {
      window.removeEventListener('billmate:sync-replicated', loadData);
      window.removeEventListener('billmate:products-updated', loadData);
    };
  }, [activeSubTab, activeStoreId, branches.length]);

  // Hands-free USB/Bluetooth Barcode Scanner support in Inventory Management
  useBarcodeScannerGun({
    enabled: !resolvingConflict && (activeSubTab === 'ADJUST' || activeSubTab === 'GRN' || activeSubTab === 'TRANSFER'),
    interceptHardwareBurstInInputs: false,
    onScan: async (scannedCode) => {
      const found = await POSBridge.products.lookupBarcode(scannedCode, activeStoreId);
      if (!found) {
        setMessage({
          type: 'error',
          text: `Barcode "${scannedCode}" was not found in store inventory.`
        });
        return;
      }
      const parentProd = products.find((p) => p.id === found.id) || found;
      if (activeSubTab === 'ADJUST') {
        setAdjustProductId(found.id);
        if ((found as any).size) setAdjustSize((found as any).size);
        if ((found as any).color) setAdjustColor((found as any).color);
        if (!(found as any).variantId) syncDefaultVariantSelection(parentProd, 'ADJUST');
      } else if (activeSubTab === 'GRN') {
        setGrnProductId(found.id);
        if ((found as any).size) setGrnSize((found as any).size);
        if ((found as any).color) setGrnColor((found as any).color);
        setGrnUnitCostRupees(Money.toRupees(found.costPriceCents || 0));
        if (!(found as any).variantId) syncDefaultVariantSelection(parentProd, 'GRN');
      } else if (activeSubTab === 'TRANSFER') {
        setTransferProductId(found.id);
        if ((found as any).variantId) setTransferVariantId((found as any).variantId);
        else syncDefaultVariantSelection(parentProd, 'TRANSFER');
      }
      setMessage({
        type: 'success',
        text: `Scanned "${found.name}" (Current Stock: ${found.currentStock ?? 0}) — selected for ${activeSubTab}.`
      });
    }
  });

  const adjustProduct = useMemo(() => products.find((p) => p.id === adjustProductId), [products, adjustProductId]);
  const grnProduct = useMemo(() => products.find((p) => p.id === grnProductId), [products, grnProductId]);
  const transferProduct = useMemo(() => products.find((p) => p.id === transferProductId), [products, transferProductId]);

  const requiresVariantForProduct = (prod: any): boolean => {
    if (!prod) return false;
    return Boolean((prod.variants && prod.variants.length > 0) || isBoutiqueLicensed);
  };

  const getSizeOptionsForProduct = (prod: any): string[] => {
    const vars: any[] = prod?.variants || [];
    const fromProd = vars.map(extractVarSize).filter(Boolean);
    if (fromProd.length > 0) {
      return Array.from(new Set([...fromProd, ...extraSizes]));
    }
    return Array.from(new Set([...STANDARD_SIZE_GROUPS.ALPHA, ...extraSizes]));
  };

  const getColorOptionsForProduct = (prod: any): ColorSwatch[] => {
    const vars: any[] = prod?.variants || [];
    const fromProd = vars.map(extractVarColor).filter((c) => c && c !== 'Standard');
    if (fromProd.length > 0) {
      const map = new Map<string, ColorSwatch>();
      for (const cName of fromProd) {
        const sample = vars.find((v) => extractVarColor(v) === cName);
        map.set(cName.toLowerCase(), {
          name: cName,
          hex: resolveColorHex(cName, sample?.colorHex, paletteColors)
        });
      }
      for (const pCol of paletteColors) {
        if (pCol.isCustom && !map.has(pCol.name.toLowerCase())) {
          map.set(pCol.name.toLowerCase(), pCol);
        }
      }
      return Array.from(map.values());
    }
    return paletteColors;
  };

  const findExactVariant = (prod: any, sz: string, col: string) => {
    const vars: any[] = prod?.variants || [];
    return vars.find(
      (v) =>
        extractVarSize(v).toLowerCase() === sz.trim().toLowerCase() &&
        extractVarColor(v).toLowerCase() === col.trim().toLowerCase()
    );
  };

  const handleAddInlineCustomSize = (target: 'ADJUST' | 'GRN') => {
    const clean = customSizeInput.trim();
    if (!clean) return;
    if (!extraSizes.includes(clean)) setExtraSizes((prev) => [...prev, clean]);
    if (target === 'ADJUST') setAdjustSize(clean);
    else setGrnSize(clean);
    setCustomSizeInput('');
  };

  const handleAddInlineCustomColor = (target: 'ADJUST' | 'GRN') => {
    const clean = customColorName.trim();
    if (!clean) return;
    const updated = addCustomColor({ name: clean, hex: customColorHex }, activeStoreId);
    setPaletteColors(updated);
    if (target === 'ADJUST') setAdjustColor(clean);
    else setGrnColor(clean);
    setCustomColorName('');
  };

  /**
   * Ensures a (Size, Colour) variant row exists when adding positive stock to a newly introduced combination
   */
  const ensureVariantIdForStockChange = async (
    prod: any,
    sz: string,
    col: string,
    isPositiveAddition: boolean
  ): Promise<{ variantId: string; currentStock: number }> => {
    const existing = findExactVariant(prod, sz, col);
    if (existing) {
      return { variantId: existing.id, currentStock: Number(existing.currentStock || 0) };
    }
    if (!isPositiveAddition) {
      throw new Error(`Combination "${sz} / ${col}" is currently Out of Stock (0 units) — cannot deduct stock.`);
    }

    const colCode = col.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'CLR';
    const szCode = sz.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || 'SZ';
    const hex = resolveColorHex(col, undefined, paletteColors);
    const addRes = await (POSBridge.products as any).addVariant(prod.id, {
      sku: `${prod.sku}-${szCode}-${colCode}-${Date.now().toString().slice(-3)}`,
      variantName: `${sz} / ${col}`,
      size: sz,
      color: col,
      colorHex: hex,
      costPriceCents: prod.costPriceCents,
      sellingPriceCents: prod.sellingPriceCents,
      currentStock: 0
    });
    const refreshedProd = addRes?.data || addRes;
    const createdVar = (refreshedProd?.variants || []).find(
      (v: any) =>
        extractVarSize(v).toLowerCase() === sz.trim().toLowerCase() &&
        extractVarColor(v).toLowerCase() === col.trim().toLowerCase()
    );
    if (!createdVar?.id) {
      throw new Error('Unable to initialize Size and Colour combination.');
    }
    return { variantId: createdVar.id, currentStock: 0 };
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    if (!adjustProductId || adjustDelta === 0) {
      setMessage({ type: 'error', text: 'Enter a non-zero adjustment quantity (+ for count found, - for loss/damage).' });
      return;
    }

    try {
      let targetVariantId: string | undefined = undefined;
      let comboLabel = '';

      if (requiresVariantForProduct(adjustProduct)) {
        if (!adjustSize.trim() || !adjustColor.trim()) {
          setMessage({ type: 'error', text: 'Please select both Size and Colour for this boutique product.' });
          return;
        }
        const resolved = await ensureVariantIdForStockChange(
          adjustProduct,
          adjustSize,
          adjustColor,
          adjustDelta > 0
        );
        if (adjustDelta < 0 && resolved.currentStock <= 0) {
          setMessage({
            type: 'error',
            text: `${adjustProduct.name} (${adjustSize} / ${adjustColor}) is already Out of Stock (0 units).`
          });
          return;
        }
        targetVariantId = resolved.variantId;
        comboLabel = ` (${adjustSize} / ${adjustColor})`;
      }

      const res = await POSBridge.inventory.adjustStock({
        storeId: activeStoreId,
        productId: adjustProductId,
        variantId: targetVariantId,
        quantityDelta: adjustDelta,
        reason: comboLabel ? `[${adjustSize} / ${adjustColor}] ${adjustReason}` : adjustReason,
        userId: user?.id || 'user_admin_01'
      });

      if (res.success) {
        const bal = res.data?.newBalance ?? res.data?.newStock ?? 0;
        setMessage({
          type: 'success',
          text: `Adjusted ${adjustProduct?.name || 'item'}${comboLabel} by ${adjustDelta > 0 ? `+${adjustDelta}` : adjustDelta}. Combination balance: ${bal} units.`
        });
        await loadData();
      } else {
        setMessage({ type: 'error', text: res.error || 'Adjustment failed.' });
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    }
  };

  const handleGRNSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    if (!grnProductId || grnQty <= 0) return;

    try {
      let targetVariantId: string | undefined = undefined;
      let comboLabel = '';

      if (requiresVariantForProduct(grnProduct)) {
        if (!grnSize.trim() || !grnColor.trim()) {
          setMessage({ type: 'error', text: 'Please select both Size and Colour when receiving boutique stock.' });
          return;
        }
        const resolved = await ensureVariantIdForStockChange(grnProduct, grnSize, grnColor, true);
        targetVariantId = resolved.variantId;
        comboLabel = ` (${grnSize} / ${grnColor})`;
      }

      const res = await POSBridge.inventory.restockPurchase({
        storeId: activeStoreId,
        invoiceNumber: grnInvoice,
        userId: user?.id || 'user_admin_01',
        items: [
          {
            productId: grnProductId,
            variantId: targetVariantId,
            quantity: grnQty,
            unitCostCents: Money.toCents(grnUnitCostRupees),
            batchNumber: showBatchesSubTab ? grnBatchNumber || undefined : undefined,
            expiryDate: showBatchesSubTab ? grnExpiryDate || undefined : undefined
          }
        ],
        notes: comboLabel ? `[${grnSize} / ${grnColor}] ${grnNotes}` : grnNotes
      });

      if (res.success) {
        setMessage({
          type: 'success',
          text: `GRN received: added +${grnQty} units to ${grnProduct?.name || 'product'}${comboLabel}.`
        });
        setGrnInvoice(`GRN-${Date.now().toString().slice(-6)}`);
        await loadData();
      } else {
        setMessage({ type: 'error', text: res.error || 'GRN failed.' });
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    if (!transferProductId || !transferTargetStoreId || transferQty <= 0) return;

    if (transferProduct?.variants?.length > 0 && !transferVariantId) {
      setMessage({ type: 'error', text: 'Please select the specific Size & Colour combination to transfer.' });
      return;
    }

    const res = await POSBridge.inventory.transferStock({
      fromStoreId: activeStoreId,
      toStoreId: transferTargetStoreId,
      productId: transferProductId,
      variantId: transferVariantId || undefined,
      quantity: transferQty,
      userId: user?.id,
      notes: transferNotes
    });
    if (res?.success) {
      setMessage({ type: 'success', text: `Transferred ${transferQty} unit(s) to destination branch.` });
      loadData();
    } else {
      setMessage({ type: 'error', text: res?.error || 'Transfer failed.' });
    }
  };

  const openConflictsCount = useMemo(
    () => conflicts.filter((c) => c.status === 'OPEN' || c.status === 'UNDER_REVIEW').length,
    [conflicts]
  );

  const filteredConflicts = useMemo(() => {
    if (conflictStatusFilter === 'ACTIVE') {
      return conflicts.filter((c) => c.status === 'OPEN' || c.status === 'UNDER_REVIEW');
    }
    if (conflictStatusFilter === 'RESOLVED') {
      return conflicts.filter((c) => c.status === 'RESOLVED');
    }
    return conflicts;
  }, [conflicts, conflictStatusFilter]);

  const handleSaveStockAllocationPolicy = async () => {
    setMessage(null);
    const res = await POSBridge.settings.update(activeStoreId, {
      preventLocalOversell,
      terminalSafetyBufferQty: Math.max(0, Number(terminalSafetyBufferQty || 0))
    } as any);
    if (res?.success || res?.storeId) {
      setMessage({
        type: 'success',
        text: `Updated multi-terminal stock reservation policy (Safety Buffer: ${Math.max(0, Number(terminalSafetyBufferQty || 0))} unit(s)).`
      });
    } else {
      setMessage({ type: 'error', text: 'Failed to save stock allocation policy.' });
    }
  };

  const handleMarkConflictUnderReview = async (conflict: any) => {
    if (!(POSBridge.inventory as any).updateConflictStatus) return;
    const res = await (POSBridge.inventory as any).updateConflictStatus(conflict.id, 'UNDER_REVIEW', {
      userId: user?.id,
      userName: user?.fullName || user?.username || 'Administrator'
    });
    if (res?.success) {
      setMessage({ type: 'success', text: `Marked conflict for ${conflict.productName} as Under Review.` });
      await loadData();
    }
  };

  const openResolveModalForConflict = (conflict: any) => {
    setResolvingConflict(conflict);
    setResolutionAction('RESTOCK_BACKFILL');
    setRestockBackfillInput(Math.max(1, Number(conflict.discrepancyQty || 1)));
    setVerifiedStockInput(0);
    setAdminDecisionInput(
      `Verified multi-terminal sales history (${conflict.totalSoldQty} sold vs ${conflict.originalStock} original stock); authorized stock reconciliation.`
    );
    setResolutionNotesInput('');
  };

  const handleExecuteConflictResolution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvingConflict) return;
    if (!adminDecisionInput.trim()) {
      setMessage({ type: 'error', text: 'Enter the Administrator final decision summary before resolving.' });
      return;
    }

    // If Admin chose to reverse/refund the offline sale and a concrete offline sale transaction exists, execute refund restock if available
    if (resolutionAction === 'CANCEL_REFUND_OFFLINE_SALE') {
      const offlineTx = (resolvingConflict.conflictingTransactions || [])
        .filter((t: any) => t.wasOffline && t.type === 'SALE')
        .slice(-1)[0];
      if (offlineTx?.transactionId && (POSBridge.sales as any)?.getDetails) {
        try {
          const saleDetailRes = await POSBridge.sales.getDetails(offlineTx.transactionId);
          const saleData = saleDetailRes?.data || saleDetailRes;
          const matchingLine = (saleData?.items || []).find(
            (li: any) =>
              li.productId === resolvingConflict.productId &&
              (li.variantId || null) === (resolvingConflict.variantId || null)
          );
          if (matchingLine && saleData?.status === 'COMPLETED') {
            await POSBridge.sales.refund({
              saleId: offlineTx.transactionId,
              storeId: activeStoreId,
              registerId: 'ADMIN-RECONCILE',
              sessionId: '',
              userId: user?.id || 'user_admin_01',
              items: [
                {
                  saleItemId: matchingLine.id,
                  productId: resolvingConflict.productId,
                  variantId: resolvingConflict.variantId || undefined,
                  quantity: Math.min(Number(matchingLine.quantity || 1), Number(resolvingConflict.discrepancyQty || 1)),
                  restock: false
                }
              ],
              refundMethod: 'CASH' as any,
              reason: `Multi-Terminal Stock Conflict Resolution: ${adminDecisionInput.trim()}`
            });
          }
        } catch {
          // Proceed with authoritative stock reconciliation even if sale was already refunded on peer
        }
      }
    }

    const res = await (POSBridge.inventory as any).resolveConflict({
      conflictId: resolvingConflict.id,
      resolutionAction,
      verifiedStockQty: verifiedStockInput,
      restockAddedQty: restockBackfillInput,
      adminDecision: adminDecisionInput.trim(),
      resolutionNotes: resolutionNotesInput.trim() || undefined,
      userId: user?.id,
      userName: user?.fullName || user?.username || 'Administrator'
    });

    if (res?.success) {
      setResolvingConflict(null);
      setMessage({
        type: 'success',
        text: `Conflict resolved and recorded in immutable audit history. Synchronized stock updated to ${res.data?.stockAfter ?? res.stockAfter ?? 0} unit(s).`
      });
      await loadData();
    } else {
      setMessage({ type: 'error', text: res?.error || 'Could not resolve inventory conflict.' });
    }
  };

  const renderSizeAndColorPicker = (
    prod: any,
    selectedSz: string,
    setSelectedSz: (s: string) => void,
    selectedCol: string,
    setSelectedCol: (c: string) => void,
    mode: 'ADJUST' | 'GRN'
  ) => {
    if (!requiresVariantForProduct(prod)) return null;
    const sizeOpts = getSizeOptionsForProduct(prod);
    const colorOpts = getColorOptionsForProduct(prod);
    const matchedVar = findExactVariant(prod, selectedSz, selectedCol);
    const currentComboStock = matchedVar ? Math.max(0, Number(matchedVar.currentStock || 0)) : 0;

    return (
      <div
        style={{
          marginBottom: '16px',
          padding: '14px 16px',
          borderRadius: '10px',
          backgroundColor: 'var(--bg-inset)',
          border: '1px solid var(--border-accent)',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)' }}>
            <Layers size={14} color="var(--accent-indigo)" />
            <span>Select Specific Size &amp; Colour Combination *</span>
          </div>
          <span
            className={`badge ${currentComboStock > 0 ? 'badge-success' : 'badge-danger'}`}
            style={{ fontSize: '10.5px' }}
          >
            {selectedSz} / {selectedCol}: {currentComboStock > 0 ? `${currentComboStock} IN STOCK` : 'OUT OF STOCK (0)'}
          </span>
        </div>

        {/* Size Buttons */}
        <div>
          <div style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '6px' }}>
            1. Size
          </div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
            {sizeOpts.map((sz) => {
              const isSelected = selectedSz === sz;
              const pair = findExactVariant(prod, sz, selectedCol);
              const pairQty = pair ? Number(pair.currentStock || 0) : 0;
              return (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setSelectedSz(sz)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '7px',
                    border: isSelected ? '2px solid var(--accent-indigo)' : '1px solid var(--border-strong)',
                    backgroundColor: isSelected ? 'var(--accent-soft-strong)' : 'var(--bg-surface-elevated)',
                    color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px'
                  }}
                >
                  <span>{sz}</span>
                  <span className="mono" style={{ fontSize: '10px', color: pairQty > 0 ? 'var(--accent-emerald)' : 'var(--text-muted)' }}>
                    ({pairQty})
                  </span>
                </button>
              );
            })}

            <div style={{ display: 'inline-flex', gap: '5px', marginLeft: 'auto' }}>
              <input
                type="text"
                placeholder="+ Custom size"
                className="form-input"
                style={{ width: '115px', height: '30px', fontSize: '11px', padding: '3px 8px' }}
                value={customSizeInput}
                onChange={(e) => setCustomSizeInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddInlineCustomSize(mode);
                  }
                }}
              />
              <button type="button" className="btn-secondary" style={{ height: '30px', padding: '0 9px', fontSize: '11px' }} onClick={() => handleAddInlineCustomSize(mode)}>
                Add
              </button>
            </div>
          </div>
        </div>

        {/* Colour Swatch Buttons */}
        <div>
          <div style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '5px' }}>
            <Palette size={12} color="var(--accent-indigo)" />
            <span>2. Colour / Shade</span>
          </div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
            {colorOpts.map((c) => {
              const isSelected = selectedCol.toLowerCase() === c.name.toLowerCase();
              const pair = findExactVariant(prod, selectedSz, c.name);
              const pairQty = pair ? Number(pair.currentStock || 0) : 0;
              return (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => setSelectedCol(c.name)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 11px',
                    borderRadius: '7px',
                    border: isSelected ? '2px solid var(--accent-indigo)' : '1px solid var(--border-strong)',
                    backgroundColor: isSelected ? 'var(--accent-soft-strong)' : 'var(--bg-surface-elevated)',
                    color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  <span style={{ width: '11px', height: '11px', borderRadius: '50%', backgroundColor: c.hex, border: '1px solid var(--border-strong)' }} />
                  <span>{c.name}</span>
                  <span className="mono" style={{ fontSize: '10px', fontWeight: 700, color: pairQty > 0 ? 'var(--accent-emerald)' : 'var(--text-muted)' }}>
                    ({pairQty})
                  </span>
                </button>
              );
            })}

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', marginLeft: 'auto' }}>
              <input
                type="color"
                value={customColorHex}
                onChange={(e) => setCustomColorHex(e.target.value)}
                style={{ width: '28px', height: '30px', padding: '2px', borderRadius: '6px', border: '1px solid var(--border-strong)', backgroundColor: 'var(--input-bg)', cursor: 'pointer' }}
              />
              <input
                type="text"
                placeholder="+ Custom shade"
                className="form-input"
                style={{ width: '125px', height: '30px', fontSize: '11px', padding: '3px 8px' }}
                value={customColorName}
                onChange={(e) => setCustomColorName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddInlineCustomColor(mode);
                  }
                }}
              />
              <button type="button" className="btn-secondary" style={{ height: '30px', padding: '0 9px', fontSize: '11px' }} onClick={() => handleAddInlineCustomColor(mode)}>
                Add
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '16px' }}>
      {openConflictsCount > 0 && activeSubTab !== 'CONFLICTS' && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
            padding: '12px 16px',
            borderRadius: '11px',
            backgroundColor: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            color: 'var(--text-primary)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <ShieldAlert size={18} color="#ef4444" />
            <div>
              <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#ef4444' }}>
                {openConflictsCount} Multi-Terminal Inventory Conflict{openConflictsCount > 1 ? 's' : ''} Require Administrator Review
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                Offline and online terminals sold shared inventory beyond available stock. Affected out-of-stock SKUs are locked until reviewed.
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn-primary"
            style={{ backgroundColor: '#ef4444', borderColor: '#ef4444', fontSize: '11.5px', padding: '7px 14px' }}
            onClick={() => setActiveSubTab('CONFLICTS')}
          >
            <GitMerge size={13} />
            <span>Review &amp; Resolve Conflicts</span>
          </button>
        </div>
      )}

      {/* Sub-Tabs */}
      <div className="subtab-nav" style={{ flexWrap: 'wrap', alignSelf: 'flex-start' }}>
        {[
          { id: 'ADJUST', label: 'Stock Adjustment', icon: <ClipboardCheck size={14} /> },
          { id: 'GRN', label: 'Goods Receipt (GRN)', icon: <PackagePlus size={14} /> },
          ...(branches.length > 1 ? [{ id: 'TRANSFER', label: 'Inter-Branch Transfer', icon: <ArrowRightLeft size={14} /> }] : []),
          ...(showBatchesSubTab ? [{ id: 'BATCHES', label: 'Batch & Expiry Control', icon: <Layers size={14} /> }] : []),
          {
            id: 'CONFLICTS',
            label: openConflictsCount > 0 ? `Sync Conflicts (${openConflictsCount})` : 'Sync Conflicts & Buffer',
            icon: <GitMerge size={14} />
          },
          { id: 'LEDGER', label: 'Audit Stock Ledger', icon: <History size={14} /> }
        ].map((tab) => {
          const isActive = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              className={`btn-subtab ${isActive ? 'active' : ''}`}
              onClick={() => {
                setActiveSubTab(tab.id as any);
                setMessage(null);
              }}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {message && (
        <div
          style={{
            backgroundColor: message.type === 'success' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
            border: `1px solid ${message.type === 'success' ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)'}`,
            borderRadius: '10px',
            padding: '10px 16px',
            color: message.type === 'success' ? 'var(--accent-emerald)' : 'var(--accent-rose)',
            fontSize: '12px',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          {message.type === 'success' ? <CheckCircle size={15} /> : <AlertTriangle size={15} />}
          <span>{message.text}</span>
        </div>
      )}

      {/* 1. Stock Quantity Adjustment Form */}
      {activeSubTab === 'ADJUST' && (
        <div style={{ flex: 1, overflowY: 'auto' }}>
          <div
            style={{
              maxWidth: '680px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '14px',
              padding: '22px 24px',
              boxShadow: 'var(--shadow-card)'
            }}
          >
            <h3 style={{ fontSize: '15px', fontWeight: 800, marginBottom: '4px', color: 'var(--text-primary)' }}>
              Record Stock Quantity Adjustment
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '18px' }}>
              {isBoutiqueLicensed
                ? 'Select a garment, choose the exact Size and Colour combination, and record positive (+) or negative (-) stock adjustments.'
                : 'Record physical audit count differences, damaged items, or shrinkage.'}
            </p>

            <form onSubmit={handleAdjustSubmit}>
              <div className="form-group">
                <label className="form-label">Select Product *</label>
                <select
                  className="form-select"
                  value={adjustProductId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setAdjustProductId(pid);
                    const found = products.find((x) => x.id === pid);
                    syncDefaultVariantSelection(found, 'ADJUST');
                  }}
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (Total Stock: {p.currentStock}{p.variants?.length ? ` across ${p.variants.length} combinations` : ''})
                    </option>
                  ))}
                </select>
              </div>

              {renderSizeAndColorPicker(adjustProduct, adjustSize, setAdjustSize, adjustColor, setAdjustColor, 'ADJUST')}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: '14px' }}>
                <div className="form-group">
                  <label className="form-label">Adjustment Delta (- Loss / + Found) *</label>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ height: '40px', width: '38px', padding: 0, fontWeight: 800 }}
                      onClick={() => setAdjustDelta((d) => (d - 1 === 0 ? -1 : d - 1))}
                    >
                      -
                    </button>
                    <input
                      type="number"
                      step="1"
                      required
                      className="form-input mono"
                      style={{
                        fontSize: '17px',
                        fontWeight: 800,
                        textAlign: 'center',
                        height: '40px',
                        color: adjustDelta < 0 ? 'var(--accent-rose)' : 'var(--accent-emerald)'
                      }}
                      value={adjustDelta}
                      onChange={(e) => setAdjustDelta(Number(e.target.value))}
                    />
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ height: '40px', width: '38px', padding: 0, fontWeight: 800 }}
                      onClick={() => setAdjustDelta((d) => (d + 1 === 0 ? 1 : d + 1))}
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Reason for Adjustment *</label>
                  <input
                    type="text"
                    required
                    className="form-input"
                    style={{ height: '40px' }}
                    value={adjustReason}
                    onChange={(e) => setAdjustReason(e.target.value)}
                  />
                </div>
              </div>

              <button type="submit" className="btn-primary" style={{ width: '100%', padding: '11px', marginTop: '8px', fontSize: '13px', fontWeight: 700 }}>
                Commit Inventory Adjustment
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 2. GRN Inward Receipt Form */}
      {activeSubTab === 'GRN' && (
        <div style={{ flex: 1, overflowY: 'auto' }}>
          <div
            style={{
              maxWidth: '700px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '14px',
              padding: '22px 24px',
              boxShadow: 'var(--shadow-card)'
            }}
          >
            <h3 style={{ fontSize: '15px', fontWeight: 800, marginBottom: '4px', color: 'var(--text-primary)' }}>
              Receive Vendor Goods Inward (GRN)
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '18px' }}>
              {isBoutiqueLicensed
                ? 'Receive supplier stock into a specific Size and Colour combination.'
                : 'Log inward supplier deliveries and update on-hand stock & landed unit cost.'}
            </p>

            <form onSubmit={handleGRNSubmit}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: '14px' }}>
                <div className="form-group">
                  <label className="form-label">GRN Invoice / Reference # *</label>
                  <input
                    type="text"
                    required
                    className="form-input mono"
                    value={grnInvoice}
                    onChange={(e) => setGrnInvoice(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Product Item *</label>
                  <select
                    className="form-select"
                    value={grnProductId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      setGrnProductId(pid);
                      const found = products.find((x) => x.id === pid);
                      syncDefaultVariantSelection(found, 'GRN');
                    }}
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (SKU: {p.sku})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {renderSizeAndColorPicker(grnProduct, grnSize, setGrnSize, grnColor, setGrnColor, 'GRN')}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                <div className="form-group">
                  <label className="form-label">Quantity Received *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    className="form-input mono"
                    value={grnQty}
                    onChange={(e) => setGrnQty(Number(e.target.value))}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Unit Landed Cost (PKR) *</label>
                  <input
                    type="number"
                    min="0"
                    required
                    className="form-input mono"
                    value={grnUnitCostRupees}
                    onChange={(e) => setGrnUnitCostRupees(Number(e.target.value))}
                  />
                </div>
              </div>

              {showBatchesSubTab && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                  <div className="form-group">
                    <label className="form-label">Batch / Lot Number</label>
                    <input
                      type="text"
                      placeholder="e.g. BATCH-2026-09"
                      className="form-input mono"
                      value={grnBatchNumber}
                      onChange={(e) => setGrnBatchNumber(e.target.value)}
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label">Expiry Date</label>
                    <input
                      type="date"
                      className="form-input mono"
                      value={grnExpiryDate}
                      onChange={(e) => setGrnExpiryDate(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <button type="submit" className="btn-primary" style={{ width: '100%', padding: '11px', marginTop: '8px', fontSize: '13px', fontWeight: 700 }}>
                Receive Goods &amp; Update Combination Stock
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 2b. Inter-Branch Transfer Form */}
      {activeSubTab === 'TRANSFER' && (
        <div style={{ maxWidth: '600px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '14px', padding: '22px 24px', boxShadow: 'var(--shadow-card)' }}>
          <h3 style={{ fontSize: '15px', fontWeight: 800, marginBottom: '16px', color: 'var(--text-primary)' }}>
            Transfer Stock to Another Branch / Outlet
          </h3>
          <form onSubmit={handleTransferSubmit}>
            <div className="form-group">
              <label className="form-label">Destination Outlet *</label>
              <select className="form-select" value={transferTargetStoreId} onChange={(e) => setTransferTargetStoreId(e.target.value)} required>
                {branches.filter((b) => b.id !== activeStoreId).map((b) => (
                  <option key={b.id} value={b.id}>{b.name} ({b.city || b.code})</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Product to Transfer *</label>
              <select
                className="form-select"
                value={transferProductId}
                onChange={(e) => {
                  const pid = e.target.value;
                  setTransferProductId(pid);
                  const found = products.find((x) => x.id === pid);
                  syncDefaultVariantSelection(found, 'TRANSFER');
                }}
                required
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} (Available: {p.currentStock})</option>
                ))}
              </select>
            </div>

            {transferProduct?.variants?.length > 0 && (
              <div className="form-group">
                <label className="form-label">Select Size &amp; Colour Combination *</label>
                <select
                  className="form-select"
                  value={transferVariantId}
                  onChange={(e) => setTransferVariantId(e.target.value)}
                  required
                >
                  {transferProduct.variants.map((v: any) => (
                    <option key={v.id} value={v.id}>
                      {v.variantName} — Available: {v.currentStock} units ({v.sku})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="form-group">
              <label className="form-label">Quantity *</label>
              <input type="number" min="1" required className="form-input mono" value={transferQty} onChange={(e) => setTransferQty(Number(e.target.value))} />
            </div>
            <div className="form-group">
              <label className="form-label">Dispatch Notes</label>
              <input type="text" className="form-input" value={transferNotes} onChange={(e) => setTransferNotes(e.target.value)} />
            </div>
            <button type="submit" className="btn-primary" style={{ width: '100%', padding: '11px', marginTop: '10px', fontWeight: 700 }}>
              Dispatch Inter-Branch Stock Transfer
            </button>
          </form>
        </div>
      )}

      {/* 3. Batches Table (Pharmacy / Grocery Only) */}
      {activeSubTab === 'BATCHES' && showBatchesSubTab && (
        <div className="table-container" style={{ flex: 1, overflowY: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Batch Number</th>
                <th style={{ textAlign: 'center' }}>Expiry Date</th>
                <th style={{ textAlign: 'right' }}>Unit Cost</th>
                <th style={{ textAlign: 'right' }}>Remaining Qty</th>
              </tr>
            </thead>
            <tbody>
              {batches.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                    No active inventory batches found.
                  </td>
                </tr>
              ) : (
                batches.map((b) => (
                  <tr key={b.id}>
                    <td style={{ fontWeight: 700 }}>{b.productName || b.productId}</td>
                    <td className="mono">{b.batchNumber || '—'}</td>
                    <td style={{ textAlign: 'center' }} className="mono">{b.expiryDate || '—'}</td>
                    <td style={{ textAlign: 'right' }} className="mono">{Money.formatPKR(b.unitCostCents)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }} className="mono">{b.quantity}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 3b. Multi-Terminal Inventory Synchronization Conflict Management & Stock Reservation */}
      {activeSubTab === 'CONFLICTS' && (
        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px', paddingBottom: '24px' }}>
          {/* Configurable Stock Reservation & Local Oversell Guard */}
          <div style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '12px',
            padding: '18px 20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '16px'
          }}>
            <div style={{ maxWidth: '620px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Lock size={15} color="var(--accent-indigo)" />
                <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 800, color: 'var(--text-primary)' }}>
                  Multi-Terminal Oversell Prevention &amp; Safety Stock Reservation
                </h3>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: '11.5px', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                Block local checkouts when known terminal stock is depleted, and optionally hold a safety buffer reserve per SKU to reduce overselling risk when secondary terminals go offline.
              </p>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={preventLocalOversell}
                  onChange={(e) => setPreventLocalOversell(e.target.checked)}
                  style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                />
                <span>Block Out-of-Stock Sales</span>
              </label>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-secondary)' }}>Safety Buffer (Units):</span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  className="form-input mono"
                  style={{ width: '78px', height: '34px', padding: '4px 8px' }}
                  value={terminalSafetyBufferQty}
                  onChange={(e) => setTerminalSafetyBufferQty(Math.max(0, Number(e.target.value || 0)))}
                />
              </div>

              <button type="button" className="btn-secondary" style={{ height: '34px', fontSize: '11.5px' }} onClick={handleSaveStockAllocationPolicy}>
                Save Allocation Policy
              </button>
            </div>
          </div>

          {/* Filter & Summary Bar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div style={{ display: 'flex', gap: '6px' }}>
              {[
                { id: 'ACTIVE', label: `Requires Review (${openConflictsCount})` },
                { id: 'RESOLVED', label: `Resolved (${conflicts.filter((c) => c.status === 'RESOLVED').length})` },
                { id: 'ALL', label: `All Discrepancies (${conflicts.length})` }
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={conflictStatusFilter === f.id ? 'btn-primary' : 'btn-secondary'}
                  style={{ padding: '6px 12px', fontSize: '11.5px' }}
                  onClick={() => setConflictStatusFilter(f.id as any)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Conflict Investigation Cards */}
          {filteredConflicts.length === 0 ? (
            <div style={{
              padding: '36px 24px',
              textAlign: 'center',
              borderRadius: '12px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-muted)',
              fontSize: '12.5px'
            }}>
              No inventory synchronization conflicts match this filter. Multi-terminal stock transactions are currently consistent.
            </div>
          ) : (
            filteredConflicts.map((c) => {
              const isResolved = c.status === 'RESOLVED';
              return (
                <div
                  key={c.id}
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    border: isResolved ? '1px solid var(--border-subtle)' : '1px solid rgba(239, 68, 68, 0.38)',
                    borderRadius: '12px',
                    padding: '20px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '14px'
                  }}
                >
                  {/* Card Header: Product, SKU, Status & Actions */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '15px', fontWeight: 800, color: 'var(--text-primary)' }}>
                          {c.productName}
                          {c.variantName ? ` (${c.variantName})` : ''}
                        </span>
                        <span className="badge badge-info mono">SKU: {c.sku}</span>
                        <span className={`badge ${isResolved ? 'badge-success' : c.status === 'UNDER_REVIEW' ? 'badge-warning' : 'badge-danger'}`}>
                          {c.status}
                        </span>
                      </div>
                      <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px' }}>
                        Conflict ID: {c.id} • Detected: {new Date(c.createdAt).toLocaleString()}
                      </div>
                    </div>

                    {!isResolved && (
                      <div style={{ display: 'flex', gap: '8px' }}>
                        {c.status === 'OPEN' && (
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ fontSize: '11.5px', padding: '6px 12px' }}
                            onClick={() => handleMarkConflictUnderReview(c)}
                          >
                            Mark Under Review
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-primary"
                          style={{ fontSize: '11.5px', padding: '6px 14px' }}
                          onClick={() => openResolveModalForConflict(c)}
                        >
                          <GitMerge size={13} />
                          <span>Investigate &amp; Resolve</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Metrics Grid: Original Stock, Total Sold, Discrepancy, Synchronized Stock */}
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))',
                    gap: '10px'
                  }}>
                    <div style={{ padding: '10px 12px', borderRadius: '9px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                      <div style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Original Available Stock</div>
                      <div className="mono" style={{ fontSize: '16px', fontWeight: 800, color: 'var(--text-primary)', marginTop: '2px' }}>{c.originalStock} units</div>
                    </div>
                    <div style={{ padding: '10px 12px', borderRadius: '9px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                      <div style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Total Quantity Sold</div>
                      <div className="mono" style={{ fontSize: '16px', fontWeight: 800, color: 'var(--accent-indigo)', marginTop: '2px' }}>{c.totalSoldQty} units</div>
                    </div>
                    <div style={{ padding: '10px 12px', borderRadius: '9px', backgroundColor: 'rgba(239, 68, 68, 0.08)', border: '1px solid rgba(239, 68, 68, 0.25)' }}>
                      <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#ef4444', textTransform: 'uppercase' }}>Calculated Discrepancy</div>
                      <div className="mono" style={{ fontSize: '16px', fontWeight: 800, color: '#ef4444', marginTop: '2px' }}>{c.discrepancyQty} oversold</div>
                    </div>
                    <div style={{ padding: '10px 12px', borderRadius: '9px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                      <div style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Current Synchronized Stock</div>
                      <div className="mono" style={{ fontSize: '16px', fontWeight: 800, color: c.synchronizedStock < 0 ? '#ef4444' : 'var(--accent-emerald)', marginTop: '2px' }}>
                        {c.synchronizedStock} units
                      </div>
                    </div>
                  </div>

                  {/* Per-Terminal Conflicting Transactions Table */}
                  <div className="table-container">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Terminal Identification</th>
                          <th>Transaction / Invoice</th>
                          <th>Connectivity Mode</th>
                          <th style={{ textAlign: 'right' }}>Terminal Stock Before</th>
                          <th style={{ textAlign: 'right' }}>Qty Sold / Depleted</th>
                          <th>Transaction Timestamp</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(c.conflictingTransactions || []).map((tx: any, idx: number) => (
                          <tr key={`${tx.transactionId}_${idx}`}>
                            <td className="mono" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                              {tx.terminalId}
                              {tx.registerId && tx.registerId !== tx.terminalId ? ` (${tx.registerId})` : ''}
                            </td>
                            <td className="mono" style={{ fontSize: '11.5px' }}>{tx.invoiceNumber || tx.transactionId}</td>
                            <td>
                              {tx.wasOffline ? (
                                <span className="badge badge-warning" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                  <WifiOff size={10} /> OFFLINE QUEUED
                                </span>
                              ) : (
                                <span className="badge badge-success" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                  <Wifi size={10} /> ONLINE LIVE
                                </span>
                              )}
                            </td>
                            <td className="mono" style={{ textAlign: 'right' }}>
                              {tx.stockBeforeOnTerminal !== null && tx.stockBeforeOnTerminal !== undefined ? tx.stockBeforeOnTerminal : '—'}
                            </td>
                            <td className="mono" style={{ textAlign: 'right', fontWeight: 800, color: 'var(--accent-rose)' }}>
                              -{tx.quantity}
                            </td>
                            <td className="mono" style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                              {tx.timestamp ? new Date(tx.timestamp).toLocaleString() : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Recommended Resolution & Administrator Final Decision */}
                  <div style={{
                    padding: '12px 14px',
                    borderRadius: '9px',
                    backgroundColor: 'var(--bg-inset)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: '12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px'
                  }}>
                    <div>
                      <strong style={{ color: 'var(--accent-indigo)' }}>Recommended Resolution: </strong>
                      <span style={{ color: 'var(--text-secondary)' }}>{c.recommendedResolution}</span>
                    </div>
                    {isResolved && (
                      <div style={{ paddingTop: '6px', borderTop: '1px solid var(--border-subtle)' }}>
                        <strong style={{ color: 'var(--accent-emerald)' }}>Administrator Final Decision ({c.resolutionAction}): </strong>
                        <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{c.adminDecision}</span>
                        {c.resolutionNotes && (
                          <div style={{ color: 'var(--text-secondary)', marginTop: '2px' }}>Notes: {c.resolutionNotes}</div>
                        )}
                        <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px' }}>
                          Resolved by {c.resolvedByName || 'Administrator'} at {c.resolvedAt ? new Date(c.resolvedAt).toLocaleString() : '—'} • Reconciled Stock: {c.resolvedStockQty} unit(s)
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {/* Immutable Conflict Audit Trail */}
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '18px 20px' }}>
            <h4 style={{ margin: '0 0 12px', fontSize: '13.5px', fontWeight: 800, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '7px' }}>
              <History size={15} color="var(--accent-cyan)" />
              <span>Immutable Conflict &amp; Resolution Audit History</span>
            </h4>
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Conflict ID</th>
                    <th>Action</th>
                    <th>Actor</th>
                    <th>Decision / Event Summary</th>
                    <th>SHA-256 Chain Seal</th>
                  </tr>
                </thead>
                <tbody>
                  {conflictAuditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '22px', color: 'var(--text-muted)' }}>
                        No conflict audit events recorded yet.
                      </td>
                    </tr>
                  ) : (
                    conflictAuditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="mono" style={{ fontSize: '11px' }}>{log.conflictId}</td>
                        <td><span className="badge badge-cyan">{log.actionType}</span></td>
                        <td style={{ fontWeight: 600 }}>{log.actorName || 'System'}</td>
                        <td style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{log.decisionSummary}</td>
                        <td className="mono" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                          {log.entryHash ? `${String(log.entryHash).slice(0, 14)}...` : '—'}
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

      {/* 4. Audit Stock Ledger Table */}
      {activeSubTab === 'LEDGER' && (
        <div className="table-container" style={{ flex: 1, overflowY: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Date &amp; Time</th>
                <th>Product &amp; Combination</th>
                <th style={{ textAlign: 'center' }}>Movement Type</th>
                <th style={{ textAlign: 'right' }}>Quantity Delta</th>
                <th style={{ textAlign: 'right' }}>Balance After</th>
                <th>Reason / Notes</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                    Loading stock movement ledger...
                  </td>
                </tr>
              ) : movements.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                    No stock movements recorded yet.
                  </td>
                </tr>
              ) : (
                movements.map((m) => (
                  <tr key={m.id}>
                    <td style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap' }} className="mono">
                      {new Date(m.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{m.productName || m.productId}</span>
                        {m.variantName && (
                          <span
                            style={{
                              fontSize: '10.5px',
                              fontWeight: 700,
                              padding: '2px 7px',
                              borderRadius: '5px',
                              backgroundColor: 'var(--accent-soft)',
                              border: '1px solid var(--border-accent)',
                              color: 'var(--accent-text)'
                            }}
                          >
                            {m.variantName}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <span className="badge badge-cyan">{m.movementType}</span>
                    </td>
                    <td
                      style={{
                        textAlign: 'right',
                        fontWeight: 800,
                        color: m.quantityDelta < 0 ? 'var(--accent-rose)' : 'var(--accent-emerald)'
                      }}
                      className="mono"
                    >
                      {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }} className="mono">
                      {m.balanceAfter}
                    </td>
                    <td style={{ color: 'var(--text-secondary)' }}>{m.reason || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {resolvingConflict && (
        <div className="modal-overlay" style={{ zIndex: 9850 }}>
          <div className="modal-content" style={{ maxWidth: '560px', width: '94vw' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <GitMerge size={16} color="var(--accent-indigo)" />
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>
                  Resolve Inventory Conflict — {resolvingConflict.productName}
                  {resolvingConflict.variantName ? ` (${resolvingConflict.variantName})` : ''}
                </h3>
              </div>
              <button type="button" onClick={() => setResolvingConflict(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex' }}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleExecuteConflictResolution} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)', fontSize: '12px', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                <div><strong>Original Stock:</strong> <span className="mono">{resolvingConflict.originalStock}</span></div>
                <div><strong>Total Sold:</strong> <span className="mono">{resolvingConflict.totalSoldQty}</span></div>
                <div><strong>Sync Stock:</strong> <span className="mono" style={{ color: '#ef4444', fontWeight: 800 }}>{resolvingConflict.synchronizedStock}</span></div>
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Resolution Strategy *</label>
                <select
                  className="form-select"
                  value={resolutionAction}
                  onChange={(e) => setResolutionAction(e.target.value as any)}
                >
                  <option value="RESTOCK_BACKFILL">Emergency Supplier Restock / Backfill (+Units)</option>
                  <option value="PHYSICAL_RECOUNT">Physical Shelf Recount (Set Exact Authoritative Stock)</option>
                  <option value="CANCEL_REFUND_OFFLINE_SALE">Reverse / Refund Conflicting Offline Sale</option>
                </select>
              </div>

              {resolutionAction === 'RESTOCK_BACKFILL' && (
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Restock / Backfill Quantity Received (Min {resolvingConflict.discrepancyQty} to clear deficit) *</label>
                  <input
                    type="number"
                    min={resolvingConflict.discrepancyQty}
                    required
                    className="form-input mono"
                    value={restockBackfillInput}
                    onChange={(e) => setRestockBackfillInput(Number(e.target.value || 0))}
                  />
                </div>
              )}

              {resolutionAction === 'PHYSICAL_RECOUNT' && (
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Verified Physical Shelf Stock Count *</label>
                  <input
                    type="number"
                    min={0}
                    required
                    className="form-input mono"
                    value={verifiedStockInput}
                    onChange={(e) => setVerifiedStockInput(Math.max(0, Number(e.target.value || 0)))}
                  />
                </div>
              )}

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Administrator Final Decision *</label>
                <input
                  type="text"
                  required
                  className="form-input"
                  placeholder="State the final inventory determination..."
                  value={adminDecisionInput}
                  onChange={(e) => setAdminDecisionInput(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Investigation &amp; Audit Notes (Optional)</label>
                <textarea
                  rows={2}
                  className="form-input"
                  placeholder="Reference supplier challan, shelf audit witness, or customer refund receipt..."
                  value={resolutionNotesInput}
                  onChange={(e) => setResolutionNotesInput(e.target.value)}
                />
              </div>

              <div className="modal-footer" style={{ padding: 0, marginTop: '6px' }}>
                <button type="button" className="btn-secondary" onClick={() => setResolvingConflict(null)}>Cancel</button>
                <button type="submit" className="btn-primary">
                  <CheckCircle size={14} />
                  <span>Commit Resolution &amp; Sync All Terminals</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
